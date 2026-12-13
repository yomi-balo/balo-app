// Balo-staff transfer of a company's or agency's ownership (BAL-691). Server-only and
// staff-only — the outcome is decided in the transfer transaction. Fired by apps/web AFTER the
// tx commits. No party id, name or user id goes in the properties; `distinct_id` is the acting
// staff user, required by `trackServer`.
export const ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS = {
  TRANSFERRED: 'admin_party_ownership_transferred',
} as const;

export interface AdminPartyOwnershipServerEventMap {
  [ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS.TRANSFERRED]: {
    party_type: 'company' | 'agency';
    member_count: number;
    distinct_id: string;
  };
}
