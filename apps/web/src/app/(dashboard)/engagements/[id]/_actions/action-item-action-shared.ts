import 'server-only';

import { revalidatePath } from 'next/cache';
import {
  actionItemsRepository,
  projectEngagementsRepository,
  EngagementNotActiveError,
  InvalidActionItemTransitionError,
  type ActionItem,
  type ActionItemAssigneeParty,
  type ProjectEngagementWithMilestones,
} from '@balo/db';
import {
  resolveEngagementLens,
  type EngagementLens,
} from '@/lib/engagement/resolve-engagement-lens';
import { deriveActorLabel, deriveEngagementParties } from '@/lib/engagement/engagement-parties';
import {
  resolveExpertSideActor,
  type ExpertSideActor,
} from '@/lib/engagement/resolve-engagement-viewer';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { actorHoldsPlatformCapability } from '@/lib/authz/live-platform-capability';
import { requireOnboardedUser, type SessionUser } from '@/lib/auth/session';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { log } from '@/lib/logging';
import { resolveClientRecipientId, deriveEngagementTitle } from './milestone-action-shared';
import { formatLongUtc } from './engagement-lifecycle-shared';

/**
 * The uniform result every action-item Server Action returns. The client island
 * toasts a copy of its own choosing on success (`actionItemId` reconciles the
 * optimistic list) and toasts `error` verbatim on failure — all `error` copy below is
 * friendly + non-leaking.
 */
export type ActionItemActionResult =
  | { success: true; actionItemId: string }
  | { success: false; error: string };

// ── Friendly, non-leaking copy (returned verbatim; the client toasts it) ─────
export const NOT_SIGNED_IN = 'You are not signed in.';
export const INVALID_REQUEST = 'Invalid request.';
export const NOT_FOUND = 'This engagement could not be found.';
export const NOT_A_PARTICIPANT = 'Only people on this project can do that.';
export const NOT_ACTIVE = "This project isn't active.";
export const ACTION_ITEM_GONE = 'This action item is no longer here — refresh and try again.';
export const STATUS_CHANGED =
  'This action item changed since you loaded the page. Refresh and try again.';
export const GENERIC_FAILURE = 'Something went wrong. Please try again.';

/** `requireOnboardedUser` wrapped once → the uniform `NOT_SIGNED_IN` result on throw. */
export async function requireActionItemUser(): Promise<
  { ok: true; user: SessionUser } | { ok: false; error: string }
> {
  try {
    return { ok: true, user: await requireOnboardedUser() };
  } catch {
    return { ok: false, error: NOT_SIGNED_IN };
  }
}

/** The authorized context handed to a per-action `perform` callback. */
export interface AuthorizedActionItem {
  user: SessionUser;
  engagement: ProjectEngagementWithMilestones;
  lens: EngagementLens;
  /** The expert-side capacity the gate resolved; `null` on the client and platform arms. */
  actingAs: ExpertSideActor['actingAs'] | null;
  /** Present iff `opts.actionItemId` was supplied AND validated (IDOR). */
  actionItem?: ActionItem;
}

/** The gate result — the loaded engagement + lens (+ the validated item) or a friendly error. */
export type ActionItemGateResult =
  | {
      ok: true;
      engagement: ProjectEngagementWithMilestones;
      lens: EngagementLens;
      actingAs: ExpertSideActor['actingAs'] | null;
      actionItem?: ActionItem;
    }
  | { ok: false; error: string };

/**
 * The single IDOR-safe engagement-participant gate for every action-item mutation.
 * Reuses the established delivery-workspace seam (never hand-rolled):
 *   1. Load the engagement via the workspace loader (hydrates company + expertProfile
 *      needed for parties + notify).
 *   2. `resolveEngagementLens` — a stranger (`null`) or a missing row both yield the
 *      SAME `NOT_FOUND` (existence never leaks); denials are `log.warn`ed.
 *   3. Per-ARM authorization, each on its own axis: `Balo staff` → the PLATFORM capability
 *      `MANAGE_ANY_ENGAGEMENT_ACTION_ITEM` (ADR-1035 — EXPLICIT since BAL-404; it used to pass
 *      by fall-through, leaving the decision inside the lens resolver); `client` → LIVE
 *      `hasCapability(PARTICIPATE)` (defense-in-depth beyond the cached cookie; a removed
 *      member fails closed); `expert` → the engagement-axis `manage_engagement` capability
 *      (the delivering expert plus their agency owner/admin; a viewer with no lens at all is
 *      admitted only as such a holder). Anything else fails closed.
 *   4. `status !== 'active'` → `NOT_ACTIVE` (writes only on live engagements).
 *   5. When `opts.actionItemId` is set: `findById` → miss / not-in-this-engagement /
 *      soft-removed → `ACTION_ITEM_GONE` (a forged id from another engagement is
 *      rejected before any write).
 */
