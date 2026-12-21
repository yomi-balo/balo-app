import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockTrack = vi.fn();
vi.mock('server-only', () => ({}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
  ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS: {
    TRANSFERRED: 'admin_party_ownership_transferred',
    OWNER_ASSIGNED: 'admin_party_owner_assigned',
  },
  PARTY_MEMBERS_SERVER_EVENTS: {
    ROLE_CHANGED: 'party_member_role_changed',
    MEMBER_REMOVED: 'party_member_removed',
    MEMBER_LEFT: 'party_member_left',
  },
}));

import {
  emitAgencyMemberDeparted,
  emitMemberRemoved,
  emitMemberRoleChanged,
  emitPartyOwnerAssigned,
  emitPartyOwnershipTransferred,
} from './party-members';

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

describe('emitMemberRemoved', () => {
  it('fires the member-removed event with the actor as distinct_id', () => {
    emitMemberRemoved({
      partyType: 'company',
      role: 'member',
      joinMethod: 'invite',
      openRequestCount: 2,
      upcomingConsultationCount: 1,
      actorUserId: 'actor-1',
    });
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith('party_member_removed', {
      party_type: 'company',
      role: 'member',
      join_method: 'invite',
      open_request_count: 2,
      upcoming_consultation_count: 1,
      distinct_id: 'actor-1',
    });
  });
});

describe('emitAgencyMemberDeparted', () => {
  const base = {
    role: 'expert',
    joinMethod: 'invite',
    liveWorkCount: 3,
    loginRetired: true,
    actorUserId: 'actor-1',
  };
  const props = {
    party_type: 'agency',
    role: 'expert',
    join_method: 'invite',
    live_work_count: 3,
    login_retired: true,
    distinct_id: 'actor-1',
  };

  it('fires member-removed for a removal', () => {
    emitAgencyMemberDeparted({ ...base, kind: 'removed' });
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith('party_member_removed', props);
  });

  it('fires member-left for a leave, with the leaver as distinct_id', () => {
    emitAgencyMemberDeparted({ ...base, kind: 'left', actorUserId: 'leaver-1' });
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith('party_member_left', {
      ...props,
      distinct_id: 'leaver-1',
    });
  });
});

describe('emitPartyOwnershipTransferred', () => {
  it('fires the transferred event with the staff actor as distinct_id and no party identifiers', () => {
    emitPartyOwnershipTransferred('company', 5, 'staff-1');
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith('admin_party_ownership_transferred', {
      party_type: 'company',
      member_count: 5,
      distinct_id: 'staff-1',
    });
  });
});

describe('emitPartyOwnerAssigned', () => {
  it('fires the owner-assigned event with the staff actor as distinct_id and no party identifiers', () => {
    emitPartyOwnerAssigned(3, 'staff-1');
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith('admin_party_owner_assigned', {
      party_type: 'company',
      member_count: 3,
      distinct_id: 'staff-1',
    });
  });
});
