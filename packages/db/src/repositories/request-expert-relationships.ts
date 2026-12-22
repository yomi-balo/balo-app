import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, notInArray } from 'drizzle-orm';
import { mapWithConcurrency } from '@balo/shared/async';
import { isLookupUuid } from '@balo/shared/lookup';
import { db } from '../client';
import {
  companies,
  expertProfiles,
  projectRequests,
  requestExpertRelationships,
  users,
  type RelationshipDeclineReason,
  type RequestExpertRelationship,
} from '../schema';
import { deriveRequestStatus } from './_shared/derive-request-status';
import type { DbExecutor } from './_shared/db-executor';
import { recordRelationshipTransition } from './_shared/relationship-audit';
import { relationshipIsLive } from './_shared/relationship-live';
import { acquireRequestLock, acquireRequestLockViaRelationshipTx } from './_shared/request-lock';
import { unionById } from './_shared/union-by-id';
import { conversationsRepository } from './conversations';
// ⚠ A DELIBERATE, BENIGN IMPORT CYCLE (`proposals.ts` imports `advanceRelationshipStatus`
// from here). Both directions import ONLY hoisted `function` declarations that are called
// from method bodies — never at module-evaluation time — so neither module reads a
// half-initialised binding from the other, in any evaluation order. It is the natural shape:
// a proposal advance moves the relationship spine, and `endTrackTx` below ends the track's
// open proposals. The alternative (hoisting `PROPOSAL_STATUS_TRANSITIONS`, its guard, its
// error class and `advanceProposalStatus` into `_shared/`) was considered and rejected as a
// larger, unrelated refactor of a file this ticket otherwise barely touches.
import { advanceProposalStatus, lockOpenProposalsForRelationshipTx } from './proposals';
import {
  narrowToPassableRelationshipStatus,
  type DeclinableRelationshipStatus,
  type PassableRelationshipStatus,
} from '@balo/shared/project-requests';

export type RelationshipStatus = RequestExpertRelationship['status'];

// ── Type-agreement pin (BAL-540 fix round) ────────────────────────────────
//
// ⚠ `@balo/shared/project-requests` RESTATES the four declinable stages (it must — a client
// island cannot value-import `@balo/db`; see that module's docblock). This assignment makes a
// drift a TYPE ERROR: if a stage named there ever stops being a real
// `request_expert_relationship_status`, `DeclinableRelationshipStatusAgreement` resolves to
// `never` and `true` is not assignable to it. The complementary VALUE-level proof — that the
// tuple is EXACTLY the set of sources carrying a `'declined'` edge in
// `RELATIONSHIP_STATUS_TRANSITIONS` below — is
// `invariants/declinable-statuses-match-the-transitions.test.ts`.
type DeclinableIsARelationshipStatus<A, B> = [A] extends [B] ? true : never;

export type DeclinableRelationshipStatusAgreement = DeclinableIsARelationshipStatus<
  DeclinableRelationshipStatus,
  RelationshipStatus
>;

export const declinableRelationshipStatusAgreement: DeclinableRelationshipStatusAgreement = true;

/**
 * Allowed per-expert relationship transitions. Linear advance with a terminal
 * `declined` branch reachable from every non-terminal state. `accepted` and
 * `declined` are terminal.
 */
export const RELATIONSHIP_STATUS_TRANSITIONS: Record<
  RelationshipStatus,
  readonly RelationshipStatus[]
> = {
  // BAL-315: an ADMIN may request a proposal directly from an `invited` expert
  // (full bypass — no client EOI required), so `proposal_requested` is reachable
  // from `invited`. The client path still requires `eoi_submitted` (enforced by
  // its `expectedFrom` guard, not this map).
  invited: ['eoi_submitted', 'proposal_requested', 'declined'],
  eoi_submitted: ['proposal_requested', 'declined'],
  proposal_requested: ['proposal_submitted', 'declined'],
  proposal_submitted: ['accepted', 'declined'],
  accepted: [],
  declined: [],
};

export function isAllowedRelationshipTransition(
  from: RelationshipStatus,
  to: RelationshipStatus
): boolean {
  return RELATIONSHIP_STATUS_TRANSITIONS[from].includes(to);
}

export class InvalidRelationshipTransitionError extends Error {
  constructor(
    public readonly from: RelationshipStatus,
    public readonly to: RelationshipStatus
  ) {
    super(`Invalid request_expert_relationship status transition: ${from} → ${to}`);
    this.name = 'InvalidRelationshipTransitionError';
  }
}

