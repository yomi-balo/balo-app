import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockTrack = vi.fn();
vi.mock('server-only', () => ({}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
  PARTY_INVITE_SERVER_EVENTS: {
    SENT: 'party_invite_sent',
    RESENT: 'party_invite_resent',
    CANCELLED: 'party_invite_cancelled',
    ACCEPTED: 'party_invite_accepted',
  },
}));

import {
  emitInviteAccepted,
  emitInviteCancelled,
  emitInviteResent,
  emitInvitesSent,
} from './party-invites';

beforeEach(() => vi.clearAllMocks());

describe('emitInvitesSent', () => {
  it('fires the sent event with the actor as distinct_id', () => {
    emitInvitesSent({
      partyType: 'company',
      inviteCount: 3,
      joinMode: 'request',
      memberCount: 5,
      surface: 'team',
      actorUserId: 'actor-1',
    });
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith('party_invite_sent', {
      party_type: 'company',
      invite_count: 3,
      join_mode: 'request',
      member_count: 5,
      surface: 'team',
      distinct_id: 'actor-1',
    });
  });

  it('forwards the request_sent surface', () => {
    emitInvitesSent({
      partyType: 'company',
      inviteCount: 1,
      joinMode: 'auto',
      memberCount: 2,
      surface: 'request_sent',
      actorUserId: 'actor-1',
    });
    expect(mockTrack).toHaveBeenCalledWith(
      'party_invite_sent',
      expect.objectContaining({ surface: 'request_sent' })
    );
  });

  it('sends a null join_mode for an agency', () => {
    emitInvitesSent({
      partyType: 'agency',
      inviteCount: 1,
      joinMode: null,
      memberCount: 2,
      surface: 'team',
      actorUserId: 'actor-1',
    });
    expect(mockTrack).toHaveBeenCalledWith(
      'party_invite_sent',
      expect.objectContaining({ party_type: 'agency', join_mode: null })
    );
  });
});

describe('emitInviteResent', () => {
  it('fires the resent event with the actor as distinct_id', () => {
    emitInviteResent({ partyType: 'company', daysWaiting: 4, actorUserId: 'actor-1' });
    expect(mockTrack).toHaveBeenCalledWith('party_invite_resent', {
      party_type: 'company',
      days_waiting: 4,
      distinct_id: 'actor-1',
    });
  });
});

describe('emitInviteCancelled', () => {
  it('fires the cancelled event with the actor as distinct_id', () => {
    emitInviteCancelled({ partyType: 'agency', daysWaiting: 0, actorUserId: 'actor-2' });
    expect(mockTrack).toHaveBeenCalledWith('party_invite_cancelled', {
      party_type: 'agency',
      days_waiting: 0,
      distinct_id: 'actor-2',
    });
  });
});

describe('emitInviteAccepted', () => {
  it('fires the accepted event with the joiner as distinct_id', () => {
    emitInviteAccepted({
      partyType: 'company',
      joinMode: 'auto',
      daysWaiting: 2,
      hadAccount: false,
      hadPendingRequest: true,
      joinerUserId: 'joiner-1',
    });
    expect(mockTrack).toHaveBeenCalledWith('party_invite_accepted', {
      party_type: 'company',
      join_mode: 'auto',
      days_waiting: 2,
      had_account: false,
      had_pending_request: true,
      distinct_id: 'joiner-1',
    });
  });
});
