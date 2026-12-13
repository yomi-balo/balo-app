import { describe, it, expect, vi, beforeEach } from 'vitest';

// @balo/shared/authz is REAL: `evaluateMemberRemoval` is what refuses the owner.

const mocks = vi.hoisted(() => ({
  getMemberRole: vi.fn(),
  endAgencyMembership: vi.fn(),
  countAwaiting: vi.fn(),
  getSummaryById: vi.fn(),
  findNamesByIds: vi.fn(),
  findEmailById: vi.fn(),
  requireUser: vi.fn(),
  publish: vi.fn(),
  emit: vi.fn(),
  disconnect: vi.fn(),
  revalidatePath: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@balo/db', () => ({
  partyMembershipsRepository: { getMemberRole: mocks.getMemberRole },
  agencyDeparturesRepository: { endAgencyMembership: mocks.endAgencyMembership },
  agencyWorkRepository: { countAwaitingForMembership: mocks.countAwaiting },
  agenciesRepository: { getSummaryById: mocks.getSummaryById },
  companiesRepository: { findNameById: vi.fn() },
  usersRepository: { findNamesByIds: mocks.findNamesByIds, findEmailById: mocks.findEmailById },
}));
vi.mock('@/lib/auth/session', () => ({ requireOnboardedUser: () => mocks.requireUser() }));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mocks.publish(...a),
}));
vi.mock('@/lib/analytics/party-members', () => ({
  emitAgencyMemberDeparted: (...a: unknown[]) => mocks.emit(...a),
}));
vi.mock('@/lib/api/calendar-disconnect', () => ({
  disconnectAllCalendars: (...a: unknown[]) => mocks.disconnect(...a),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mocks.revalidatePath(...a) }));
vi.mock('@/lib/logging', () => ({
  log: { info: mocks.logInfo, warn: mocks.logWarn, error: mocks.logError },
}));

import { leaveAgency } from './leave-agency';

const AGENCY_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const AUDIT_ID = '55555555-5555-4555-8555-555555555555';

const ENDED = {
  outcome: 'ended',
  membershipId: 'mem-1',
  auditEventId: AUDIT_ID,
  endedRole: 'admin',
  joinMethod: 'domain',
  loginRetired: true,
  hadExpertProfile: true,
  departedExpertProfileId: 'profile-1',
  soloAgencyId: null,
  cancelledInviteIds: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: USER_ID });
  mocks.getMemberRole.mockResolvedValue('admin');
  mocks.endAgencyMembership.mockResolvedValue(ENDED);
  mocks.countAwaiting.mockResolvedValue(2);
  mocks.getSummaryById.mockResolvedValue({ name: 'Lattice' });
  mocks.findNamesByIds.mockResolvedValue([{ id: USER_ID, firstName: 'Sam', lastName: 'Lee' }]);
  mocks.findEmailById.mockResolvedValue(undefined);
  mocks.publish.mockResolvedValue(undefined);
  mocks.disconnect.mockResolvedValue(undefined);
});

describe('leaveAgency — gates', () => {
  it('refuses a signed-out caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('no session'));
    expect(await leaveAgency({ agencyId: AGENCY_ID })).toEqual({
      success: false,
      error: 'You must be signed in to do this.',
    });
  });

  it('refuses an impersonated session and calls nothing', async () => {
    mocks.requireUser.mockResolvedValue({
      id: USER_ID,
      isImpersonating: true,
      impersonatorUserId: 'staff-1',
    });

    expect(await leaveAgency({ agencyId: AGENCY_ID })).toEqual({
      success: false,
      error: 'Leaving a team is not available while viewing as someone else.',
    });
    expect(mocks.getMemberRole).not.toHaveBeenCalled();
    expect(mocks.endAgencyMembership).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.disconnect).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Agency leave refused — impersonated session',
      expect.objectContaining({ userId: USER_ID, impersonatorUserId: 'staff-1' })
    );
  });

  it('rejects a non-uuid agency', async () => {
    expect(await leaveAgency({ agencyId: 'nope' })).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.getMemberRole).not.toHaveBeenCalled();
  });

  it('is a quiet no-op for someone who is not a live member', async () => {
    mocks.getMemberRole.mockResolvedValue(undefined);

    expect(await leaveAgency({ agencyId: AGENCY_ID })).toEqual({
      success: true,
      left: false,
      signedOut: false,
    });
    expect(mocks.endAgencyMembership).not.toHaveBeenCalled();
  });

  it('refuses the owner with the owner copy and writes nothing', async () => {
    mocks.getMemberRole.mockResolvedValue('owner');

    expect(await leaveAgency({ agencyId: AGENCY_ID })).toEqual({
      success: false,
      error:
        'Every team keeps one owner, so the owner can’t leave. To hand ownership to someone else, contact Balo support.',
    });
    expect(mocks.endAgencyMembership).not.toHaveBeenCalled();
  });
});