/**
 * Shared transition implementation. Locks the live relationship row FOR UPDATE,
 * validates against `RELATIONSHIP_STATUS_TRANSITIONS`, sets `declinedAt` when
 * advancing to `declined`, `proposalRequestedAt` when advancing to
 * `proposal_requested` and `openedAt` on the first non-decline move off `invited`,
 * persists the relationship, THEN re-derives and (if it
 * changed) writes the parent `project_requests.status` — the centrally-derived
 * max-progress rollup over the request's live relationships (ADR-1025 /
 * BAL-295). Request + relationship therefore advance ATOMICALLY through a single
 * source of truth (`deriveRequestStatus`), so cross-table callers no longer
 * double-write the request status ad hoc. Exported so cross-table writers (EOI /
 * proposal submit, proposal accept) can advance the relationship inside their own
 * transaction atomically with their content insert.
 *
 * ⚠ BAL-546 — THE OUTER SERIALIZATION. Every caller of this function reaches it from a
 * transaction that ALREADY holds the per-request advisory lock (`_shared/request-lock.ts`) as
 * the transaction's FIRST LOCK — not literally its first statement (fix round R6) — so the
 * row-lock orders below are all observed under one per-request gate no other serialised writer
 * can be inside at the same time.
 *
 * LOCK ORDER (BAL-295) — relationship row FIRST, then request row LAST. The
 * request (the shared aggregate every relationship rolls up into) is acquired as
 * the FINAL lock in every path that touches it, which keeps this consistent with
 * the documented order in `proposalsRepository.accept` (proposal → relationship →
 * request) and `promoteToSubmit` (relationship → request → proposal header):
 *  - `submit-eoi` / `request-proposal` paths: relationship → request.
 *  - `promoteToSubmit`: relationship → request (here) → proposal header.
 *  - `accept`: proposal → relationship → request (here).
 *
 * ⚠ A FOURTH ORDER EXISTS, AND THIS BLOCK USED TO IMPLY THE THREE ABOVE WERE EXHAUSTIVE — THEY
 * ARE NOT. `projectEngagementsRepository.materializeFromKickoff` is **request row FIRST**, then
 * the losing relationships via `markNotSelectedByAward` as an unordered bulk `UPDATE` — the exact
 * INVERSE of this function's rule. It predates BAL-540, is named nowhere else, and forms a live
 * AB/BA against every caller routed through here (`submit`, `promoteToSubmit`, `accept`,
 * `declineTrack`, `close`, `expressionsOfInterestRepository.submit`) — e.g. an award being
 * approved while a different invited expert on the same request submits an EOI. It is now
 * serialised by the per-request advisory lock like everything else in this file.
 *
 * Two concurrent advances on DIFFERENT relationships of the same request cannot
 * deadlock (disjoint relationship rows; one waits on the request lock the other
 * holds while holding nothing the other needs). The `FOR UPDATE` on the request
 * also serialises derivation: the later transaction re-reads the committed sibling
 * statuses and re-derives the true max, so concurrent advances can't lost-update
 * the rollup.
 *
 * The request write goes DIRECT (not via `isAllowedTransition` /
 * `projectRequestsRepository.transitionStatus`): the rollup is authoritative and
 * may legitimately differ from the single-step admin transition map. If the
 * request row is missing/soft-deleted the request update is SKIPPED (defensive —
 * a live relationship normally implies a live request); the relationship advance
 * still stands.
 *
 * ⚠ IT ALSO WRITES THE ATTRIBUTION AND THE AUDIT ROW (BAL-540 / ADR-1030, orchestrator D3).
 * `actorUserId` is REQUIRED on every arm, and a `→ declined` advance additionally stamps
 * `declined_by_user_id` + `decline_reason` IN THE SAME `.set()` as `declined_at`. One
 * `request_expert_relationship.*` audit row is appended LAST, inside this transaction, and its
 * id comes back in the result: it is the colon-free, per-WRITE `correlationId` BAL-540's
 * `project.track_declined` fan-out keys its BullMQ job on. The `AdvanceRelationshipInput` union
 * makes `reason` a compile-time requirement of the `declined` arm and impossible elsewhere.
 *
 * ⚠ THE RETURN IS A TRIPLE, NOT THE ROW (widened by BAL-540). `previousStatus` is read under
 * the same `FOR UPDATE` lock as the write, so it is provably the value the transition moved
 * from — callers that need "what stage did this track end at" (the decline notification's copy
 * selector) must not re-read it afterwards.
 *
 * `tx` is the active transaction (a Drizzle transaction client). Throws
 * `InvalidRelationshipTransitionError` for illegal moves / `expectedFrom`
 * mismatch and `Error` for a missing/soft-deleted relationship.
 */
/**
 * BAL-540 / ADR-1030 (orchestrator D3) — `advanceRelationshipStatus`'s input, DISCRIMINATED
 * ON `to` so `reason` is REQUIRED exactly when the destination is `declined` and
 * IMPOSSIBLE otherwise.
 *
 * ⚠ THE DISCRIMINATION IS THE POINT, not decoration. `declined_by_user_id` /
 * `decline_reason` are attribution columns, and the house rule
 * (`_shared/meeting-audit.ts`, `schema/meeting-presence.ts`) is that an attribution column
 * with no writer is a worse lie than its absence. A single optional `reason?` would let a
 * caller silently write a NULL reason onto a real decline; this shape makes that a compile
 * error. It also stops a non-decline caller from passing a reason that would be dropped.
 *
 * ⚠ `actorUserId` IS REQUIRED ON EVERY ARM. There is no system-actor exemption on this
 * path — every relationship transition has a human behind it (the expert, the client, Balo
 * staff, or whoever closed the request).
 */
export type AdvanceRelationshipInput =
  | {
      id: string;
      to: Exclude<RelationshipStatus, 'declined'>;
      expectedFrom?: RelationshipStatus;
      actorUserId: string;
    }
  | {
      id: string;
      to: 'declined';
      expectedFrom?: RelationshipStatus;
      actorUserId: string;
      reason: RelationshipDeclineReason;
    };

/** What one advance produced. Widened by BAL-540 from the bare row. */
export interface AdvanceRelationshipResult {
  relationship: RequestExpertRelationship;
  /** The status the row held BEFORE the write — read under the same `FOR UPDATE` lock. */
  previousStatus: RelationshipStatus;
  /**
   * The `request_expert_relationship.*` audit row's id. UNIQUE PER SUCCESSFUL TRANSITION
   * (`audit_events` is append-only) and colon-free, so BAL-540's `project.track_declined`
   * fan-out can use it as the notification `correlationId` — per WRITE, never per STATE.
   */
  auditId: string;
}

