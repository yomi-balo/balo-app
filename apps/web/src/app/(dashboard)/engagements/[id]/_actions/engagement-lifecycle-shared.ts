import 'server-only';

import { revalidatePath } from 'next/cache';
import {
  projectEngagementsRepository,
  auditEventsRepository,
  MilestonesIncompleteError,
  InvalidEngagementTransitionError,
  EngagementNotActiveError,
  ChangeOrderAlreadyOpenError,
  ChangeOrderCoherenceError,
  ChangeOrderNotFoundError,
  ChangeOrderPendingError,
  InvalidChangeOrderTransitionError,
  TimeEntryWriteRefusedError,
  type TimeEntryRefusal,
  type ChangeOrderCoherenceRule,
  type ProjectDeliveryStatus,
  type ProjectEngagementWithMilestones,
} from '@balo/db';
import { resolveEngagementLens } from '@/lib/engagement/resolve-engagement-lens';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { actorHoldsPlatformCapability } from '@/lib/authz/live-platform-capability';
import type { SessionUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import {
  DAY_MS,
  GENERIC_FAILURE,
  MILESTONE_GONE,
  NOT_FOUND,
  PLAN_CHANGED,
  gateExpertSideAct,
  type ExpertSideGateResult,
} from './milestone-action-shared';

// Re-export the reused signed-in wrapper, notify helpers, generic copy, and the
// millisecond denominators so the three lifecycle actions import everything they
// need from THIS single shared module (mirrors `milestone-action-shared` for D2/D3).
export {
  requireExpertUser as requireSignedInUser,
  resolveClientRecipientId,
  deriveEngagementTitle,
  INVALID_REQUEST,
  DAY_MS,
  HOUR_MS,
} from './milestone-action-shared';

/**
 * The uniform result the three engagement-lifecycle actions return. The client
 * island toasts `error` verbatim on failure (all copy is friendly + non-leaking)
 * and `router.refresh()`es on success.
 */
export type EngagementActionResult = { success: true } | { success: false; error: string };

// ── Deny-log messages: each act family logs its own name on every deny path ────
export const LIFECYCLE_DENIED = 'Engagement lifecycle denied';
export const CHANGE_ORDER_DENIED = 'Change order denied';
export const TIME_ENTRY_DENIED = 'Time entry denied';

// ── Friendly, non-leaking copy (returned verbatim; the client toasts it) ─────
export const ONLY_EXPERT = 'Only the delivering expert can do that.';
export const ONLY_BALO = 'Only Balo can cancel an engagement.';
export const ONLY_CLIENT = 'Only the client can do that.';
export const NOT_ACTIVE = "This project isn't active.";
export const NOT_UNDER_REVIEW = "This project isn't under review.";
export const ENGAGEMENT_CLOSED = 'This engagement is already closed.';
export const MILESTONES_INCOMPLETE =
  'Not every milestone is complete yet — finish them before sending the project for review.';
export const STATUS_CHANGED = "This project's status changed. Refresh and try again.";
export const REASON_REQUIRED = 'A reason is required.';

// ── Change-order copy (BAL-622) — mapped here so this stays the one error boundary ──
export const CHANGE_ALREADY_OPEN =
  "There's already a change open on this project. You can start another once it's decided.";
export const CHANGE_ORDER_PENDING =
  "A change to this project is still open. You can mark it ready once it's decided.";

const COHERENCE_MESSAGES: Record<ChangeOrderCoherenceRule, string> = {
  note_missing: "Add a short summary of what's changing and why.",
  empty_change: 'Change at least one milestone or the price.',
  effective_price_negative: 'Enter a price or cap of zero or more.',
  tm_add_missing_estimate: 'Add an estimate in hours for each new milestone.',
  tm_edit_missing_estimate: 'Add an estimate in hours for each milestone you change.',
  tm_line_has_value: 'Milestone values are not used on a time and materials project.',
  fixed_line_has_estimate: 'Estimates are not used on a fixed-price project.',
  add_has_target: PLAN_CHANGED,
  duplicate_target: 'Each milestone can appear in the change once.',
  line_target_not_live: PLAN_CHANGED,
  cap_below_logged: "The cap can't go below the value of the time already logged.",
  remove_has_logged_time:
    "A milestone with time logged on it can't be removed. Complete it instead.",
  estimate_below_logged: "A milestone's estimate can't go below the hours already logged on it.",
};

/** The friendly sentence for a failed change-order coherence rule. */
export function coherenceMessage(rule: ChangeOrderCoherenceRule): string {
  return COHERENCE_MESSAGES[rule];
}

/** The shared gate result — the loaded engagement or a friendly error. */
export type GateResult =
  | { ok: true; engagement: ProjectEngagementWithMilestones }
  | { ok: false; error: string };

/**
 * The PROJECT DELIVERY statuses an expert lifecycle action can require. Derived from
 * the schema union (BAL-417) rather than re-declared, so a future label change is a
 * compile error here instead of a silently unreachable gate. Both labels are
 * non-terminal delivery states on `project_engagements.delivery_status` — NOT the
 * coarse supertype `engagements.status`, which no longer carries `pending_acceptance`.
 */
export type ExpertGateStatus = Extract<ProjectDeliveryStatus, 'active' | 'pending_acceptance'>;

// ── Date helpers (deterministic under TZ=UTC) ─────────────────────────────────
//
// ⚠ DECLARED ONCE, IN `@/lib/format/utc-date`, AND RE-EXPORTED HERE so this module's three
// existing importers are unchanged. BAL-388 needed the same formatter for a notification
// payload two routes away, and a fourth verbatim spelling of a date formatter that feeds an
// EMAIL is a drift waiting to happen. Do not re-inline either of these anywhere.
export { formatShortUtc, formatLongUtc } from '@/lib/format/utc-date';

/** Whole days between `from` and `now` (never negative). */
export function wholeDaysSince(from: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - from.getTime()) / DAY_MS));
}

