import { and, asc, desc, eq, inArray, isNull, type SQLWrapper } from 'drizzle-orm';
import { db } from '../client';
import {
  proposals,
  proposalChangeRequests,
  projectRequests,
  requestExpertRelationships,
  type Proposal,
  type ProposalChangeRequest,
} from '../schema';
import {
  acquireRequestLockViaProposalTx,
  acquireRequestLockViaRelationshipTx,
} from './_shared/request-lock';
import { assertExpertOwnerLiveTx } from './_shared/expert-owner-live';
import { recordProposalAccepted } from './_shared/proposal-audit';
import { lockDraftProposalTx } from './_shared/proposal-draft-lock';
import { relationshipIsLive } from './_shared/relationship-live';
import { advanceRelationshipStatus } from './request-expert-relationships';
import {
  insertMilestonesTx,
  listByProposalTx as listMilestonesTx,
  type ProposalMilestoneInput,
} from './proposal-milestones';
import {
  insertInstallmentsTx,
  listByProposalTx as listInstallmentsTx,
  type ProposalPaymentInstallmentInput,
} from './proposal-payment-installments';
import { insertClausesTx, type ProposalClauseInput } from './proposal-clauses';
import {
  assertProposalCoherent,
  assertProposalSubmittable,
  type ProposalCoherenceSnapshot,
} from './proposal-coherence';
import type { PricingMethod, ProposalCadence, ProposalChangeSection } from './proposal-types';

export type ProposalStatus = Proposal['status'];

/**
 * One live `proposal_submitted` relationship on an open request, with its current proposal's
 * status and submit time (both null when the relationship has no live current proposal row).
 */
export interface ProposalReviewCandidateRow {
  projectRequestId: string;
  companyId: string;
  createdByUserId: string;
  title: string;
  relationshipId: string;
  relationshipStatus: string;
  proposalStatus: ProposalStatus | null;
  submittedAt: Date | null;
}

/**
 * Allowed proposal status transitions (A6 / BAL-287).
 *
 *   draft             → submitted | withdrawn      (composer "Submit" / discard)
 *   submitted         → accepted | changes_requested | withdrawn
 *   changes_requested → resubmitted | withdrawn    (the act of resubmitting / pull)
 *   resubmitted       → []  terminal for the OLD row (the new version is a fresh
 *                           `submitted` row inserted by `resubmit`)
 *   accepted          → []  terminal
 *   withdrawn         → []  terminal
 *
 * `withdrawn` is reachable from any non-terminal active state. `draft` exists in
 * the enum + map for A6.2's saveDraft/submitDraft — A6.1 `submit()` inserts
 * directly as `submitted`.
 */
/**
 * ⚠ BAL-540 ADDS `declined`, AND THIS `Record` IS THE TRIPWIRE THAT FORCED THE DECISION —
 * adding the enum label without filling these arms is a compile error here, by design.
 *
 * `withdrawn` vs `declined`, and the distinction is NOT cosmetic:
 *   - `withdrawn` — the EXPERT pulled the proposal, or the BAL-540 CLOSE CASCADE ended the
 *     whole request. Nobody judged the proposal; the process it belonged to stopped.
 *   - `declined`  — the CLIENT (or Balo on their behalf) judged THIS track and said no, via
 *     `requestExpertRelationshipsRepository.declineTrack`.
 * Both terminal, and both reachable from every open status.
 *
 * ⚠ THE `{ cause: 'request_closed' }` THE TICKET DESCRIBES LIVES ON THE **AUDIT ROW**, NOT
 * HERE (orchestrator D8). `proposals` has no `metadata` column and no `withdrawnAt`, and
 * BAL-540 adds neither: the cause belongs to the event, not the row. The
 * `project_request.closed` audit row carries `withdrawnProposalIds` and the counts. Do not
 * read the ticket's wording as a missing column.
 */
export const PROPOSAL_STATUS_TRANSITIONS: Record<ProposalStatus, readonly ProposalStatus[]> = {
  draft: ['submitted', 'withdrawn', 'declined'],
  submitted: ['accepted', 'changes_requested', 'withdrawn', 'declined'],
  changes_requested: ['resubmitted', 'withdrawn', 'declined'],
  resubmitted: [],
  accepted: [],
  withdrawn: [],
  declined: [],
};

/**
 * The OPEN (non-terminal) proposal statuses. `resubmitted`, `accepted`, `withdrawn` and
 * `declined` are terminal — the four with an empty arm in the map above.
 *
 * Named once so the close cascade and the decline path cannot drift from each other on what
 * "an open proposal" is. Enum literals in a WHERE are always safe (the ADD-VALUE restriction
 * is on DEFAULTs, CHECKs and index predicates only).
 */
export const OPEN_PROPOSAL_STATUSES = [
  'draft',
  'submitted',
  'changes_requested',
] as const satisfies readonly ProposalStatus[];

/**
 * The request statuses in which an open proposal is no longer in play: the request was closed,
 * a proposal on it was accepted, or kickoff was approved. Named once so the agency's open
 * proposal list (`agency-work.ts`) and the proposal handover (`proposal-handovers.ts`) agree on
 * which proposals can still be handed over.
 */
export const REQUEST_STATUSES_OUT_OF_PLAY = [
  'closed',
  'accepted',
  'kickoff_approved',
] as const satisfies readonly (typeof projectRequests.$inferSelect)['status'][];

export function isAllowedProposalTransition(from: ProposalStatus, to: ProposalStatus): boolean {
  return PROPOSAL_STATUS_TRANSITIONS[from].includes(to);
}

export class InvalidProposalTransitionError extends Error {
  constructor(
    public readonly from: ProposalStatus,
    public readonly to: ProposalStatus
  ) {
    super(`Invalid proposal status transition: ${from} → ${to}`);
    this.name = 'InvalidProposalTransitionError';
  }
}

/**
 * Thrown by `updateDraft` and by the milestone / installment `setForProposal` writers
 * when the targeted proposal is not a live `draft`. Defined in
 * `_shared/proposal-draft-lock.ts` (the child repositories throw it too) and
 * re-exported here so existing imports keep working.
 */
export { ProposalNotDraftError } from './_shared/proposal-draft-lock';

/**
 * BAL-540 fix round — thrown by `createDraft` when the track it would attach to is no longer
 * open: the relationship has been `declined`, or its parent request has been `closed`.
 *
 * A sibling of {@link ProposalNotDraftError}, not a reuse of it: that error means "the PROPOSAL
 * moved on" and carries a `ProposalStatus`; this one means "the TRACK ended" and carries no
 * proposal at all (there is none yet — this is the create path). Deliberately NOT
 * `RequestClosedError` either, whose baked message is invite-specific ("no expert may be
 * invited to it") and would read as a lie in a draft-autosave log line.
 *
 * `reason` discriminates the two states so a caller can branch without string-matching.
 */
