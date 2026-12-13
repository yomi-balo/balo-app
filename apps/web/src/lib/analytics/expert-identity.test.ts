import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockTrack = vi.fn();
vi.mock('server-only', () => ({}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
  ADMIN_EXPERT_IDENTITY_SERVER_EVENTS: {
    PROFILE_REATTACHED: 'admin_expert_profile_reattached',
    MEMBERSHIP_RESTORED: 'admin_agency_membership_restored',
  },
}));

import { emitAgencyMembershipRestored, emitExpertProfileReattached } from './expert-identity';

const DEPARTED = new Date('2026-12-01T00:00:00.000Z');
const NOW = new Date('2026-12-11T12:00:00.000Z');

beforeEach(() => vi.clearAllMocks());

describe('emitExpertProfileReattached', () => {
  it('fires with whole days since the departure, the agency kind, and the staff actor', () => {
    emitExpertProfileReattached({
      departedAt: DEPARTED,
      agencyKind: 'joined',
      actorUserId: 'staff-1',
      now: NOW,
    });
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith('admin_expert_profile_reattached', {
      days_since_departure: 10,
      target_agency_kind: 'joined',
      distinct_id: 'staff-1',
    });
  });

  it('never reports a negative day count', () => {
    emitExpertProfileReattached({
      departedAt: new Date('2027-01-01T00:00:00.000Z'),
      agencyKind: 'solo',
      actorUserId: 'staff-1',
      now: NOW,
    });
    expect(mockTrack).toHaveBeenCalledWith(
      'admin_expert_profile_reattached',
      expect.objectContaining({ days_since_departure: 0 })
    );
  });

  it('defaults to the current time', () => {
    emitExpertProfileReattached({
      departedAt: new Date(),
      agencyKind: 'provisioned',
      actorUserId: 'staff-1',
    });
    expect(mockTrack).toHaveBeenCalledWith(
      'admin_expert_profile_reattached',
      expect.objectContaining({ days_since_departure: 0, target_agency_kind: 'provisioned' })
    );
  });
});

describe('emitAgencyMembershipRestored', () => {
  it('fires with the day count and the staff actor, and no agency or user id', () => {
    emitAgencyMembershipRestored({ departedAt: DEPARTED, actorUserId: 'staff-1', now: NOW });
    expect(mockTrack).toHaveBeenCalledWith('admin_agency_membership_restored', {
      days_since_departure: 10,
      distinct_id: 'staff-1',
    });
  });

  it('defaults to the current time', () => {
    emitAgencyMembershipRestored({ departedAt: new Date(), actorUserId: 'staff-1' });
    expect(mockTrack).toHaveBeenCalledWith(
      'admin_agency_membership_restored',
      expect.objectContaining({ days_since_departure: 0 })
    );
  });
});
