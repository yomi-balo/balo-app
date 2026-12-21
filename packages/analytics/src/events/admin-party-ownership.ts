// Balo-staff transfer of a company's or agency's ownership (BAL-691). Server-only and
// staff-only — the outcome is decided in the transfer transaction. Fired by apps/web AFTER the
// tx commits. OWNER_ASSIGNED (BAL-703) is the company-only twin for a company with no owner.
// No party id, name or user id goes in the properties; `distinct_id` is the acting staff user,
// required by `trackServer`.
export const ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS = {
  TRANSFERRED: 'admin_party_ownership_transferred',
  OWNER_ASSIGNED: 'admin_party_owner_assigned',
} as const;

export interface AdminPartyOwnershipServerEventMap {
  [ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS.TRANSFERRED]: {
    party_type: 'company' | 'agency';
    member_count: number;
    distinct_id: string;
  };
  [ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS.OWNER_ASSIGNED]: {
    party_type: 'company';
    member_count: number;
    distinct_id: string;
  };
}