export async function gateEngagementParticipant(
  user: SessionUser,
  engagementId: string,
  opts?: { actionItemId?: string }
): Promise<ActionItemGateResult> {
  const deny = (reason: string, error: string): { ok: false; error: string } => {
    log.warn('Action item action denied', {
      engagementId,
      actionItemId: opts?.actionItemId,
      userId: user.id,
      reason,
    });
    return { ok: false, error };
  };

  const engagement = await projectEngagementsRepository.findWithMilestones(engagementId);
  if (engagement === undefined) {
    return deny('engagement_not_found', NOT_FOUND);
  }

  const ctx = await resolveEngagementLens(user, engagement);
  if (ctx === null) {
    // No lens: only a `manage_engagement` holder (an agency owner/admin of the delivering
    // expert) proceeds, as the expert side. A stranger gets the same 404 as a missing row.
    const agencyActor = await resolveExpertSideActor(user, engagement);
    if (agencyActor === null) {
      return deny('not_a_participant', NOT_FOUND);
    }
    return finishGate(engagement, 'expert', agencyActor.actingAs, opts?.actionItemId, deny);
  }

  // Per-ARM authorization beyond the lens resolution itself. THREE ARMS, EACH ON ITS OWN AXIS —
  // and BAL-404 made the BALO arm EXPLICIT (it used to pass by fall-through, so the decision
  // was really being made upstream inside `resolveEngagementLens`'s platformRole set read):
  //  - Balo staff → the PLATFORM capability MANAGE_ANY_ENGAGEMENT_ACTION_ITEM (ADR-1035).
  //  - client     → defense-in-depth: re-check LIVE membership (a stale cookie fails closed).
  //  - expert     → the engagement-axis `manage_engagement` capability (ADR-1046).
  // The trailing deny is the FAIL-CLOSED default: an observer who holds neither the platform
  // token nor `manage_engagement` is refused. UNREACHABLE TODAY AND NOT DEAD CODE — the token sits in PLATFORM_STAFF_BUNDLE,
  // whose holders are exactly `resolveEngagementLens`'s ADMIN_ROLES — and it becomes reachable
  // the day the D5 bundle split lands, which is precisely when a fall-through would be a hole.
  // ⚠ BAL-560 fix round 1 (security F2) — SESSION CHECK **AND** LIVE-ROW CHECK. `checkSessionDrift`
  // only runs during a page RENDER; every caller of this gate is a Server Action that POSTs
  // straight to its own endpoint, so a per-user override revoked days ago would still be sealed
  // in the cookie. Same reason and same shape as the impersonation entry point
  // (`lib/auth/actions/impersonation.ts`). The synchronous check stays FIRST and short-circuits,
  // so a client- or expert-lens actor falls through to their own arm without spending a query.
  let actingAs: ExpertSideActor['actingAs'] | null = null;
  if (
    !hasPlatformCapability(user, PLATFORM_CAPABILITIES.MANAGE_ANY_ENGAGEMENT_ACTION_ITEM) ||
    !(await actorHoldsPlatformCapability(
      user.id,
      PLATFORM_CAPABILITIES.MANAGE_ANY_ENGAGEMENT_ACTION_ITEM
    ))
  ) {
    if (ctx.lens === 'client') {
      const allowed = await hasCapability(user, CAPABILITIES.PARTICIPATE, {
        companyId: engagement.companyId,
      });
      if (!allowed) {
        return deny('no_capability', NOT_A_PARTICIPANT);
      }
    } else {
      // Everyone who is neither a client nor a platform-capability holder must hold the
      // engagement-axis capability; an observer without it fails closed here.
      const expertActor = await resolveExpertSideActor(user, engagement);
      if (expertActor === null) {
        return deny('no_capability', NOT_A_PARTICIPANT);
      }
      actingAs = expertActor.actingAs;
    }
  }

  return finishGate(engagement, ctx.lens, actingAs, opts?.actionItemId, deny);
}

/** The status check and the IDOR item check shared by every arm of the gate. */
async function finishGate(
  engagement: ProjectEngagementWithMilestones,
  lens: EngagementLens,
  actingAs: ExpertSideActor['actingAs'] | null,
  actionItemId: string | undefined,
  deny: (reason: string, error: string) => { ok: false; error: string }
): Promise<ActionItemGateResult> {
  if (engagement.status !== 'active') {
    return deny('not_active', NOT_ACTIVE);
  }

  // IDOR: an action-item-scoped action must target an item that belongs to THIS engagement.
  if (actionItemId !== undefined) {
    const actionItem = await actionItemsRepository.findById(actionItemId);
    if (actionItem?.engagementId !== engagement.id || actionItem.deletedAt !== null) {
      return deny('action_item_not_in_engagement', ACTION_ITEM_GONE);
    }
    return { ok: true, engagement, lens, actingAs, actionItem };
  }

  return { ok: true, engagement, lens, actingAs };
}

