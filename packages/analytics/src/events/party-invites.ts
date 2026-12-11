// BAL-689 — own-domain party invites. The inline-refusal event is client-side (the composer shows
// a refusal before anything is sent). The four lifecycle events are server-only: they fire from the
// send / resend / cancel / accept Server Actions AFTER their transaction commits. Property keys are
// snake_case; `distinct_id` is required by `trackServer` (the actor, except on accept, where it is
// the joiner).
export const PARTY_INVITE_EVENTS = {
  REJECTED_INLINE: 'party_invite_rejected_inline',
} as const;

export const PARTY_INVITE_SERVER_EVENTS = {
  SENT: 'party_invite_sent',
  RESENT: 'party_invite_resent',
  CANCELLED: 'party_invite_cancelled',
  ACCEPTED: 'party_invite_accepted',
} as const;

type PartyInvitePartyType = 'company' | 'agency';
type PartyInviteJoinMode = 'auto' | 'request' | 'off';

export interface PartyInviteEventMap {
  [PARTY_INVITE_EVENTS.REJECTED_INLINE]: {
    party_type: PartyInvitePartyType;
    reason: 'malformed' | 'outside_domain' | 'already_member' | 'already_invited';
  };
}

export interface PartyInviteServerEventMap {
  [PARTY_INVITE_SERVER_EVENTS.SENT]: {
    party_type: PartyInvitePartyType;
    invite_count: number;
    join_mode: PartyInviteJoinMode | null;
    member_count: number;
    distinct_id: string;
  };
  [PARTY_INVITE_SERVER_EVENTS.RESENT]: {
    party_type: PartyInvitePartyType;
    days_waiting: number;
    distinct_id: string;
  };
  [PARTY_INVITE_SERVER_EVENTS.CANCELLED]: {
    party_type: PartyInvitePartyType;
    days_waiting: number;
    distinct_id: string;
  };
  [PARTY_INVITE_SERVER_EVENTS.ACCEPTED]: {
    party_type: PartyInvitePartyType;
    join_mode: PartyInviteJoinMode;
    days_waiting: number;
    had_account: boolean;
    had_pending_request: boolean;
    distinct_id: string;
  };
}