export async function advanceRelationshipStatus(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: AdvanceRelationshipInput
): Promise<AdvanceRelationshipResult> {
  const [current] = await tx
    .select()
    .from(requestExpertRelationships)
    .where(and(eq(requestExpertRelationships.id, input.id), relationshipIsLive()))
    .for('update');

  if (current === undefined) {
    throw new Error(`Request expert relationship not found: ${input.id}`);
  }

  if (input.expectedFrom !== undefined && current.status !== input.expectedFrom) {
    throw new InvalidRelationshipTransitionError(current.status, input.to);
  }

  if (!isAllowedRelationshipTransition(current.status, input.to)) {
    throw new InvalidRelationshipTransitionError(current.status, input.to);
  }

  const previousStatus = current.status;

  const [updated] = await tx
    .update(requestExpertRelationships)
    .set({
      status: input.to,
      // ⚠ ALL THREE DECLINE COLUMNS IN ONE STATEMENT (BAL-540 / D3). WHEN, WHO and WHY move
      // together or not at all — a second UPDATE could be interleaved by a future edit and
      // leave a declined row with no attribution.
      ...(input.to === 'declined'
        ? {
            declinedAt: new Date(),
            declinedByUserId: input.actorUserId,
            declineReason: input.reason,
          }
        : {}),
      ...(input.to === 'proposal_requested' ? { proposalRequestedAt: new Date() } : {}),
      // The track OPENS on its first engaged move off `invited` — the client-visibility fact.
      // A decline from `invited` leaves it NULL: that track never opened.
      ...(previousStatus === 'invited' && input.to !== 'declined' ? { openedAt: new Date() } : {}),
    })
    .where(eq(requestExpertRelationships.id, input.id))
    .returning();

  if (updated === undefined) {
    throw new Error(`Failed to update request expert relationship: ${input.id}`);
  }

  // ── Request-level rollup (ADR-1025 / BAL-295) ────────────────────────────
  // Lock the parent request row LAST (see LOCK ORDER above), then re-read ALL
  // live relationship statuses AFTER the lock — the just-updated row already
  // reflects `input.to`, so the rollup sees a consistent committed-or-pending set.
  const [request] = await tx
    .select({ status: projectRequests.status })
    .from(projectRequests)
    .where(and(eq(projectRequests.id, updated.projectRequestId), isNull(projectRequests.deletedAt)))
    .for('update');

  // Defensive: a missing/soft-deleted request → skip the rollup (the relationship
  // advance still stands). A live relationship normally implies a live request.
  if (request !== undefined) {
    const liveStatuses = await tx
      .select({ status: requestExpertRelationships.status })
      .from(requestExpertRelationships)
      .where(
        and(
          eq(requestExpertRelationships.projectRequestId, updated.projectRequestId),
          relationshipIsLive()
        )
      );

    const derived = deriveRequestStatus(
      liveStatuses.map((r) => r.status),
      request.status
    );

    if (derived !== request.status) {
      // DIRECT write (mirrors `transitionStatus`: set only `status`; `updatedAt` is
      // auto-managed). NOT routed through `isAllowedTransition` — the rollup is the
      // authoritative source of truth and may differ from the single-step admin map.
      await tx
        .update(projectRequests)
        .set({ status: derived })
        .where(eq(projectRequests.id, updated.projectRequestId));
    }
  }

  // ── Audit (BAL-540 / ADR-1030, D3) ───────────────────────────────────────
  // LAST, after every write this transition performs. An audit row left behind by a
  // rolled-back transition would attest to a status change that never happened —
  // `meetingsRepository.cancel`'s rule, verbatim.
  const auditId = await recordRelationshipTransition(tx, {
    actorUserId: input.actorUserId,
    relationshipId: updated.id,
    projectRequestId: updated.projectRequestId,
    from: previousStatus,
    to: input.to,
    ...(input.to === 'declined' ? { declineReason: input.reason } : {}),
  });

  return { relationship: updated, previousStatus, auditId };
}

/**
 * The shared body of `invite` and `inviteToPropose` (BAL-720): closed refusal under the request
 * lock, a `DO NOTHING` insert of an `invited` row and its eagerly provisioned conversation.
 * Returns `undefined` on a live duplicate.
 *
 * ⚠ THE CALLER MUST ALREADY HOLD THE PER-REQUEST ADVISORY LOCK (`acquireRequestLock`, taken first
 * in its own `db.transaction` body).
 */
async function insertInvitedTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: { projectRequestId: string; expertProfileId: string; invitedByUserId: string }
): Promise<RequestExpertRelationship | undefined> {
  // ⚠ BAL-540 — REFUSE A CLOSED REQUEST, UNDER THE REQUEST LOCK. Without this, an admin
  // invite racing a close leaves an `invited` track on a `closed` request that the
  // cascade's snapshot never saw and nothing ever declines. Taking the REQUEST lock and
  // then INSERTING introduces NO new deadlock pair: no relationship row is locked here,
  // so this path can never hold a relationship lock while waiting on the request lock
  // (the inversion `advanceRelationshipStatus`'s LOCK ORDER block guards against).
  // A missing / soft-deleted request is left to the FK and the existing behaviour.
  const [request] = await tx
    .select({ status: projectRequests.status })
    .from(projectRequests)
    .where(and(eq(projectRequests.id, input.projectRequestId), isNull(projectRequests.deletedAt)))
    .for('update');
  if (request?.status === 'closed') {
    throw new RequestClosedError(input.projectRequestId);
  }

  const [row] = await tx
    .insert(requestExpertRelationships)
    .values({
      projectRequestId: input.projectRequestId,
      expertProfileId: input.expertProfileId,
      invitedByUserId: input.invitedByUserId,
    })
    .onConflictDoNothing({
      target: [
        requestExpertRelationships.projectRequestId,
        requestExpertRelationships.expertProfileId,
      ],
      // The arbiter is the PARTIAL unique index, so its predicate must be given EXACTLY
      // (42P10): `deleted_at` alone. A handed-over row keeps its slot, so re-inviting that
      // expert to the same request is a no-op.
      where: isNull(requestExpertRelationships.deletedAt),
    })
    .returning();

  if (row !== undefined) {
    await conversationsRepository.ensureForContext(
      { contextType: 'relationship', contextId: row.id },
      tx
    );
  }
  return row;
}

/**
 * BAL-431 / ADR-1048 §5 (Ruling 2) — AWARD CLOSURE. Stamp `not_selected_at` on every LIVE,
 * not-already-closed relationship of a request EXCEPT the winner.
 *
 * ⚠ EXPORTED SO `materializeFromKickoff` RUNS IT INSIDE ITS OWN TRANSACTION. Closure and
 * lineage are ONE hook, both effects, so a rolled-back kickoff closes nobody. It is NOT
 * called from `proposalsRepository.accept` — that path creates no engagement, and a second
 * write site is exactly the "two mechanisms" Ruling 2 forbids. (The resulting kickoff-window
 * divergence from `deriveThreadStage` is accepted in OSD-5 and documented on the column.)
 *
 * ⚠ FILE PLANE ONLY IN THIS PR. Messages, meetings and the thread stage are NOT adopted onto
 * this predicate (standing constraint 3).
 *
 * IDEMPOTENT — `not_selected_at IS NULL` is in the WHERE, so a replayed kickoff is a no-op
 * and never re-stamps a LATER instant over an earlier one (historical-read is an inequality
 * against that instant, so re-stamping would silently WIDEN access).
 *
 * ALREADY-DECLINED ROWS ARE EXCLUDED, deliberately. `resolveRequestTrackFileAccess` takes the
 * EARLIEST of the three instants, so stamping a declined row would be harmless — but leaving
 * it unstamped keeps "earliest instant" honest at the source rather than relying on the
 * reducer to undo a write we chose to make.
 *
 * NO AUDIT EVENT. Closure is a derived consequence of `engagement.created`, which is already
 * audited in the same transaction, and Ruling 4's contract names four FILE actions, not five.
 * Returns the stamped ids so the caller can `log.info` the count.
 */