/**
 * The single audited orchestration boundary shared by all five action-item actions
 * (mirrors `runExpertEngagementAction`): gate via {@link gateEngagementParticipant} →
 * run `perform` (repo write + analytics + notify + `log.info`) → `revalidatePath` on
 * success → map the two typed race errors to friendly copy WITHOUT logging (an expected
 * concurrent-tab race the repo re-checks under its FOR UPDATE lock:
 * `EngagementNotActiveError → NOT_ACTIVE`, `InvalidActionItemTransitionError →
 * STATUS_CHANGED`); any other throw is the genuine failure boundary (`log.error` with
 * message + stack → `GENERIC_FAILURE`). Kept in ONE place (SonarCloud new-code
 * duplication gate).
 */
export async function runActionItemAction(
  user: SessionUser,
  engagementId: string,
  opts: { actionItemId?: string },
  failLabel: string,
  perform: (authorized: AuthorizedActionItem) => Promise<ActionItemActionResult>
): Promise<ActionItemActionResult> {
  const logContext: Record<string, unknown> =
    opts.actionItemId === undefined
      ? { userId: user.id }
      : { actionItemId: opts.actionItemId, userId: user.id };
  try {
    const gate = await gateEngagementParticipant(user, engagementId, opts);
    if (!gate.ok) {
      return { success: false, error: gate.error };
    }
    const result = await perform({
      user,
      engagement: gate.engagement,
      lens: gate.lens,
      actingAs: gate.actingAs,
      actionItem: gate.actionItem,
    });
    // A typed-race failure surfaced by `perform` → no revalidate (nothing changed).
    if (result.success) {
      revalidatePath(`/engagements/${engagementId}`);
    }
    return result;
  } catch (error) {
    if (error instanceof EngagementNotActiveError) {
      return { success: false, error: NOT_ACTIVE };
    }
    if (error instanceof InvalidActionItemTransitionError) {
      return { success: false, error: STATUS_CHANGED };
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

/**
 * The notification recipients for the assigned SIDE: for `client`, the best-effort
 * company owner (`recipientId`; may be undefined → the client rule skips); for `expert`,
 * the engagement's delivering `expertProfileId` (→ the resolver hydrates data.expert).
 */
export async function deriveAssigneeNotifyTargets(
  engagement: ProjectEngagementWithMilestones,
  assigneeParty: ActionItemAssigneeParty
): Promise<{ recipientId?: string; expertProfileId?: string }> {
  if (assigneeParty === 'client') {
    return { recipientId: await resolveClientRecipientId(engagement.company.id) };
  }
  return { expertProfileId: engagement.expertProfileId };
}

/**
 * Publish `action_item.assigned` (fire-and-forget) — ONE place so create-with-assignee
 * AND assign never copy-paste the payload assembly (SonarCloud new-code duplication
 * gate). Resolves the assigned-side targets, derives the retrospective actor label +
 * project title (BAL-329), and stamps a fresh `correlationId` so a reassign re-notifies
 * (a dispatcher retry dedups by jobId). A lost notification leaves a diagnosable trace.
 */
export async function publishActionItemAssigned(
  engagement: ProjectEngagementWithMilestones,
  lens: EngagementLens,
  user: SessionUser,
  actionItem: ActionItem,
  assigneeParty: ActionItemAssigneeParty
): Promise<void> {
  const targets = await deriveAssigneeNotifyTargets(engagement, assigneeParty);
  const parties = deriveEngagementParties(engagement);
  const correlationId = `${actionItem.id}:assigned:${Date.now()}`;
  publishNotificationEvent('action_item.assigned', {
    correlationId,
    engagementId: engagement.id,
    actionItemId: actionItem.id,
    assigneeParty,
    recipientId: targets.recipientId,
    expertProfileId: targets.expertProfileId,
    actorLabel: deriveActorLabel(engagement, lens, user),
    projectTitle: deriveEngagementTitle(engagement, parties),
    actionItemBody: actionItem.body,
    dueOn: actionItem.dueAt ? formatLongUtc(actionItem.dueAt) : undefined,
  }).catch((error) => {
    log.error('action_item.assigned publish failed', {
      correlationId,
      engagementId: engagement.id,
      actionItemId: actionItem.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  });
}
