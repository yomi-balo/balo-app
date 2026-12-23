import 'server-only';

import type { PartyType } from '@balo/db';
import type { PartyInviteSurface } from '@balo/analytics/events';
import { trackServerAndFlush, PARTY_INVITE_SERVER_EVENTS } from '@/lib/analytics/server';

type InviteJoinMode = 'auto' | 'request' | 'off';

/**
 * BAL-689 — a party owner/admin sent one or more own-domain invites. A SERVER event, fired from the
 * `sendPartyInvites` Server Action AFTER the send transaction commits. `distinct_id` is the ACTOR.
 * `joinMode` is null for an agency (it has no join mode). The paired inline-refusal event is a client
 * event and lives in the `@/lib/analytics` barrel.
 */
export function emitInvitesSent(input: {
  partyType: PartyType;
  inviteCount: number;
  joinMode: InviteJoinMode | null;
  memberCount: number;
  surface: PartyInviteSurface;
  actorUserId: string;
}): void {
  trackServerAndFlush(PARTY_INVITE_SERVER_EVENTS.SENT, {
    party_type: input.partyType,
    invite_count: input.inviteCount,
    join_mode: input.joinMode,
    member_count: input.memberCount,
    surface: input.surface,
    distinct_id: input.actorUserId,
  });
}

/** BAL-689 — an invite was sent again. `daysWaiting` is whole days since its previous send. */
export function emitInviteResent(input: {
  partyType: PartyType;
  daysWaiting: number;
  actorUserId: string;
}): void {
  trackServerAndFlush(PARTY_INVITE_SERVER_EVENTS.RESENT, {
    party_type: input.partyType,
    days_waiting: input.daysWaiting,
    distinct_id: input.actorUserId,
  });
}

/** BAL-689 — a waiting invite was cancelled. `daysWaiting` is whole days since its last send. */
export function emitInviteCancelled(input: {
  partyType: PartyType;
  daysWaiting: number;
  actorUserId: string;
}): void {
  trackServerAndFlush(PARTY_INVITE_SERVER_EVENTS.CANCELLED, {
    party_type: input.partyType,
    days_waiting: input.daysWaiting,
    distinct_id: input.actorUserId,
  });
}

/**
 * BAL-689 — an invite was accepted and the person joined. `distinct_id` is the JOINER, not the
 * inviter. `hadAccount` is true from the accept screen (an onboarded account) and false from the
 * onboarding company step (a new sign-up).
 */
export function emitInviteAccepted(input: {
  partyType: PartyType;
  joinMode: InviteJoinMode;
  daysWaiting: number;
  hadAccount: boolean;
  hadPendingRequest: boolean;
  joinerUserId: string;
}): void {
  trackServerAndFlush(PARTY_INVITE_SERVER_EVENTS.ACCEPTED, {
    party_type: input.partyType,
    join_mode: input.joinMode,
    days_waiting: input.daysWaiting,
    had_account: input.hadAccount,
    had_pending_request: input.hadPendingRequest,
    distinct_id: input.joinerUserId,
  });
}
