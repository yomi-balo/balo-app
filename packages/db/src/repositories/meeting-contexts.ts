import { mapWithConcurrency } from '@balo/shared/async';
import { and, asc, eq, gt, inArray, isNull, notInArray, or, sql, type SQL } from 'drizzle-orm';
import {
  findPrimaryMeetingContextRepoint,
  MEETING_CLOSED_TO_JOIN,
  resolveContextOwner,
  selectPrimaryMeetingContext,
  type MeetingContextOwnerReads,
  type PrimaryMeetingContext,
} from '@balo/shared/meetings';
import { db } from '../client';
import {
  auditEvents,
  creditSessions,
  engagements,
  meetingContexts,
  meetings,
  projectRequests,
  requestExpertRelationships,
  type Meeting,
  type MeetingContext,
  type MeetingContextType,
} from '../schema';
import { isUniqueViolation } from './experts';
import { assertProjectionExpertUnchangedTx } from './_shared/consultation-projection';
import type { DbExecutor } from './_shared/db-executor';
import {
  MEETING_SCHEDULING_AUDIT_ACTIONS,
  type MeetingAuditEntityType,
} from './_shared/meeting-audit';

/** The case-inactivity seam's three meeting anchors for ONE case engagement. */
export interface ConsultationTimestamps {
  lastCompletedConsultationAt: Date | null;
  nextScheduledConsultationAt: Date | null;
  /** The newest booking, reschedule or cancellation of a live case meeting (BAL-572). */
  lastSchedulingActivityAt: Date | null;
}

/** Every meeting audit row's `entity_type`. */
const MEETING_AUDIT_ENTITY_TYPE: MeetingAuditEntityType = 'meeting';

/**
 * `context_id` is NULLABLE (an `admin` meeting has no subject), and `= NULL` is never
 * TRUE — so every read that filters on it must branch to `IS NULL`.
 */
function contextIdMatches(contextId: string | null): SQL | undefined {
  return contextId === null
    ? isNull(meetingContexts.contextId)
    : eq(meetingContexts.contextId, contextId);
}

/** An aggregate timestamp as it may actually arrive from a raw `sql` fragment. */
type AggregateTimestamp = Date | string | null;

/**
 * Normalize an aggregate timestamp back to a `Date`. The postgres-js driver parses a
 * `timestamptz` column to a `Date`, but an aggregate expression reached through a raw
 * `sql` fragment is typed by US, not by the driver — so narrow defensively rather than
 * asserting (memory `reference_jsonb_date_type_lie`: a type that merely CLAIMS `Date` is
 * how string-typed timestamps leak into callers).
 */
function toDate(value: AggregateTimestamp): Date | null {
  if (value === null) {
    return null;
  }
  return value instanceof Date ? value : new Date(value);
}

/**
 * Thrown by `attach` when a meeting already has an `admin` context row. A NAMED error so
 * BAL-129/BAL-134 branch on a type instead of string-matching driver SQLSTATEs.
 */
export class MeetingAdminContextExistsError extends Error {
  constructor(public readonly meetingId: string) {
    super(`Meeting ${meetingId} already has an admin context (meeting_context_admin_uq)`);
    this.name = 'MeetingAdminContextExistsError';
  }
}

/**
 * Thrown by `attach` (BAL-469) when a genuinely-new context row would REPOINT the meeting's
 * primary context — `selectPrimaryMeetingContext` resolved `ok` to `from` before the insert
 * and resolves `ok` to a DIFFERENT `to` after it. A NAMED error, not `…TenancyFlipError`: the
 * guard compares the primary CONTEXT, never a company — see `findPrimaryMeetingContextRepoint`
 * and the `attach` docblock for why that is sufficient.
 *
 * ⚠⚠ `from` AND `to` ARE LOG-ONLY. THEY MUST NEVER BE RETURNED ON THE WIRE. Both are derived
 * from `before` — rows that already existed on the TARGET meeting — so `from` in particular can
 * name another tenant's `engagements.id` / `project_requests.id`. That UUID feeds straight into
 * `listMeetingsForContext`, which — per this table's own schema docblock — returns another
 * tenant's meetings INCLUDING `join_url` / `daily_room_name` (call-join credentials). A caller
 * MUST authorize against the MEETING before this error is even reachable (the `contextId` being
 * attached is not enough — see the module-level obligation below); and the wire response for
 * this error MUST collapse to the same opaque literal a non-existent meeting produces, exactly
 * like `MeetingAdminContextExistsError`'s sibling treatment and the BAL-129 precedent (one
 * denial, no distinct reason literal, unless the caller has already authorized against the
 * meeting) — the repoint shape (`meetingId`, `from`, `to`) goes to the log only.
 */
export class MeetingPrimaryContextRepointedError extends Error {
  constructor(
    public readonly meetingId: string,
    public readonly from: PrimaryMeetingContext,
    public readonly to: PrimaryMeetingContext
  ) {
    super(`Attaching this context would repoint meeting ${meetingId}'s primary context (BAL-469)`);
    this.name = 'MeetingPrimaryContextRepointedError';
  }
}

/**
 * BAL-469 — refuses an `attach` that REPOINTS a meeting's primary context. See guard 1 on
 * `attach`'s own docblock for the full rationale; this is deliberately a MODULE-PRIVATE
 * sibling to `assertProjectionExpertUnchangedTx`, not an export, because its behaviour is
 * enforced and pinned entirely through `attach`.
 *
 * One `select` from `meetingContexts`, executed on `exec` (the transaction), so it sees the
 * row the insert just added. `after` is every live row; `before` is `after` minus the row
 * whose id is `insertedContextRowId` — deriving `before` by ROW ID (not by re-deriving the
 * triple) is exact and needs no reasoning about the partial unique index, because the insert
 * added exactly one row and nothing else in the transaction has touched this table.
 *
 * ⚠ ONE READ, NOT TWO. Reading `before` in a separate pre-insert select would work equally,
 * but costs a second round trip and a second consistency argument for no benefit — the
 * insert's own returned id is all `before` needs to be excluded.
 */
async function assertPrimaryContextUnchangedTx(
  exec: DbExecutor,
  meetingId: string,
  insertedContextRowId: string
): Promise<void> {
  const after = await exec
    .select({
      id: meetingContexts.id,
      contextType: meetingContexts.contextType,
      contextId: meetingContexts.contextId,
    })
    .from(meetingContexts)
    .where(and(eq(meetingContexts.meetingId, meetingId), isNull(meetingContexts.deletedAt)));

  const before = after.filter((row) => row.id !== insertedContextRowId);

  const repoint = findPrimaryMeetingContextRepoint(before, after);
  if (repoint !== null) {
    throw new MeetingPrimaryContextRepointedError(meetingId, repoint.from, repoint.to);
  }
}