export async function markNotSelectedByAward(
  tx: DbExecutor,
  input: { projectRequestId: string; winningRelationshipId: string; at: Date }
): Promise<string[]> {
  const stamped = await tx
    .update(requestExpertRelationships)
    // ⚠ A MAPPED `.set()`, NOT A RAW `sql` TEMPLATE. A `Date` inside a raw `sql` template
    // throws at bind time; typecheck stays green and only an integration test catches it
    // (memory `reference_date_in_raw_sql_template_throws`).
    .set({ notSelectedAt: input.at, updatedAt: input.at })
    .where(
      and(
        eq(requestExpertRelationships.projectRequestId, input.projectRequestId),
        ne(requestExpertRelationships.id, input.winningRelationshipId),
        relationshipIsLive(),
        isNull(requestExpertRelationships.notSelectedAt),
        isNull(requestExpertRelationships.declinedAt),
        ne(requestExpertRelationships.status, 'declined')
      )
    )
    .returning({ id: requestExpertRelationships.id });

  return stamped.map((row) => row.id);
}

/** The minimal projection the close cascade locks relationships with (BAL-546). */
export interface LiveRelationshipRef {
  id: string;
  status: RelationshipStatus;
  expertProfileId: string;
}

/**
 * BAL-546 — every LIVE relationship of ONE REQUEST, LOCKED `FOR UPDATE`, ordered by `id` (the
 * same lock-order reason as `lockOpenProposalsForRequestTx` — two concurrent cascades on the
 * same request must take these row locks in the SAME order or they deadlock). Extracted from
 * `projectRequestsRepository.close`'s step 2 body so the union re-read can call the IDENTICAL
 * statement a second time without duplicating it (Sonar duplication gate). `close()` calls this
 * once for its pre-lock snapshot and once for the post-lock re-read.
 */
export async function lockLiveRelationshipsForRequestTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  projectRequestId: string
): Promise<LiveRelationshipRef[]> {
  return tx
    .select({
      id: requestExpertRelationships.id,
      status: requestExpertRelationships.status,
      expertProfileId: requestExpertRelationships.expertProfileId,
    })
    .from(requestExpertRelationships)
    .where(
      and(eq(requestExpertRelationships.projectRequestId, projectRequestId), relationshipIsLive())
    )
    .orderBy(asc(requestExpertRelationships.id))
    .for('update');
}

/** BAL-540 — what one deliberate track decline produced. */
export interface DeclineTrackResult {
  relationship: RequestExpertRelationship;
  /** The stage the track ended at — picks the decline notice's copy. Read under the lock. */
  previousStatus: RelationshipStatus;
  /** The `request_expert_relationship.declined` audit row id: the fan-out's correlationId. */
  declineAuditId: string;
  /** The proposals this decline ended. Empty when the track had none open. */
  declinedProposalIds: string[];
  hadOpenProposal: boolean;
}

/** BAL-604 — what one expert pass produced. */
export interface PassTrackResult {
  relationship: RequestExpertRelationship;
  /** The stage the expert passed from — read under the lock, so provably the value moved from. */
  previousStatus: PassableRelationshipStatus;
  /** The `request_expert_relationship.declined` audit row id: the fan-out's correlationId. */
  auditId: string;
  /** The open proposals (in practice a `draft`) this pass moved to `withdrawn`. */
  withdrawnProposalIds: string[];
}

/**
 * What {@link endTrackTx} ends a track with. A DISCRIMINATED UNION so the reason and the
 * proposal outcome cannot be mispaired: an expert's own pass (`expert_declined`) withdraws an open
 * proposal nobody judged, while the client-side reasons decline it.
 */
type EndTrackInput = {
  relationshipId: string;
  actorUserId: string;
  expectedFrom?: RelationshipStatus;
} & (
  | {
      reason: Extract<RelationshipDeclineReason, 'client_declined' | 'balo_declined'>;
      proposalOutcome: 'declined';
    }
  | { reason: Extract<RelationshipDeclineReason, 'expert_declined'>; proposalOutcome: 'withdrawn' }
);

/**
 * The ONE transaction body behind both deliberate single-track endings:
 * {@link requestExpertRelationshipsRepository.declineTrack} (the client side says no) and
 * {@link requestExpertRelationshipsRepository.passTrack} (the delivering expert passes). The two
 * differ only in the decline reason, the optional stage guard and what an open proposal becomes.
 *
 * ⚠ IT TAKES NO ADVISORY LOCK, DELIBERATELY. Each public caller takes
 * `acquireRequestLockViaRelationshipTx` as the literal first statement of its own
 * `db.transaction` body — the source position `invariants/request-domain-writers-take-the-lock-
 * first.test.ts` scans — so this must only ever run inside a transaction that already holds it.
 *
 * ⚠ LOCK ORDER — PROPOSAL → RELATIONSHIP → REQUEST, the order `proposalsRepository.accept`
 * documents and every writer that touches both must preserve. That is why the proposals are
 * LOCKED (step 1) before `advanceRelationshipStatus` runs (step 2) even though they are not
 * WRITTEN until step 3: taking the proposal locks after the relationship lock would invert
 * the order against `accept`.
 *
 * Throws `InvalidRelationshipTransitionError` from a terminal track, or when `expectedFrom` no
 * longer matches; the caller's transaction then rolls back whole.
 */
async function endTrackTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: EndTrackInput
): Promise<{ advanced: AdvanceRelationshipResult; endedProposalIds: string[] }> {
  // 1. Proposal rows FIRST (lock order — see above).
  const snapshot = await lockOpenProposalsForRelationshipTx(tx, input.relationshipId);

  // 2. Relationship, then request (the request lock is taken inside).
  const advanced = await advanceRelationshipStatus(tx, {
    id: input.relationshipId,
    to: 'declined',
    expectedFrom: input.expectedFrom,
    actorUserId: input.actorUserId,
    reason: input.reason,
  });

  // 2b. UNION RE-READ (BAL-546) — the relationship AND request locks are now held, so re-read
  //     the track's open proposals and act on the union. Only the PROPOSAL set can have grown:
  //     this is keyed on ONE relationship, which step 2 already holds `FOR UPDATE`, so no second
  //     relationship can appear.
  //
  //     ⚠ NOT LOCK-ORDER-NEUTRAL, same as `close()`'s re-read: a proposal found only by this
  //     re-read takes its `FOR UPDATE` (here, and again inside `advanceProposalStatus`) AFTER the
  //     relationship and request locks — inverting `accept`'s documented proposal → relationship
  //     → request order. Safe ONLY because the caller's advisory lock serialises every writer on
  //     this request.
  const reRead = await lockOpenProposalsForRelationshipTx(tx, input.relationshipId);
  const openProposals = unionById(snapshot, reRead);

  // 3. End each open proposal. Already locked in step 1/2b, so `advanceProposalStatus`'s own
  //    `FOR UPDATE` re-take is free and its transition guard still runs.
  //    Concurrency 1: order is load-bearing (one transaction connection, row locks taken in order).
  const endedProposalIds = await mapWithConcurrency(openProposals, 1, async (proposal) => {
    await advanceProposalStatus(tx, { id: proposal.id, to: input.proposalOutcome });
    return proposal.id;
  });

  return { advanced, endedProposalIds };
}