export class ProposalTrackNotOpenError extends Error {
  constructor(
    public readonly relationshipId: string,
    public readonly reason: 'relationship_declined' | 'request_closed'
  ) {
    super(
      reason === 'relationship_declined'
        ? `Relationship ${relationshipId} is declined: no proposal draft may be created on it.`
        : `Relationship ${relationshipId} belongs to a closed request: no proposal draft may be created on it.`
    );
    this.name = 'ProposalTrackNotOpenError';
  }
}

/**
 * BAL-432 / ADR-1030 — thrown by `transitionStatus` when asked to move a proposal INTO
 * `accepted`. Acceptance is an ATTRIBUTED transition: it stamps `accepted_by_user_id`, advances
 * the relationship spine (which writes its own `request_expert_relationship.accepted` audit
 * row), and writes a `proposal.accepted` audit row — all in one transaction, all needing an
 * actor. `transitionStatus` has no actor to give, so it may not perform this transition at all.
 *
 * ⚠ A SIBLING OF {@link ProposalNotDraftError} AND {@link ProposalTrackNotOpenError}, NOT A
 * REUSE OF {@link InvalidProposalTransitionError} — and the distinction is the whole point.
 * `submitted → accepted` IS A LEGAL EDGE (`PROPOSAL_STATUS_TRANSITIONS.submitted` includes
 * `'accepted'`). "The state machine forbids this edge" and "this ENTRY POINT may not perform an
 * attributed transition" are different claims about different things, and collapsing them into
 * one error type would make a caller that catches `InvalidProposalTransitionError` (as
 * `apps/web`'s accept action does, to render "this proposal has moved on" copy) silently absorb
 * a programming error as a stale-state message.
 *
 * ⚠ THE TYPE ALREADY EXCLUDES `'accepted'` FROM `transitionStatus`'s `to`. This error exists
 * because TYPESCRIPT ERASES: a plain-JS caller, an `as any`, a `satisfies`-dodge, or a value
 * widened through `ProposalStatus` at some call site would all still arrive here at runtime.
 * Belt and braces, not redundancy — the type makes the AC true by construction, the guard makes
 * it true in fact.
 *
 * The message names the only attributed path so a developer who hits this knows where to go.
 */
export class ProposalAcceptanceRequiresActorError extends Error {
  constructor(public readonly proposalId: string) {
    super(
      `Proposal ${proposalId} cannot be moved to 'accepted' through transitionStatus: ` +
        'acceptance is an attributed transition. Use accept({ id, actorUserId }), which stamps ' +
        'accepted_by_user_id, advances the relationship, and writes the proposal.accepted audit ' +
        'row in one transaction.'
    );
    this.name = 'ProposalAcceptanceRequiresActorError';
  }
}

/**
 * Shared transition implementation. Locks the live proposal row FOR UPDATE,
 * validates against `PROPOSAL_STATUS_TRANSITIONS`, stamps side-columns
 * (`acceptedAt` when advancing to `accepted`), then persists. Exported so
 * cross-table writers (accept, requestChanges) can advance the proposal inside
 * their own transaction atomically with their content write — mirrors
 * `advanceRelationshipStatus`.
 *
 * `tx` is the active transaction. Throws `InvalidProposalTransitionError` for
 * illegal moves / `expectedFrom` mismatch and `Error` for a missing/soft-deleted
 * proposal.
 */
export async function advanceProposalStatus(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: {
    id: string;
    to: ProposalStatus;
    expectedFrom?: ProposalStatus;
  }
): Promise<Proposal> {
  const [current] = await tx
    .select()
    .from(proposals)
    .where(and(eq(proposals.id, input.id), isNull(proposals.deletedAt)))
    .for('update');

  if (current === undefined) {
    throw new Error(`Proposal not found: ${input.id}`);
  }

  if (input.expectedFrom !== undefined && current.status !== input.expectedFrom) {
    throw new InvalidProposalTransitionError(current.status, input.to);
  }

  if (!isAllowedProposalTransition(current.status, input.to)) {
    throw new InvalidProposalTransitionError(current.status, input.to);
  }

  const [updated] = await tx
    .update(proposals)
    .set({
      status: input.to,
      ...(input.to === 'accepted' ? { acceptedAt: new Date() } : {}),
    })
    .where(eq(proposals.id, input.id))
    .returning();

  if (updated === undefined) {
    throw new Error(`Failed to update proposal: ${input.id}`);
  }

  return updated;
}

/** The minimal projection the two open-proposal finders return. */
export interface OpenProposalRef {
  id: string;
  relationshipId: string;
  status: ProposalStatus;
}

/**
 * BAL-540 — every LIVE proposal of ONE REQUEST in an OPEN status, LOCKED `FOR UPDATE`, inside
 * the caller's transaction. The close cascade's input.
 *
 * ⚠ ORDERED BY `id`, AND THAT IS A LOCK-ORDER DECISION, NOT A DISPLAY ONE. Two concurrent
 * cascades on the same request must take these row locks in the SAME order or they deadlock.
 * `id` is arbitrary but stable and total; `submitted_at` is neither (it is NULLable on a
 * draft and can tie).
 *
 * Enum literals at QUERY time are always safe — the ADD-VALUE house restriction is on index
 * predicates, CHECKs and DEFAULTs (`meetings.ts`'s note).
 */
export async function lockOpenProposalsForRequestTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  projectRequestId: string
): Promise<OpenProposalRef[]> {
  return tx
    .select({
      id: proposals.id,
      relationshipId: proposals.relationshipId,
      status: proposals.status,
    })
    .from(proposals)
    .where(
      and(
        eq(proposals.projectRequestId, projectRequestId),
        inArray(proposals.status, [...OPEN_PROPOSAL_STATUSES]),
        isNull(proposals.deletedAt)
      )
    )
    .orderBy(asc(proposals.id))
    .for('update');
}

/**
 * BAL-540 — the per-track sibling of {@link lockOpenProposalsForRequestTx}: every LIVE, OPEN
 * proposal of ONE RELATIONSHIP, locked `FOR UPDATE`, ordered by `id` for the same lock-order
 * reason. `declineTrack`'s input.
 */
export async function lockOpenProposalsForRelationshipTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  relationshipId: string
): Promise<OpenProposalRef[]> {
  return tx
    .select({
      id: proposals.id,
      relationshipId: proposals.relationshipId,
      status: proposals.status,
    })
    .from(proposals)
    .where(
      and(
        eq(proposals.relationshipId, relationshipId),
        inArray(proposals.status, [...OPEN_PROPOSAL_STATUSES]),
        isNull(proposals.deletedAt)
      )
    )
    .orderBy(asc(proposals.id))
    .for('update');
}

/**
 * Assemble a `ProposalCoherenceSnapshot` from a proposal header + its milestone /
 * installment children for the transition-time coherence guard. Shared by every
 * committing path (`submit`, `promoteToSubmit`, `accept`, `resubmit`) so the
 * assembly lives in exactly one place (avoids Sonar duplication). The header param
 * is a minimal structural shape both a DB-row `Proposal` and the caller-input
 * headers satisfy.
 */
