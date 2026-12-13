// Balo-staff expert identity writes (BAL-692): carrying a dormant expert profile to the person's
// own account, and putting a removed expert back on the agency team. Server-only and staff-only
// — the outcome is decided in the write transaction. Fired by apps/web AFTER it commits (the
// reattach event fires when the agency step succeeds, so it can name the real outcome). No
// profile id, agency id or user id goes in the properties; `distinct_id` is the acting staff
// user, required by `trackServer`.
export const ADMIN_EXPERT_IDENTITY_SERVER_EVENTS = {
  PROFILE_REATTACHED: 'admin_expert_profile_reattached',
  MEMBERSHIP_RESTORED: 'admin_agency_membership_restored',
} as const;

export type ExpertReattachAgencyKind = 'solo' | 'joined' | 'provisioned';

export interface AdminExpertIdentityServerEventMap {
  [ADMIN_EXPERT_IDENTITY_SERVER_EVENTS.PROFILE_REATTACHED]: {
    days_since_departure: number;
    target_agency_kind: ExpertReattachAgencyKind;
    distinct_id: string;
  };
  [ADMIN_EXPERT_IDENTITY_SERVER_EVENTS.MEMBERSHIP_RESTORED]: {
    days_since_departure: number;
    distinct_id: string;
  };
}