/** Why {@link reanchorRequestCallsToEngagementTx} refused ONE meeting. */
export type MeetingReanchorRefusalReason =
  /** The meeting had no resolvable primary context (or owner) before the re-anchor. */
  | 'no_primary_before'
  /** After the insert the primary is not `{ project_call, engagementId }`, or names no owner. */
  | 'not_engagement_after'
  /** The engagement's company is not the company the meeting already named. */
  | 'company_changed'
  /** The engagement's delivering expert is not the expert the meeting already named. */
  | 'expert_changed';

/**
 * Thrown by {@link reanchorRequestCallsToEngagementTx} when re-anchoring a meeting would change
 * who owns it, or would not make the engagement its primary context. The throw rolls back the
 * caller's whole transaction (the kickoff), so a refused re-anchor never leaves a half-moved call.
 *
 * ⚠ `meetingId` AND `reason` ARE LOG-ONLY — the same posture as
 * {@link MeetingPrimaryContextRepointedError}. The wire answer for this error is the caller's
 * generic failure copy, never a distinct reason literal.
 */
export class MeetingReanchorOwnerMismatchError extends Error {
  constructor(
    public readonly meetingId: string,
    public readonly reason: MeetingReanchorRefusalReason
  ) {
    super(`Re-anchoring meeting ${meetingId} onto its project engagement was refused: ${reason}`);
    this.name = 'MeetingReanchorOwnerMismatchError';
  }
}

/** Every live context row of ONE meeting, read on `exec`, with its BAL-702 discovery pin. */
async function liveContextRowsTx(
  exec: DbExecutor,
  meetingId: string
): Promise<
  Array<{
    contextType: MeetingContextType;
    contextId: string | null;
    pinnedExpertProfileId: string | null;
  }>
> {
  return exec
    .select({
      contextType: meetingContexts.contextType,
      contextId: meetingContexts.contextId,
      pinnedExpertProfileId: meetingContexts.pinnedExpertProfileId,
    })
    .from(meetingContexts)
    .where(and(eq(meetingContexts.meetingId, meetingId), isNull(meetingContexts.deletedAt)));
}

/**
 * The owner rule's three reads, bound to `exec`. Mirrors `REPOSITORY_READS`
 * (`_shared/meeting-context-owner.ts`) — each filters `deleted_at IS NULL`, the injector's
 * obligation — but reads through the transaction, because the engagement the re-anchor points at
 * was inserted in that same uncommitted transaction and the base `db` cannot see it. Like that
 * binding, the relationship read is the RETAINED one: a handed-over track (BAL-702) still names
 * its owner.
 */
function ownerReadsTx(exec: DbExecutor): MeetingContextOwnerReads {
  return {
    findEngagement: async (engagementId) => {
      const [row] = await exec
        .select({
          companyId: engagements.companyId,
          expertProfileId: engagements.expertProfileId,
          deliveringAgencyId: engagements.deliveringAgencyId,
        })
        .from(engagements)
        .where(and(eq(engagements.id, engagementId), isNull(engagements.deletedAt)))
        .limit(1);
      return row;
    },
    findProjectRequest: async (projectRequestId) => {
      const [row] = await exec
        .select({
          companyId: projectRequests.companyId,
          expertProfileId: projectRequests.expertProfileId,
        })
        .from(projectRequests)
        .where(and(eq(projectRequests.id, projectRequestId), isNull(projectRequests.deletedAt)))
        .limit(1);
      return row;
    },
    findRelationship: async (relationshipId) => {
      const [row] = await exec
        .select({
          projectRequestId: requestExpertRelationships.projectRequestId,
          expertProfileId: requestExpertRelationships.expertProfileId,
        })
        .from(requestExpertRelationships)
        .where(
          and(
            eq(requestExpertRelationships.id, relationshipId),
            isNull(requestExpertRelationships.deletedAt)
          )
        )
        .limit(1);
      return row;
    },
  };
}

/**
 * BAL-616 (ADR-1046 amendment 2026-10-23) — THE ONE SANCTIONED PRIMARY RE-ANCHOR. At kickoff,
 * the won relationship's live calls become project calls: every meeting with a live
 * `request_interaction` context naming `relationshipId`, not soft-deleted and not
 * `ended`/`cancelled`, gains a `project_call` context naming `engagementId`. Precedence 100 over
 * 50 makes the engagement its primary context. The `request_interaction` row is KEPT (the
 * multi-context pattern), so the meeting still reads from the relationship's side.
 *
 * ⚠ BOOKING-VS-KICKOFF RACE. The booking path takes no request lock, so a call committed after
 * kickoff's re-anchor read stays `request_interaction`-only. It still shows on the request page
 * and in Up next, but a `project_call` cap does not count it. Accepted, low impact.
 *
 * ⚠ TRANSACTION-ONLY, AND ITS ONLY CALLER IS `materializeFromKickoff`. Every read and write
 * runs on `tx`: the engagement row was inserted earlier in that same transaction.
 *
 * ⚠ WHY NOT `meetingContextsRepository.attach`. `attach` opens its own `db.transaction`, and
 * its guard 1 (`assertPrimaryContextUnchangedTx`) refuses exactly this insert by design — the
 * primary moves from `{request_interaction, R}` to `{project_call, E}`. That repoint is allowed
 * HERE, and only here, because the two things a repoint can change are asserted invariant for
 * every meeting, before and after the insert:
 *   · the OWNING COMPANY — `resolveContextOwner` on the old and the new primary (the ONE owner
 *     rule, never a second walk) must name the same `companyId`;
 *   · the DELIVERING EXPERT — the same rule must name the same `expertProfileId`, and then
 *     `assertProjectionExpertUnchangedTx` (BAL-428) re-checks the booked projection.
 * Any other outcome throws {@link MeetingReanchorOwnerMismatchError} (or the projection guard's
 * `MeetingExpertAmbiguousError`) and the whole kickoff rolls back.
 *
 * The status filter is by STATUS, not by clock: `packages/db` holds no "upcoming" rule. A
 * scheduled call whose start time has passed is still carried over.
 *
 * IDEMPOTENT: the insert uses `attach`'s `onConflictDoNothing` arbiter, so a meeting that
 * already carries the `project_call` row gains nothing and is still returned.
 *
 * @returns every re-anchored meeting id, in `scheduled_start, id` order.
 */
export async function reanchorRequestCallsToEngagementTx(
  tx: DbExecutor,
  input: { relationshipId: string; engagementId: string }
): Promise<string[]> {
  const candidates = await tx
    .selectDistinct({ meetingId: meetings.id, scheduledStart: meetings.scheduledStart })
    .from(meetingContexts)
    .innerJoin(meetings, eq(meetings.id, meetingContexts.meetingId))
    .where(
      and(
        eq(meetingContexts.contextType, 'request_interaction'),
        eq(meetingContexts.contextId, input.relationshipId),
        isNull(meetingContexts.deletedAt),
        isNull(meetings.deletedAt),
        notInArray(meetings.status, [...MEETING_CLOSED_TO_JOIN])
      )
    )
    .orderBy(asc(meetings.scheduledStart), asc(meetings.id));

  const reads = ownerReadsTx(tx);
  // Concurrency 1: every statement runs on the one transaction connection, in list order, and
  // the first refusal stops the loop.
  await mapWithConcurrency(candidates, 1, ({ meetingId }) =>
    reanchorOneMeetingTx(tx, reads, meetingId, input.engagementId)
  );
  return candidates.map(({ meetingId }) => meetingId);
}

