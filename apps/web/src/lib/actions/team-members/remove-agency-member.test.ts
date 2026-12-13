import { describe, it, expect, vi, beforeEach } from 'vitest';

// @balo/db is mocked (repos only); @/lib/authz and @balo/shared/authz are REAL, so each gate
// resolves through the real capability map: owner → manage_org, admin → manage_members.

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

import { removeAgencyMember } from './remove-agency-member';

const AGENCY_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
const AUDIT_ID = '55555555-5555-4555-8555-555555555555';

function liveRoles(actor: string | undefined, target: string | undefined): void {
  mocks.getMemberRole.mockImplementation(async (_party: string, _id: string, userId: string) =>
    userId === ACTOR_ID ? actor : target
  );
}

function input(over: Record<string, unknown> = {}) {
  return { agencyId: AGENCY_ID, userId: TARGET_ID, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: ACTOR_ID });
  mocks.endAgencyMembership.mockResolvedValue({
    outcome: 'ended',
    membershipId: 'mem-1',
    auditEventId: AUDIT_ID,
    endedRole: 'expert',
    joinMethod: 'invite',
    loginRetired: true,
    hadExpertProfile: true,
    departedExpertProfileId: 'profile-1',
    soloAgencyId: null,
    cancelledInviteIds: [],
  });
  mocks.countAwaiting.mockResolvedValue(1);
  mocks.getSummaryById.mockResolvedValue({ name: 'Lattice' });
  mocks.findNamesByIds.mockResolvedValue([
    { id: TARGET_ID, firstName: 'Sam', lastName: 'Lee' },
    { id: ACTOR_ID, firstName: 'Dana', lastName: null },
  ]);
  mocks.findEmailById.mockResolvedValue(undefined);
  mocks.publish.mockResolvedValue(undefined);
  mocks.disconnect.mockResolvedValue(undefined);
  liveRoles('admin', 'expert');
});

describe('removeAgencyMember — gates', () => {
  it('refuses a signed-out caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('no session'));
    expect(await removeAgencyMember(input())).toEqual({
      success: false,
      error: 'You must be signed in to do this.',
    });
    expect(mocks.endAgencyMembership).not.toHaveBeenCalled();
  });

  it('refuses an impersonated session before reading or writing anything', async () => {
    mocks.requireUser.mockResolvedValue({
      id: ACTOR_ID,
      isImpersonating: true,
      impersonatorUserId: 'staff-1',
    });

    expect(await removeAgencyMember(input())).toEqual({
      success: false,
      error: 'Removing a team member is not available while viewing as someone else.',
    });
    expect(mocks.getMemberRole).not.toHaveBeenCalled();
    expect(mocks.endAgencyMembership).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.disconnect).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Agency member removal refused — impersonated session',
      expect.objectContaining({ userId: ACTOR_ID, impersonatorUserId: 'staff-1' })
    );
  });

  it.each([
    ['a non-uuid agency', { agencyId: 'nope' }],
    ['a non-uuid user', { userId: 'nope' }],
  ])('rejects %s', async (_label, over) => {
    expect(await removeAgencyMember(input(over))).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.getMemberRole).not.toHaveBeenCalled();
  });

  it('refuses a non-manager with the fixed permission copy', async () => {
    liveRoles('expert', 'expert');
    expect(await removeAgencyMember(input())).toEqual({
      success: false,
      error: 'You do not have permission to do this.',
    });
    expect(mocks.endAgencyMembership).not.toHaveBeenCalled();
  });

  it('refuses self-removal', async () => {
    expect(await removeAgencyMember(input({ userId: ACTOR_ID }))).toEqual({
      success: false,
      error: "You can't remove yourself from the team.",
    });
  });

  it('is a quiet no-op for someone who is not a live member', async () => {
    liveRoles('admin', undefined);
    expect(await removeAgencyMember(input())).toEqual({
      success: true,
      removed: false,
      awaitingCount: 0,
    });
    expect(mocks.endAgencyMembership).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('refuses removing the owner', async () => {
    liveRoles('admin', 'owner');
    const result = await removeAgencyMember(input());
    expect(result).toEqual({ success: false, error: expect.stringContaining('keeps one owner') });
    expect(mocks.endAgencyMembership).not.toHaveBeenCalled();
  });

  it('refuses an admin removing an admin', async () => {
    liveRoles('admin', 'admin');
    expect(await removeAgencyMember(input())).toEqual({
      success: false,
      error: 'Only the owner can change or remove an admin.',
    });
    expect(mocks.endAgencyMembership).not.toHaveBeenCalled();
  });

  it('lets the owner remove an admin', async () => {
    liveRoles('owner', 'admin');
    expect(await removeAgencyMember(input())).toEqual({
      success: true,
      removed: true,
      awaitingCount: 1,
    });
    expect(mocks.endAgencyMembership).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRole: 'admin' })
    );
  });
});

