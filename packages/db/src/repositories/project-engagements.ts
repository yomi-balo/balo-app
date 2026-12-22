import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  notExists,
  sql,
  sum,
  type SQL,
} from 'drizzle-orm';
import { mapWithConcurrency } from '@balo/shared/async';
import { applyBaloFee } from '@balo/shared/pricing';
import { upfrontDueCents } from '@balo/shared/project-requests';
import { db } from '../client';
import {
  engagementChangeOrders,
  engagementMilestones,
  engagements,
  projectChangeRequestMilestones,
  projectChangeRequests,
  projectEngagements,
  projectRequests,
  reviews,
  type Engagement,
  type EngagementMilestone,
  type NewProjectEngagement,
  type ProjectEngagement,
  type ProjectRequest,
  type ProposalClause,
} from '../schema';
import { UNTITLED_ENGAGEMENT_LABEL, type RatingNudgeCandidate } from './reviews';
import type { PricingMethod, ProposalCadence } from './proposal-types';
import { isAllowedTransition, InvalidStatusTransitionError } from './project-requests';
import { acquireRequestLock } from './_shared/request-lock';
import { deliveringExpertStandsInPinnedAgency } from './_shared/delivering-expert-standing';
import { assertExpertOwnerLiveTx } from './_shared/expert-owner-live';
// BAL-431 (Ruling 2) — award closure fires from THIS hook, in THIS transaction, alongside the
// §5 lineage it is paired with. One hook, both effects.
import { markNotSelectedByAward } from './request-expert-relationships';
import { assertEngagementTermsCoherent } from './proposal-coherence';
import { conversationsRepository } from './conversations';
import { reanchorRequestCallsToEngagementTx } from './meeting-contexts';
import { listByProposalTx } from './proposal-milestones';
import { listByProposalTx as listInstallmentsTx } from './proposal-payment-installments';
import { listClausesByProposalTx } from './proposal-clauses';
import { snapshotClausesFromProposalTx } from './engagement-clauses';
import {
  engagementMilestonesRepository,
  revertMilestoneTx,
  snapshotFromProposalTx,
} from './engagement-milestones';
import { recordDeliveryAudit, recordEngagementCreated } from './_shared/delivery-audit';
import { ChangeOrderPendingError, findMarkReadyBlockerTx } from './_shared/change-order-guards';
import {
  insertEngagementRowTx,
  lockEngagementRowTx,
  projectDeliveryToEngagementStatus,
  type DbTx,
  type ProjectDeliveryStatus,
} from './_shared/engagement-supertype';

/**
 * The PROJECT engagement repository (BAL-417 / ADR-1045 §1). The project delivery
 * lifecycle MOVED here verbatim from `engagements.ts`, which is now the type-agnostic
 * supertype repository. "Engagement" in pre-BAL-417 code meant *Project*; this file is
 * where that meaning now lives.
 */

/** Re-exported (declared in `_shared/` so `engagement-lock.ts` can import it cycle-free). */
export type { ProjectDeliveryStatus };

/**
 * COHERENCE (BAL-293): assert a project's snapshotted commercial terms are
 * coherent (header-only: `price_negative` / `deposit_negative` / `tm_missing_rate`)
 * BEFORE the row is inserted. Shared by BOTH write paths (`create` and
 * `materializeFromKickoff`, which BYPASSES `create` and inserts directly) so
 * neither can drift — both MUST call it. Throws `EngagementTermsCoherenceError`.
 *
 * ⚠ Post-BAL-417 the discipline must hold ACROSS TWO TABLES IN ONE TRANSACTION: the
 * guard runs before the PARENT insert, so a coherence failure leaves neither row.
 */
function assertTermsBeforeInsert(input: {
  pricingMethod: PricingMethod;
  priceCents: number;
  depositCents?: number;
  rateCents?: number;
  cadence?: ProposalCadence;
}): void {
  assertEngagementTermsCoherent({
    pricingMethod: input.pricingMethod,
    priceCents: input.priceCents,
    depositCents: input.depositCents ?? null,
    rateCents: input.rateCents ?? null,
    cadence: input.cadence ?? null,
  });
}

/**
 * The kickoff checklist's earlier steps must be done before a request can be approved
 * and its engagement materialised: the client's billing details are confirmed, and —
 * when the accepted proposal has anything due upfront — Balo has raised the upfront
 * invoice. Confirming that invoice paid IS the approval action, so it is not
 * represented here.
 */
export class KickoffGatesIncompleteError extends Error {
  constructor() {
    super('Client billing and the upfront invoice must be in place before approval');
    this.name = 'KickoffGatesIncompleteError';
  }
}

/**
 * Approval is refused while the request's tax has not locked (BAL-713): the invoice amount is
 * not final until a billing company, rule and rate are pinned, so approving would materialise
 * an engagement against a figure that can still move.
 */
export class TaxNotLockedError extends Error {
  constructor() {
    super('The request tax must be locked before approval');
    this.name = 'TaxNotLockedError';
  }
}

// ── Delivery lifecycle transitions (BAL-330, relocated by BAL-417) ────────
//
// Mirrors the proposal transition pattern (proposals.ts): a `Record` transition
// map + `isAllowed*Transition` guard + typed `Invalid*TransitionError` + a shared
// `advance*(tx, …)` writer composable inside any caller's transaction.
//
// COMPLETED_AT SEMANTICS: there is NO `completed_at`. A completed project's
// completion timestamp IS `accepted_at` (client or auto); any "completed on" display
// derives from `accepted_at` where the delivery status is `completed`.
//
// LOCK ORDER: every transition locks the PARENT `engagements` row FOR UPDATE first,
// THEN the `project_engagements` child, THEN any milestone. Never the reverse
// (deadlock hazard).

/**
 * Allowed PROJECT delivery transitions (BAL-330, relocated by BAL-417).
 *
 *   active             → pending_acceptance (requestCompletion) | cancelled
 *   pending_acceptance → active (withdraw / requestChanges) | completed (accept) | cancelled
 *   completed          → []  terminal
 *   cancelled          → []  terminal
 *
 * Ordering carries no semantics — this map is the single source of truth for legal
 * PROJECT moves. The supertype `engagements.status` has NO transition map of its own;
 * it is written only as the projection of this one.
 */
export const PROJECT_DELIVERY_TRANSITIONS: Record<
  ProjectDeliveryStatus,
  readonly ProjectDeliveryStatus[]