/** One meeting of {@link reanchorRequestCallsToEngagementTx}: insert, then assert ownership. */
async function reanchorOneMeetingTx(
  tx: DbExecutor,
  reads: MeetingContextOwnerReads,
  meetingId: string,
  engagementId: string
): Promise<void> {
  const primaryBefore = selectPrimaryMeetingContext(await liveContextRowsTx(tx, meetingId));
  if (!primaryBefore.ok) {
    throw new MeetingReanchorOwnerMismatchError(meetingId, 'no_primary_before');
  }
  const ownerBefore = await resolveContextOwner(primaryBefore.context, reads);
  if (ownerBefore.outcome !== 'resolved') {
    throw new MeetingReanchorOwnerMismatchError(meetingId, 'no_primary_before');
  }

  await tx
    .insert(meetingContexts)
    .values({ meetingId, contextType: 'project_call', contextId: engagementId })
    .onConflictDoNothing({
      target: [meetingContexts.meetingId, meetingContexts.contextType, meetingContexts.contextId],
      where: isNull(meetingContexts.deletedAt), // predicate MUST match the index exactly
    });

  const primaryAfter = selectPrimaryMeetingContext(await liveContextRowsTx(tx, meetingId));
  if (
    !primaryAfter.ok ||
    primaryAfter.context.contextType !== 'project_call' ||
    primaryAfter.context.contextId !== engagementId
  ) {
    throw new MeetingReanchorOwnerMismatchError(meetingId, 'not_engagement_after');
  }
  const ownerAfter = await resolveContextOwner(primaryAfter.context, reads);
  if (ownerAfter.outcome !== 'resolved') {
    throw new MeetingReanchorOwnerMismatchError(meetingId, 'not_engagement_after');
  }

  if (ownerAfter.owner.companyId !== ownerBefore.owner.companyId) {
    throw new MeetingReanchorOwnerMismatchError(meetingId, 'company_changed');
  }
  if (ownerAfter.owner.expertProfileId !== ownerBefore.owner.expertProfileId) {
    throw new MeetingReanchorOwnerMismatchError(meetingId, 'expert_changed');
  }

  await assertProjectionExpertUnchangedTx(tx, meetingId);
}

/**
 * BAL-702 — remove the won relationship's `request_interaction` context from the given meetings
 * of a delivered project, after the engagement's expert changed (BAL-686). Such a call carries
 * `{project_call, engagement}` (the primary) beside `{request_interaction, relationship}`, and
 * the relationship still names the former expert, so the two contexts disagree about who the
 * call is with.
 *
 * It removes a NON-PRIMARY row, with the primary context asserted unchanged on both sides: the
 * closure BAL-471 names for `detach` ("the same `findPrimaryMeetingContextRepoint` call"), done
 * here as an explicit before/after assertion so nothing is repointed. `detach` itself keeps its
 * zero production callers. A meeting whose primary is not `{project_call, engagementId}`, before
 * or after, throws {@link MeetingReanchorOwnerMismatchError} and the caller's transaction rolls
 * back. A meeting that carries no live `{request_interaction, relationshipId}` row is passed
 * over and not counted.
 *
 * @returns the number of context rows removed.
 */
export async function detachWonThreadRequestInteractionsTx(
  tx: DbExecutor,
  input: { engagementId: string; relationshipId: string; meetingIds: readonly string[] }
): Promise<number> {
  // Concurrency 1: every statement runs on the one transaction connection, in list order.
  const removed = await mapWithConcurrency([...input.meetingIds], 1, (meetingId) =>
    detachOneWonThreadContextTx(tx, meetingId, input)
  );
  return removed.reduce((total, count) => total + count, 0);
}

function primaryIsEngagementCall(
  primary: ReturnType<typeof selectPrimaryMeetingContext>,
  engagementId: string
): boolean {
  return (
    primary.ok &&
    primary.context.contextType === 'project_call' &&
    primary.context.contextId === engagementId
  );
}

/**
 * One meeting of {@link detachWonThreadRequestInteractionsTx}. Returns 1 when a row was removed
 * and 0 when the meeting carries no live won-thread row, which is checked before the primary
 * context is asserted so a kickoff call (no `request_interaction`) is passed over.
 */
async function detachOneWonThreadContextTx(
  tx: DbExecutor,
  meetingId: string,
  input: { engagementId: string; relationshipId: string }
): Promise<number> {
  const wonThreadRow = and(
    eq(meetingContexts.meetingId, meetingId),
    eq(meetingContexts.contextType, 'request_interaction'),
    eq(meetingContexts.contextId, input.relationshipId),
    isNull(meetingContexts.deletedAt)
  );
  const [carried] = await tx
    .select({ id: meetingContexts.id })
    .from(meetingContexts)
    .where(wonThreadRow)
    .limit(1);
  if (carried === undefined) return 0;

  const before = selectPrimaryMeetingContext(await liveContextRowsTx(tx, meetingId));
  if (!primaryIsEngagementCall(before, input.engagementId)) {
    throw new MeetingReanchorOwnerMismatchError(meetingId, 'no_primary_before');
  }
  const now = new Date();
  const removed = await tx
    .update(meetingContexts)
    .set({ deletedAt: now, updatedAt: now })
    .where(wonThreadRow)
    .returning({ id: meetingContexts.id });
  const after = selectPrimaryMeetingContext(await liveContextRowsTx(tx, meetingId));
  if (!primaryIsEngagementCall(after, input.engagementId)) {
    throw new MeetingReanchorOwnerMismatchError(meetingId, 'not_engagement_after');
  }
  return removed.length;
}

/**
 * `meetingContextsRepository` (BAL-418 / ADR-1045 §2) — the polymorphic seam's read/write
 * surface, plus THE BAL-425 SEAM (`consultationTimestampsForEngagements`).
 *
 * ⚠⚠ EVERY METHOD HERE TAKES AN UNVALIDATED, UNCONSTRAINED `contextId`. `context_id` has
 * NO FK (it is polymorphic) and there is no RLS behind it, so a uuid belonging to ANOTHER
 * TENANT does not raise `23503` — it **succeeds silently**. `listMeetingsForContext` would
 * hand back another tenant's meetings including `join_url`/`daily_room_name` (call-join
 * credentials); `attach` would forge a context row that feeds
 * `consultationTimestampsForEngagements` and hold a victim's case open via `isCaseInactive`
 * for as long as that forged `scheduled_start` stays in the future — renewable at will by
 * forging another — and, since BAL-572, for 30 days after the forged meeting's newest
 * scheduling audit row or in-call upload.
 *
 * EVERY CALLER MUST resolve the context's owning party and check `hasCapability` BEFORE
 * passing `contextId` in. That check belongs in the service / server-action layer, not
 * here — authorization is capability-based and resolved at the call site (ADR-1029), so a
 * gate inside a repository would be the deviation. The full statement of this obligation,
 * with the named downstream owners (BAL-129, BAL-421, the inactivity sweep, and BAL-424 by
 * inheritance), lives on the table in `schema/meeting-contexts.ts`.
 */