describe('leaveAgency — leaving', () => {
  it('ends the membership as the leaver, passing the role it read', async () => {
    await leaveAgency({ agencyId: AGENCY_ID });

    expect(mocks.getMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, USER_ID);
    expect(mocks.endAgencyMembership).toHaveBeenCalledWith({
      agencyId: AGENCY_ID,
      userId: USER_ID,
      actorUserId: USER_ID,
      reason: 'left',
      expectedRole: 'admin',
    });
  });

  it.each([
    ['stale', { success: false, error: 'Their access just changed. Refresh to see the latest.' }],
    ['refused_owner', { success: false, error: expect.stringContaining('the owner can’t leave') }],
    ['not_found', { success: true, left: false, signedOut: false }],
  ])('maps a %s outcome and runs no effect', async (outcome, expected) => {
    mocks.endAgencyMembership.mockResolvedValue({ outcome });

    expect(await leaveAgency({ agencyId: AGENCY_ID })).toEqual(expected);
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.disconnect).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.logInfo).not.toHaveBeenCalled();
  });

  it('signs the leaver out and skips revalidation when the login retires', async () => {
    expect(await leaveAgency({ agencyId: AGENCY_ID })).toEqual({
      success: true,
      left: true,
      signedOut: true,
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.disconnect).toHaveBeenCalledWith('profile-1', 'mem-1');
  });

  it('keeps the leaver signed in and revalidates when they keep their login', async () => {
    mocks.endAgencyMembership.mockResolvedValue({
      ...ENDED,
      loginRetired: false,
      departedExpertProfileId: null,
      soloAgencyId: 'solo-1',
    });

    expect(await leaveAgency({ agencyId: AGENCY_ID })).toEqual({
      success: true,
      left: true,
      signedOut: false,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/expert/settings');
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });

  it('publishes the exact leave payload and tracks with the leaver as actor', async () => {
    await leaveAgency({ agencyId: AGENCY_ID });

    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(mocks.publish).toHaveBeenCalledWith('party.member_left', {
      correlationId: AUDIT_ID,
      partyType: 'agency',
      partyId: AGENCY_ID,
      partyName: 'Lattice',
      userId: USER_ID,
      leaverName: 'Sam Lee',
      liveWorkCount: 2,
    });
    expect(mocks.emit).toHaveBeenCalledWith({
      kind: 'left',
      role: 'admin',
      joinMethod: 'domain',
      liveWorkCount: 2,
      loginRetired: true,
      actorUserId: USER_ID,
    });
    expect(mocks.logInfo).toHaveBeenCalledWith('Agency member left', {
      agencyId: AGENCY_ID,
      targetUserId: USER_ID,
      actorUserId: USER_ID,
      endedRole: 'admin',
      joinMethod: 'domain',
      loginRetired: true,
      soloAgencyId: null,
      departedExpertProfileId: 'profile-1',
    });
  });

  it('still succeeds when one effect fails, and the others still run', async () => {
    mocks.disconnect.mockRejectedValue(new Error('api 500'));
    mocks.publish.mockRejectedValue(new Error('queue down'));

    expect(await leaveAgency({ agencyId: AGENCY_ID })).toEqual({
      success: true,
      left: true,
      signedOut: true,
    });
    expect(mocks.emit).toHaveBeenCalled();
  });

  it('logs and returns the friendly error when the repository throws', async () => {
    mocks.endAgencyMembership.mockRejectedValue(new Error('db down'));

    expect(await leaveAgency({ agencyId: AGENCY_ID })).toEqual({
      success: false,
      error: 'Could not leave the team. Please try again.',
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to leave agency',
      expect.objectContaining({ agencyId: AGENCY_ID, actorUserId: USER_ID, error: 'db down' })
    );
  });
});
