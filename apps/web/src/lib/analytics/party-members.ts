import 'server-only';

import type { PartyType } from '@balo/db';
import { trackServerAndFlush, PARTY_MEMBERS_SERVER_EVENTS } from '@/lib/analytics/server';

/**
 * BAL-684 — a party owner/admin changed a member's role. A SERVER event, fired from the
 * `changeMemberRole` Server Action AFTER the role-change transaction commits and only for a
 * `changed` outcome (a repeat is a no-op and emits nothing). `distinct_id` is the ACTOR.
 * The paired list-viewed event is a client event and lives in the `@/lib/analytics` barrel.
 */
export function emitMemberRoleChanged(input: {
  partyType: PartyType;
  fromRole: string;
  toRole: string;
  memberCount: number;
  actorUserId: string;
}): void {
  trackServerAndFlush(PARTY_MEMBERS_SERVER_EVENTS.ROLE_CHANGED, {
    party_type: input.partyType,
    from_role: input.fromRole,
    to_role: input.toRole,
    member_count: input.memberCount,
    distinct_id: input.actorUserId,
  });
}