/**
 * Best-effort `review_cycle` — the number of `engagement.completion_requested` audit
 * rows for this engagement (1 on the first request, 2 after a change-request→re-request,
 * …). Wrapped so a DB hiccup degrades the metric (→ 1) rather than failing the
 * already-committed action. Shared by the completion-request, accept, and
 * request-changes actions (single source; keeps the Sonar new-code duplication gate green).
 */
export async function readReviewCycle(engagementId: string): Promise<number> {
  try {
    return await auditEventsRepository.countByEntityAndAction({
      entityType: 'engagement',
      entityId: engagementId,
      action: 'engagement.completion_requested',
    });
  } catch {
    return 1;
  }
}

/**
 * The shared load-and-resolve prefix: load the engagement → resolve the viewer lens
 * → a stranger (`ctx === null`) or a missing row both yield the same `NOT_FOUND`
 * (existence never leaks). Denials are `log.warn`ed (recoverable telemetry) — never
 * any body copy, under `logMessage` so each act family names itself. Extracted so BOTH
 * gates below share it (SonarCloud new-code duplication gate).
 */
export async function loadEngagementLens(
  user: SessionUser,
  engagementId: string,
  logMessage: string = LIFECYCLE_DENIED
): Promise<
  | { ok: true; engagement: ProjectEngagementWithMilestones; lens: 'client' | 'expert' | 'admin' }
  | { ok: false; error: string }
> {
  const engagement = await projectEngagementsRepository.findWithMilestones(engagementId);
  if (engagement === undefined) {
    log.warn(logMessage, {
      engagementId,
      userId: user.id,
      reason: 'engagement_not_found',
    });
    return { ok: false, error: NOT_FOUND };
  }
  const ctx = await resolveEngagementLens(user, engagement);
  if (ctx === null) {
    // Stranger — same 404 as a missing row (no existence leak).
    log.warn(logMessage, {
      engagementId,
      userId: user.id,
      reason: 'not_a_party',
    });
    return { ok: false, error: NOT_FOUND };
  }
  return { ok: true, engagement, lens: ctx.lens };
}

/**
 * The EXPERT-side gate for request-completion (`requiredStatus: 'active'`) and
 * withdraw (`requiredStatus: 'pending_acceptance'`): the actor holds `manage_engagement`
 * (the delivering expert, or an owner or admin of their agency). Wrong status → the
 * per-status friendly race message.
 */
export async function gateExpertEngagement(
  user: SessionUser,
  engagementId: string,
  requiredStatus: ExpertGateStatus
): Promise<ExpertSideGateResult> {
  const gate = await gateExpertSideAct(user, engagementId, {
    notHolder: ONLY_EXPERT,
    logMessage: LIFECYCLE_DENIED,
  });
  if (!gate.ok) {
    return gate;
  }
  if (gate.engagement.status !== requiredStatus) {
    log.warn(LIFECYCLE_DENIED, {
      engagementId,
      userId: user.id,
      reason: 'wrong_status',
    });
    return {
      ok: false,
      error: requiredStatus === 'active' ? NOT_ACTIVE : NOT_UNDER_REVIEW,
    };
  }
  return gate;
}

