import 'server-only';

import type { PartyType } from '@balo/db';
import {
  trackServerAndFlush,
  ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS,
  PARTY_MEMBERS_SERVER_EVENTS,
} from '@/lib/analytics/server';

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

/**
 * BAL-690 — a company owner/admin removed a member. A SERVER event, fired from the
 * `removeCompanyMember` Server Action AFTER the removal transaction commits and only for a
 * `removed` outcome (a repeat is a no-op and emits nothing). `distinct_id` is the ACTOR.
 */
export function emitMemberRemoved(input: {
  partyType: 'company';
  role: string;
  joinMethod: string;
  openRequestCount: number;
  upcomingConsultationCount: number;
  actorUserId: string;
}): void {
  trackServerAndFlush(PARTY_MEMBERS_SERVER_EVENTS.MEMBER_REMOVED, {
    party_type: input.partyType,
    role: input.role,
    join_method: input.joinMethod,
    open_request_count: input.openRequestCount,
    upcoming_consultation_count: input.upcomingConsultationCount,
    distinct_id: input.actorUserId,
  });
}

/**
 * BAL-685 — an agency member was removed by an owner/admin, or left. A SERVER event, fired AFTER
 * the departure transaction commits. `distinct_id` is the ACTOR: the remover for a removal, the
 * leaver for a leave.
 */
export function emitAgencyMemberDeparted(input: {
  kind: 'removed' | 'left';
  role: string;
  joinMethod: string;
  liveWorkCount: number;
  loginRetired: boolean;
  actorUserId: string;
}): void {
  trackServerAndFlush(
    input.kind === 'removed'
      ? PARTY_MEMBERS_SERVER_EVENTS.MEMBER_REMOVED
      : PARTY_MEMBERS_SERVER_EVENTS.MEMBER_LEFT,
    {
      party_type: 'agency',
      role: input.role,
      join_method: input.joinMethod,
      live_work_count: input.liveWorkCount,
      login_retired: input.loginRetired,
      distinct_id: input.actorUserId,
    }
  );
}

/**
 * BAL-691 — Balo staff moved a party's ownership. A SERVER event, fired from the
 * `transferPartyOwnershipAction` Server Action AFTER the transfer transaction commits and only
 * for an `ok` outcome. `distinct_id` is the acting STAFF user; no party id, name or user id is
 * sent.
 */
export function emitPartyOwnershipTransferred(
  partyType: PartyType,
  memberCount: number,
  actorUserId: string
): void {
  trackServerAndFlush(ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS.TRANSFERRED, {
    party_type: partyType,
    member_count: memberCount,
    distinct_id: actorUserId,
  });
}

/**
 * BAL-703 — Balo staff made a member the owner of a company that had none. A SERVER event, fired
 * from the `assignPartyOwnerAction` Server Action AFTER the assignment transaction commits and
 * only for an `ok` outcome. `distinct_id` is the acting STAFF user; no party id, name or user id
 * is sent.
 */
export function emitPartyOwnerAssigned(memberCount: number, actorUserId: string): void {
  trackServerAndFlush(ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS.OWNER_ASSIGNED, {
    party_type: 'company',
    member_count: memberCount,
    distinct_id: actorUserId,
  });
}