> = {
  active: ['pending_acceptance', 'cancelled'],
  pending_acceptance: ['active', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export function isAllowedProjectDeliveryTransition(
  from: ProjectDeliveryStatus,
  to: ProjectDeliveryStatus
): boolean {
  return PROJECT_DELIVERY_TRANSITIONS[from].includes(to);
}

/** NAME PRESERVED across BAL-417 (mapped to `STATUS_CHANGED` in the web action layer). */
export class InvalidEngagementTransitionError extends Error {
  constructor(
    public readonly from: ProjectDeliveryStatus,
    public readonly to: ProjectDeliveryStatus
  ) {
    super(`Invalid engagement status transition: ${from} → ${to}`);
    this.name = 'InvalidEngagementTransitionError';
  }
}

export class MilestonesIncompleteError extends Error {
  constructor(
    public readonly engagementId: string,
    public readonly outstanding: number
  ) {
    super(`Engagement ${engagementId} has ${outstanding} milestone(s) not yet completed`);
    this.name = 'MilestonesIncompleteError';
  }
}

/**
 * Thrown by {@link projectEngagementsRepository.requestChanges} when a tagged milestone
 * id is not a LIVE milestone of the engagement (a stale tab racing a removal, or a
 * foreign / soft-deleted id). The whole round is rolled back — the project stays in
 * `pending_acceptance`, no round or tag is written and no milestone is reopened.
 */
export class ChangeRequestMilestoneMismatchError extends Error {
  constructor(public readonly engagementId: string) {
    super(`Tagged milestones are not all live milestones of engagement ${engagementId}`);
    this.name = 'ChangeRequestMilestoneMismatchError';
  }
}

/** The round `requestChanges` just wrote, for the caller's analytics / payload / alert. */
export interface ChangeRequestRoundResult {
  /** `project_change_requests.id`. */
  id: string;
  /** Ordinal of this round = count of live rounds on the engagement, this one included. */
  roundNumber: number;
  /** The tagged milestones in display order (`sort_order`, ties by id). Empty = untagged. */
  taggedMilestones: { id: string; title: string }[];
  /** The tagged milestones that were `completed` and are now back `in_progress`. */
  revertedMilestoneIds: string[];
}

/**
 * The D7 auto-accept window now lives in `@balo/shared/engagements`; re-exported here so the
 * existing `@balo/db` importers keep working. Do NOT value-import it from `@balo/db` into a web
 * *client* component (the barrel re-exports `postgres`); import it from the shared subpath.
 */
export { AUTO_ACCEPT_DAYS } from '@balo/shared/engagements';

/**
 * The FLAT project-engagement row (BAL-417). The supertype's universal columns with
 * `status` REPLACED by the PROJECT delivery status (the 4-value union every delivery
 * surface switches on), plus every project-only column.
 *
 * DELIBERATELY shape-compatible with the pre-BAL-417 `Engagement` so the BAL-329..338
 * delivery surfaces keep their field reads (`e.pricingMethod`, `e.completionRequestedAt`,
 * `e.status === 'pending_acceptance'`, …) with NO semantic change. The supertype
 * `Engagement` type is now a strictly SMALLER, type-agnostic row and is NOT what the
 * delivery surfaces consume.
 *
 * The child's own `engagementType`/`created_at`/`updated_at`/`deleted_at` are
 * deliberately NOT surfaced — the PARENT's are the SSOT; the child's exist only to
 * make the partial indexes and the composite FK correct.
 */
export type ProjectEngagementRow = Omit<Engagement, 'status'> & {
  status: ProjectDeliveryStatus;
} & Omit<
    ProjectEngagement,
    'engagementId' | 'engagementType' | 'deliveryStatus' | 'createdAt' | 'updatedAt' | 'deletedAt'
  >;

/**
 * The ONE place a parent + child pair becomes a flat row. Used by every writer and
 * reader.
 *
 * ⚠ SPREAD ORDER IS LOAD-BEARING AND THE TYPE SYSTEM CANNOT CATCH IT. Both rows carry
 * a `status`-shaped field (`parent.status` is the 3-value coarse projection;
 * `child.deliveryStatus` is the 4-value truth). `ProjectEngagementRow` DECLARES the
 * 4-value union, so `{...child, ...parent}` typechecks perfectly while pinning
 * `status` to the coarse value at runtime — every in-review project would then render
 * as "Active", every `case 'pending_acceptance'` arm would be dead code, and no
 * `assertNever` guard would ever fire. Zero compile errors, zero test failures against
 * hand-built fixtures.
 *
 * WRITE IT EXACTLY LIKE THIS — `status` assigned LAST, after both spreads.
 */
function toProjectRow(parent: Engagement, child: ProjectEngagement): ProjectEngagementRow {
  const {
    engagementId: _engagementId,
    engagementType: _engagementType,
    deliveryStatus,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    deletedAt: _deletedAt,
    ...childRest
  } = child;
  return { ...parent, ...childRest, status: deliveryStatus };
}

/**
 * Lock the LIVE project (PARENT row → THEN child row, FOR UPDATE) and return both.
 * Throws `Error` (missing/soft-deleted parent, missing child) /
 * `EngagementTypeMismatchError` (the id is not a project).
 */
/**
 * BAL-424 — GIVE A NEWLY-CREATED PROJECT ENGAGEMENT ITS DELIVERY THREAD, in the caller's
 * transaction.
 *
 * ⚠ SHARED BY BOTH PROJECT-ENGAGEMENT WRITERS (`create` and `materializeFromKickoff`) so they
 * cannot drift. Two hand-maintained copies of a three-branch rule is exactly how one of them
 * ends up minting a second empty thread.
 *
 * THE RULE, in precedence order:
 *
 *  1. AN ORIGINATING RELATIONSHIP WITH A THREAD ⇒ CARRY IT OVER (`attachContext`). That
 *     conversation gains a SECOND context row naming the engagement, and the `relationship`
 *     context is NOT removed — so the pre-sales history continues into delivery and the thread
 *     reads correctly from either end. ⚠ `ensureForContext` here would mint a SECOND, EMPTY
 *     thread and orphan the history at the exact moment work starts.
 *  2. AN ORIGINATING RELATIONSHIP WITH NO THREAD ⇒ defensive `ensureForContext` on the
 *     engagement. A relationship predating BAL-424's migration has no conversation, and
 *     kickoff must not fail over a chat thread.
 *  3. NO ORIGINATING RELATIONSHIP AT ALL (the retainer / embedded seam, where
 *     `relationshipId` is legitimately null) ⇒ `ensureForContext` on the engagement. There is
 *     no pre-sales thread to carry.
 *
 * ⚠ WITHOUT THIS CALL AN ENGAGEMENT IS PERMANENTLY THREAD-LESS. The `engagement` arm of the
 * conversation gate (`apps/web/src/lib/conversations/authorize-conversation-context.ts`)
 * resolves the thread with a READ — a gate must not mint rows — so it answers `no_thread` and
 * denies, and no heal path exists anywhere.
 *
 * ⚠ NOT LOGGED HERE, and the plan's §11 "Conversation carried over at kickoff" business event
 * belongs at the CALLER. `@balo/db` is not a logging layer — exactly one of ~40 repositories
 * imports `createLogger`, and every other business event is emitted from `apps/web` /
 * `apps/api` where the request context (requestId, userId) is in scope via AsyncLocalStorage.
 * A line here would carry no context and would put a second logging convention in the data
 * layer. All three branches are pinned by `project-engagements.integration.test.ts`, and the
 * Drizzle query logger already records the statements.
 */
async function provisionEngagementConversationTx(
  tx: DbTx,
  input: { engagementId: string; relationshipId?: string | null }
): Promise<void> {
  const relationshipId = input.relationshipId ?? null;
  if (relationshipId !== null) {
    const existing = await conversationsRepository.findByContext(
      { contextType: 'relationship', contextId: relationshipId },
      tx
    );
    if (existing !== undefined) {
      await conversationsRepository.attachContext(
        {
          conversationId: existing.id,
          contextType: 'engagement',
          contextId: input.engagementId,
        },
        tx
      );
      return;
    }
  }
  await conversationsRepository.ensureForContext(
    { contextType: 'engagement', contextId: input.engagementId },
    tx
  );
}

async function lockProjectPairTx(
  tx: DbTx,
  engagementId: string
): Promise<{ parent: Engagement; child: ProjectEngagement }> {
  const parent = await lockEngagementRowTx(tx, engagementId, 'project');
  const [child] = await tx
    .select()
    .from(projectEngagements)
    .where(
      and(eq(projectEngagements.engagementId, engagementId), isNull(projectEngagements.deletedAt))
    )
    .for('update');

  if (child === undefined) {
    throw new Error(`Project engagement child row missing: ${engagementId}`);
  }
  return { parent, child };
}

/**
 * Shared PROJECT transition writer (was `advanceEngagementStatus`). Locks the PARENT
 * row FOR UPDATE via `lockEngagementRowTx(tx, id, 'project')` (lock order: parent →
 * child), locks the child, validates against `PROJECT_DELIVERY_TRANSITIONS` (+ optional
 * `expectedFrom`), then writes BOTH tables in the caller's transaction:
 * `project_engagements.{delivery_status, ...set}` AND
 * `engagements.status = projectDeliveryToEngagementStatus(to)`. Returns the flat row
 * via `toProjectRow`.
 *
 * The two-table write is the WHOLE POINT — writing only the child would let the
 * supertype status drift, and every type-agnostic reader (and the parent half of
 * `lockActiveEngagement`) reads the supertype status.
 *
 * ⚠ `set` CANNOT CARRY `deliveryStatus`. The child's status is DERIVED from `input.to`
 * and the parent's is written as `projectDeliveryToEngagementStatus(input.to)`; a `set`
 * that could override the child's would write TWO DIFFERENT VALUES to the two tables in
 * one transaction, silently breaking the projection invariant the whole supertype split
 * rests on. It is excluded from the type AND written LAST at runtime (the same
 * "status last" rule the read folds follow) so neither layer alone is load-bearing.
 * `engagementId` / `engagementType` / `deletedAt` are excluded for the same reason:
 * the identity pair is the composite FK, and soft-delete has exactly ONE sanctioned
 * writer (`softDeleteEngagementTx`).
 */
export async function advanceProjectDelivery(
  tx: DbTx,
  input: {
    engagementId: string;
    to: ProjectDeliveryStatus;
    expectedFrom?: ProjectDeliveryStatus;
    set?: Omit<
      Partial<NewProjectEngagement>,
      'deliveryStatus' | 'engagementId' | 'engagementType' | 'deletedAt'
    >;
  }
): Promise<ProjectEngagementRow> {
  const { child } = await lockProjectPairTx(tx, input.engagementId);

  if (input.expectedFrom !== undefined && child.deliveryStatus !== input.expectedFrom) {
    throw new InvalidEngagementTransitionError(child.deliveryStatus, input.to);
  }
  if (!isAllowedProjectDeliveryTransition(child.deliveryStatus, input.to)) {
    throw new InvalidEngagementTransitionError(child.deliveryStatus, input.to);
  }

  const [updatedChild] = await tx
    .update(projectEngagements)
    // STATUS LAST — the derived value wins at runtime as well as in the type.
    .set({ ...input.set, deliveryStatus: input.to })
    .where(eq(projectEngagements.engagementId, input.engagementId))
    .returning();

  if (updatedChild === undefined) {
    throw new Error(`Failed to update engagement: ${input.engagementId}`);
  }

  const [updatedParent] = await tx
    .update(engagements)
    .set({ status: projectDeliveryToEngagementStatus(input.to) })
    .where(eq(engagements.id, input.engagementId))
    .returning();

  if (updatedParent === undefined) {
    throw new Error(`Failed to update engagement: ${input.engagementId}`);
  }

  return toProjectRow(updatedParent, updatedChild);
}

/** Live change-request rounds on an engagement, read inside the caller's transaction. */
async function countLiveChangeRequestsTx(tx: DbTx, engagementId: string): Promise<number> {
  const [counted] = await tx
    .select({ value: count() })
    .from(projectChangeRequests)
    .where(
      and(
        eq(projectChangeRequests.engagementId, engagementId),
        isNull(projectChangeRequests.deletedAt)
      )
    );
  return counted?.value ?? 0;
}

/**
 * Lock the LIVE project and validate that `→ to` is a legal move from its current
 * delivery status, returning the locked pair. Shared pre-step of the transitions that
 * must inspect the current row BEFORE the flip (`requestCompletion` reads live
 * milestones under this lock; `cancelEngagement` captures the `from` status).
 * `advanceProjectDelivery` then re-locks the same rows reentrantly in the same tx.
 */
async function lockProjectForTransition(
  tx: DbTx,
  engagementId: string,
  to: ProjectDeliveryStatus
): Promise<{ parent: Engagement; child: ProjectEngagement }> {
  const pair = await lockProjectPairTx(tx, engagementId);
  if (!isAllowedProjectDeliveryTransition(pair.child.deliveryStatus, to)) {
    throw new InvalidEngagementTransitionError(pair.child.deliveryStatus, to);
  }
  return pair;
}

/**
 * Lock a change request's tagged milestones FOR UPDATE, ordered by id, and return
 * them (id-ordered). Duplicate ids collapse to one. Every id must be a LIVE milestone
 * of `engagementId`, else {@link ChangeRequestMilestoneMismatchError}.
 *
 * ⚠ CALL ONLY UNDER THE ENGAGEMENT LOCK (lock order engagement → child → milestones).
 * Reading these rows before that lock would plan the reverts against a snapshot a
 * concurrent lock-holder may already have changed.
 */
async function lockTaggedMilestonesTx(
  tx: DbTx,
  engagementId: string,
  milestoneIds: readonly string[] | undefined
): Promise<EngagementMilestone[]> {
  const ids = [...new Set(milestoneIds ?? [])];
  if (ids.length === 0) {
    return [];
  }
  const rows = await tx
    .select()
    .from(engagementMilestones)
    .where(
      and(
        eq(engagementMilestones.engagementId, engagementId),
        inArray(engagementMilestones.id, ids),
        isNull(engagementMilestones.deletedAt)
      )
    )
    .orderBy(asc(engagementMilestones.id))
    .for('update');
  if (rows.length !== ids.length) {
    throw new ChangeRequestMilestoneMismatchError(engagementId);
  }
  return rows;
}

// ── The three hydrated read graphs ───────────────────────────────────────
//
// All three stay ROOTED on `engagements`, because the scope filter (companyId /
// expertProfileId), the `engagement_type = 'project'` filter and the soft-delete
// filter all live on the PARENT, and Drizzle's relational query builder cannot filter
// parent rows by a nested relation's columns.
//
// CONSEQUENCE: the four relocated relations (`projectRequest`, `acceptedBy`,
// `cancelledBy`, `changeRequestedBy`, `completionRequestedBy`) are GRANDCHILDREN here — declared under
// `with: { projectEngagement: { with: { … } } }` — and each fold HOISTS them back to
// the top level, because every consumer reads them flat.

/**
 * The hydrated project + live milestones + expert (with user) + nullable delivering
 * agency graph behind `findWithMilestones`. A standalone module function so its INFERRED
 * return type is the single source of truth for `ProjectEngagementWithMilestones`.
 * `deliveringAgency` is a LEFT-JOIN `one` relation over the engagement's pin →
 * `Agency | null` (NULL pin ⇒ `null`; the caller falls back to the expert's own name).
 * The expert profile carries no agency: its current link may differ from the pin.
 *
 * A CASE id returns `undefined` — the `engagement_type = 'project'` filter is what
 * makes `/engagements/[id]` (the PROJECT delivery workspace) 404 for a case rather
 * than half-hydrate one.
 */
function queryProjectEngagementWithMilestones(id: string) {
  return db.query.engagements.findFirst({
    where: and(
      eq(engagements.id, id),
      eq(engagements.engagementType, 'project'),
      isNull(engagements.deletedAt)
    ),
    // SECURITY (BAL-417): explicit ROOT allow-list. The parent still carries
    // `balo_fee_bps` (a margin field), `deleted_at` and `engagement_type`; hydrating it
    // wholesale is what would eventually ship a raw margin to a browser through a
    // Server Action over this shape. `baloFeeBps` IS required here — the workspace
    // view grosses up per lens server-side (`applyBaloFee(priceCents, baloFeeBps)`).
    columns: {
      id: true,
      companyId: true,
      expertProfileId: true,
      deliveringAgencyId: true,
      currency: true,
      baloFeeBps: true,
      activatedAt: true,
      createdAt: true,
      updatedAt: true,
    },
    with: {
      milestones: {
        where: (m, { isNull: childIsNull }) => childIsNull(m.deletedAt),
        orderBy: (m, { asc: childAsc }) => [childAsc(m.sortOrder), childAsc(m.id)],
        // The person who completed each milestone (the delivering expert or an agency
        // owner/admin), projected to a name only. NULL until completed, and on legacy rows.
        with: {
          completedBy: { columns: { id: true, firstName: true, lastName: true } },
        },
      },
      // SECURITY (BAL-330 review): explicit `columns:` projections so this
      // consumer-facing shape carries ONLY what a party-aware delivery view needs
      // (the expert's person display name + avatar, and the agency name + logo) and
      // NEVER the secret/PII fields these full rows would otherwise bundle —
      // `expertProfile.stripeConnectId`, `agency.stripeConnectId`, `user.workosId`,
      // and the expert's email/phone. A later Server Action can safely return this to
      // a client component. Notification/billing slices query their own data.
      expertProfile: {
        // `timezone` dates the T&M billing period in the expert's own calendar (BAL-624).
        columns: { id: true, type: true, headline: true, timezone: true },
        with: {
          user: { columns: { id: true, firstName: true, lastName: true, avatarUrl: true } },
        },
      },
      // The agency pinned on the engagement when it was created — never the profile's current
      // link, which moves when the expert changes agency. NULL ⇒ no agency.
      deliveringAgency: { columns: { id: true, name: true, logoUrl: true } },
      // BAL-331 delivery workspace: all additive, all `columns:`-projected, PII-safe
      // (same discipline as `expertProfile` above — never bundle a full row).
      //   - company: the client party's display name for per-lens headers.
      //   - projectRequest: the header title (LEFT-JOIN `one` → null for a retainer
      //     engagement with no `project_request_id`; the caller falls back).
      //   - acceptedBy / changeRequestedBy: retrospective client-person attribution
      //     (each nullable — `acceptedBy` is NULL on the D7 auto path, and all are
      //     NULL until the corresponding transition happens).
      //   - completionRequestedBy: the person who marked the project ready for review
      //     (NULL until requested, and after a withdrawal).
      company: { columns: { id: true, name: true } },
      projectEngagement: {
        columns: {
          deliveryStatus: true,
          projectRequestId: true,
          // The originating proposal id. NOT a margin or PII field — an FK the
          // request-completion action follows to read the proposal's
          // `timeframeWeeks` for the `proposed_timeframe_weeks` analytics dimension
          // (`_actions/request-completion.ts`). Before BAL-417 this graph had no root
          // `columns:` and hydrated it for free; the explicit allow-list must keep
          // listing it or that dimension silently degrades to `null`.
          sourceProposalId: true,
          pricingMethod: true,
          priceCents: true,
          // The expert's hourly rate: the change-order composer prices a T&M estimate against it.
          rateCents: true,
          cadence: true,
          completionRequestedAt: true,
          changeRequestNote: true,
          changeRequestedAt: true,
          acceptedAt: true,
          acceptanceMethod: true,
          cancelledAt: true,
          cancellationReason: true,
        },
        with: {
          projectRequest: { columns: { id: true, title: true } },
          acceptedBy: { columns: { id: true, firstName: true, lastName: true } },
          changeRequestedBy: { columns: { id: true, firstName: true, lastName: true } },
          completionRequestedBy: { columns: { id: true, firstName: true, lastName: true } },
        },
      },
      // BAL-621: every LIVE change-request round, oldest → newest (ties by id), with the
      // requester projected to a name only and the live tag rows reduced to milestone
      // ids. Same PII discipline as the attribution relations above.
      changeRequests: {
        where: (cr, { isNull: roundIsNull }) => roundIsNull(cr.deletedAt),
        orderBy: (cr, { asc: roundAsc }) => [roundAsc(cr.requestedAt), roundAsc(cr.id)],
        columns: { id: true, note: true, requestedAt: true },
        with: {
          requestedBy: { columns: { id: true, firstName: true, lastName: true } },
          taggedMilestones: {
            where: (tag, { isNull: tagIsNull }) => tagIsNull(tag.deletedAt),
            columns: { engagementMilestoneId: true },
          },
        },
      },
    },
  });
}

type WorkspaceGraphRow = NonNullable<
  Awaited<ReturnType<typeof queryProjectEngagementWithMilestones>>
>;

/**
 * Flatten the workspace graph: the child's scalar columns AND its hydrated relations
 * are lifted to the top level so every existing consumer read keeps working. `status`
 * is assigned LAST from `deliveryStatus` (see `toProjectRow`).
 *
 * The `where` guarantees `engagementType === 'project'`, so a null child means a
 * writer bypassed the repository — throw, never silently skip.
 *
 * IT IS ALSO THE ONE PLACE `baloFeeBps` IS NARROWED `number | null` → `number` — see the
 * guard below. That keeps `ProjectEngagementWithMilestones.baloFeeBps` a plain `number`
 * for every consumer, so the two `applyBaloFee(...)` call sites in
 * `apps/web/src/lib/engagement/engagement-view.ts` need no null handling of their own.
 */
function foldWorkspaceRow(row: WorkspaceGraphRow) {
  const child = row.projectEngagement;
  if (child === null) {
    throw new Error(`Project engagement child row missing: ${row.id}`);
  }
  const { projectEngagement: _child, baloFeeBps, changeRequests, ...parent } = row;
  // `engagements.balo_fee_bps` is NULLABLE-FOR-CASES (BAL-417 post-review), so this graph
  // types it `number | null`. `engagement_balo_fee_bps_case_null` forces it NOT NULL for
  // every non-case type and `queryProjectEngagementWithMilestones` filters
  // `engagement_type = 'project'`, so NULL is unreachable here unless that CHECK was
  // dropped. Narrowed by DESTRUCTURE + GUARD (never `!` — Sonar reads a non-null
  // assertion under `noUncheckedIndexedAccess` as unnecessary).
  //
  // ⚠ THIS GUARD FAILS LOUDLY, IT DOES NOT FALL BACK. A `?? 2500` or `?? 0` here would
  // gross the CLIENT's price up by a fee nobody agreed to (or silently drop the margin),
  // and the workspace would render a wrong number rather than an error.
  if (baloFeeBps === null) {
    throw new Error(
      `Project engagement ${row.id} has a NULL balo_fee_bps — engagement_balo_fee_bps_case_null violated`
    );
  }
  const {
    deliveryStatus,
    projectRequest,
    acceptedBy,
    changeRequestedBy,
    completionRequestedBy,
    ...childScalars
  } = child;
  // The change-request rounds are the durable history (the legacy `changeRequestNote` is
  // nulled by `requestCompletion`), so every "latest round" surface reads these.
  const changeRequestRounds = changeRequests.map((round) => ({
    id: round.id,
    note: round.note,
    requestedAt: round.requestedAt,
    requestedBy: round.requestedBy,
    taggedMilestoneIds: round.taggedMilestones.map((tag) => tag.engagementMilestoneId),
  }));
  return {
    ...parent,
    baloFeeBps,
    ...childScalars,
    projectRequest, // HOISTED grandchild
    acceptedBy, // HOISTED grandchild
    changeRequestedBy, // HOISTED grandchild
    completionRequestedBy, // HOISTED grandchild
    changeRequestRounds, // oldest → newest
    latestChangeRequest: changeRequestRounds.at(-1) ?? null,
    changeRequestRoundCount: changeRequestRounds.length,
    status: deliveryStatus, // LAST — see `toProjectRow`
  };
}

/** Live project + its live milestones + expert (user) + nullable delivering agency, FLATTENED. */
export type ProjectEngagementWithMilestones = ReturnType<typeof foldWorkspaceRow>;

/** One live change-request round on the workspace graph (requester projected to a name). */
export type ChangeRequestRound = ProjectEngagementWithMilestones['changeRequestRounds'][number];

/** Derived milestone-progress counts + a `lastActivityAt` proxy for one engagement. */
interface MilestoneProgressAgg {
  totalMilestones: number;
  completedMilestones: number;
  inProgressMilestones: number;
  lastMilestoneActivityAt: Date | null;
}

/**
 * ONE batched grouped milestone aggregate over the given engagement ids →
 * a Map keyed by engagement id. Shared by `listPortfolio` AND `listAllWithProgress`
 * (dedup, not copy — keeps the Sonar new-code duplication gate green). Counts live
 * milestones only; `lastMilestoneActivityAt = MAX(GREATEST(started_at, completed_at))`
 * is NULL only when no live milestone has any activity (GREATEST ignores NULLs). The
 * raw-SQL activity aggregate is coerced string→Date here (Drizzle does NOT apply the
 * timestamptz→Date codec to a `sql` fragment). Empty ids → empty Map.
 *
 * It needs no `engagement_type` filter of its own: it is only ever handed ids that
 * came from a project-filtered list.
 */
async function aggregateMilestoneProgress(
  engagementIds: string[]
): Promise<Map<string, MilestoneProgressAgg>> {
  if (engagementIds.length === 0) {
    return new Map();
  }

  const aggregates = await db
    .select({
      engagementId: engagementMilestones.engagementId,
      totalMilestones: sql<number>`cast(count(*) as int)`,
      completedMilestones: sql<number>`cast(count(*) filter (where ${engagementMilestones.status} = 'completed') as int)`,
      inProgressMilestones: sql<number>`cast(count(*) filter (where ${engagementMilestones.status} = 'in_progress') as int)`,
      // GREATEST ignores NULLs; MAX is NULL only when no live milestone has any
      // activity. Drizzle hands this raw fragment back as a string → coerced below.
      lastMilestoneActivityAt: sql<
        string | Date | null
      >`max(greatest(${engagementMilestones.startedAt}, ${engagementMilestones.completedAt}))`,
    })
    .from(engagementMilestones)
    .where(
      and(
        inArray(engagementMilestones.engagementId, engagementIds),
        isNull(engagementMilestones.deletedAt)
      )
    )
    .groupBy(engagementMilestones.engagementId);

  return new Map(
    aggregates.map((agg): [string, MilestoneProgressAgg] => {
      const rawActivity = agg.lastMilestoneActivityAt ?? null;
      let lastMilestoneActivityAt: Date | null = null;
      if (rawActivity !== null) {
        lastMilestoneActivityAt = rawActivity instanceof Date ? rawActivity : new Date(rawActivity);
      }
      return [
        agg.engagementId,
        {
          totalMilestones: agg.totalMilestones,
          completedMilestones: agg.completedMilestones,
          inProgressMilestones: agg.inProgressMilestones,
          lastMilestoneActivityAt,
        },
      ];
    })
  );
}

/**
 * The batched, counterpart-hydrated project graph behind `listPortfolio` — a
 * standalone module function so its INFERRED return type is the single source of
 * truth for `PortfolioProjectEngagementView`. Scope is the party lens: a company
 * (client), an expert profile (expert), or platform-wide (admin). Returns EVERY
 * non-deleted delivery status; the web loader owns render policy, the repo stays
 * policy-free.
 *
 * `eq(engagements.engagementType, 'project')` (D5) is what keeps Cases out of the
 * delivery inbox — a leaked Case would render a fabricated pricing pill and be counted
 * in the oversight tiles.
 */
function queryPortfolioProjectEngagements(
  scope:
    | { companyId: string }
    | { expertProfileId: string }
    | { agencyId: string }
    | { platform: true }
) {
  let scopeCondition: SQL | undefined;
  if ('companyId' in scope) {
    scopeCondition = eq(engagements.companyId, scope.companyId);
  } else if ('expertProfileId' in scope) {
    // A delivering expert who has left the pinned agency no longer lists the project.
    scopeCondition = and(
      eq(engagements.expertProfileId, scope.expertProfileId),
      deliveringExpertStandsInPinnedAgency(engagements)
    );
  } else if ('agencyId' in scope) {
    // The agency lens reads the engagement's pin, so a project stays with the agency it was
    // delivered under after the expert moves to another agency.
    scopeCondition = eq(engagements.deliveringAgencyId, scope.agencyId);
  }

  return db.query.engagements.findMany({
    where: and(
      eq(engagements.engagementType, 'project'),
      isNull(engagements.deletedAt),
      scopeCondition
    ),
    columns: {
      id: true,
      companyId: true,
      expertProfileId: true,
      deliveringAgencyId: true,
      activatedAt: true,
      createdAt: true,
      updatedAt: true,
    },
    with: {
      // SECURITY (mirrors queryProjectEngagementWithMilestones): explicit allow-lists
      // so this consumer-facing shape carries ONLY the counterpart identity an inbox
      // row needs (client name; expert person + avatar; agency name + logo) and
      // NEVER the secret/PII fields these full rows would otherwise bundle —
      // `stripeConnectId`, `workosId`, the expert's email/phone. A Server Action
      // can safely return this to a client component.
      company: { columns: { id: true, name: true } },
      expertProfile: {
        columns: { id: true, type: true },
        with: {
          user: { columns: { id: true, firstName: true, lastName: true, avatarUrl: true } },
        },
      },
      // The engagement's pinned delivering agency (see queryProjectEngagementWithMilestones).
      deliveringAgency: { columns: { id: true, name: true, logoUrl: true } },
      projectEngagement: {
        columns: {
          deliveryStatus: true,
          projectRequestId: true,
          changeRequestNote: true,
          changeRequestedAt: true,
          completionRequestedAt: true,
          acceptedAt: true,
          acceptanceMethod: true,
        },
        with: {
          projectRequest: { columns: { id: true, title: true } },
        },
      },
    },
  });
}

type PortfolioGraphRow = Awaited<ReturnType<typeof queryPortfolioProjectEngagements>>[number];

/** See `foldWorkspaceRow` — same flatten + hoist + status-last rule. */
function foldPortfolioRow(row: PortfolioGraphRow) {
  const child = row.projectEngagement;
  if (child === null) {
    throw new Error(`Project engagement child row missing: ${row.id}`);
  }
  const { projectEngagement: _child, ...parent } = row;
  const { deliveryStatus, projectRequest, ...childScalars } = child;
  return {
    ...parent,
    ...childScalars,
    projectRequest, // HOISTED grandchild
    status: deliveryStatus, // LAST
  };
}

/**
 * One A7 portfolio project row: the counterpart-hydrated identity graph plus
 * derived milestone-progress counts and a `lastActivityAt` recency proxy. The
 * web loader folds this into a delivery inbox row across all three lenses
 * (BAL-336). `projectRequest` is null for a retainer-shaped project.
 */
export type PortfolioProjectEngagementView = ReturnType<typeof foldPortfolioRow> & {
  totalMilestones: number;
  completedMilestones: number;
  inProgressMilestones: number;
  lastActivityAt: Date | null;
};

/**
 * The parties-hydrated read behind the admin oversight list (BAL-335) —
 * `listAllWithProgress`. A standalone module function so its INFERRED row type is
 * the single source of truth for `AdminProjectEngagementListItem`.
 *
 * `acceptedBy` / `cancelledBy` are nullable `one` relations over the existing actor FK
 * columns (now on the child) — NULL on the auto-accept path / when never cancelled —
 * hydrated name-only for retrospective attribution ("Accepted by {name} @ company",
 * "Cancelled by {name} @ Balo").
 *
 * `eq(engagements.engagementType, 'project')` (D5) is what keeps Cases out of admin
 * oversight — `derivePricingLabel` reads `pricingMethod`/`priceCents` unconditionally
 * and a leaked Case would render a fabricated "Fixed · A$0" pill.
 */
function queryProjectEngagementsWithParties() {
  return db.query.engagements.findMany({
    where: and(eq(engagements.engagementType, 'project'), isNull(engagements.deletedAt)),
    // SECURITY (BAL-417): explicit ROOT allow-list — NO `baloFeeBps` (the oversight
    // row reads `currency` but never grosses up), no `deleted_at`, no `engagement_type`.
    columns: {
      id: true,
      companyId: true,
      expertProfileId: true,
      deliveringAgencyId: true,
      currency: true,
      activatedAt: true,
      createdAt: true,
      updatedAt: true,
    },
    with: {
      company: { columns: { id: true, name: true } },
      // SECURITY: explicit columns — NEVER stripeConnectId / workosId / email / phone.
      expertProfile: {
        columns: { id: true, type: true, headline: true },
        with: {
          user: { columns: { id: true, firstName: true, lastName: true, avatarUrl: true } },
        },
      },
      // The engagement's pinned delivering agency (see queryProjectEngagementWithMilestones).
      deliveringAgency: { columns: { id: true, name: true, logoUrl: true } },
      projectEngagement: {
        columns: {
          deliveryStatus: true,
          projectRequestId: true,
          pricingMethod: true,
          priceCents: true,
          rateCents: true,
          completionRequestedAt: true,
          acceptedAt: true,
          acceptanceMethod: true,
          cancelledAt: true,
          cancellationReason: true,
        },
        with: {
          projectRequest: { columns: { id: true, title: true } },
          // Actor attribution — name + platformRole only (PII-safe), nullable relations.
          // `platformRole` (NOT PII) lets the web deriver name the actor's affiliation
          // from data (Balo staff vs client member vs expert) instead of hard-coding it.
          acceptedBy: {
            columns: { id: true, firstName: true, lastName: true, platformRole: true },
          },
          cancelledBy: {
            columns: { id: true, firstName: true, lastName: true, platformRole: true },
          },
        },
      },
    },
  });
}

/**
 * Σ `price_delta_cents` over each engagement's APPROVED, live change orders, in ONE grouped
 * query over the whole id list (no N+1). An engagement with no approved order is absent
 * from the map; its delta is 0. Adding it to `price_cents` gives the effective price, the
 * same rule as `engagementChangeOrdersRepository.effectivePriceCents`.
 */
async function aggregateApprovedPriceDeltas(engagementIds: string[]): Promise<Map<string, number>> {
  if (engagementIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({
      engagementId: engagementChangeOrders.engagementId,
      total: sum(engagementChangeOrders.priceDeltaCents),
    })
    .from(engagementChangeOrders)
    .where(
      and(
        inArray(engagementChangeOrders.engagementId, engagementIds),
        eq(engagementChangeOrders.status, 'approved'),
        isNull(engagementChangeOrders.deletedAt)
      )
    )
    .groupBy(engagementChangeOrders.engagementId);
  return new Map(rows.map((row): [string, number] => [row.engagementId, Number(row.total ?? 0)]));
}

type AdminGraphRow = Awaited<ReturnType<typeof queryProjectEngagementsWithParties>>[number];

/** See `foldWorkspaceRow` — same flatten + hoist + status-last rule. */
function foldAdminRow(row: AdminGraphRow) {
  const child = row.projectEngagement;
  if (child === null) {
    throw new Error(`Project engagement child row missing: ${row.id}`);
  }
  const { projectEngagement: _child, ...parent } = row;
  const { deliveryStatus, projectRequest, acceptedBy, cancelledBy, ...childScalars } = child;
  return {
    ...parent,
    ...childScalars,
    projectRequest, // HOISTED grandchild
    acceptedBy, // HOISTED grandchild
    cancelledBy, // HOISTED grandchild
    status: deliveryStatus, // LAST
  };
}

/**
 * A project hydrated with its parties (client company, expert person, nullable
 * delivering agency, originating request) PLUS derived milestone progress counts and the
 * `lastActivityAt` proxy — one admin oversight list row (BAL-335). The web "stalled"
 * flag is a later derivation from `lastActivityAt` vs a threshold.
 */
export type AdminProjectEngagementListItem = ReturnType<typeof foldAdminRow> & {
  /**
   * `price_cents` + Σ approved, live change-order `price_delta_cents`. On a fixed-price
   * project it is the price; on T&M it is the cap, which no change order moves, so it
   * equals `price_cents`.
   */
  effectivePriceCents: number;
  totalMilestones: number;
  completedMilestones: number;
  inProgressMilestones: number;
  lastActivityAt: Date | null;
};

export const projectEngagementsRepository = {
  /**
   * Create a project engagement — the durable delivery object and the A6 forward seam.
   *
   * THE SEAM: the origination provenance (`sourceProposalId`, `relationshipId`,
   * `projectRequestId`) is ALL OPTIONAL. A6.5 passes them (snapshotting the
   * accepted proposal's terms); a future retainer/embedded product passes NONE of
   * them — only `companyId` + `expertProfileId` + commercial terms — and the rows
   * are still created. "Expressible without a proposal/milestones" is literally
   * true.
   *
   * Commercial terms are SNAPSHOTTED here (copied at create), never read back via
   * FK. Defaults: `billingModel` 'proposal', `approvalModel` 'admin_invoice',
   * `deliveryStatus` 'active' (projecting to parent `status` 'active'),
   * `activatedAt` = `input.activatedAt ?? now`.
   *
   * ONE transaction, two inserts (parent then child) — a coherence failure or a
   * constraint violation leaves BOTH tables empty.
   *
   * CONTRACT — bare INSERT. Raw FK violation (23503) on an unknown `companyId` /
   * `expertProfileId` (both ON DELETE cascade) or a bad provenance id; CHECK
   * (23514) on a negative `priceCents`/`depositCents`/`rateCents`.
   */
  async create(input: {
    companyId: string;
    expertProfileId: string;
    sourceProposalId?: string;
    relationshipId?: string;
    projectRequestId?: string;
    pricingMethod: PricingMethod;
    priceCents: number;
    /**
     * Balo service margin snapshot (bps). OPTIONAL on this seam writer: a
     * retainer/embedded engagement has no proposal to snapshot from, so an omitted
     * value falls through to the column default (2500). `materializeFromKickoff`
     * (which always has an accepted proposal) requires it.
     *
     * ⚠ STILL `number`, NOT `number | null`, even though the COLUMN is now nullable:
     * `engagement_balo_fee_bps_case_null` forces NULL for a case and NOT NULL for every
     * other type, and this writer only ever produces `engagement_type = 'project'`. The
     * DEFAULT is what keeps the omit-the-fee retainer seam working.
     */
    baloFeeBps?: number;
    currency?: string;
    depositCents?: number;
    rateCents?: number;
    cadence?: ProposalCadence;
    billingModel?: string;
    approvalModel?: string;
    activatedAt?: Date;
    /**
     * The human who created the engagement, for the `engagement.created` audit row.
     * OPTIONAL because this seam writer has no live production caller yet (the retainer
     * / embedded product is the intended one); an omitted/`null` value is the ADR-1030
     * SYSTEM-ACTOR ATTRIBUTION EXEMPTION, not a fabricated actor. Contrast
     * `materializeFromKickoff`, which always has the approving admin.
     */
    actorUserId?: string | null;
  }): Promise<ProjectEngagementRow> {
    assertTermsBeforeInsert(input);

    return db.transaction(async (tx) => {
      const parent = await insertEngagementRowTx(tx, {
        engagementType: 'project',
        companyId: input.companyId,
        expertProfileId: input.expertProfileId,
        currency: input.currency,
        baloFeeBps: input.baloFeeBps,
        activatedAt: input.activatedAt ?? new Date(),
      });

      const [child] = await tx
        .insert(projectEngagements)
        .values({
          engagementId: parent.id,
          sourceProposalId: input.sourceProposalId,
          relationshipId: input.relationshipId,
          projectRequestId: input.projectRequestId,
          pricingMethod: input.pricingMethod,
          priceCents: input.priceCents,
          depositCents: input.depositCents,
          rateCents: input.rateCents,
          cadence: input.cadence,
          billingModel: input.billingModel,
          approvalModel: input.approvalModel,
        })
        .returning();

      if (child === undefined) {
        throw new Error('Failed to create engagement');
      }

      await recordEngagementCreated(tx, {
        engagementId: parent.id,
        engagementType: 'project',
        actorUserId: input.actorUserId ?? null,
      });

      /**
       * BAL-424 — PROVISION THE DELIVERY THREAD, in this transaction, exactly as
       * `caseEngagementsRepository.create()` and `materializeFromKickoff` do.
       *
       * ⚠ IT HONOURS `input.relationshipId`. This seam accepts an OPTIONAL originating
       * relationship and writes it as provenance, so when one is supplied its pre-sales
       * thread must be CARRIED OVER, not shadowed by a second empty one — the same rule
       * kickoff follows, which is why both writers share
       * `provisionEngagementConversationTx` rather than each spelling it out. The retainer /
       * embedded seam passes no relationship and simply gets a fresh thread.
       */
      await provisionEngagementConversationTx(tx, {
        engagementId: parent.id,
        relationshipId: input.relationshipId,
      });

      return toProjectRow(parent, child);
    });
  },

  /**
   * The A6.5 accept→approve writer: in ONE transaction, advance an `accepted`
   * request to `kickoff_approved` AND materialise its project engagement
   * (snapshotting the passed terms). Locks the request FOR UPDATE first (serialising
   * concurrent approvals — the second caller sees `kickoff_approved` and is rejected).
   *
   * ⚠ BAL-546 — LOCK ORDER: request row FIRST (`FOR UPDATE` below), then the losing
   * relationships via `markNotSelectedByAward` as an unordered bulk `UPDATE … WHERE
   * projectRequestId = …` with NO `ORDER BY` and no `FOR UPDATE` pre-pass. This is the FOURTH
   * lock order in the package and the INVERSE of `advanceRelationshipStatus`'s documented
   * "relationship FIRST, request LAST" rule — it predates BAL-540 and was named nowhere before
   * this ticket. It formed a live AB/BA against every writer routed through
   * `advanceRelationshipStatus` (`submit`, `promoteToSubmit`, `accept`, `declineTrack`, `close`,
   * `expressionsOfInterestRepository.submit`) — reachable example: an award being approved while
   * a different invited expert on the same request submits an EOI. It is now serialised by the
   * per-request advisory lock (`acquireRequestLock`, `_shared/request-lock.ts`), taken as this
   * transaction's FIRST LOCK — not literally its first statement (fix round R6) — before the
   * request row is even read. This is also the SINGLE
   * LARGEST transaction of the serialised set (orchestrator D3), so it is the worst-case hold
   * time any other writer on the same request can queue behind. The bulk `UPDATE`'s unordered
   * row acquisition is still unordered — the advisory lock is what makes that not matter, not an
   * `ORDER BY` that does not exist.
   *
   * Guards, in order:
   *  - missing/soft-deleted request → `Error`
   *  - status is not `accepted` (or the edge to `kickoff_approved` is illegal) →
   *    `InvalidStatusTransitionError`
   *  - client billing unconfirmed, or the upfront invoice not yet raised on a proposal
   *    with anything due upfront (`upfrontDueCents`, read from `sourceProposalId`'s
   *    installments + the passed terms) → `KickoffGatesIncompleteError`
   *  - incoherent snapshotted terms → `EngagementTermsCoherenceError`
   *  - the expert's user is not live (retired by an agency departure, suspended, deleted) →
   *    `ExpertNoLongerAvailableError` (ADR-1062)
   *  - a won-thread call whose owning company or delivering expert would change on re-anchor →
   *    `MeetingReanchorOwnerMismatchError` (BAL-616; see the CARRY-OVER step)
   *
   * The engagement's `billingModel`/`approvalModel`/`deliveryStatus`/`currency` come
   * from the table defaults (`'proposal'`/`'admin_invoice'`/`'active'`/`'aud'`) unless
   * `currency` is passed; `activatedAt` is set to now. Returns the materialised
   * project engagement plus the advanced request.
   */
  async materializeFromKickoff(input: {
    requestId: string;
    companyId: string;
    expertProfileId: string;
    sourceProposalId: string;
    relationshipId: string;
    /**
     * The approving admin (BAL-330). Recorded as the milestone and clause snapshot
     * author (`engagement_milestones.created_by_user_id`,
     * `engagement_clauses.created_by_user_id`) and the actor on the
     * `engagement.milestones_snapshotted` and `engagement.clauses_snapshotted` audit
     * events. `admin.id` in the caller.
     */
    approvingAdminUserId: string;
    pricingMethod: PricingMethod;
    priceCents: number;
    baloFeeBps: number;
    currency?: string;
    depositCents?: number;
    rateCents?: number;
    cadence?: ProposalCadence;
  }): Promise<{
    engagement: ProjectEngagementRow;
    request: ProjectRequest;
    /**
     * BAL-431 (Ruling 2) — the LOSING tracks closed by this award, stamped in this same
     * transaction. Returned (additively — no existing caller breaks) so `approve-kickoff.ts`
     * can `log.info` the count. Empty on a single-track request.
     */
    closedRelationshipIds: string[];
    /**
     * BAL-616 — the won thread's live calls re-anchored onto the engagement as project calls
     * in this same transaction, in `scheduled_start` order. Additive, like
     * `closedRelationshipIds`. Empty when the thread had no live call.
     */
    reanchoredMeetingIds: string[];
  }> {
    return db.transaction(async (tx) => {
      // BAL-546 — the per-request advisory lock, the transaction's FIRST LOCK (R6).
      await acquireRequestLock(tx, input.requestId);

      const [current] = await tx
        .select()
        .from(projectRequests)
        .where(and(eq(projectRequests.id, input.requestId), isNull(projectRequests.deletedAt)))
        .for('update');

      if (current === undefined) {
        throw new Error(`Project request not found: ${input.requestId}`);
      }

      if (
        current.status !== 'accepted' ||
        !isAllowedTransition(current.status, 'kickoff_approved')
      ) {
        throw new InvalidStatusTransitionError(current.status, 'kickoff_approved');
      }

      if (current.clientBillingConfirmedAt === null) {
        throw new KickoffGatesIncompleteError();
      }
      if (current.upfrontInvoiceRaisedAt === null) {
        // The client's fee-inclusive figure — the same derivation the web checklist and
        // the accept modal's "Due now" use, so all three agree on whether anything is due.
        const installments = await listInstallmentsTx(tx, input.sourceProposalId);
        const fee = (cents: number): number => applyBaloFee(cents, input.baloFeeBps);
        const dueCents = upfrontDueCents({
          pricingMethod: input.pricingMethod,
          priceCents: fee(input.priceCents),
          depositCents: input.depositCents === undefined ? null : fee(input.depositCents),
          installments,
        });
        if (dueCents > 0) {
          throw new KickoffGatesIncompleteError();
        }
      }
      if (current.taxLockedAt === null) {
        throw new TaxNotLockedError();
      }

      // COHERENCE (BAL-293): guard the snapshotted terms BEFORE the direct inserts.
      // This path BYPASSES `create`, so the shared guard MUST be invoked here too.
      // Throw → whole tx rolls back: request stays `accepted`, NEITHER engagement row.
      assertTermsBeforeInsert(input);
      // ADR-1062 — never materialise an engagement for an expert whose login is no longer live.
      // The delivering-agency pin is read from the profile, and a retired login's profile no
      // longer names its agency, so the work would belong to no agency and nobody could sign in
      // to deliver it.
      await assertExpertOwnerLiveTx(tx, input.expertProfileId);

      const [request] = await tx
        .update(projectRequests)
        .set({ status: 'kickoff_approved' })
        .where(eq(projectRequests.id, input.requestId))
        .returning();

      if (request === undefined) {
        throw new Error(`Failed to advance request: ${input.requestId}`);
      }

      const parent = await insertEngagementRowTx(tx, {
        engagementType: 'project',
        companyId: input.companyId,
        expertProfileId: input.expertProfileId,
        currency: input.currency,
        baloFeeBps: input.baloFeeBps,
        activatedAt: new Date(),
      });

      const [child] = await tx
        .insert(projectEngagements)
        .values({
          engagementId: parent.id,
          sourceProposalId: input.sourceProposalId,
          relationshipId: input.relationshipId,
          projectRequestId: input.requestId,
          pricingMethod: input.pricingMethod,
          priceCents: input.priceCents,
          depositCents: input.depositCents,
          rateCents: input.rateCents,
          cadence: input.cadence,
          // BAL-713 — the request's tax lock, as it stands under this transaction's row lock.
          // All NULL when the request is approved unlocked.
          billingEntityId: current.billingEntityId,
          taxRuleId: current.taxRuleId,
          taxRateBps: current.taxRateBps,
          taxLabel: current.taxLabel,
          taxNote: current.taxNote,
        })
        .returning();

      if (child === undefined) {
        throw new Error('Failed to materialise engagement');
      }

      // FIRST audit row for the engagement, before `milestones_snapshotted`, so the trail
      // reads creation-then-snapshot. Unlike the seam writer this path HAS a human actor
      // (the admin approving kickoff) — no ADR-1030 exemption is needed or taken.
      await recordEngagementCreated(tx, {
        engagementId: parent.id,
        engagementType: 'project',
        actorUserId: input.approvingAdminUserId,
      });

      // BAL-330: snapshot the accepted proposal's live milestones into the new
      // engagement (same tx). A zero-milestone proposal → zero rows; the snapshot
      // audit still records `milestone_count: 0`. Milestones FK the SUPERTYPE id.
      const sources = await listByProposalTx(tx, input.sourceProposalId);
      await snapshotFromProposalTx(tx, {
        engagementId: parent.id,
        approvingAdminUserId: input.approvingAdminUserId,
        sources,
      });
      await recordDeliveryAudit(tx, {
        actorUserId: input.approvingAdminUserId,
        action: 'engagement.milestones_snapshotted',
        entityType: 'engagement',
        entityId: parent.id,
        engagementId: parent.id,
        metadata: { milestone_count: sources.length, source_proposal_id: input.sourceProposalId },
      });

      // Snapshot the accepted proposal's assumptions, exclusions and additional terms the
      // same way (same tx, FK to the supertype). A proposal with no clauses gives no rows, and
      // the ADR-1030 audit still records zero counts, as `milestones_snapshotted` does.
      const clauseSources = await listClausesByProposalTx(tx, input.sourceProposalId);
      await snapshotClausesFromProposalTx(tx, {
        engagementId: parent.id,
        approvingAdminUserId: input.approvingAdminUserId,
        sources: clauseSources,
      });
      const clauseCount = (kind: ProposalClause['kind']): number =>
        clauseSources.filter((clause) => clause.kind === kind).length;
      await recordDeliveryAudit(tx, {
        actorUserId: input.approvingAdminUserId,
        action: 'engagement.clauses_snapshotted',
        entityType: 'engagement',
        entityId: parent.id,
        engagementId: parent.id,
        metadata: {
          assumption_count: clauseCount('assumption'),
          exclusion_count: clauseCount('exclusion'),
          additional_term_count: clauseCount('additional_term'),
          source_proposal_id: input.sourceProposalId,
        },
      });

      /**
       * BAL-424 CARRY-OVER — THE PRE-SALES THREAD CONTINUES INTO DELIVERY.
       * `input.relationshipId` is the originating relationship (the provenance column
       * `project_engagements.relationship_id` this row is being written with — NOT
       * `engagements.relationship_id`, which does not exist), and kickoff ALWAYS supplies it,
       * so branch 1 of the shared rule is the live path here. The full rule, including why
       * `attachContext` rather than `ensureForContext` and why the fallback is not logged,
       * lives on `provisionEngagementConversationTx`.
       */
      await provisionEngagementConversationTx(tx, {
        engagementId: parent.id,
        relationshipId: input.relationshipId,
      });

      /**
       * BAL-616 CARRY-OVER — THE WON THREAD'S LIVE CALLS BECOME PROJECT CALLS (ADR-1046
       * amendment 2026-10-23). Every live, not-ended, not-cancelled `request_interaction` call
       * on the winning relationship gains a `project_call` context naming the new engagement,
       * and keeps its `request_interaction` row. Each meeting's owning company and delivering
       * expert are asserted unchanged across the re-anchor; a refusal throws and rolls this
       * whole kickoff back (fail closed — the request stays `accepted`). The full rule lives on
       * `reanchorRequestCallsToEngagementTx`.
       */
      const reanchoredMeetingIds = await reanchorRequestCallsToEngagementTx(tx, {
        relationshipId: input.relationshipId,
        engagementId: parent.id,
      });
      if (reanchoredMeetingIds.length > 0) {
        await recordDeliveryAudit(tx, {
          actorUserId: input.approvingAdminUserId,
          action: 'engagement.calls_reanchored',
          entityType: 'engagement',
          entityId: parent.id,
          engagementId: parent.id,
          metadata: {
            meeting_ids: reanchoredMeetingIds,
            relationship_id: input.relationshipId,
          },
        });
      }

      /**
       * BAL-431 / ADR-1048 §5 (Ruling 2) — AWARD CLOSURE. Every OTHER live track on this
       * request is now a LOSING track: it receives nothing new and keeps historical read of
       * everything shared before this instant. Stamped HERE, in the same transaction as the
       * lineage the ADR pairs it with, so the award's two effects are ATOMIC — a rolled-back
       * kickoff closes nobody.
       *
       * ⚠ FILE PLANE ONLY IN THIS PR. Messages, meetings and the thread stage are NOT adopted
       * onto this predicate (standing constraint 3); `deriveThreadStage` keeps its own
       * render-time rule, and the resulting kickoff-window divergence is deliberate — see the
       * `not_selected_at` docblock in `schema/request-origination.ts`.
       */
      const closedRelationshipIds = await markNotSelectedByAward(tx, {
        projectRequestId: input.requestId,
        winningRelationshipId: input.relationshipId,
        at: new Date(),
      });

      return {
        engagement: toProjectRow(parent, child),
        request,
        closedRelationshipIds,
        reanchoredMeetingIds,
      };
    });
  },

  /**
   * The live project engagement for a source project request, as its id and delivery-parent
   * `status` (BAL-331 deep-link resolution; BAL-616 reads the status so a completed or
   * cancelled project no longer offers a call booking the api would refuse) and its won
   * `relationshipId` (null once the relationship row is gone, `ON DELETE SET NULL`). CHILD-ROOTED,
   * joined to the LIVE parent — so it is project-only by construction. At most one live
   * project engagement per request (`project_engagement_request_unique_idx`, partial on
   * `project_request_id IS NOT NULL AND deleted_at IS NULL`), so this is deterministic.
   * Returns `undefined` for retainers / not-yet-approved requests / soft-deleted engagements.
   */
  async findByProjectRequestId(
    projectRequestId: string
  ): Promise<
    { id: string; status: Engagement['status']; relationshipId: string | null } | undefined
  > {
    const [row] = await db
      .select({
        id: projectEngagements.engagementId,
        status: engagements.status,
        relationshipId: projectEngagements.relationshipId,
      })
      .from(projectEngagements)
      .innerJoin(engagements, eq(engagements.id, projectEngagements.engagementId))
      .where(
        and(
          eq(projectEngagements.projectRequestId, projectRequestId),
          isNull(projectEngagements.deletedAt),
          isNull(engagements.deletedAt)
        )
      )
      .limit(1);
    return row;
  },

  /**
   * A live PROJECT hydrated with its LIVE milestones (ordered `sort_order` asc,
   * ties by id), its expert (user) and its nullable delivering agency (the pin — NULL pin
   * gives `deliveringAgency: null`), FLATTENED. Returns `undefined` when the engagement is
   * missing/soft-deleted OR is not a project (a Case id 404s the project workspace).
   */
  async findWithMilestones(id: string): Promise<ProjectEngagementWithMilestones | undefined> {
    const row = await queryProjectEngagementWithMilestones(id);
    return row === undefined || row === null ? undefined : foldWorkspaceRow(row);
  },

  /** Live, ordered milestones for an engagement (delegates to the milestone repo). */
  async listMilestones(engagementId: string): Promise<EngagementMilestone[]> {
    return engagementMilestonesRepository.listByEngagement(engagementId);
  },

  /**
   * All non-deleted PROJECT engagements for a party lens (company / expert /
   * platform), counterpart-hydrated (company name, project-request title, expert
   * person, nullable delivering agency) with derived milestone progress + a `lastActivityAt`
   * recency proxy, newest activity first. Returns EVERY non-deleted delivery status
   * (`active`, `pending_acceptance`, `completed`, `cancelled`) — the web A7 loader
   * owns render policy (excluding `completed` re-creates the "vanishes from inbox"
   * defect BAL-336 fixes; excluding `cancelled` leaves the client dedup rendering
   * a stale request row for a dead project). Two queries, independent of row count:
   * one relational graph + one grouped aggregate. Explicit `columns:` projections —
   * NEVER stripeConnectId / workosId / email / phone. Empty → `[]`.
   */
  async listPortfolio(
    scope:
      | { companyId: string }
      | { expertProfileId: string }
      | { agencyId: string }
      | { platform: true }
  ): Promise<PortfolioProjectEngagementView[]> {
    const rows = await queryPortfolioProjectEngagements(scope);
    if (rows.length === 0) {
      return [];
    }

    const folded = rows.map(foldPortfolioRow);
    const byId = await aggregateMilestoneProgress(folded.map((r) => r.id));

    const hydrated = folded.map((e) => {
      const agg = byId.get(e.id);
      const lastActivityAt = agg?.lastMilestoneActivityAt ?? e.activatedAt ?? e.createdAt;
      return {
        ...e,
        totalMilestones: agg?.totalMilestones ?? 0,
        completedMilestones: agg?.completedMilestones ?? 0,
        inProgressMilestones: agg?.inProgressMilestones ?? 0,
        lastActivityAt,
      };
    });

    hydrated.sort(
      (a, b) => (b.lastActivityAt?.getTime() ?? 0) - (a.lastActivityAt?.getTime() ?? 0)
    );
    return hydrated;
  },

  /**
   * Live project engagements per agency: not soft-deleted, `delivery_status` in
   * (`active`, `pending_acceptance`), pinned to the agency (the engagement's delivering
   * agency, fixed at creation — not the expert profile's current link). Agencies with none
   * are absent from the Map. An empty input returns an empty Map without querying.
   */
  async countLiveByAgency(agencyIds: string[]): Promise<Map<string, number>> {
    if (agencyIds.length === 0) {
      return new Map();
    }
    const rows = await db
      .select({ agencyId: engagements.deliveringAgencyId, total: count() })
      .from(projectEngagements)
      .innerJoin(engagements, eq(engagements.id, projectEngagements.engagementId))
      .where(
        and(
          inArray(engagements.deliveringAgencyId, agencyIds),
          isNull(engagements.deletedAt),
          isNull(projectEngagements.deletedAt),
          inArray(projectEngagements.deliveryStatus, ['active', 'pending_acceptance'])
        )
      )
      .groupBy(engagements.deliveringAgencyId);
    const byAgency = new Map<string, number>();
    for (const row of rows) {
      if (row.agencyId !== null) {
        byAgency.set(row.agencyId, row.total);
      }
    }
    return byAgency;
  },

  /**
   * The admin oversight list (BAL-335): EVERY non-deleted PROJECT engagement (all
   * delivery statuses) hydrated with its parties (client company, expert person,
   * nullable delivering agency, originating request) and derived milestone progress. Per row:
   * `totalMilestones`, `completedMilestones`, `inProgressMilestones` (over LIVE
   * milestones), and `lastActivityAt = MAX(GREATEST(started_at, completed_at))` over
   * live milestones, falling back to `activated_at` / `created_at` when there is no
   * milestone activity. Ordered by `lastActivityAt` desc.
   *
   * `opts.statuses` (optional) narrows to those DELIVERY statuses. ⚠ THE NARROW IS
   * APPLIED IN JS, on the flattened rows, immediately after the fold and BEFORE the
   * progress aggregate (so the aggregate's id list is already narrowed). It cannot be
   * SQL here: the discriminating column lives on the CHILD, and putting a `where` on a
   * Drizzle `one` relation LEFT-joins — non-matching parents come back with
   * `projectEngagement: null` and would hit the fold's throw. IF A FUTURE CALLER NEEDS
   * SQL-LEVEL NARROWING ON A LARGE TABLE, rebuild this read as an explicit
   * `innerJoin(projectEngagements)` core query plus a second hydration pass — do NOT
   * add a `where` to the nested relation. Costs nothing today: the only production
   * caller passes no arguments.
   *
   * `effectivePriceCents` adds each project's approved, live change-order deltas to
   * `price_cents`.
   *
   * Excludes soft-deleted engagements, milestones and change orders. Two batched
   * aggregates over the id list (no N+1). The parties projection is PII-safe.
   */
  async listAllWithProgress(opts?: {
    statuses?: readonly ProjectDeliveryStatus[];
  }): Promise<AdminProjectEngagementListItem[]> {
    const rows = await queryProjectEngagementsWithParties();
    if (rows.length === 0) {
      return [];
    }

    const folded = rows.map(foldAdminRow);
    const statuses = opts?.statuses;
    const narrowed =
      statuses !== undefined && statuses.length > 0
        ? folded.filter((r) => statuses.includes(r.status))
        : folded;
    if (narrowed.length === 0) {
      return [];
    }

    const ids = narrowed.map((r) => r.id);
    const progressById = await aggregateMilestoneProgress(ids);
    const deltaById = await aggregateApprovedPriceDeltas(ids);

    const items = narrowed.map((row) => {
      const progress = progressById.get(row.id);
      const lastActivityAt = progress?.lastMilestoneActivityAt ?? row.activatedAt ?? row.createdAt;
      return {
        ...row,
        effectivePriceCents: row.priceCents + (deltaById.get(row.id) ?? 0),
        totalMilestones: progress?.totalMilestones ?? 0,
        completedMilestones: progress?.completedMilestones ?? 0,
        inProgressMilestones: progress?.inProgressMilestones ?? 0,
        lastActivityAt,
      };
    });

    items.sort((a, b) => (b.lastActivityAt?.getTime() ?? 0) - (a.lastActivityAt?.getTime() ?? 0));
    return items;
  },

  /**
   * The D7 auto-accept sweep source: live projects whose `delivery_status =
   * 'pending_acceptance'` and `completion_requested_at <= cutoff`, oldest request
   * first. The CALLER computes `cutoff = now - AUTO_ACCEPT_DAYS` (the repo stays
   * policy-free). CHILD-ROOTED, so it rides `project_engagement_delivery_completion_idx`
   * and is TYPE-SCOPED FOR FREE — a Case can never be selected by the sweep.
   */
  async listPendingAutoAccept(cutoff: Date): Promise<ProjectEngagementRow[]> {
    const rows = await db
      .select({ parent: engagements, child: projectEngagements })
      .from(projectEngagements)
      .innerJoin(engagements, eq(engagements.id, projectEngagements.engagementId))
      .where(
        and(
          eq(projectEngagements.deliveryStatus, 'pending_acceptance'),
          lte(projectEngagements.completionRequestedAt, cutoff),
          isNull(projectEngagements.deletedAt),
          isNull(engagements.deletedAt)
        )
      )
      .orderBy(asc(projectEngagements.completionRequestedAt));

    return rows.map((r) => toProjectRow(r.parent, r.child));
  },

  /**
   * BAL-390 — the PROJECT half of the rating-nudge candidate scan: live projects whose
   * `accepted_at` falls in the HALF-OPEN band `(after, until]` and whose delivering
   * expert has not already been rated on that engagement.
   *
   * POLICY-FREE, exactly like `listPendingAutoAccept(cutoff)`: the CALLER computes the
   * band from `reviewNudgeBands(now)` in `@balo/shared/reviews`. The band width is
   * COUPLED to the sweep's cron period (both one hour) — see that module's warning.
   *
   * HALF-OPEN IS LOAD-BEARING. `>` on the lower edge and `<=` on the upper means two
   * consecutive hourly ticks partition the timeline with neither overlap (a duplicate
   * nudge) nor gap (a missed one). An anchor exactly at `after` belonged to the PREVIOUS
   * tick; one exactly at `until` belongs to this one.
   *
   * The "already rated" suppression is folded into SQL as a `NOT EXISTS` over LIVE
   * reviews for `(engagement, expert)`. That is what makes the AC "nudges stop once a
   * review exists" true by the candidate query no longer matching, rather than by any
   * cancellation code — there are no per-engagement scheduled jobs to cancel.
   *
   * ⚠ NOTE THE ABSENT REVIEWER PREDICATE — deliberate and RATIFIED 2026-08-06. Suppression
   * is ENGAGEMENT-level: one person's review ends the nudges for every other unrated
   * participant, because a rating is signal about the expert and one is enough to have it.
   * Live today (the accept email goes to the ACTING member, who need not be the owner), and
   * it widens to all attendees once BAL-134 writes `meeting_presence` (BAL-129 shipped
   * `POST /meetings` and writes no presence row). Adding a
   * `reviewer_user_id` term here is NOT the way to change it — this query does not know the
   * reviewer set; drop the `NOT EXISTS` entirely and let `filterUnratedReviewers` suppress.
   * Full reasoning and the worked example live in `review-nudge-sweep.ts`'s header.
   *
   * CHILD-ROOTED so it rides `project_engagement_accepted_at_idx` and is type-scoped for
   * free. Both parent and child `deleted_at` are guarded.
   */
  async listAcceptedBetween(after: Date, until: Date): Promise<RatingNudgeCandidate[]> {
    const rows = await db
      .select({
        engagementId: engagements.id,
        companyId: engagements.companyId,
        expertProfileId: engagements.expertProfileId,
        deliveringAgencyId: engagements.deliveringAgencyId,
        anchorAt: projectEngagements.acceptedAt,
        title: projectRequests.title,
      })
      .from(projectEngagements)
      .innerJoin(engagements, eq(engagements.id, projectEngagements.engagementId))
      // NULLABLE provenance (the retainer seam) → LEFT JOIN, and the title falls back.
      .leftJoin(projectRequests, eq(projectRequests.id, projectEngagements.projectRequestId))
      .where(
        and(
          gt(projectEngagements.acceptedAt, after),
          lte(projectEngagements.acceptedAt, until),
          isNull(projectEngagements.deletedAt),
          isNull(engagements.deletedAt),
          notExists(
            db
              .select({ one: sql`1` })
              .from(reviews)
              .where(
                and(
                  eq(reviews.engagementId, engagements.id),
                  eq(reviews.expertProfileId, engagements.expertProfileId),
                  isNull(reviews.deletedAt)
                )
              )
          )
        )
      )
      .orderBy(asc(projectEngagements.acceptedAt));

    return rows.flatMap((row) => {
      // `accepted_at` is NULLABLE on the column, but the band predicate above cannot
      // match NULL — this guard exists to satisfy the type, never to filter.
      if (row.anchorAt === null) {
        return [];
      }
      return [
        {
          engagementId: row.engagementId,
          engagementKind: 'project' as const,
          companyId: row.companyId,
          expertProfileId: row.expertProfileId,
          deliveringAgencyId: row.deliveringAgencyId,
          anchorAt: row.anchorAt,
          title: row.title ?? UNTITLED_ENGAGEMENT_LABEL,
        },
      ];
    });
  },

  // ── Delivery lifecycle transitions (BAL-330) ───────────────────────────
  // All run in `db.transaction`, lock the PARENT engagement FOR UPDATE then the
  // child, and `recordDeliveryAudit(tx, …)` in the SAME tx as the state change.
  // audit_events (BAL-344) has no engagement_id column → the shared helper folds the
  // engagement id into `metadata.engagementId`.

  /**
   * The expert requests completion (active → pending_acceptance). Guards, under the
   * engagement lock: delivery status is `active` (else
   * `InvalidEngagementTransitionError`) AND every LIVE milestone is `completed`. A
   * ZERO-milestone project passes vacuously (the retainer/embedded seam) — this is
   * DELIBERATE. Any incomplete live milestone → `MilestonesIncompleteError` (nothing
   * mutated). Clears any prior `change_request_note`. Returns the row plus
   * `priorChangeRounds`, the live change-request rounds before this request (0 on a first submission), read under the lock.
   * An open change order that is sent, or came from a client request, blocks the
   * request (`ChangeOrderPendingError`, nothing mutated); a fresh expert draft does not.
   *
   * NOTE the parent does NOT change: `pending_acceptance` projects to `'active'`.
   */
  async requestCompletion(input: {
    engagementId: string;
    userId: string;
  }): Promise<ProjectEngagementRow & { priorChangeRounds: number }> {
    return db.transaction(async (tx) => {
      await lockProjectForTransition(tx, input.engagementId, 'pending_acceptance');

      const blocker = await findMarkReadyBlockerTx(tx, input.engagementId);
      if (blocker !== null) {
        throw new ChangeOrderPendingError(input.engagementId, blocker.status);
      }

      // Under the engagement lock (single-writer gate): read live milestones and
      // require every one completed. Zero milestones ⇒ vacuously allowed.
      const liveMilestones = await tx
        .select({ status: engagementMilestones.status })
        .from(engagementMilestones)
        .where(
          and(
            eq(engagementMilestones.engagementId, input.engagementId),
            isNull(engagementMilestones.deletedAt)
          )
        );
      const outstanding = liveMilestones.filter((m) => m.status !== 'completed').length;
      if (outstanding > 0) {
        throw new MilestonesIncompleteError(input.engagementId, outstanding);
      }

      const advanced = await advanceProjectDelivery(tx, {
        engagementId: input.engagementId,
        to: 'pending_acceptance',
        expectedFrom: 'active',
        set: {
          completionRequestedByUserId: input.userId,
          completionRequestedAt: new Date(),
          changeRequestNote: null,
        },
      });

      await recordDeliveryAudit(tx, {
        actorUserId: input.userId,
        action: 'engagement.completion_requested',
        entityType: 'engagement',
        entityId: input.engagementId,
        engagementId: input.engagementId,
        metadata: { from: 'active', to: 'pending_acceptance' },
      });
      const priorChangeRounds = await countLiveChangeRequestsTx(tx, input.engagementId);
      return { ...advanced, priorChangeRounds };
    });
  },

  /**
   * Withdraw a completion request (pending_acceptance → active). Clears the
   * completion-request stamps. Illegal from any non-`pending_acceptance` delivery
   * status (`InvalidEngagementTransitionError`, via `expectedFrom`).
   */
  async withdrawCompletionRequest(input: {
    engagementId: string;
    userId: string;
  }): Promise<ProjectEngagementRow> {
    return db.transaction(async (tx) => {
      const advanced = await advanceProjectDelivery(tx, {
        engagementId: input.engagementId,
        to: 'active',
        expectedFrom: 'pending_acceptance',
        set: {
          completionRequestedByUserId: null,
          completionRequestedAt: null,
        },
      });

      await recordDeliveryAudit(tx, {
        actorUserId: input.userId,
        action: 'engagement.completion_withdrawn',
        entityType: 'engagement',
        entityId: input.engagementId,
        engagementId: input.engagementId,
        metadata: { from: 'pending_acceptance', to: 'active' },
      });
      return advanced;
    });
  },

  /**
   * Accept a completion request (pending_acceptance → completed). Discriminated
   * union: the `client` path carries the accepting `userId`; the `auto` path
   * (D7 sweep) type-CANNOT supply a user — `accepted_by_user_id` and the audit actor
   * are both NULL. `accepted_at` is the completion timestamp (no `completed_at`).
   *
   * The clearest two-table write: the child gets the acceptance stamps, the PARENT
   * flips to `'completed'`.
   */
  async acceptCompletion(
    input: { engagementId: string } & ({ method: 'client'; userId: string } | { method: 'auto' })
  ): Promise<ProjectEngagementRow> {
    return db.transaction(async (tx) => {
      const actorUserId = input.method === 'client' ? input.userId : null;

      const advanced = await advanceProjectDelivery(tx, {
        engagementId: input.engagementId,
        to: 'completed',
        expectedFrom: 'pending_acceptance',
        set: {
          acceptedByUserId: actorUserId,
          acceptedAt: new Date(),
          acceptanceMethod: input.method,
        },
      });

      await recordDeliveryAudit(tx, {
        actorUserId,
        action: 'engagement.accepted',
        entityType: 'engagement',
        entityId: input.engagementId,
        engagementId: input.engagementId,
        metadata: { from: 'pending_acceptance', to: 'completed', acceptance_method: input.method },
      });
      return advanced;
    });
  },

  /**
   * The client requests changes instead of accepting (pending_acceptance → active),
   * writing one durable ROUND (BAL-621). Illegal from any non-`pending_acceptance`
   * delivery status. `note` is required by the type (emptiness is validated at the web
   * boundary). In ONE transaction:
   *
   *  1. Flip the project back to `active` (locks engagement → child) and write the
   *     legacy `change_request_*` columns as the latest-round projection, clearing the
   *     completion-request stamps.
   *  2. Lock the tagged milestones (deduped) FOR UPDATE, ordered by id, under the
   *     engagement lock. Any id that is not a LIVE milestone of this engagement →
   *     {@link ChangeRequestMilestoneMismatchError} and the whole round rolls back.
   *  3. Insert the round (`requested_at` = the legacy `change_requested_at`) and one
   *     tag row per tagged milestone.
   *  4. Audit `engagement.changes_requested` with the round id, tagged ids and round
   *     number, then reopen every tagged milestone that is `completed`
   *     (`revertMilestoneTx`, audited with `change_request_id`). An untagged round
   *     reopens nothing.
   *
   * LOCK ORDER is the house order — engagement → child → milestones — so a concurrent
   * milestone transition (which locks the engagement first) queues behind the round
   * and sees the reopened rows.
   */
  async requestChanges(input: {
    engagementId: string;
    userId: string;
    note: string;
    milestoneIds?: readonly string[];
  }): Promise<ProjectEngagementRow & { changeRequest: ChangeRequestRoundResult }> {
    return db.transaction(async (tx) => {
      const now = new Date();
      const advanced = await advanceProjectDelivery(tx, {
        engagementId: input.engagementId,
        to: 'active',
        expectedFrom: 'pending_acceptance',
        set: {
          changeRequestNote: input.note,
          changeRequestedByUserId: input.userId,
          changeRequestedAt: now,
          completionRequestedByUserId: null,
          completionRequestedAt: null,
        },
      });

      const tagged = await lockTaggedMilestonesTx(tx, input.engagementId, input.milestoneIds);

      const [round] = await tx
        .insert(projectChangeRequests)
        .values({
          engagementId: input.engagementId,
          note: input.note,
          requestedByUserId: input.userId,
          requestedAt: now,
        })
        .returning({ id: projectChangeRequests.id });
      if (round === undefined) {
        throw new Error(`Failed to record change request: ${input.engagementId}`);
      }
      if (tagged.length > 0) {
        await tx.insert(projectChangeRequestMilestones).values(
          tagged.map((milestone) => ({
            changeRequestId: round.id,
            engagementMilestoneId: milestone.id,
          }))
        );
      }

      const roundNumber = await countLiveChangeRequestsTx(tx, input.engagementId);

      await recordDeliveryAudit(tx, {
        actorUserId: input.userId,
        action: 'engagement.changes_requested',
        entityType: 'engagement',
        entityId: input.engagementId,
        engagementId: input.engagementId,
        metadata: {
          from: 'pending_acceptance',
          to: 'active',
          note: input.note,
          change_request_id: round.id,
          tagged_milestone_ids: tagged.map((milestone) => milestone.id),
          round_number: roundNumber,
        },
      });

      // One revert at a time: the transaction has a single connection, and `tagged` order is
      // the revert order.
      const revertedMilestoneIds = await mapWithConcurrency(
        tagged.filter((milestone) => milestone.status === 'completed'),
        1,
        async (milestone) => {
          await revertMilestoneTx(tx, {
            milestone,
            userId: input.userId,
            extraMetadata: { change_request_id: round.id },
          });
          return milestone.id;
        }
      );

      // Display order. `tagged` arrives id-ordered and the sort is stable, so ties on
      // `sort_order` keep the id order — the same tie-break as every milestone list.
      const taggedMilestones = [...tagged]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((milestone) => ({ id: milestone.id, title: milestone.title }));

      return {
        ...advanced,
        changeRequest: { id: round.id, roundNumber, taggedMilestones, revertedMilestoneIds },
      };
    });
  },

  /**
   * Cancel a project (active | pending_acceptance → cancelled). Captures the
   * `from` delivery status under the lock for the audit metadata; NO `expectedFrom`
   * (two legal sources). Terminal statuses (completed/cancelled) →
   * `InvalidEngagementTransitionError`. `reason` is required by the type.
   *
   * PROJECT-ONLY: a Case's terminal state is `completed` + `closed_*`, never
   * `cancelled`, so `engagements.status = 'cancelled'` has exactly one writer and it
   * is this one.
   */
  async cancelEngagement(input: {
    engagementId: string;
    userId: string;
    reason: string;
  }): Promise<ProjectEngagementRow> {
    return db.transaction(async (tx) => {
      const { child } = await lockProjectForTransition(tx, input.engagementId, 'cancelled');
      const from = child.deliveryStatus;

      const advanced = await advanceProjectDelivery(tx, {
        engagementId: input.engagementId,
        to: 'cancelled',
        set: {
          cancelledByUserId: input.userId,
          cancelledAt: new Date(),
          cancellationReason: input.reason,
        },
      });

      await recordDeliveryAudit(tx, {
        actorUserId: input.userId,
        action: 'engagement.cancelled',
        entityType: 'engagement',
        entityId: input.engagementId,
        engagementId: input.engagementId,
        metadata: { from, to: 'cancelled', reason: input.reason },
      });
      return advanced;
    });
  },
};