/**
 * BAL-540 — the target request is CLOSED, so no new track may be opened on it. Thrown by
 * {@link requestExpertRelationshipsRepository.invite} from inside its transaction, so nothing
 * is inserted and no conversation is provisioned.
 *
 * ⚠ THIS IS THE AUTHORITATIVE GUARD, not the UI's, and it FAILS CLOSED. `invite-experts.ts`'s
 * `INVITE_WINDOW_STATUSES` pre-check on the already-loaded request excludes `closed` and gives
 * the stale-UI copy without a round trip; a close committing between that check and the insert
 * still lands here.
 *
 * ⚠ NO CONSUMER BRANCHES ON THIS TYPE YET, and the docblock used to claim one did.
 * `invite-experts.ts` does not import it — a race therefore surfaces as that action's generic
 * failure copy rather than a specific "This request has been closed". That is a COPY gap, not
 * a correctness gap (the invite is refused either way); wiring the `catch` arm is a follow-up.
 * Named rather than a bare `Error` so that follow-up can branch on a TYPE instead of
 * string-matching, and so `repositories/index.ts` can re-export it for that purpose.
 */
export class RequestClosedError extends Error {
  constructor(public readonly projectRequestId: string) {
    super(`Project request ${projectRequestId} is closed: no expert may be invited to it.`);
    this.name = 'RequestClosedError';
  }
}

/**
 * One live `invited` / `eoi_submitted` relationship on an open request, with the invited
 * expert's own user. Carries no budget or price column.
 */
export interface InvitationReminderCandidateRow {
  relationshipId: string;
  projectRequestId: string;
  companyId: string;
  companyName: string;
  title: string;
  expertUserId: string;
  requestStatus: string;
  relationshipStatus: string;
  onDirectLeg: boolean;
  availabilitySharedAt: Date | null;
  invitedAt: Date;
}