/**
 * The BALO-STAFF gate for cancel. Requires the PLATFORM capability
 * `CANCEL_ANY_ENGAGEMENT` (ADR-1035) and a cancellable status
 * (`active | pending_acceptance`); a terminal engagement → `ENGAGEMENT_CLOSED`. The
 * repo re-validates the legal `from` status under its lock.
 *
 * ⚠ THE CAPABILITY, NOT THE LENS (BAL-404). This used to read `loaded.lens !== 'admin'`.
 * `resolveEngagementLens` still produces that lens and still gates VIEW — the category
 * distinction ADR-1035 draws — but no write in this module reads it for the Balo arm any more.
 * Holder sets are identical today (`PLATFORM_STAFF_BUNDLE` = the resolver's `ADMIN_ROLES`), so
 * this migration changes nothing a user can observe.
 *
 * ⚠ THE CAPABILITY RESOLVES *AFTER* `loadEngagementLens`, UNLIKE `close-request-as-admin.ts`
 * AND ITS SIBLINGS, DELIBERATELY. The load is what turns a STRANGER (`ctx === null`) into the
 * same `NOT_FOUND` a missing row returns — this gate's no-existence-leak contract. Resolving
 * the token first would hand a stranger `ONLY_BALO` instead. Do not "tidy" the order.
 */
export async function gateAdminEngagement(
  user: SessionUser,
  engagementId: string
): Promise<GateResult> {
  const loaded = await loadEngagementLens(user, engagementId);
  if (!loaded.ok) {
    return loaded;
  }
  // ⚠ BAL-560 fix round 1 (security F2) — SESSION CHECK **AND** LIVE-ROW CHECK. `checkSessionDrift`
  // only runs during a page RENDER; the callers of this gate are Server Actions that POST
  // straight to their own endpoint, so a per-user override revoked days ago would still be sealed
  // in the cookie. Same reason and same shape as the impersonation entry point
  // (`lib/auth/actions/impersonation.ts`). The synchronous check stays FIRST and short-circuits,
  // so no query is spent on a caller the cookie already refuses. The log line's key set and
  // message are UNCHANGED.
  if (
    !hasPlatformCapability(user, PLATFORM_CAPABILITIES.CANCEL_ANY_ENGAGEMENT) ||
    !(await actorHoldsPlatformCapability(user.id, PLATFORM_CAPABILITIES.CANCEL_ANY_ENGAGEMENT))
  ) {
    log.warn(LIFECYCLE_DENIED, {
      engagementId,
      userId: user.id,
      reason: 'no_platform_capability',
    });
    return { ok: false, error: ONLY_BALO };
  }
  const { status } = loaded.engagement;
  if (status !== 'active' && status !== 'pending_acceptance') {
    log.warn(LIFECYCLE_DENIED, {
      engagementId,
      userId: user.id,
      reason: 'engagement_closed',
    });
    return { ok: false, error: ENGAGEMENT_CLOSED };
  }
  return { ok: true, engagement: loaded.engagement };
}

/**
 * The CLIENT-lens gate for the D7 review decisions (accept / request-changes). Both
 * act on a `pending_acceptance` engagement, so the required status is fixed. Requires
 * `lens === 'client'` (the acting user's active company equals `engagement.companyId`)
 * AND — defense-in-depth beyond the iron-session-cached `companyId` the lens trusts —
 * re-checks the actor's LIVE company membership via `hasCapability(PARTICIPATE)`, which
 * reads the current role (`deletedAt IS NULL`) so a stale cookie (membership removed
 * after login) fails closed. `PARTICIPATE` is the minimal participant token (held by
 * every role) — accept/request-changes are participant actions, not admin ones. The
 * repo re-validates the legal `from` status under its FOR UPDATE lock.
 */