describe('removeAgencyMember — the removal', () => {
  it('ends the membership as the actor, passing the role it read', async () => {
    expect(await removeAgencyMember(input())).toEqual({
      success: true,
      removed: true,
      awaitingCount: 1,
    });
    expect(mocks.endAgencyMembership).toHaveBeenCalledWith({
      agencyId: AGENCY_ID,
      userId: TARGET_ID,
      actorUserId: ACTOR_ID,
      reason: 'removed',
      expectedRole: 'expert',
      actorExpectedRole: 'admin',
    });
    expect(mocks.countAwaiting).toHaveBeenCalledWith('mem-1');
  });

  it.each([
    ['stale', { success: false, error: 'Their access just changed. Refresh to see the latest.' }],
    ['refused_owner', { success: false, error: expect.stringContaining('keeps one owner') }],
    ['not_found', { success: true, removed: false, awaitingCount: 0 }],
  ])('maps a %s outcome and runs no effect', async (outcome, expected) => {
    mocks.endAgencyMembership.mockResolvedValue({ outcome });

    expect(await removeAgencyMember(input())).toEqual(expected);
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.disconnect).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.logInfo).not.toHaveBeenCalled();
  });

  it('runs every effect after commit with the exact payloads, then revalidates', async () => {
    await removeAgencyMember(input());

    expect(mocks.disconnect).toHaveBeenCalledWith('profile-1', 'mem-1');
    expect(mocks.publish).toHaveBeenCalledWith('party.member_removed', {
      correlationId: AUDIT_ID,
      partyType: 'agency',
      partyId: AGENCY_ID,
      partyName: 'Lattice',
      userId: TARGET_ID,
      actorUserId: ACTOR_ID,
      removedName: 'Sam Lee',
      actorName: 'Dana',
      liveWorkCount: 1,
      loginRetired: true,
      hadExpertProfile: true,
      continuesSolo: false,
    });
    expect(mocks.emit).toHaveBeenCalledWith({
      kind: 'removed',
      role: 'expert',
      joinMethod: 'invite',
      liveWorkCount: 1,
      loginRetired: true,
      actorUserId: ACTOR_ID,
    });
    expect(mocks.logInfo).toHaveBeenCalledWith('Agency member removed', {
      agencyId: AGENCY_ID,
      targetUserId: TARGET_ID,
      actorUserId: ACTOR_ID,
      endedRole: 'expert',
      joinMethod: 'invite',
      loginRetired: true,
      soloAgencyId: null,
      departedExpertProfileId: 'profile-1',
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/expert/settings');
  });

  it('does not disconnect calendars when no profile was departed', async () => {
    mocks.endAgencyMembership.mockResolvedValue({
      outcome: 'ended',
      auditEventId: AUDIT_ID,
      endedRole: 'expert',
      joinMethod: 'invite',
      loginRetired: false,
      departedExpertProfileId: null,
      soloAgencyId: 'solo-1',
    });

    expect(await removeAgencyMember(input())).toEqual({
      success: true,
      removed: true,
      awaitingCount: 1,
    });
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });

  it('still succeeds when one effect fails, and the others still run', async () => {
    mocks.disconnect.mockRejectedValue(new Error('api 500'));
    mocks.publish.mockRejectedValue(new Error('queue down'));

    expect(await removeAgencyMember(input())).toEqual({
      success: true,
      removed: true,
      awaitingCount: 1,
    });
    expect(mocks.emit).toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalled();
  });

  it('logs and returns the friendly error when the repository throws', async () => {
    mocks.endAgencyMembership.mockRejectedValue(new Error('db down'));

    expect(await removeAgencyMember(input())).toEqual({
      success: false,
      error: 'Could not remove this person. Please try again.',
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to remove agency member',
      expect.objectContaining({
        agencyId: AGENCY_ID,
        targetUserId: TARGET_ID,
        actorUserId: ACTOR_ID,
        error: 'db down',
      })
    );
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});