function toCoherenceSnapshot(
  header: {
    pricingMethod: PricingMethod;
    priceCents: number;
    currency: string | null;
    depositCents: number | null;
    rateCents: number | null;
    cadence: ProposalCadence | null;
  },
  milestones: { valueCents?: number | null; estimatedMinutes?: number | null }[],
  installments: { pct: number }[]
): ProposalCoherenceSnapshot {
  return {
    pricingMethod: header.pricingMethod,
    priceCents: header.priceCents,
    currency: header.currency ?? 'aud',
    depositCents: header.depositCents,
    rateCents: header.rateCents,
    cadence: header.cadence,
    // Live milestones only — both read paths (`listMilestonesTx`,
    // `setForProposal`) already filter `deletedAt`; soft-deleted rows must never
    // reach the snapshot (BAL-294 effort clauses run over the snapshot as-is).
    milestones: milestones.map((m) => ({
      valueCents: m.valueCents ?? null,
      estimatedMinutes: m.estimatedMinutes ?? null,
    })),
    installments: installments.map((i) => ({ pct: i.pct })),
  };
}

/**
 * Read the request-level Balo fee (basis points) inside the active transaction.
 * The fee is snapshotted onto each proposal version at create/resubmit — it is
 * system-sourced from the request, NEVER trusted from the caller (same rule as
 * the denormalised projectRequestId/expertProfileId). Shared by `submit`,
 * `createDraft`, and `resubmit` so the read lives in exactly one place.
 */
async function readRequestBaloFeeBpsTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  projectRequestId: string
): Promise<number> {
  const [request] = await tx
    .select({ baloFeeBps: projectRequests.baloFeeBps })
    .from(projectRequests)
    .where(eq(projectRequests.id, projectRequestId));
  if (request === undefined) {
    throw new Error(`Project request not found: ${projectRequestId}`);
  }
  return request.baloFeeBps;
}

/**
 * The query behind `proposalsRepository.listReviewCandidates`, exported so the integration suite
 * can EXPLAIN it. The status filter rides `request_expert_relationship_live_status_idx`.
 */
export function reviewCandidatesQuery(input: {
  projectRequestId?: string;
  projectRequestIds?: readonly string[];
}): PromiseLike<ProposalReviewCandidateRow[]> & SQLWrapper {
  return db
    .select({
      projectRequestId: projectRequests.id,
      companyId: projectRequests.companyId,
      createdByUserId: projectRequests.createdByUserId,
      title: projectRequests.title,
      relationshipId: requestExpertRelationships.id,
      relationshipStatus: requestExpertRelationships.status,
      proposalStatus: proposals.status,
      submittedAt: proposals.submittedAt,
    })
    .from(requestExpertRelationships)
    .innerJoin(
      projectRequests,
      and(
        eq(projectRequests.id, requestExpertRelationships.projectRequestId),
        isNull(projectRequests.deletedAt),
        eq(projectRequests.status, 'proposal_submitted')
      )
    )
    .leftJoin(
      proposals,
      and(
        eq(proposals.relationshipId, requestExpertRelationships.id),
        eq(proposals.isCurrent, true),
        isNull(proposals.deletedAt)
      )
    )
    .where(
      and(
        eq(requestExpertRelationships.status, 'proposal_submitted'),
        relationshipIsLive(),
        input.projectRequestId === undefined
          ? undefined
          : eq(projectRequests.id, input.projectRequestId),
        input.projectRequestIds === undefined
          ? undefined
          : inArray(projectRequests.id, [...input.projectRequestIds])
      )
    )
    .orderBy(asc(projectRequests.id), asc(proposals.submittedAt));
}