export async function gateClientEngagement(
  user: SessionUser,
  engagementId: string
): Promise<GateResult> {
  const loaded = await loadEngagementLens(user, engagementId);
  if (!loaded.ok) {
    return loaded;
  }
  if (loaded.lens !== 'client') {
    log.warn(LIFECYCLE_DENIED, {
      engagementId,
      userId: user.id,
      reason: 'wrong_lens',
    });
    return { ok: false, error: ONLY_CLIENT };
  }
  if (loaded.engagement.status !== 'pending_acceptance') {
    log.warn(LIFECYCLE_DENIED, {
      engagementId,
      userId: user.id,
      reason: 'wrong_status',
    });
    return { ok: false, error: NOT_UNDER_REVIEW };
  }
  const allowed = await hasCapability(user, CAPABILITIES.PARTICIPATE, {
    companyId: loaded.engagement.companyId,
  });
  if (!allowed) {
    log.warn(LIFECYCLE_DENIED, {
      engagementId,
      userId: user.id,
      reason: 'no_capability',
    });
    return { ok: false, error: ONLY_CLIENT };
  }
  return { ok: true, engagement: loaded.engagement };
}

export const NOT_TIME_AND_MATERIALS = 'Time is only logged on time and materials projects.';

const TIME_ENTRY_REFUSALS: Record<TimeEntryRefusal, string> = {
  not_time_and_materials: NOT_TIME_AND_MATERIALS,
  milestone_not_in_progress: "Time can only be logged on a milestone that's in progress.",
  milestone_not_found: MILESTONE_GONE,
  daily_limit_exceeded: "That's more than 24 hours logged for one day.",
  entry_not_found: 'This time entry has changed or been removed. Refresh and try again.',
};

/**
 * The typed change-order failures (concurrent-tab races and coherence rules) as friendly copy,
 * or null for anything else. Expected outcomes: they are returned, never logged.
 */
function mapChangeOrderError(error: unknown): string | null {
  if (error instanceof ChangeOrderAlreadyOpenError) return CHANGE_ALREADY_OPEN;
  if (
    error instanceof InvalidChangeOrderTransitionError ||
    error instanceof ChangeOrderNotFoundError
  ) {
    return STATUS_CHANGED;
  }
  if (error instanceof ChangeOrderCoherenceError) return coherenceMessage(error.rule);
  if (error instanceof EngagementNotActiveError) return NOT_ACTIVE;
  if (error instanceof ChangeOrderPendingError) return CHANGE_ORDER_PENDING;
  if (error instanceof TimeEntryWriteRefusedError) return TIME_ENTRY_REFUSALS[error.reason];
  return null;
}

/**
 * The single audited orchestration boundary shared by all three lifecycle actions:
 * resolve the caller's `authorize` gate → run `perform` (repo write + analytics +
 * notify + `log.info`) → `revalidatePath` on success. The two typed D0 race errors
 * are mapped to friendly copy WITHOUT logging (an expected concurrent-tab race);
 * any other throw is the genuine failure boundary (`log.error` with message +
 * stack → `GENERIC_FAILURE`). Kept in ONE place so the try/catch/revalidate/map
 * body exists exactly once (SonarCloud new-code duplication gate).
 */
export async function runEngagementLifecycleAction<
  G extends { engagement: ProjectEngagementWithMilestones },
>(
  engagementId: string,
  logContext: Record<string, unknown>,
  failLabel: string,
  authorize: () => Promise<({ ok: true } & G) | { ok: false; error: string }>,
  perform: (
    engagement: ProjectEngagementWithMilestones,
    authorized: G
  ) => Promise<EngagementActionResult>
): Promise<EngagementActionResult> {
  try {
    const authorized = await authorize();
    if (!authorized.ok) {
      return { success: false, error: authorized.error };
    }
    const result = await perform(authorized.engagement, authorized);
    // A typed-race failure surfaced by `perform` → no revalidate (nothing changed).
    if (result.success) {
      revalidatePath(`/engagements/${engagementId}`);
      revalidatePath(`/engagements/${engagementId}/change-order`);
    }
    return result;
  } catch (error) {
    // Belt-and-braces against the two-writer / stale-tab race the D0 repo re-checks
    // under its FOR UPDATE lock (the web pre-check can pass then the row moves).
    if (error instanceof MilestonesIncompleteError) {
      return { success: false, error: MILESTONES_INCOMPLETE };
    }
    if (error instanceof InvalidEngagementTransitionError) {
      return { success: false, error: STATUS_CHANGED };
    }
    const changeOrderError = mapChangeOrderError(error);
    if (changeOrderError !== null) {
      return { success: false, error: changeOrderError };
    }
    log.error(failLabel, {
      engagementId,
      ...logContext,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: GENERIC_FAILURE };
  }
}
