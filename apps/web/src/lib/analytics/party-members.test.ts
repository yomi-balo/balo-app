import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockTrack = vi.fn();
vi.mock('server-only', () => ({}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
  PARTY_MEMBERS_SERVER_EVENTS: { ROLE_CHANGED: 'party_member_role_changed' },
}));

import { emitMemberRoleChanged } from './party-members';

beforeEach(() => vi.clearAllMocks());

describe('emitMemberRoleChanged', () => {
  it('fires the role-changed event with the actor as distinct_id', () => {
    emitMemberRoleChanged({
      partyType: 'agency',
      fromRole: 'expert',
      toRole: 'admin',
      memberCount: 4,
      actorUserId: 'actor-1',
    });
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith('party_member_role_changed', {
      party_type: 'agency',
      from_role: 'expert',
      to_role: 'admin',
      member_count: 4,
      distinct_id: 'actor-1',
    });
  });
});