export const meetingContextsRepository = {
  /**
   * Attach ONE context to a meeting.
   *
   * IDEMPOTENT FOR A NON-ADMIN CONTEXT: the `onConflictDoNothing` arbiter matches
   * `meeting_context_unique_idx` EXACTLY — target `(meeting_id, context_type, context_id)`
   * with predicate `deleted_at IS NULL` — so re-attaching the same triple returns the
   * EXISTING row instead of a duplicate.
   *
   * ⚠ NOT IDEMPOTENT FOR `admin` (`contextId === null`), by design: NULLs are DISTINCT in
   * the triple index, so a second admin attach does not hit that arbiter — it hits
   * `meeting_context_admin_uq`. That guard is the whole point (ONE admin context per
   * meeting); swallowing it would silently re-admit the duplicate the index exists to stop.
   * The violation is surfaced as a NAMED `MeetingAdminContextExistsError` so BAL-129/BAL-134
   * branch on a type rather than string-matching driver SQLSTATEs.
   *
   * The insert runs in its own transaction so that conflict is contained in a SAVEPOINT: an
   * expected, named control-flow error must not poison an ambient caller transaction (which
   * a bare `23505` would, leaving every later statement failing `25P02`).
   *
   * ⚠ TWO GUARDS RUN ON A GENUINELY-NEW ROW, AND THEY ANSWER DIFFERENT QUESTIONS. Both run
   * inside the insert's own transaction, so either throw rolls the attach back.
   *
   *   1. `assertPrimaryContextUnchangedTx` (BAL-469) — THE MEETING'S ANCHOR. An attach may
   *      ESTABLISH a primary context (a meeting that had none, or whose contexts were
   *      ambiguous) and it may DISSOLVE one (a second top-tier subject makes
   *      `selectPrimaryMeetingContext` answer `ambiguous`, which every reader of that rule
   *      treats as a denial — so the meeting names NO company rather than the wrong one). It
   *      may NEVER REPOINT one: primary resolved to P before, resolves to a DIFFERENT Q
   *      after ⇒ `MeetingPrimaryContextRepointedError`.
   *      WHY THAT IS THE TENANCY GUARANTEE, WITHOUT READING A COMPANY: the owning company is
   *      a pure function of the primary context (`selectPrimaryMeetingContext` →
   *      `resolveContextOwner`), and an attach writes none of the tables that function reads.
   *      So ACROSS A SINGLE `attach`, if the primary cannot be repointed, the named company can
   *      only go "some" → "none" or "none" → "some" — never X → Y. That is the hazard
   *      `_shared/meeting-context-owner.ts` documented and could not catch from the read side:
   *      its `expectedExpertProfileId` compares the EXPERT, which the hazard leaves unchanged
   *      by construction.
   *      ⚠⚠ THAT GUARANTEE IS PER-`attach` CALL, NOT PER-MEETING. `detach` IS A SEPARATE WRITER
   *      OF `meeting_contexts` AND IS NOT GUARDED BY ANYTHING HERE — see `detach`'s own
   *      docblock below for the two reachable sequences (a bare detach of the current winner,
   *      and an attach-to-ambiguous followed by a detach of the original winner) that compose
   *      into exactly the X → Y flip this guard refuses in one step. Neither is closed by this
   *      ticket; both are named residuals, not oversights.
   *      ⚠ THIS GUARD SECURES THE ANCHOR, NOT MEMBERSHIP. `listMeetingsForContext` matches ANY
   *      live context row regardless of tier, so attaching a LOWER-tier context the caller owns
   *      underneath a victim meeting's tier-100 primary is ALLOWED by this rule (it is a
   *      dissolve-safe, establish-safe shape by the table above) and hands the attacker a read
   *      of that victim meeting's `join_url` / `daily_room_name` through the reverse read. That
   *      is a pre-existing, loudly-documented gap (the module-level obligation above) whose
   *      closure is the CALLER'S — this guard was never meant to, and does not, close it.
   *      ⚠ IT DELIBERATELY DOES NOT READ `consultations`. Guard 2 returns early when a meeting
   *      has no live projection row; folding this into it would inherit that early return and
   *      leave every UNBOOKED meeting un-gated. Two guards, two scopes, one transaction.
   *      ⚠ THE ESTABLISHING ARM'S OBLIGATION IS ON THE MEETING, NOT THE CONTEXT. `none → ok`
   *      is ALLOWED — nothing was named before, so nothing is repointed — which also means an
   *      `admin`-only (platform-axis, ADR-1035) meeting can be captured onto an engagement:
   *      `admin` scores 0 and is dropped, there is no projection row, so NEITHER guard fires,
   *      and the meeting resolves to the attacher's own context, handing its delivering expert
   *      `host_meetings` on a meeting they never legitimately owned. The module-level
   *      obligation above names the party owning the CONTEXT being attached, which the
   *      attacker legitimately owns; the obligation that actually binds on an establishing
   *      attach is on the MEETING being captured, and a caller must resolve and authorize
   *      against THAT before calling `attach`, not merely against the context it is holding.
   *      ⚠ WHAT THIS NARROWS, STATED SO IT IS NOT REDISCOVERED AS A BUG: a tier-50
   *      `project_discovery` meeting can no longer be PROMOTED to an engagement context by
   *      attaching one. ADR-1046's precedence docblock describes that promotion as the
   *      intended READ semantics, and it still is — a meeting carrying both grains resolves to
   *      the engagement. What changed is that such a meeting must be CREATED that way
   *      (`meetingsRepository.create({ contexts: [discovery, kickoff] })`, which works today
   *      and is tested), or re-anchored by an explicit named operation. Re-anchoring a booked
   *      call changes who may host it, which conversation it threads to, whose files and recap
   *      it appears under, and which engagement's consultation anchors it feeds; that is not a
   *      tag edit, and `attach` is a tagging operation (see `detach`'s docblock, which this
   *      mirrors on purpose). Widening this needs an ADR-1046 amendment and a named caller.
   *      THE ONE SANCTIONED RE-ANCHOR is `reanchorRequestCallsToEngagementTx` (BAL-616,
   *      ADR-1046 amendment 2026-10-23), whose only caller is
   *      `projectEngagementsRepository.materializeFromKickoff`. It moves a won relationship's
   *      live calls from `request_interaction` to `project_call`, and the repoint is allowed
   *      only because it asserts the owning company and the delivering expert invariant across
   *      it. It does not go through `attach`, so this guard stays unconditional.
   *
   *   2. `assertProjectionExpertUnchangedTx` (BAL-428) — THE BOOKING'S EXPERT.
   *      `meetingsRepository` resolves the delivering expert from the contexts it is given at
   *      create time, but THIS method can widen that set afterwards. A genuinely-new context
   *      row therefore re-resolves the expert across the meeting's whole live context set and
   *      throws `MeetingExpertAmbiguousError` if the answer is no longer the one already
   *      booked. Without it, a booked meeting could gain a context naming a DIFFERENT expert
   *      while the projection kept blocking the first one's calendar.
   *
   * BOTH GUARDS RUN ONLY ON THE `inserted !== undefined` BRANCH, deliberately: the conflict
   * branch changed nothing, so re-resolving there would be pure cost — and could start
   * throwing for an idempotent re-attach that is by definition still consistent. Neither ever
   * CREATES a projection row: `attach` is not a booking path (see
   * `assertProjectionExpertUnchangedTx`).
   */
  async attach(input: {
    meetingId: string;
    contextType: MeetingContextType;
    contextId: string | null;
  }): Promise<MeetingContext> {
    const inserted = await db.transaction(async (tx) => {
      try {
        const [row] = await tx
          .insert(meetingContexts)
          .values({
            meetingId: input.meetingId,
            contextType: input.contextType,
            contextId: input.contextId,
          })
          .onConflictDoNothing({
            target: [
              meetingContexts.meetingId,
              meetingContexts.contextType,
              meetingContexts.contextId,
            ],
            where: isNull(meetingContexts.deletedAt), // predicate MUST match the index exactly
          })
          .returning();
        if (row !== undefined) {
          // Inside the SAME transaction as the insert — a throw here rolls the attach back.
          await assertPrimaryContextUnchangedTx(tx, input.meetingId, row.id);
          await assertProjectionExpertUnchangedTx(tx, input.meetingId);
        }
        return row;
      } catch (error) {
        if (isUniqueViolation(error, 'meeting_context_admin_uq')) {
          throw new MeetingAdminContextExistsError(input.meetingId);
        }
        throw error;
      }
    });

    if (inserted !== undefined) {
      return inserted;
    }

    const [existing] = await db
      .select()
      .from(meetingContexts)
      .where(
        and(
          eq(meetingContexts.meetingId, input.meetingId),
          eq(meetingContexts.contextType, input.contextType),
          contextIdMatches(input.contextId),
          isNull(meetingContexts.deletedAt)
        )
      )
      .limit(1);
    if (existing === undefined) {
      throw new Error(
        `meetingContexts.attach conflicted but no live context row was found for meeting ${input.meetingId}`
      );
    }
    return existing;
  },

  /** Every live context row for a meeting — "what is this meeting FOR". */
  async listByMeeting(meetingId: string): Promise<MeetingContext[]> {
    return db
      .select()
      .from(meetingContexts)
      .where(and(eq(meetingContexts.meetingId, meetingId), isNull(meetingContexts.deletedAt)))
      .orderBy(asc(meetingContexts.createdAt), asc(meetingContexts.id));
  },

  /**
   * THE REVERSE READ — "every live meeting for this context", earliest first. Rides
   * `meeting_context_reverse_idx`. BAL-421's case surface uses this.
   *
   * ⚠ `exec` DEFAULTS TO THE BASE `db` SO EVERY EXISTING CALLER IS UNCHANGED (BAL-540). Pass
   * a transaction handle to read INSIDE a held lock — the close cascade must not read the
   * base client while it holds the request row, or it would see a snapshot that predates its
   * own writes. Prefer {@link listMeetingsForContexts} when you need more than one context.
   */
  async listMeetingsForContext(
    contextType: MeetingContextType,
    contextId: string,
    exec: DbExecutor = db
  ): Promise<Meeting[]> {
    const rows = await exec
      .select({ meeting: meetings })
      .from(meetingContexts)
      .innerJoin(meetings, eq(meetings.id, meetingContexts.meetingId))
      .where(
        and(
          eq(meetingContexts.contextType, contextType),
          eq(meetingContexts.contextId, contextId),
          isNull(meetingContexts.deletedAt),
          isNull(meetings.deletedAt)
        )
      )
      .orderBy(asc(meetings.scheduledStart), asc(meetings.id));
    return rows.map((row) => row.meeting);
  },

  /**
   * BAL-540 — every live meeting across MANY contexts, in ONE query.
   *
   * The request-close cascade needs `project_discovery`@requestId ∪
   * `request_interaction`@each-relationship-id (`@balo/shared/meetings/context-owner.ts` for
   * the id shapes: a discovery meeting is keyed on the REQUEST, an interaction meeting on the
   * RELATIONSHIP — so N tracks means N contexts). N round-trips inside a held request lock is
   * N times the lock hold, which is the whole reason this exists rather than a loop over
   * {@link listMeetingsForContext}.
   *
   * ⚠ EMPTY INPUT ⇒ `[]` WITHOUT A QUERY. An empty `or()` is a SQL SYNTAX ERROR in Drizzle,
   * not a false predicate — a request with no tracks is the common case, so this branch is
   * load-bearing rather than defensive.
   *
   * Grouped by `contextType` so the predicate is one `inArray` per type rather than one
   * `and()` per context; rides `meeting_context_reverse_idx` either way. Both `deleted_at`s
   * filtered. Ordered `scheduled_start, id`, matching the single-context read.
   *
   * ⚠ `contextId` IS NON-NULLABLE HERE, DELIBERATELY. The one context type that permits a
   * NULL id is `admin` (the DB CHECK enforces the biconditional), and an admin meeting has no
   * owning subject to cascade from — so it is unrepresentable in this input by type rather
   * than filtered out at runtime.
   */
  async listMeetingsForContexts(
    contexts: ReadonlyArray<{ contextType: MeetingContextType; contextId: string }>,
    exec: DbExecutor = db
  ): Promise<Array<{ meeting: Meeting; contextType: MeetingContextType; contextId: string }>> {
    if (contexts.length === 0) {
      return [];
    }

    const idsByType = new Map<MeetingContextType, string[]>();
    for (const context of contexts) {
      const existing = idsByType.get(context.contextType);
      if (existing === undefined) {
        idsByType.set(context.contextType, [context.contextId]);
      } else {
        existing.push(context.contextId);
      }
    }

    const typeTerms = [...idsByType.entries()].map(([contextType, ids]) =>
      and(eq(meetingContexts.contextType, contextType), inArray(meetingContexts.contextId, ids))
    );

    const rows = await exec
      .select({
        meeting: meetings,
        contextType: meetingContexts.contextType,
        contextId: meetingContexts.contextId,
      })
      .from(meetingContexts)
      .innerJoin(meetings, eq(meetings.id, meetingContexts.meetingId))
      .where(and(or(...typeTerms), isNull(meetingContexts.deletedAt), isNull(meetings.deletedAt)))
      .orderBy(asc(meetings.scheduledStart), asc(meetings.id));

    // `context_id` is NULLABLE in the schema but provably non-null on every row here: the
    // predicate is an `inArray` over caller-supplied non-null ids, which `NULL` never
    // satisfies. Narrowed by filter rather than by `!` (noUncheckedIndexedAccess house rule).
    return rows.flatMap((row) =>
      row.contextId === null
        ? []
        : [{ meeting: row.meeting, contextType: row.contextType, contextId: row.contextId }]
    );
  },

  /**
   * Soft-detach ONE context from a meeting. A no-op when nothing live matches. Soft, not
   * hard: `meeting_context_unique_idx` is partial on `deleted_at IS NULL`, so the same
   * context can be re-attached afterwards.
   *
   * ⚠⚠ BAL-428 — THIS DELIBERATELY DOES **NOT** TOUCH THE `consultations` PROJECTION, AND
   * THAT IS NOT AN OVERSIGHT. DO NOT "FIX" IT.
   *
   * `attach` gained a projection guard, so the symmetric-looking change here is to free the
   * slot when the last context is detached. That would be WRONG. Detaching a context edits
   * what a meeting is ABOUT; it does not un-book the call. Wiring it to the projection would
   * mean an administrative re-tagging silently hands the expert's reserved time back to the
   * marketplace while the meeting still exists, still has a join url, and still shows on
   * both calendars — and the first anyone hears of it is a double-booked expert.
   *
   * `meetingsRepository.cancel()` is the ONE thing that frees a booked slot, and
   * `meetingsRepository.softDelete()` is the one thing that removes it. Both are explicit
   * about ending the meeting. This is not.
   *
   * A detach that leaves the projection pointing at an expert the remaining contexts no
   * longer name IS drift — and `findProjectionDrift()` reports it as `expert_mismatch`,
   * which is the correct treatment: surface it for a human, do not let a tagging operation
   * mutate a booking.
   *
   * ⚠⚠ BAL-469 — THIS METHOD CAN REPOINT THE MEETING'S PRIMARY CONTEXT, AND NOTHING HERE
   * GUARDS AGAINST IT. `attach`'s `assertPrimaryContextUnchangedTx` only ever runs on an
   * INSERT; `detach` is a bare soft-delete `update` with no primary-stability check, no expert
   * guard, no authorization. Two reachable sequences, both using only shipped, tested
   * operations:
   *   1. DIRECTLY. A meeting anchored `{project_discovery, R}` (company X) that ALSO carries
   *      `{project_kickoff, G}` (company Y, tier-100, so it is the primary) has that primary
   *      detached — `detach(meetingId, 'project_kickoff', G)` — leaving only the tier-50 row.
   *      The meeting now resolves to X. A silent repoint, from the OTHER direction to the one
   *      `attach`'s guard closes.
   *   2. AS STEP TWO OF AN ATTACH-TO-AMBIGUOUS. Primary `{case, G1}` (company X) → `attach
   *      {case, G2}` (company Y, same expert) is ALLOWED (dissolves to `ambiguous` — see guard
   *      1 above) → `detach(meetingId, 'case', G1)` → primary is now `{case, G2}`, company Y.
   *      Two individually-permitted steps compose into the exact X → Y flip `attach` alone
   *      refuses. This is also why the ambiguity residual's "reversible by `detach`" framing
   *      overstates the remedy: `detach` is not only the repair path, it is the second half of
   *      this attack, and the caller — not the meeting — chooses which context survives.
   *
   * BAL-469 DELIBERATELY DID NOT CLOSE THIS. `detach` has ZERO production callers (every call
   * site is a test), so both sequences ship inert, exactly like the hazard `attach`'s guard
   * fixes did before this ticket. The closure — most likely the same
   * `findPrimaryMeetingContextRepoint` call in `detach`'s own update path, which today runs no
   * transaction at all — is tracked as BAL-471 and MUST land before whichever ticket gives
   * `detach` its first production caller. ⚠ NOT BAL-410 OR BAL-411: both have now SHIPPED and
   * neither calls `attach` or `detach` — cancel flips `meetings.status` and leaves the context
   * rows exactly where they are, and reschedule moves the window only. Until some ticket does,
   * this is a named residual, not a rediscovered bug.
   */
  async detach(
    meetingId: string,
    contextType: MeetingContextType,
    contextId: string | null
  ): Promise<void> {
    const now = new Date();
    await db
      .update(meetingContexts)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(meetingContexts.meetingId, meetingId),
          eq(meetingContexts.contextType, contextType),
          contextIdMatches(contextId),
          isNull(meetingContexts.deletedAt)
        )
      );
  },

  /**
   * THE BAL-425 SEAM — the meeting inputs `isCaseInactive` (`@balo/shared/engagements`) takes
   * as parameters, for a BATCH of case engagements: two of its four anchors (the last
   * COMPLETED consultation and the last SCHEDULING action) plus the next UPCOMING
   * consultation. Of the other two anchors, creation comes from the engagement row and CHAT
   * from `conversationsRepository.latestChatActivityAtForEngagements`.
   *
   * BATCHED DELIBERATELY: the sweep resolves a candidate list from
   * `caseEngagementsRepository.listOpenCreatedBefore`, so a per-engagement query would be
   * a textbook N+1.
   *
   * Resolution rules:
   *  - `lastCompletedConsultationAt` = `MAX(COALESCE(credit_sessions.ended_at,
   *    meetings.ended_at))` over live meetings whose `status='ended'` AND
   *    `outcome='completed'`. ⚠ THE LEFT JOIN IS DELIBERATE: a completed case
   *    consultation that carried NO `credit_sessions` row (comped, promo, or an
   *    `external` duration still parked) must still count as completed. Anchoring purely
   *    on `credit_sessions.ended_at` would make such a case look never-consulted and
   *    auto-close it.
   *  - `nextScheduledConsultationAt` = `MIN(meetings.scheduled_start)` over live meetings
   *    with `scheduled_start > now` AND `status IN ('scheduled',
   *    'waiting_for_participants')` — THE TWO STATUSES NAMED, never "a non-terminal
   *    status". `meeting_status` has FIVE labels: `scheduled | waiting_for_participants |
   *    in_progress | ended | cancelled`, of which TWO are terminal — `ended` and
   *    `cancelled` (`endMeeting`'s CAS is written as the exclusion `NOT IN ('ended',
   *    'cancelled')`; see `schema/enums.ts`). ⚠ THE FOUR-LABEL ENUMERATION THAT STOOD HERE
   *    UNTIL BAL-425 WAS STALE, AND THE WAY IT WENT STALE IS THE POINT: it was TRUE when
   *    written — this seam and that sentence both shipped in BAL-418 (`5b843429`), when
   *    `meeting_status` genuinely had four labels. BAL-428 (`8daefce1`) added `cancelled`
   *    two days later; its diff DID touch this file, but every hunk sat far above this
   *    enumeration (the attach guard and the detach docblock), so nothing on a reviewer's
   *    screen pointed here. A comment does not have to be edited to become false; it only
   *    has to describe something another commit is free to change.
   *
   *    So "non-terminal" would readmit BOTH `in_progress` AND `cancelled`, and the second
   *    is the dangerous one. `cancelMeetingTx` SOFT-DELETES NEITHER the meeting NOR its
   *    `meeting_contexts` rows (it flips `status`, writes the `consultations` projection
   *    and an audit row) — so a cancelled meeting keeps its future `scheduled_start`
   *    FOREVER. Widening this filter would let one cancelled
   *    call hold a dead case open permanently, with no row anywhere that looks wrong. The
   *    `in_progress` exclusion is a judgement about the word "upcoming"; the `cancelled`
   *    exclusion is the difference between a rule that terminates and one that does not.
   *    PINNED by 'a CANCELLED future meeting is NOT upcoming — the earliest LIVE scheduled
   *    one wins' and by composition case 7 in `meeting-contexts.integration.test.ts`, whose
   *    31-day-old cancellation must still read INACTIVE.
   *
   *    The COMPLETED anchor needs no such filter hardening and structurally cannot: CHECK
   *    `meeting_outcome_requires_ended` makes `status='cancelled' AND outcome='completed'`
   *    unrepresentable, and `CANCELLABLE_MEETING_STATUSES = ['scheduled']` means an `ended`
   *    meeting can never later be cancelled. A cancelled row always carries a NULL outcome.
   *    Pinned by 'a cancelled meeting can NEVER be a completed consultation'.
   *
   *    Probed on Postgres 16 with one future-dated meeting per status: `scheduled` → the
   *    timestamp, `waiting_for_participants` → the timestamp, `in_progress` → NULL,
   *    `ended` → NULL, `cancelled` → NULL.
   *
   *  - `lastSchedulingActivityAt` (BAL-572) = `MAX(audit_events.created_at)` over rows with
   *    `entity_type = 'meeting'`, `entity_id` = one of those live case meetings, and `action`
   *    in `MEETING_SCHEDULING_AUDIT_ACTIONS` (`meeting.booked`, `meeting.rescheduled`,
   *    `meeting.cancelled`). A LEFT JOIN on `audit_events_entity_idx (entity_type,
   *    entity_id)`, with `action` a residual filter over one meeting's few rows; its fan-out
   *    against the `credit_sessions` LEFT JOIN is harmless to `max`/`min`. A reschedule
   *    PROPOSAL writes no audit row: it counts once accepted, and while it is pending its call
   *    is upcoming, which holds the case anyway.
   *
   *    ⚠ ONE SOURCE: THE AUDIT TRAIL, NEVER `meetings.created_at`. The `meeting.booked` row is
   *    written in `meetingsRepository.create`'s own transaction, so its `created_at` IS the
   *    meeting's (both `transaction_timestamp()`); reading both would be two sources for one
   *    instant. The consequence: a meeting inserted without its booked row — `meetingFactory`
   *    in tests — contributes NO scheduling anchor. Every writer's same-transaction
   *    obligation, and the rule that a BACKFILL of these actions must stamp the original event
   *    time rather than "now", live on `MEETING_SCHEDULING_AUDIT_ACTIONS`.
   *
   *    ⚠ STATUS-BLIND ON PURPOSE, AND BOUNDED. There is no `status` or `outcome` filter: a
   *    booking or reschedule holds its case even when the call is later cancelled or missed,
   *    and the cancellation itself restarts the 30 days. That terminates: each row holds a
   *    case for at most `CASE_INACTIVITY_DAYS` after it was written, and a cancelled meeting's
   *    history is closed (both `cancel` and `updateSchedule` compare-and-set from
   *    `scheduled`). DO NOT "FIX" THIS WITH A STATUS FILTER — that would drop exactly the
   *    cancellations and missed calls this anchor exists to count. `meeting.ended` and
   *    `meeting.outcome_resolved` are not scheduling actions, so a MISS restarts nothing: a
   *    missed call holds its case from its latest booking or reschedule.
   *
   *    ⚠ THE MISSED-CALL HOLD RESTS ON THE 14-DAY BOOKING GRID. A booking made L days ahead
   *    and then missed holds its case for `30 − L` days past the call's start. The booking UI
   *    stops at `MAX_AVAILABILITY_WINDOW_DAYS = 14` (`@balo/shared/availability`), but the
   *    server accepts `MAX_BOOKING_HORIZON_DAYS = 365` (`@balo/shared/meetings`), so a crafted
   *    booking made 30+ days ahead and then missed lets its case close within the hour after
   *    its join window. The case-inactivity sweep's test pins 14 < 30.
   *
   *    ⚠ `attach` (no production caller) brings a tagged meeting's EARLIER scheduling rows
   *    with it onto the new case. Accepted: each row still holds for at most 30 days.
   *
   * ⚠ THE BOUNDARY THAT FALLS OUT OF THAT. An `in_progress` meeting contributes to NEITHER
   * consultation anchor: not to `nextScheduledConsultationAt` (it is not upcoming) and not to
   * `lastCompletedConsultationAt` (it is not `ended`). Neither does a `scheduled` or
   * `waiting_for_participants` call whose start has already passed. Such a call contributes
   * ONLY its latest scheduling action, so a case whose only activity is a consultation
   * running RIGHT NOW is anchored on that booking or reschedule (or on creation, for a
   * meeting with no audit row). ON THE ANCHORS ALONE, a case whose running call was booked or
   * last moved ≥ `CASE_INACTIVITY_DAYS` ago — a far-horizon booking, or a stranded meeting —
   * would be eligible for auto-close MID-CALL.
   *
   * THE REMEDY IS NOT IN THIS SEAM, and that is deliberate — the anchor's meaning is
   * "upcoming", and a running meeting is not upcoming. Widening the filter would be the
   * wrong fix. The remedy is {@link engagementIdsWithLiveCaseMeeting}, which filters the
   * CANDIDATES, not the anchors: it holds a case open while ANY live `case` meeting on it
   * can still be joined. That is every status outside `MEETING_CLOSED_TO_JOIN`, not
   * `in_progress` alone — an `in_progress`-only filter would still close a case under a
   * joinable call whose start has passed while its status is still `scheduled` or
   * `waiting_for_participants`.
   *
   * PRODUCTION CALLERS, both in `apps/api/src/jobs/`: the case-inactivity sweep (seam →
   * `isCaseInactive` → the live-meeting exclusion, per batch and again per case just before
   * `close()`), and the review-nudge sweep (it reads `lastCompletedConsultationAt` to skip
   * an `auto_inactive` close that never had a consultation). Both pass only ids from a
   * system-scoped `caseEngagementsRepository` read (`listOpenCreatedBefore` /
   * `listClosedBetween`), never a request-supplied id.
   *
   * Enum literals at QUERY time are always safe — the house restriction is on index
   * predicates and CHECKs only.
   *
   * Returns an entry for EVERY requested id (all three timestamps `null` when nothing
   * matches), so the sweep never has to distinguish "absent" from "none". An empty input
   * returns an empty Map WITHOUT touching the DB.
   */
  async consultationTimestampsForEngagements(
    engagementIds: string[],
    now: Date
  ): Promise<Map<string, ConsultationTimestamps>> {
    const result = new Map<string, ConsultationTimestamps>();
    for (const engagementId of engagementIds) {
      result.set(engagementId, {
        lastCompletedConsultationAt: null,
        nextScheduledConsultationAt: null,
        lastSchedulingActivityAt: null,
      });
    }
    if (result.size === 0) {
      return result;
    }

    const rows = await db
      .select({
        contextId: meetingContexts.contextId,
        lastCompletedConsultationAt: sql<AggregateTimestamp>`
          max(coalesce(${creditSessions.endedAt}, ${meetings.endedAt}))
            filter (where ${meetings.status} = 'ended' and ${meetings.outcome} = 'completed')
        `,
        // ⚠ `now` is bound as an ISO STRING with an explicit `::timestamptz` cast. A raw
        // `sql` fragment gives postgres-js no column to infer the parameter type from, and
        // it cannot serialize a bare `Date` there ("the string argument must be of type
        // string … received an instance of Date").
        nextScheduledConsultationAt: sql<AggregateTimestamp>`
          min(${meetings.scheduledStart})
            filter (where ${meetings.scheduledStart} > ${now.toISOString()}::timestamptz
                      and ${meetings.status} in ('scheduled', 'waiting_for_participants'))
        `,
        // Status-blind by design — see `lastSchedulingActivityAt` in the docblock.
        lastSchedulingActivityAt: sql<AggregateTimestamp>`max(${auditEvents.createdAt})`,
      })
      .from(meetingContexts)
      .innerJoin(
        meetings,
        and(eq(meetings.id, meetingContexts.meetingId), isNull(meetings.deletedAt))
      )
      .leftJoin(
        creditSessions,
        and(eq(creditSessions.meetingId, meetings.id), isNull(creditSessions.deletedAt))
      )
      .leftJoin(
        auditEvents,
        and(
          eq(auditEvents.entityType, MEETING_AUDIT_ENTITY_TYPE),
          eq(auditEvents.entityId, meetings.id),
          inArray(auditEvents.action, [...MEETING_SCHEDULING_AUDIT_ACTIONS])
        )
      )
      .where(
        and(
          eq(meetingContexts.contextType, 'case'),
          inArray(meetingContexts.contextId, [...result.keys()]),
          isNull(meetingContexts.deletedAt)
        )
      )
      .groupBy(meetingContexts.contextId);

    for (const row of rows) {
      if (row.contextId === null) {
        continue; // unreachable under context_type='case' (the biconditional CHECK)
      }
      result.set(row.contextId, {
        lastCompletedConsultationAt: toDate(row.lastCompletedConsultationAt),
        nextScheduledConsultationAt: toDate(row.nextScheduledConsultationAt),
        lastSchedulingActivityAt: toDate(row.lastSchedulingActivityAt),
      });
    }
    return result;
  },

  /**
   * The case-inactivity sweep's CANDIDATE EXCLUSION — the subset of `engagementIds` that
   * carry at least one live `case` meeting which can STILL BE JOINED. Such a case must not
   * auto-close, whatever its anchors say (see the boundary paragraph on
   * {@link consultationTimestampsForEngagements}: the consultation anchors ignore a call that
   * is running now or whose start has passed, and the scheduling anchor holds one only for
   * `CASE_INACTIVITY_DAYS` after its latest booking or reschedule).
   *
   * "Can still be joined" is `assertMeetingJoinable`'s window (`apps/api`
   * `services/meetings/meeting-liveness.ts`), restated as SQL:
   *  - `status NOT IN MEETING_CLOSED_TO_JOIN` — the SHARED terminal set, never a hand-list.
   *    It is a terminal complement, so a sixth `meeting_status` label defaults to HOLDING
   *    the case open, which is the safe direction for a close.
   *  - `scheduled_end > scheduledEndAfter`, STRICT. The caller passes
   *    `now − MEETING_TOKEN_TTL_AFTER_END_MS`; the repo stays policy-free. The api's token
   *    window truncates to whole seconds, which only ever closes it EARLIER, so this read
   *    never releases a case whose meeting the api would still admit.
   *  - NO `scheduled_start` bound. The server has no early-join bound, so a meeting whose
   *    start is still in the future can already be `in_progress`. A future `scheduled` /
   *    `waiting_for_participants` meeting is also counted by the seam's upcoming anchor;
   *    the overlap is harmless.
   *
   * THE FLOOR IS WHAT STOPS A STRANDED MEETING HOLDING A CASE FOREVER. A meeting whose
   * `scheduled_end` is at or before the floor cannot be joined and, because the TTL is at
   * least `LIFECYCLE_LOOKBACK_MS` (pinned in the inactivity sweep's test), is already outside
   * the lifecycle sweep's in-window lookback. It holds nothing, and the case closes on its other
   * anchors. A strand past the floor is still repaired by the lifecycle sweep's stranded arm
   * (`meetingsRepository.listStrandedLifecycleCandidates`); the floor itself does not change.
   *
   * Both `deleted_at`s are filtered, and only `context_type = 'case'` rows count. Rides
   * `meeting_context_reverse_idx`, then the `meetings` primary key.
   *
   * TENANCY: the module-level obligation applies unchanged. The answer discloses only
   * whether each given id has a joinable case meeting, never a meeting row, and the one
   * caller passes ids from `caseEngagementsRepository.listOpenCreatedBefore`.
   *
   * An empty input returns an empty Set WITHOUT touching the DB.
   */
  async engagementIdsWithLiveCaseMeeting(
    engagementIds: readonly string[],
    scheduledEndAfter: Date
  ): Promise<Set<string>> {
    const held = new Set<string>();
    if (engagementIds.length === 0) {
      return held;
    }

    const rows = await db
      .selectDistinct({ contextId: meetingContexts.contextId })
      .from(meetingContexts)
      .innerJoin(meetings, eq(meetings.id, meetingContexts.meetingId))
      .where(
        and(
          eq(meetingContexts.contextType, 'case'),
          inArray(meetingContexts.contextId, [...engagementIds]),
          isNull(meetingContexts.deletedAt),
          isNull(meetings.deletedAt),
          notInArray(meetings.status, [...MEETING_CLOSED_TO_JOIN]),
          gt(meetings.scheduledEnd, scheduledEndAfter)
        )
      );

    for (const row of rows) {
      // `context_id` is NULL only for `admin` (the biconditional CHECK), which the
      // `context_type = 'case'` predicate excludes. Narrowed for the type, never to filter.
      if (row.contextId !== null) {
        held.add(row.contextId);
      }
    }
    return held;
  },
};