export const proposalsRepository = {
  /**
   * Expert submits a proposal for a relationship. In ONE transaction: insert the
   * proposal (status `submitted`, `version` 1, `is_current` true) AND advance the
   * relationship `proposal_requested`→`proposal_submitted`. Denormalised
   * request/expert ids are read FROM the (locked) relationship row, not trusted
   * from the caller.
   *
   * Carries the full proposal header (A6.2 submits a complete proposal through it):
   * `overview` + `pricingMethod` + `priceCents` + optional `currency`,
   * `timeframeWeeks`, and the T&M fields `depositCents`/`rateCents`/`cadence`.
   * Milestones / installments / clauses / documents are written via their own repos
   * (separate calls), NOT inside `submit()`.
   * `priceCents` is integer minor units; `currency` defaults to `aud`.
   *
   * BOUNDARY (ADR-1025 / BAL-295): advancing the relationship to
   * `proposal_submitted` ALSO advances the request-level status via
   * `deriveRequestStatus` inside `advanceRelationshipStatus`, in the SAME
   * transaction — no longer caller-owned. Draft persistence (insert as `draft`) is
   * A6.2; this inserts directly as `submitted`.
   *
   * COHERENCE (BAL-293): asserts `assertProposalSubmittable` at the TOP of the tx,
   * built from the supplied header with EMPTY milestones/installments (this legacy
   * path carries no children). CONSEQUENCE: a `fixed` `submit()` trips
   * `fixed_requires_installments` — correct by design. The active fixed path is
   * draft→`promoteToSubmit` (which re-reads the persisted children); this legacy
   * insert-as-submitted has no production callers and is the `tm` / test path.
   */
  async submit(input: {
    relationshipId: string;
    /** BAL-540 / ADR-1030 — the expert submitting. Attributes the relationship audit row. */
    actorUserId: string;
    overview: string;
    pricingMethod: PricingMethod;
    priceCents: number;
    currency?: string;
    timeframeWeeks?: number;
    depositCents?: number;
    rateCents?: number;
    cadence?: ProposalCadence;
  }): Promise<Proposal> {
    return db.transaction(async (tx) => {
      // BAL-546 — the per-request advisory lock, the transaction's FIRST LOCK (R6; see
      // `_shared/request-lock.ts`). Moves the pure `assertProposalSubmittable` guard below to
      // AFTER the lock — harmless, it is in-memory with no I/O.
      await acquireRequestLockViaRelationshipTx(tx, input.relationshipId);

      // Submit guard — supplied header, no children (legacy header-only insert).
      assertProposalSubmittable(
        toCoherenceSnapshot(
          {
            pricingMethod: input.pricingMethod,
            priceCents: input.priceCents,
            currency: input.currency ?? null,
            depositCents: input.depositCents ?? null,
            rateCents: input.rateCents ?? null,
            cadence: input.cadence ?? null,
          },
          [],
          []
        )
      );

      const { relationship } = await advanceRelationshipStatus(tx, {
        id: input.relationshipId,
        to: 'proposal_submitted',
        expectedFrom: 'proposal_requested',
        actorUserId: input.actorUserId,
      });

      // Snapshot the Balo fee from the request (system-sourced, never caller-trusted).
      const baloFeeBps = await readRequestBaloFeeBpsTx(tx, relationship.projectRequestId);

      const [row] = await tx
        .insert(proposals)
        .values({
          relationshipId: relationship.id,
          projectRequestId: relationship.projectRequestId,
          expertProfileId: relationship.expertProfileId,
          status: 'submitted',
          version: 1,
          isCurrent: true,
          overview: input.overview,
          pricingMethod: input.pricingMethod,
          priceCents: input.priceCents,
          currency: input.currency,
          baloFeeBps,
          timeframeWeeks: input.timeframeWeeks,
          depositCents: input.depositCents,
          rateCents: input.rateCents,
          cadence: input.cadence,
        })
        .returning();
      if (row === undefined) {
        throw new Error('Failed to create proposal');
      }
      return row;
    });
  },

  /**
   * Create the relationship's FIRST `draft` proposal (status `draft`, `version` 1,
   * `is_current` true) — the draft-persistence counterpart `submit()` deferred in
   * A6.1. Mirrors `submit()`'s id derivation: denormalised request/expert ids are
   * read FROM the (locked) relationship row, never trusted from the caller. Unlike
   * `submit()`, this does NOT advance the relationship — drafts are private and the
   * spine only moves on actual submit (`promoteToSubmit`).
   *
   * The partial unique `proposal_current_per_relationship_idx` permits exactly one
   * live `is_current` row per relationship, so this throws a 23505 if a current
   * proposal already exists — the action MUST call `findCurrentByRelationship`
   * first and route to `updateDraft` instead. `priceCents` is integer minor units
   * and may be 0 for a partial draft; `overview` may be near-empty HTML.
   *
   * Locks the relationship FOR UPDATE (`advanceRelationshipStatus` is not used —
   * we don't transition — so the lock is taken directly) to read a consistent id
   * triple, matching the spirit of `submit()` reading from a locked row.
   *
   * ⚠ THE TRACK MUST STILL BE OPEN (BAL-540 fix round). Under the relationship lock we already
   * hold, a declined relationship is refused — on EITHER witness, the `declined` label OR a
   * non-null `declinedAt`, so a row whose stamp and status disagree cannot slip past; then the
   * parent request's status is read and a `closed` request is refused. Both throw
   * `ProposalTrackNotOpenError`. Without this, a still-in-flight composer autosave could insert
   * a fresh `draft` onto a track the close / decline cascade had just ended — an open proposal
   * on a terminal request, which every downstream reader treats as live work.
   *
   * ⚠ BAL-546 — THE RACE HALF IS NOW CLOSED ON BOTH SIDES; THE PARAGRAPH BELOW USED TO SAY IT
   * WAS NOT, AND THAT IS NOW WRONG. `createDraft` takes the per-request advisory lock (D7) as
   * the transaction's FIRST LOCK (not literally its first statement — fix round R6), so it can
   * no longer run WHILE `close()`/`declineTrack` hold it. And the
   * cascade's union re-read (`project-requests.ts`'s step 5b) catches an insert from any writer
   * that does not take the lock. What it stops is an autosave that ARRIVES AFTER the
   * close/decline has COMMITTED (by far the common case — a stale tab, a debounced save in
   * flight when the client clicks close) via the `ProposalTrackNotOpenError` guard above; what
   * used to remain open — a draft inserted WHILE the cascade sat between its snapshot and its
   * lock — is now unreachable, because both paths queue on the same advisory lock.
   *
   * The request status read below is a PLAIN select on `tx`, not `FOR UPDATE`: it adds no lock
   * edge of its own, and it does not need one — the whole transaction already runs under the
   * per-request advisory lock, which is what actually orders it against the cascade.
   */
  async createDraft(input: {
    relationshipId: string;
    overview: string;
    pricingMethod: PricingMethod;
    priceCents: number;
    currency?: string;
    timeframeWeeks?: number | null;
    depositCents?: number | null;
    rateCents?: number | null;
    cadence?: ProposalCadence | null;
  }): Promise<Proposal> {
    return db.transaction(async (tx) => {
      // BAL-546 — the per-request advisory lock, the transaction's FIRST LOCK (R6).
      await acquireRequestLockViaRelationshipTx(tx, input.relationshipId);

      const [relationship] = await tx
        .select()
        .from(requestExpertRelationships)
        .where(and(eq(requestExpertRelationships.id, input.relationshipId), relationshipIsLive()))
        .for('update');

      if (relationship === undefined) {
        throw new Error(`Request expert relationship not found: ${input.relationshipId}`);
      }

      // The track must still be open — see the docblock (post-commit half only; the race
      // half stays open and is named there rather than papered over).
      //
      // ⚠ EVIDENCE, NOT ABSENCE — the `declinedAt` disjunct is not belt-and-braces. The two
      // halves of "declined" are written together today (`advanceRelationshipStatus` stamps
      // the timestamp in the same `.set()` as the label), but a row that carries the STAMP
      // with a stale label is still a track somebody ended, and a state-machine guard must
      // refuse on either witness rather than trust the enum alone.
      //
      // ⚠ IT IS NOT `relationshipDeniesHosting`, DELIBERATELY. That predicate is the single
      // definition of "declined" for the ENGAGEMENT-HOSTING authz arms (ADR-1046) and lives in
      // `@balo/shared/authz`; this is a repository state-machine guard on a different subject.
      // Reaching for it here would make `@balo/db` a consumer of the hosting authz seam and
      // couple two rules that are free to diverge. One line, one comment, no coupling.
      if (relationship.status === 'declined' || relationship.declinedAt !== null) {
        throw new ProposalTrackNotOpenError(input.relationshipId, 'relationship_declined');
      }
      const [parentRequest] = await tx
        .select({ status: projectRequests.status })
        .from(projectRequests)
        .where(
          and(
            eq(projectRequests.id, relationship.projectRequestId),
            isNull(projectRequests.deletedAt)
          )
        );
      if (parentRequest?.status === 'closed') {
        throw new ProposalTrackNotOpenError(input.relationshipId, 'request_closed');
      }

      // Snapshot the Balo fee from the request (system-sourced, never caller-trusted).
      const baloFeeBps = await readRequestBaloFeeBpsTx(tx, relationship.projectRequestId);

      const [row] = await tx
        .insert(proposals)
        .values({
          relationshipId: relationship.id,
          projectRequestId: relationship.projectRequestId,
          expertProfileId: relationship.expertProfileId,
          status: 'draft',
          version: 1,
          isCurrent: true,
          overview: input.overview,
          pricingMethod: input.pricingMethod,
          priceCents: input.priceCents,
          currency: input.currency,
          baloFeeBps,
          timeframeWeeks: input.timeframeWeeks,
          depositCents: input.depositCents,
          rateCents: input.rateCents,
          cadence: input.cadence,
        })
        .returning();
      if (row === undefined) {
        throw new Error('Failed to create draft proposal');
      }
      return row;
    });
  },

  /**
   * Update the header fields of an EXISTING current draft (the composer's debounced
   * autosave). Locks the row FOR UPDATE and guards `status === 'draft'`
   * (`lockDraftProposalTx`) so a stale autosave landing AFTER a submit can never
   * silently overwrite the submitted proposal — throws `ProposalNotDraftError`
   * (missing/soft-deleted/non-draft). On success touches `updatedAt`.
   *
   * The optional header columns (`timeframeWeeks`, `depositCents`, `rateCents`,
   * `cadence`) take `null` to CLEAR the column; `undefined` leaves it unchanged,
   * because Drizzle's `.set()` skips `undefined` keys. The composer sends `null` for
   * every cleared field, so a value the expert removed never survives.
   *
   * BOUNDARY: writes ONLY the proposal header. Milestones / installments / clauses /
   * documents are persisted via their own `setForProposal` / document repos by the
   * action, NOT here — keeping autosave a single-row write. Every `setForProposal`
   * writer takes the same header lock + draft guard.
   */
  async updateDraft(input: {
    proposalId: string;
    overview: string;
    pricingMethod: PricingMethod;
    priceCents: number;
    currency?: string;
    timeframeWeeks?: number | null;
    depositCents?: number | null;
    rateCents?: number | null;
    cadence?: ProposalCadence | null;
  }): Promise<Proposal> {
    return db.transaction(async (tx) => {
      await lockDraftProposalTx(tx, input.proposalId);

      const [updated] = await tx
        .update(proposals)
        .set({
          overview: input.overview,
          pricingMethod: input.pricingMethod,
          priceCents: input.priceCents,
          currency: input.currency,
          timeframeWeeks: input.timeframeWeeks,
          depositCents: input.depositCents,
          rateCents: input.rateCents,
          cadence: input.cadence,
          updatedAt: new Date(),
        })
        .where(eq(proposals.id, input.proposalId))
        .returning();
      if (updated === undefined) {
        throw new Error(`Failed to update draft proposal: ${input.proposalId}`);
      }
      return updated;
    });
  },

  /**
   * Promote an existing `draft` proposal to `submitted` AND advance the
   * relationship `proposal_requested → proposal_submitted`, in ONE transaction —
   * the draft-first counterpart to `submit()`'s insert-as-submitted. The header /
   * milestones / installments are already persisted by the action's preceding
   * sanitise → `updateDraft` / `setForProposal` steps; promotion ONLY flips status
   * and advances the spine. Takes only ids.
   *
   * STRICT order inside the tx (matches `submit()`: relationship spine first):
   *   0. BAL-546 — `acquireRequestLockViaRelationshipTx`, the per-request advisory lock — the
   *      transaction's FIRST LOCK (R6). Every other multi-table request-domain writer takes
   *      this same lock first, so this
   *      transaction's row-lock order below is observed under a gate no other serialised writer
   *      can be inside; a future writer that locks both must still preserve it.
   *   1. `advanceRelationshipStatus(tx, { id: relationshipId, to:'proposal_submitted',
   *      expectedFrom:'proposal_requested' })` — locks + validates the spine.
   *   2. update the proposal: status `draft → submitted` guarded via the shared
   *      `advanceProposalStatus(tx, { id, to:'submitted', expectedFrom:'draft' })`,
   *      then re-stamp `submittedAt = now()` in a LOCAL update.
   *
   * The proposal is already `is_current = true` (created as a draft), so NO
   * `is_current` flip is needed and the one-current slot never collides. Throws
   * `InvalidRelationshipTransitionError` / `InvalidProposalTransitionError` (and
   * the whole tx rolls back) if either is not in its expected state — so a
   * double-submit / stale tab is rejected, not double-applied.
   *
   * BOUNDARY (ADR-1025 / BAL-295): the step-1 relationship advance to
   * `proposal_submitted` ALSO advances the request-level status via
   * `deriveRequestStatus` inside `advanceRelationshipStatus`, in this SAME
   * transaction — the request rollup is no longer caller-owned.
   *
   * `submittedAt` re-stamp: `proposals.submittedAt` defaults to `now()` at INSERT
   * (draft creation), so a draft carries a creation-time `submittedAt`. We re-stamp
   * it LOCALLY here (the actual submit instant) rather than changing the shared
   * `advanceProposalStatus`, which `accept`/`resubmit` also route through.
   */
  async promoteToSubmit(input: {
    proposalId: string;
    relationshipId: string;
    /** BAL-540 / ADR-1030 — the expert submitting. Attributes the relationship audit row. */
    actorUserId: string;
  }): Promise<Proposal> {
    return db.transaction(async (tx) => {
      // 0. BAL-546 — the per-request advisory lock, the transaction's FIRST LOCK (R6).
      await acquireRequestLockViaRelationshipTx(tx, input.relationshipId);

      // 1. Advance the relationship spine first (locks + validates).
      await advanceRelationshipStatus(tx, {
        id: input.relationshipId,
        to: 'proposal_submitted',
        expectedFrom: 'proposal_requested',
        actorUserId: input.actorUserId,
      });

      // 1b. COHERENCE (BAL-293): lock + re-read the live header + children INSIDE
      // the tx (the header/milestones/installments were written by the action's
      // preceding updateDraft/setForProposal steps) and assert they are submittable
      // (integrity + Fixed pricing completeness) BEFORE the flip. This read is what a
      // draft autosave racing the web readiness check meets, so an A$0 or partially
      // priced Fixed draft is refused here. Throw → whole tx rolls back: proposal
      // stays `draft`, relationship reverts. The header is taken `FOR UPDATE` (mirroring accept()) so the
      // coherence snapshot is provably the row that advanceProposalStatus then flips
      // — no plain-read TOCTOU window before the lock. (Lock order is unchanged: the
      // relationship is already locked above, and advanceProposalStatus re-locks this
      // same row, so no new deadlock hazard — narrower than it reads, since it was only ever
      // about this header FOR UPDATE relative to promoteToSubmit's own pre-existing shape, never
      // a claim of global freedom. BAL-546 is the real reason it is now moot: this whole
      // transaction runs under the per-request advisory lock.)
      const [header] = await tx
        .select()
        .from(proposals)
        .where(and(eq(proposals.id, input.proposalId), isNull(proposals.deletedAt)))
        .for('update');
      if (header === undefined) {
        throw new Error(`Proposal not found: ${input.proposalId}`);
      }
      const milestones = await listMilestonesTx(tx, input.proposalId);
      const installments = await listInstallmentsTx(tx, input.proposalId);
      assertProposalSubmittable(toCoherenceSnapshot(header, milestones, installments));

      // 2. Flip the proposal status through the guarded writer (draft → submitted).
      const advanced = await advanceProposalStatus(tx, {
        id: input.proposalId,
        to: 'submitted',
        expectedFrom: 'draft',
      });

      // Re-stamp submittedAt to the actual submit instant (local update — never
      // mutate the shared advanceProposalStatus, which `accept` and `requestChanges` reuse).
      // ⚠ NOT `resubmit` — it does NOT route through `advanceProposalStatus`; it flips the row
      // with its own direct `tx.update` (see `resubmit`'s "FLIP FIRST"). This comment named it
      // for a long time and was wrong (BAL-432).
      const [stamped] = await tx
        .update(proposals)
        .set({ submittedAt: new Date() })
        .where(eq(proposals.id, advanced.id))
        .returning();
      if (stamped === undefined) {
        throw new Error(`Failed to stamp submittedAt on proposal: ${input.proposalId}`);
      }
      return stamped;
    });
  },

  /** Live proposal by id. */
  async findById(id: string): Promise<Proposal | undefined> {
    return db.query.proposals.findFirst({
      where: and(eq(proposals.id, id), isNull(proposals.deletedAt)),
    });
  },

  /** All live proposals for a request, newest-submitted first. */
  async listByRequest(projectRequestId: string): Promise<Proposal[]> {
    return db
      .select()
      .from(proposals)
      .where(and(eq(proposals.projectRequestId, projectRequestId), isNull(proposals.deletedAt)))
      .orderBy(desc(proposals.submittedAt));
  },

  /**
   * Candidates for the proposal-review reminder sequence: every live relationship in
   * `proposal_submitted` on a live request whose own status is `proposal_submitted` (the same gate as the "Review N proposals" card — once one proposal is accepted the request moves on while the losing relationships keep `proposal_submitted`), with its current live proposal's
   * status and `submitted_at` (null when it has none). Ordered by request, then
   * `submitted_at`. Uncapped on purpose — a cap could split one request's rows across
   * batches. The SQL only narrows the rows; whether a row still awaits review is decided by
   * the shared rule, not here. `projectRequestId` narrows to one request and
   * `projectRequestIds` to a set (an empty set matches nothing and runs no query); both given,
   * a row must satisfy both.
   */
  async listReviewCandidates(
    input: { projectRequestId?: string; projectRequestIds?: readonly string[] } = {}
  ): Promise<ProposalReviewCandidateRow[]> {
    if (input.projectRequestIds?.length === 0) return [];
    return reviewCandidatesQuery(input);
  },

  /** All live proposals for a relationship, oldest-submitted first (revision order). */
  async listByRelationship(relationshipId: string): Promise<Proposal[]> {
    return db
      .select()
      .from(proposals)
      .where(and(eq(proposals.relationshipId, relationshipId), isNull(proposals.deletedAt)))
      .orderBy(asc(proposals.submittedAt));
  },

  /** The current (`is_current`) live proposal for a relationship, or undefined. */
  async findCurrentByRelationship(relationshipId: string): Promise<Proposal | undefined> {
    return db.query.proposals.findFirst({
      where: and(
        eq(proposals.relationshipId, relationshipId),
        eq(proposals.isCurrent, true),
        isNull(proposals.deletedAt)
      ),
    });
  },

  /**
   * BAL-702 — the proposal versions a HANDED-OVER relationship held when it was handed over,
   * oldest version first. The handover soft-deletes them at the instant it marks the
   * relationship (`deleted_at = handed_over_at`), so a version deleted earlier for any other
   * reason is not returned. Empty for a live, soft-deleted or unknown relationship.
   *
   * ⚠ A HISTORY READ. These rows are retired: nothing may accept, resubmit, share or copy one.
   * The live version is the teammate's copy, on the teammate's relationship.
   */
  async listHandedOverVersions(relationshipId: string): Promise<Proposal[]> {
    const rows = await db
      .select({ proposal: proposals })
      .from(proposals)
      .innerJoin(
        requestExpertRelationships,
        and(
          eq(requestExpertRelationships.id, proposals.relationshipId),
          isNull(requestExpertRelationships.deletedAt),
          eq(proposals.deletedAt, requestExpertRelationships.handedOverAt)
        )
      )
      .where(eq(proposals.relationshipId, relationshipId))
      .orderBy(asc(proposals.version), asc(proposals.createdAt));
    return rows.map((row) => row.proposal);
  },

  /**
   * The name of the proposal author's payout AGENCY, or `null` when the expert is
   * independent (no agency). Used by the client-facing proposal PDF (BAL-385) to
   * render the retrospective "prepared by" attribution as "{person} @ {agency}" —
   * the person display name already crosses the audience boundary via
   * `hydrateReviewDoc` (doc.expert.name), so this read supplies ONLY the missing
   * org name.
   *
   * The projection is the SECURITY BOUNDARY: columns are pinned to
   * `expertProfile.agency.name` alone. A bare relational `with:` on `expertProfile`
   * would hydrate the whole row (`stripeConnectId` and other payout/identity
   * secrets), so we never spread the profile/agency rows — only the name crosses.
   * `expert_profiles` has NO `deletedAt` (it spreads only `timestamps`), so the
   * join deliberately does not filter one; the proposal row still guards
   * `deleted_at IS NULL`.
   */
  async findExpertOrgName(proposalId: string): Promise<string | null> {
    const row = await db.query.proposals.findFirst({
      where: and(eq(proposals.id, proposalId), isNull(proposals.deletedAt)),
      columns: { id: true },
      with: {
        expertProfile: {
          columns: { id: true },
          with: { agency: { columns: { name: true } } },
        },
      },
    });
    return row?.expertProfile?.agency?.name ?? null;
  },

  /**
   * Client accepts a proposal. In ONE transaction: proposal status→`accepted`
   * (routed through `advanceProposalStatus`, which validates submitted→accepted
   * and stamps `acceptedAt`) AND relationship `proposal_submitted`→`accepted`.
   *
   * BAL-432 / ADR-1030 — TWO MORE STEPS now follow the status flip, in the SAME transaction:
   * a LOCAL update stamps `accepted_by_user_id = actorUserId` (never through the shared
   * `advanceProposalStatus`, which has no actor to give), and a `proposal.accepted` audit row is
   * written LAST, once the transition has fully succeeded. The method now returns the
   * RE-STAMPED row (capture-and-restamp, mirroring `promoteToSubmit`) rather than
   * `advanceProposalStatus`'s pre-stamp read, which would come back with
   * `accepted_by_user_id: null`.
   *
   * BAL-662 — the same local update also stamps `accepted_terms_version = termsVersion`, and the
   * audit row's metadata carries it, so the column and the audit trail name the same agreement.
   *
   * BOUNDARY (ADR-1025 / BAL-295): advancing the relationship to `accepted` ALSO
   * advances the request-level status via `deriveRequestStatus` inside
   * `advanceRelationshipStatus`, in this SAME transaction — the request rollup is
   * no longer caller-owned. Still creates NO delivery/engagement record (A6.5 owns
   * that).
   *
   * BAL-546 — this transaction takes the per-request advisory lock as its FIRST LOCK (not
   * literally its first statement — fix round R6; `acquireRequestLockViaProposalTx` resolves
   * the request id via one unlocked read first), so the row-lock order below is observed under a gate no
   * other serialised request-domain writer can be inside; a future writer that locks both proposal
   * and relationship rows must still preserve it.
   *
   * Refuses with `ExpertNoLongerAvailableError` when the proposal's expert is not a live user
   * (ADR-1062), checked under a `FOR SHARE` lock on that user row.
   *
   * LOCK ORDER: proposal row first (FOR UPDATE), then the expert's user row (FOR SHARE), then the
   * relationship row (via `advanceRelationshipStatus`). Any future writer that locks both must preserve
   * this order to avoid a deadlock cycle.
   */
  async accept(input: {
    id: string;
    /** BAL-540 / ADR-1030 — the client accepting. Attributes the relationship audit row. */
    actorUserId: string;
    /**
     * BAL-662 — the Balo Projects MSA version the client accepts (an ISO date, e.g.
     * `2025-07-23`). The caller supplies the version currently published; it is stamped on
     * `accepted_terms_version` and recorded in the audit metadata.
     */
    termsVersion: string;
  }): Promise<Proposal> {
    return db.transaction(async (tx) => {
      // BAL-546 — the per-request advisory lock, the transaction's FIRST LOCK (R6).
      await acquireRequestLockViaProposalTx(tx, input.id);

      // Lock the proposal first and capture its relationship id (also validates
      // the proposal is live + currently `submitted` before we touch the spine).
      const [current] = await tx
        .select()
        .from(proposals)
        .where(and(eq(proposals.id, input.id), isNull(proposals.deletedAt)))
        .for('update');

      if (current === undefined) {
        throw new Error(`Proposal not found: ${input.id}`);
      }
      if (!isAllowedProposalTransition(current.status, 'accepted')) {
        throw new InvalidProposalTransitionError(current.status, 'accepted');
      }

      // COHERENCE (BAL-293): re-read the live children under the proposal's
      // FOR UPDATE lock and assert coherence BEFORE advancing either spine. Throw →
      // tx rolls back: proposal stays `submitted`, relationship `proposal_submitted`.
      // Integrity clauses only — the Fixed pricing-completeness clauses gate submit
      // (`assertProposalSubmittable`), so a proposal sent under earlier rules stays
      // acceptable.
      const milestones = await listMilestonesTx(tx, current.id);
      const installments = await listInstallmentsTx(tx, current.id);
      assertProposalCoherent(toCoherenceSnapshot(current, milestones, installments));

      // ADR-1062 — a client can't commit to an expert whose login is no longer live (retired by
      // an agency departure, suspended or deleted): nobody could sign in to deliver the work.
      await assertExpertOwnerLiveTx(tx, current.expertProfileId);

      // Advance the relationship (locks + validates the spine state).
      await advanceRelationshipStatus(tx, {
        id: current.relationshipId,
        to: 'accepted',
        expectedFrom: 'proposal_submitted',
        actorUserId: input.actorUserId,
      });

      // Proposal status write goes THROUGH the guarded transition writer.
      const advanced = await advanceProposalStatus(tx, {
        id: input.id,
        to: 'accepted',
        expectedFrom: 'submitted',
      });

      // BAL-432 — stamp the ACTOR in a LOCAL update, exactly as promoteToSubmit re-stamps
      // `submittedAt`. Never widen the shared `advanceProposalStatus`. Of its six callers only
      // `transitionStatus` has no actor at all; the blocker is the OTHER shape — `declineTrack`
      // and `close` carry a REQUEST-level actor that fans out over N proposals, so a widened
      // signature would attribute every cascaded proposal to whoever closed the request. That is
      // not the same claim as "this person accepted this proposal", and this column makes exactly
      // that claim.
      const [stamped] = await tx
        .update(proposals)
        .set({ acceptedByUserId: input.actorUserId, acceptedTermsVersion: input.termsVersion })
        .where(eq(proposals.id, advanced.id))
        .returning();
      if (stamped === undefined) {
        throw new Error(`Failed to stamp acceptedByUserId on proposal: ${input.id}`);
      }

      // BAL-432 — the proposal-grain audit row, LAST, on THIS transaction. Last so it records a
      // transition that has fully succeeded; on THIS tx so an audit-insert failure rolls the
      // whole acceptance back (proved by proposals.integration.test.ts). The four entity
      // metadata values come from `current` — the row locked FOR UPDATE above — so this costs NO
      // additional read, and `proposalVersion` is the version at acceptance (the status flip
      // does not change it). `termsVersion` is the caller's input, as stamped above.
      await recordProposalAccepted(tx, {
        actorUserId: input.actorUserId,
        proposalId: stamped.id,
        relationshipId: current.relationshipId,
        projectRequestId: current.projectRequestId,
        expertProfileId: current.expertProfileId,
        proposalVersion: current.version,
        termsVersion: input.termsVersion,
      });

      // BAL-432 (D6) — return the RE-STAMPED row. `advanced` was read BEFORE the actor was
      // written and would come back with `accepted_by_user_id: null` — precisely the lie this
      // ticket exists to remove. Same capture-and-restamp shape as promoteToSubmit, including
      // its `undefined` guard.
      return stamped;
    });
  },

  /**
   * Guarded proposal status write. Wraps `advanceProposalStatus` in its own
   * transaction. Throws `InvalidProposalTransitionError` for illegal moves /
   * `expectedFrom` mismatch.
   *
   * ⚠ BAL-432 — `to` EXCLUDES `'accepted'`, AT THE TYPE LEVEL AND AT RUNTIME. This method takes
   * no actor, so reaching `accepted` through it would flip a proposal terminal with no
   * `accepted_by_user_id`, no `proposal.accepted` audit row, AND without advancing the
   * relationship — skipping BAL-540's `request_expert_relationship.accepted` row too. It was the
   * last unattributed path to `accepted` in the codebase. `accept({ id, actorUserId })` is the
   * only attributed path; see {@link ProposalAcceptanceRequiresActorError}.
   *
   * ⚠ THE `db.transaction(` WRAPPER STAYS, AND THIS METHOD MUST NOT TAKE THE ADVISORY LOCK.
   * `invariants/request-domain-writers-take-the-lock-first.test.ts` names this exact method as
   * its NEGATIVE CONTROL: it asserts the method is still DISCOVERABLE as a `db.transaction(`
   * call site AND that it does NOT open with one of the three `acquireRequestLock*` helpers.
   * Deleting the method, or making it lock-first, fails that control — and locking would
   * additionally break the twelve-writer set-equality alongside it. The guard below is placed
   * OUTSIDE the transaction, which satisfies both.
   */
  async transitionStatus(input: {
    id: string;
    to: Exclude<ProposalStatus, 'accepted'>;
    expectedFrom?: ProposalStatus;
  }): Promise<Proposal> {
    // ⚠ AN EXPLICIT TYPE ASSERTION, NOT A PLAIN WIDENING ASSIGNMENT — verified by hand (§9.1):
    // `const to: ProposalStatus = input.to` still leaves TypeScript's control-flow narrowing
    // tracking `input.to`'s NARROWER initializer type for the comparison below (it uses the
    // declared annotation only as an upper bound on later reassignment, not as the type used to
    // check `to === 'accepted'`), so `to === 'accepted'` is STILL a compile error ("no overlap")
    // even with the wider annotation in place — confirmed with an isolated repro. The `as
    // ProposalStatus` assertion is what actually escapes the narrowing; TypeScript erases it at
    // runtime, so a plain-JS caller or an `as any` can still deliver `'accepted'` here — this is
    // the guard that refuses it, before any transaction is opened.
    const to = input.to as ProposalStatus;
    if (to === 'accepted') {
      throw new ProposalAcceptanceRequiresActorError(input.id);
    }
    // Forward the ALREADY-READ `to` rather than re-reading `input.to` downstream: for a
    // getter-backed input the two reads need not agree, and the guard above must be the
    // value that is actually acted on. Free to do, and closes a read-twice gap.
    return db.transaction((tx) => advanceProposalStatus(tx, { ...input, to }));
  },

  /**
   * Client requests changes on a proposal. In ONE transaction: advance
   * `submitted`→`changes_requested` (via `advanceProposalStatus`) AND insert a
   * `proposal_change_requests` row whose `proposalVersion` is the LOCKED
   * proposal's version (so the change reads correctly against the right version
   * after a later resubmit). Returns the change request.
   *
   * Throws `InvalidProposalTransitionError` if the proposal isn't `submitted`.
   * Locks only the proposal (no relationship transition — it is already
   * `proposal_submitted`).
   */
  async requestChanges(input: {
    proposalId: string;
    requestedByUserId: string;
    section?: ProposalChangeSection;
    note: string;
  }): Promise<ProposalChangeRequest> {
    return db.transaction(async (tx) => {
      const advanced = await advanceProposalStatus(tx, {
        id: input.proposalId,
        to: 'changes_requested',
        expectedFrom: 'submitted',
      });

      const [row] = await tx
        .insert(proposalChangeRequests)
        .values({
          proposalId: input.proposalId,
          requestedByUserId: input.requestedByUserId,
          note: input.note,
          proposalVersion: advanced.version,
          section: input.section,
        })
        .returning();
      if (row === undefined) {
        throw new Error('Failed to create proposal change request');
      }
      return row;
    });
  },

  /**
   * Expert resubmits a revised proposal — creates v(n+1) while keeping history.
   * In ONE transaction, STRICT order (the partial unique index
   * `proposal_current_per_relationship_idx WHERE deleted_at IS NULL AND
   * is_current` makes "two current proposals per relationship" physically
   * impossible — so order is load-bearing):
   *
   *   1. Lock the current proposal FOR UPDATE
   *      (`relationshipId = X AND is_current AND deleted_at IS NULL`).
   *   2. Validate it is `changes_requested` (the only state from which a resubmit
   *      is legal) — throw `InvalidProposalTransitionError` otherwise.
   *   3. FLIP it first: `is_current = false`, `status = 'resubmitted'` — this
   *      VACATES the partial-unique slot within the same transaction.
   *   4. THEN insert the new version: `version = old.version + 1`, `is_current =
   *      true`, `status = 'submitted'`, copying the denormalised
   *      relationship/request/expert ids from the locked row.
   *
   * Flip-then-insert, NEVER insert-then-flip (which would momentarily have two
   * `is_current=true` rows and trip the index). The v2 milestones, installments and
   * clauses are written in the SAME transaction from the caller-supplied sets (via
   * `insertMilestonesTx`/`insertInstallmentsTx`/`insertClausesTx`), so a
   * `submitted`/`is_current` v2 NEVER exists without its children — header + children
   * commit atomically (a child write failure, such as a blank clause body, rolls back
   * the whole resubmit). v1's clauses are left as they were. The composer (A6.2)
   * carries the revised content; documents are still carried over best-effort by the
   * action AFTER the commit. Returns the new current proposal.
   */
  async resubmit(input: {
    relationshipId: string;
    overview: string;
    pricingMethod: PricingMethod;
    priceCents: number;
    currency?: string;
    timeframeWeeks?: number | null;
    depositCents?: number | null;
    rateCents?: number | null;
    cadence?: ProposalCadence | null;
    milestones: ProposalMilestoneInput[];
    installments: ProposalPaymentInstallmentInput[];
    /** v2's complete clause set; an empty list gives v2 no clauses. */
    clauses: ProposalClauseInput[];
  }): Promise<Proposal> {
    return db.transaction(async (tx) => {
      // BAL-546 — the per-request advisory lock, the transaction's FIRST LOCK (R6). `resubmit`
      // is the LIVE insert-based producer of open proposals (orchestrator D3) — the writer the
      // close/decline cascades' union re-read exists to defend against, so it must take this lock
      // like every other serialised writer.
      await acquireRequestLockViaRelationshipTx(tx, input.relationshipId);

      // COHERENCE (BAL-293): the caller supplies the full v2 header + children, so
      // assert they are submittable (integrity + Fixed pricing completeness) at the TOP
      // of the tx, BEFORE the flip-then-insert. Throw → tx rolls back: v1 keeps
      // `is_current`/`changes_requested`, no v2 row, no child writes.
      assertProposalSubmittable(
        toCoherenceSnapshot(
          {
            pricingMethod: input.pricingMethod,
            priceCents: input.priceCents,
            currency: input.currency ?? null,
            depositCents: input.depositCents ?? null,
            rateCents: input.rateCents ?? null,
            cadence: input.cadence ?? null,
          },
          input.milestones,
          input.installments
        )
      );

      const [current] = await tx
        .select()
        .from(proposals)
        .where(
          and(
            eq(proposals.relationshipId, input.relationshipId),
            eq(proposals.isCurrent, true),
            isNull(proposals.deletedAt)
          )
        )
        .for('update');

      if (current === undefined) {
        throw new Error(`No current proposal for relationship: ${input.relationshipId}`);
      }
      if (!isAllowedProposalTransition(current.status, 'resubmitted')) {
        throw new InvalidProposalTransitionError(current.status, 'resubmitted');
      }

      // Snapshot the Balo fee from the REQUEST's CURRENT value (NOT the prior
      // proposal) — a fee change since v1 applies to the new version. Read via the
      // locked row's projectRequestId.
      const baloFeeBps = await readRequestBaloFeeBpsTx(tx, current.projectRequestId);

      // FLIP FIRST — vacate the partial-unique slot before the insert.
      await tx
        .update(proposals)
        .set({ isCurrent: false, status: 'resubmitted' })
        .where(eq(proposals.id, current.id));

      // THEN insert the new current version.
      const [row] = await tx
        .insert(proposals)
        .values({
          relationshipId: current.relationshipId,
          projectRequestId: current.projectRequestId,
          expertProfileId: current.expertProfileId,
          status: 'submitted',
          version: current.version + 1,
          isCurrent: true,
          overview: input.overview,
          pricingMethod: input.pricingMethod,
          priceCents: input.priceCents,
          currency: input.currency,
          baloFeeBps,
          timeframeWeeks: input.timeframeWeeks,
          depositCents: input.depositCents,
          rateCents: input.rateCents,
          cadence: input.cadence,
        })
        .returning();
      if (row === undefined) {
        throw new Error('Failed to create resubmitted proposal');
      }

      // Write v2's children INSIDE this transaction so a current/submitted v2 can
      // never exist without its milestones, installments and clauses (atomic with the header).
      await insertMilestonesTx(tx, row.id, input.milestones);
      await insertInstallmentsTx(tx, row.id, input.installments);
      await insertClausesTx(tx, row.id, input.clauses);

      return row;
    });
  },
};