export const requestExpertRelationshipsRepository = {
  /**
   * Candidates for the invitation reminder sequence: every live relationship in `invited` or
   * `eoi_submitted` on a live request that is not `closed`, `accepted` or `kickoff_approved`,
   * whose expert profile resolves to a live, active user (the company is joined on id only: companies has no soft delete). `onDirectLeg` is
   * true when the request was sent directly to this very expert. The SQL only narrows the
   * rows; whether the expert still owes an answer is decided by the shared rule, not here.
   * Ordered by `invited_at`, then id. `relationshipId` narrows to one row; `relationshipIds`
   * narrows to those rows (empty, or no uuid-shaped id, makes no query); `invitedSince` drops
   * rows invited before it.
   */
  async listInvitationReminderCandidates(
    input: {
      relationshipId?: string;
      relationshipIds?: readonly string[];
      invitedSince?: Date;
    } = {}
  ): Promise<InvitationReminderCandidateRow[]> {
    const relationshipIds = input.relationshipIds?.filter(isLookupUuid);
    if (relationshipIds?.length === 0) {
      return [];
    }
    const rows = await db
      .select({
        relationshipId: requestExpertRelationships.id,
        projectRequestId: projectRequests.id,
        companyId: projectRequests.companyId,
        companyName: companies.name,
        title: projectRequests.title,
        expertUserId: users.id,
        requestStatus: projectRequests.status,
        relationshipStatus: requestExpertRelationships.status,
        sendTo: projectRequests.sendTo,
        requestExpertProfileId: projectRequests.expertProfileId,
        expertProfileId: requestExpertRelationships.expertProfileId,
        availabilitySharedAt: requestExpertRelationships.availabilitySharedAt,
        invitedAt: requestExpertRelationships.invitedAt,
      })
      .from(requestExpertRelationships)
      .innerJoin(
        projectRequests,
        and(
          eq(projectRequests.id, requestExpertRelationships.projectRequestId),
          isNull(projectRequests.deletedAt),
          notInArray(projectRequests.status, ['closed', 'accepted', 'kickoff_approved'])
        )
      )
      .innerJoin(companies, eq(companies.id, projectRequests.companyId))
      .innerJoin(expertProfiles, eq(expertProfiles.id, requestExpertRelationships.expertProfileId))
      .innerJoin(
        users,
        and(
          eq(users.id, expertProfiles.userId),
          isNull(users.deletedAt),
          eq(users.status, 'active')
        )
      )
      .where(
        and(
          inArray(requestExpertRelationships.status, ['invited', 'eoi_submitted']),
          relationshipIsLive(),
          input.relationshipId === undefined
            ? undefined
            : eq(requestExpertRelationships.id, input.relationshipId),
          relationshipIds === undefined
            ? undefined
            : inArray(requestExpertRelationships.id, relationshipIds),
          input.invitedSince === undefined
            ? undefined
            : gte(requestExpertRelationships.invitedAt, input.invitedSince)
        )
      )
      .orderBy(asc(requestExpertRelationships.invitedAt), asc(requestExpertRelationships.id));

    return rows.map(({ sendTo, requestExpertProfileId, expertProfileId, ...row }) => ({
      ...row,
      onDirectLeg: sendTo === 'direct' && requestExpertProfileId === expertProfileId,
    }));
  },

  /**
   * Admin invites an expert → creates an `invited` relationship row.
   *
   * Returns `undefined` when a LIVE relationship for this (request, expert)
   * already exists: the partial unique index
   * (`request_expert_relationship_unique_idx WHERE deleted_at IS NULL`) is the
   * `ON CONFLICT` arbiter, so a live duplicate is a clean DO-NOTHING no-op (the
   * caller treats it as an idempotent skip) rather than a thrown 23505 — which
   * means a genuine failure (FK / connection) still throws and is never masked.
   * A previously REMOVED (soft-deleted) expert is outside the partial index, so
   * re-inviting them inserts a fresh `invited` row.
   *
   * ⚠ THE CONVERSATION IS PROVISIONED EAGERLY, IN THIS TRANSACTION (BAL-424). Lazy creation
   * would leave the Ably token action with nothing to grant a channel on until the first
   * message existed, so the FIRST message of every thread would be invisible to the
   * counterparty until their 15-minute token refreshed. One row per relationship, written
   * once, closes that. Nothing is provisioned on the conflict (no-op) branch — that
   * relationship already has its thread.
   *
   * ⚠ SOFT-DELETING A RELATIONSHIP DOES NOT TOUCH ITS CONVERSATION, DELIBERATELY.
   * `softDelete` means "removed from the request's invite list"; the history stays, and the
   * read path already gates on `isThreadOpenStatus`. Re-inviting the same expert inserts a
   * FRESH relationship row (the partial unique permits it), which gets a FRESH conversation
   * — the old thread is not resurrected. That matches the pre-BAL-424 behaviour, where
   * messages keyed to the dead relationship id.
   */
  async invite(input: {
    projectRequestId: string;
    expertProfileId: string;
    invitedByUserId: string;
  }): Promise<RequestExpertRelationship | undefined> {
    return db.transaction(async (tx) => {
      // BAL-546 — the per-request advisory lock, the transaction's FIRST LOCK (R6). `invite` is
      // the racer named in `close()`'s own KNOWN RESIDUAL block: this lock is what makes that
      // residual unreachable rather than merely narrowed. It stays in THIS body (not in
      // `insertInvitedTx`) because `invariants/request-domain-writers-take-the-lock-first.test.ts`
      // scans each `db.transaction(` body for it.
      await acquireRequestLock(tx, input.projectRequestId);
      return insertInvitedTx(tx, input);
    });
  },

  /**
   * BAL-720 — invite an expert STRAIGHT TO A PROPOSAL, for a client company nobody has joined
   * (ADR-1063). One transaction: the same `invited` insert as {@link requestExpertRelationshipsRepository.invite},
   * then `advanceRelationshipStatus(invited → proposal_requested)` on that row. The advance (never
   * an insert straight at `proposal_requested`) is what stamps `openedAt` and
   * `proposalRequestedAt`, re-derives the request rollup and writes the audit row attributed to
   * the inviter, so this path cannot drift from the ordinary "Request proposal" one.
   *
   * Returns `undefined` (and writes nothing) when a LIVE relationship for this (request, expert)
   * already exists, exactly as `invite` does. Throws `RequestClosedError` on a closed request.
   *
   * ⚠ LOCK ORDER — A FIFTH ORDER, beside the four on `advanceRelationshipStatus`. This path locks
   * the REQUEST row (the closed-request check) BEFORE the relationship row (the advance), the
   * inverse of that function's rule. It cannot deadlock: the relationship row was inserted in
   * this same transaction, so it is uncommitted and invisible to every other transaction, and
   * the per-request advisory lock taken first already serialises every other writer on this
   * request.
   */
  async inviteToPropose(input: {
    projectRequestId: string;
    expertProfileId: string;
    invitedByUserId: string;
  }): Promise<RequestExpertRelationship | undefined> {
    return db.transaction(async (tx) => {
      await acquireRequestLock(tx, input.projectRequestId);
      const row = await insertInvitedTx(tx, input);
      if (row === undefined) return undefined;

      const result = await advanceRelationshipStatus(tx, {
        id: row.id,
        to: 'proposal_requested',
        expectedFrom: 'invited',
        actorUserId: input.invitedByUserId,
      });
      return result.relationship;
    });
  },

  /**
   * Soft-delete a live relationship (admin "remove invited expert"). Sets
   * `deletedAt` (and touches `updatedAt`, mirroring `usersRepository.softDelete`
   * / `calendarRepository.softDeleteConnection`). Filters live rows (`relationshipIsLive`) so
   * it is idempotent — re-removing an already-removed row, or a handed-over one, is a no-op
   * that returns `undefined`. The removed relationship then disappears from `listByRequest`
   * and `findByIdWithRelations` (both filter `deletedAt IS NULL`).
   */
  async softDelete(id: string): Promise<RequestExpertRelationship | undefined> {
    const [updated] = await db
      .update(requestExpertRelationships)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(requestExpertRelationships.id, id), relationshipIsLive()))
      .returning();
    return updated;
  },

  /** Live relationship by id: not soft-deleted and not handed over (`relationshipIsLive`). */
  async findById(id: string): Promise<RequestExpertRelationship | undefined> {
    return db.query.requestExpertRelationships.findFirst({
      where: and(eq(requestExpertRelationships.id, id), relationshipIsLive()),
    });
  },

  /**
   * BAL-702 — a RETAINED relationship by id: live, or handed over to a teammate. Soft-deleted
   * rows are still excluded. `handedOverAt` tells the two apart.
   *
   * ⚠ A HISTORY READ, NEVER A GATE FOR AN ACT. A handed-over track takes no call, hosts nothing
   * and accepts no message; anything that books, hosts, sends or shares reads `findById`. This
   * read serves what must keep resolving after a handover: the owner lookup behind past
   * `request_interaction` recaps and meeting files (`resolveMeetingContextOwner`) and the
   * client's read-only view of the old thread.
   */
  async findRetainedById(id: string): Promise<RequestExpertRelationship | undefined> {
    return db.query.requestExpertRelationships.findFirst({
      where: and(
        eq(requestExpertRelationships.id, id),
        isNull(requestExpertRelationships.deletedAt)
      ),
    });
  },

  /**
   * BAL-702 — every handed-over track of a request (not soft-deleted), earliest handover first.
   * These are the closed, read-only threads with experts who left the agency; the live tracks
   * come from `listByRequest`, which never returns one of these.
   */
  async listHandedOverByRequest(projectRequestId: string): Promise<RequestExpertRelationship[]> {
    return db
      .select()
      .from(requestExpertRelationships)
      .where(
        and(
          eq(requestExpertRelationships.projectRequestId, projectRequestId),
          isNull(requestExpertRelationships.deletedAt),
          isNotNull(requestExpertRelationships.handedOverAt)
        )
      )
      .orderBy(asc(requestExpertRelationships.handedOverAt), asc(requestExpertRelationships.id));
  },

  /** All live relationships for a request (`relationshipIsLive`), newest-invited first. */
  async listByRequest(projectRequestId: string): Promise<RequestExpertRelationship[]> {
    return db
      .select()
      .from(requestExpertRelationships)
      .where(
        and(eq(requestExpertRelationships.projectRequestId, projectRequestId), relationshipIsLive())
      )
      .orderBy(desc(requestExpertRelationships.invitedAt));
  },

  /**
   * BAL-283 (Ruling 3) — stamp "the expert shared availability on this thread, NOW", and
   * report what the column said BEFORE. Returns `undefined` when there is no live row
   * (missing, or soft-deleted = the expert was removed from the invite list).
   *
   * BOTH HALVES OF THE RETURN MATTER. `previousSharedAt` is the ONLY input to the flat 24h
   * re-notify window the notification rule applies (the engine has no cooldown primitive and
   * no last-sent store, so the state has to come from here), and it is what `is_reshare` is
   * derived from. `null` ⇒ this was the first share.
   *
   * ⚠ ONE TRANSACTION WITH `FOR UPDATE`, NOT TWO STATEMENTS. Two tabs clicking "Share again"
   * a second apart must not BOTH read `previousSharedAt: null` and both be judged a first
   * share — that is precisely the double-email the throttle exists to prevent. Drizzle cannot
   * express `UPDATE … RETURNING old.col`, so the lock is what makes the read-then-write
   * atomic. `.for('update')` mirrors `projectRequestsRepository.transitionStatus`.
   *
   * ⚠ THIS IS A PURE STAMP: no status transition, no rollup, no notification. Sharing
   * availability is not a lifecycle event — the relationship stays exactly where it was, and
   * the client picking a slot later runs the ordinary `request_interaction` booking path.
   * Publishing the domain event is the caller's (feature code publishes; the engine delivers).
   */
  async stampAvailabilityShared(
    id: string
  ): Promise<{ previousSharedAt: Date | null; sharedAt: Date } | undefined> {
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select({ availabilitySharedAt: requestExpertRelationships.availabilitySharedAt })
        .from(requestExpertRelationships)
        .where(and(eq(requestExpertRelationships.id, id), relationshipIsLive()))
        .for('update');

      if (current === undefined) {
        return undefined;
      }

      const now = new Date();
      const [updated] = await tx
        .update(requestExpertRelationships)
        .set({ availabilitySharedAt: now, updatedAt: now })
        .where(eq(requestExpertRelationships.id, id))
        .returning({ availabilitySharedAt: requestExpertRelationships.availabilitySharedAt });

      // Read the PERSISTED instant back rather than trusting `now`: the caller puts this
      // value in a notification payload and in the `correlationId` that keys BullMQ's dedup,
      // so it must be the value a later read of this row will agree with.
      const sharedAt = updated?.availabilitySharedAt;
      if (sharedAt === undefined || sharedAt === null) {
        throw new Error(`Failed to stamp availability_shared_at on relationship: ${id}`);
      }

      return { previousSharedAt: current.availabilitySharedAt, sharedAt };
    });
  },

  /**
   * Advance a single relationship's per-expert status with validation against
   * `RELATIONSHIP_STATUS_TRANSITIONS`. Sets `declinedAt` / `declinedByUserId` /
   * `declineReason` when `to='declined'` and `proposalRequestedAt` when
   * `to='proposal_requested'`, and appends the `request_expert_relationship.*` audit row —
   * all in ONE transaction. Optional `expectedFrom` optimistic guard. Throws
   * `InvalidRelationshipTransitionError`.
   *
   * ⚠ FOR A DELIBERATE DECLINE, PREFER {@link declineTrack} — it ALSO ends the track's open
   * proposals. This wrapper flips only the relationship, which is correct for the four
   * forward transitions and would leave a `submitted` proposal dangling on a declined track.
   *
   * ⚠ BAL-546 (orchestrator D13) — this method is relationship-lock → request-lock
   * (`advanceRelationshipStatus`'s own order), so it is a multi-table request-domain writer by
   * the exact same test as every other writer in the serialised set, and it forms the identical
   * AB/BA against `materializeFromKickoff` (request → relationships). It has zero production
   * callers today (only `*.integration.test.ts` reach it) — the same status `submit()` has — and
   * is kept in the serialised set for the same reason: so the "every multi-table request-domain
   * writer takes this lock" docblocks are true without an exception a reader has to memorise.
   */
  async transitionStatus(input: AdvanceRelationshipInput): Promise<AdvanceRelationshipResult> {
    return db.transaction(async (tx) => {
      await acquireRequestLockViaRelationshipTx(tx, input.id);
      return advanceRelationshipStatus(tx, input);
    });
  },

  /**
   * BAL-540 — DECLINE ONE TRACK: the client says no to this expert, or Balo says it on their
   * behalf. ONE transaction: the track's open proposals are locked, the relationship is
   * advanced to `declined` (which stamps WHO/WHY/WHEN, re-derives the parent request status
   * and appends the audit row), then each locked proposal is flipped to `declined`.
   *
   * ⚠ BAL-546 — THE ADVISORY LOCK MAKES THE OLD DEADLOCK CYCLE UNREACHABLE. This transaction
   * takes the per-request advisory lock (`acquireRequestLockViaRelationshipTx`) as the
   * transaction's FIRST LOCK — not literally its first statement (fix round R6) — and every
   * other multi-table request-domain writer (the twelve named in
   * `_shared/request-lock.ts`) takes the identical lock first. So the paragraph that used to sit
   * here — "this path CAN still deadlock against `promoteToSubmit`" — is RETRACTED: that AB/BA
   * cycle can no longer form, because the two transactions can never interleave their row-lock
   * acquisition on this request at all. 40P01 on this path should now be unreachable; the Server
   * Actions' 40P01 mapping is kept as a cheap backstop over a strictly smaller residual
   * (orchestrator D6), not extended.
   *
   * ⚠ LOCK ORDER — PROPOSAL → RELATIONSHIP → REQUEST. The three steps (lock the open proposals,
   * advance the relationship, end the proposals) live in the module-private `endTrackTx`, shared
   * with {@link passTrack}; its docblock carries the lock-order argument.
   *
   * ⚠ THE RESIDUAL IS CLOSED — TWO CORRECTIONS TO WHAT USED TO BE SAID HERE. (a) Step 1's
   * proposal set is a SNAPSHOT taken before this transaction owns anything, so in principle a
   * proposal committed between the snapshot and this transaction's lock could survive un-declined
   * — that is now closed by `endTrackTx`'s union re-read (step 2b), safe ONLY because the
   * advisory lock serialises every writer on this request (see the re-read's own docblock for the
   * lock-order inversion this creates). (b) The insert-based producer this residual names was
   * never `proposalsRepository.submit()` — that method has zero production callers
   * (`proposals.ts`) — it is `resubmit()` (orchestrator D3), the composer's live "revise and
   * resend" path, and it now takes this same advisory lock too.
   *
   * ⚠ `withdrawn` vs `declined` — THE DISTINCTION IS DELIBERATE AND LOAD-BEARING.
   * `declined` here means the CLIENT SIDE judged this proposal and said no. The BAL-540 close
   * cascade uses `withdrawn` for the same rows, because there the request ended and nobody
   * judged anything. Both are terminal; only the reader-facing copy differs.
   *
   * ⚠ NO MEETING CANCELLATION (plan deviation V2). The ticket's decline bullet does not ask
   * for one and CLAUDE.md's ADR-1046 summary is explicit that the declined-track host denial
   * "answers at call time only: it voids no already-booked call and runs no cascade or sweep".
   * Residual, stated rather than hidden: a `scheduled` `request_interaction` call on a
   * declined track survives and becomes unhostable at join time. A CLOSE does cancel.
   *
   * ⚠ NO FILE-GRANT REVOCATION (orchestrator D9). `resolveRequestTrackFileAccess`
   * (`@balo/shared/authz`) already returns `{ kind: 'closed', closedAt }` = HISTORICAL READ
   * for a `declined` track, keyed off the `status` / `declined_at` this path stamps. The file
   * plane flips for free; calling `revokeGrant` here would DESTROY the historical read
   * ADR-1048 guarantees. Proved by test, not by code.
   *
   * Throws `InvalidRelationshipTransitionError` from a terminal track (`accepted` /
   * `declined`) — nothing is written.
   */
  async declineTrack(input: {
    relationshipId: string;
    actorUserId: string;
    /**
     * The CLIENT-SIDE reasons only. `request_closed` belongs to the close cascade and
     * `expert_declined` to {@link passTrack} — which also withdraws, rather than declines, the
     * track's open proposals.
     */
    reason: Extract<RelationshipDeclineReason, 'client_declined' | 'balo_declined'>;
  }): Promise<DeclineTrackResult> {
    return db.transaction(async (tx) => {
      // BAL-546 — the per-request advisory lock, the transaction's FIRST LOCK (R6).
      await acquireRequestLockViaRelationshipTx(tx, input.relationshipId);

      const { advanced, endedProposalIds: declinedProposalIds } = await endTrackTx(tx, {
        relationshipId: input.relationshipId,
        actorUserId: input.actorUserId,
        reason: input.reason,
        proposalOutcome: 'declined',
      });

      return {
        relationship: advanced.relationship,
        previousStatus: advanced.previousStatus,
        declineAuditId: advanced.auditId,
        declinedProposalIds,
        hadOpenProposal: declinedProposalIds.length > 0,
      };
    });
  },

  /**
   * BAL-604 — THE EXPERT PASSES ON THE PROJECT. ONE transaction, under the same per-request
   * advisory lock and through the same `endTrackTx` core as {@link declineTrack}: the track
   * moves to `declined` with reason `expert_declined` (stamping WHO/WHY/WHEN, re-deriving the
   * parent request status and appending the `request_expert_relationship.declined` audit row),
   * and every open proposal on the track moves to `withdrawn`.
   *
   * ⚠ ONLY FROM A PASSABLE STAGE (`PASSABLE_RELATIONSHIP_STATUSES`: `invited` / `eoi_submitted`
   * / `proposal_requested`). The stage is read AFTER the advisory lock is held and handed to
   * `advanceRelationshipStatus` as `expectedFrom`, so the guard and the write see the same
   * value. `proposal_submitted` (a proposal is in front of the client), `accepted` and
   * `declined` are refused with `InvalidRelationshipTransitionError` and nothing is written.
   *
   * ⚠ `withdrawn`, NOT `declined`, FOR THE PROPOSAL. `declined` means the client side judged a
   * proposal and said no (`proposals.ts`'s transition-map docblock). Here nobody judged it: the
   * expert stopped the process it belonged to, which is exactly what `withdrawn` records. In
   * practice the only open proposal at a passable stage is a `draft` (submitting one moves the
   * track to `proposal_submitted`, which is not passable).
   *
   * ⚠ THE EOI STAYS LIVE. It is history, like on a client decline; it is neither soft-deleted
   * nor rewritten.
   *
   * ⚠ NO MEETING CANCELLATION and NO FILE-GRANT REVOCATION — {@link declineTrack}'s two
   * paragraphs apply verbatim: a scheduled intro call on the track survives and becomes
   * unhostable at join time, and the file plane flips to historical-read off the `status` /
   * `declined_at` this path stamps.
   *
   * ⚠ AUTHORIZATION IS THE CALLER'S. This method checks no identity: the Server Action resolves
   * the relationship server-side from the caller's own expert profile before calling it.
   *
   * Throws `Error` for a missing / soft-deleted relationship and
   * `InvalidRelationshipTransitionError` from a non-passable stage.
   */
  async passTrack(input: {
    relationshipId: string;
    actorUserId: string;
  }): Promise<PassTrackResult> {
    return db.transaction(async (tx) => {
      // BAL-546 — the per-request advisory lock, the transaction's FIRST LOCK (R6).
      await acquireRequestLockViaRelationshipTx(tx, input.relationshipId);

      const [current] = await tx
        .select({ status: requestExpertRelationships.status })
        .from(requestExpertRelationships)
        .where(and(eq(requestExpertRelationships.id, input.relationshipId), relationshipIsLive()));

      if (current === undefined) {
        throw new Error('Request expert relationship not found');
      }

      const from = narrowToPassableRelationshipStatus(current.status);
      if (from === null) {
        throw new InvalidRelationshipTransitionError(current.status, 'declined');
      }

      const { advanced, endedProposalIds } = await endTrackTx(tx, {
        relationshipId: input.relationshipId,
        actorUserId: input.actorUserId,
        reason: 'expert_declined',
        expectedFrom: from,
        proposalOutcome: 'withdrawn',
      });

      return {
        relationship: advanced.relationship,
        previousStatus: from,
        auditId: advanced.auditId,
        withdrawnProposalIds: endedProposalIds,
      };
    });
  },
};
