import 'server-only';

import { trackServerAndFlush, ADMIN_EXPERT_IDENTITY_SERVER_EVENTS } from '@/lib/analytics/server';

const DAY_MS = 86_400_000;

/** Whole days between the departure and now; never negative. */
function daysSince(departedAt: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - departedAt.getTime()) / DAY_MS));
}

/**
 * BAL-692 — Balo staff carried a dormant profile to the person's own account. A SERVER event,
 * fired after the AGENCY step succeeds (carry action or its retry), because
 * `target_agency_kind` is the real outcome of that step. `distinct_id` is the acting STAFF user;
 * no profile id, agency id or user id is sent.
 */
export function emitExpertProfileReattached(input: {
  departedAt: Date;
  agencyKind: 'solo' | 'joined' | 'provisioned';
  actorUserId: string;
  now?: Date;
}): void {
  trackServerAndFlush(ADMIN_EXPERT_IDENTITY_SERVER_EVENTS.PROFILE_REATTACHED, {
    days_since_departure: daysSince(input.departedAt, input.now ?? new Date()),
    target_agency_kind: input.agencyKind,
    distinct_id: input.actorUserId,
  });
}

/**
 * BAL-692 — Balo staff put a removed expert back on the agency team. A SERVER event, fired after
 * the restore commits. `distinct_id` is the acting STAFF user.
 */
export function emitAgencyMembershipRestored(input: {
  departedAt: Date;
  actorUserId: string;
  now?: Date;
}): void {
  trackServerAndFlush(ADMIN_EXPERT_IDENTITY_SERVER_EVENTS.MEMBERSHIP_RESTORED, {
    days_since_departure: daysSince(input.departedAt, input.now ?? new Date()),
    distinct_id: input.actorUserId,
  });
}
