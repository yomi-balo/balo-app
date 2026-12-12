// BAL-684 — the Team members list (company Team page + agency Team tab) and the role change.
// The list-viewed event is client-side (the Members card mounts with data). The role-changed
// event is server-only: it fires from the `changeMemberRole` Server Action AFTER the role-change
// transaction commits, and only for a `changed` outcome (a repeat is a no-op and emits nothing).
// Property keys are snake_case; `distinct_id` is required by `trackServer`.
export const PARTY_MEMBERS_EVENTS = {
  LIST_VIEWED: 'party_member_list_viewed',
} as const;

export const PARTY_MEMBERS_SERVER_EVENTS = {
  ROLE_CHANGED: 'party_member_role_changed',
  // BAL-690 — fires from `removeCompanyMember` AFTER the removal transaction commits, only
  // for a `removed` outcome (a repeat is a no-op and emits nothing). `distinct_id` is the actor.
  MEMBER_REMOVED: 'party_member_removed',
  // BAL-685 — fires from the agency leave Server Action AFTER the leave transaction commits.
  // `distinct_id` is the leaver (the actor of their own departure).
  MEMBER_LEFT: 'party_member_left',
} as const;

type PartyMembersPartyType = 'company' | 'agency';

interface PartyMembersAgencyDeparture {
  party_type: 'agency';
  role: string;
  join_method: string;
  live_work_count: number;
  login_retired: boolean;
  distinct_id: string;
}

export interface PartyMembersEventMap {
  [PARTY_MEMBERS_EVENTS.LIST_VIEWED]: {
    party_type: PartyMembersPartyType;
    member_count: number;
    can_manage: boolean;
  };
}

export interface PartyMembersServerEventMap {
  [PARTY_MEMBERS_SERVER_EVENTS.ROLE_CHANGED]: {
    party_type: PartyMembersPartyType;
    from_role: string;
    to_role: string;
    member_count: number;
    distinct_id: string;
  };
  [PARTY_MEMBERS_SERVER_EVENTS.MEMBER_REMOVED]:
    | {
        party_type: 'company';
        role: string;
        join_method: string;
        open_request_count: number;
        upcoming_consultation_count: number;
        distinct_id: string;
      }
    | PartyMembersAgencyDeparture;
  [PARTY_MEMBERS_SERVER_EVENTS.MEMBER_LEFT]: PartyMembersAgencyDeparture;
}
