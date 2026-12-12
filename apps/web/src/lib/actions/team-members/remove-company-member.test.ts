import { describe, it, expect, vi, beforeEach } from 'vitest';

// @balo/db is mocked (repos only); @/lib/authz and @balo/shared/authz are REAL, so each gate
// resolves through the real capability map: owner → manage_org, admin → manage_members.

const mocks = vi.hoisted(() => ({
  getMemberRole: vi.fn(),
  endCompanyMembership: vi.fn(),
  findNameById: vi.fn(),
  findNamesByIds: vi.fn(),
  findEmailById: vi.fn(),
  countOpenCreatedBy: vi.fn(),
  countUpcoming: vi.fn(),
  requireUser: vi.fn(),
  publish: vi.fn(),
  emit: vi.fn(),
  revalidatePath: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@balo/db', () => ({
  partyMembershipsRepository: {
    getMemberRole: mocks.getMemberRole,
    endCompanyMembership: mocks.endCompanyMembership,
  },
  companiesRepository: { findNameById: mocks.findNameById },
  agenciesRepository: { getSummaryById: vi.fn() },
  usersRepository: { findNamesByIds: mocks.findNamesByIds, findEmailById: mocks.findEmailById },
  projectRequestsRepository: { countOpenCreatedBy: mocks.countOpenCreatedBy },
}));
vi.mock('@/lib/auth/session', () => ({ requireOnboardedUser: () => mocks.requireUser() }));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mocks.publish(...a),
}));
vi.mock('@/lib/analytics/party-members', () => ({
  emitMemberRemoved: (...a: unknown[]) => mocks.emit(...a),
}));
vi.mock('@/lib/team-members/upcoming-bookings', () => ({
  countUpcomingBookingsByBooker: (...a: unknown[]) => mocks.countUpcoming(...a),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mocks.revalidatePath(...a) }));
vi.mock('@/lib/logging', () => ({
  log: { info: mocks.logInfo, warn: mocks.logWarn, error: mocks.logError },
}));

import { removeCompanyMember } from './remove-company-member';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
const AUDIT_ID = '55555555-5555-4555-8555-555555555555';

type Roles = { actor: string | undefined; target: string | undefined };

function liveRoles({ actor, target }: Roles): void {
  mocks.getMemberRole.mockImplementation(async (_party: string, _id: string, userId: string) =>
    userId === ACTOR_ID ? actor : target
  );
}

function input(over: Record<string, unknown> = {}) {
  return { companyId: COMPANY_ID, userId: TARGET_ID, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: ACTOR_ID });
  mocks.endCompanyMembership.mockResolvedValue({
    outcome: 'removed',
    membershipId: 'mem-1',
    auditEventId: AUDIT_ID,
    removedRole: 'member',
    joinMethod: 'invite',
    cancelledInviteIds: ['inv-1'],
    personalWorkspaceId: null,
  });
  mocks.findNameById.mockResolvedValue({ id: COMPANY_ID, name: 'Northwind' });
  mocks.findNamesByIds.mockResolvedValue([
    { id: TARGET_ID, firstName: 'Sam', lastName: 'Lee' },
    { id: ACTOR_ID, firstName: 'Dana', lastName: null },
  ]);
  mocks.findEmailById.mockResolvedValue(undefined);
  mocks.countOpenCreatedBy.mockResolvedValue(2);
  mocks.countUpcoming.mockResolvedValue(new Map([[TARGET_ID, 3]]));
  mocks.publish.mockResolvedValue(undefined);
  liveRoles({ actor: 'admin', target: 'member' });
});

describe('removeCompanyMember — gates', () => {
  it('refuses a signed-out caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('no session'));
    expect(await removeCompanyMember(input())).toEqual({
      success: false,
      error: 'You must be signed in to do this.',
    });
    expect(mocks.endCompanyMembership).not.toHaveBeenCalled();
  });

  it('refuses an impersonated session before reading or writing anything', async () => {
    mocks.requireUser.mockResolvedValue({
      id: ACTOR_ID,
      isImpersonating: true,
      impersonatorUserId: 'staff-1',
    });
    const result = await removeCompanyMember(input());
    expect(result.success).toBe(false);
    expect(mocks.getMemberRole).not.toHaveBeenCalled();
    expect(mocks.endCompanyMembership).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Company member removal refused — impersonated session',
      expect.objectContaining({ userId: ACTOR_ID, impersonatorUserId: 'staff-1' })
    );
  });

  it.each([
    ['a non-uuid company', { companyId: 'nope' }],
    ['a non-uuid user', { userId: 'nope' }],
  ])('refuses %s as an invalid request', async (_label, over) => {
    expect(await removeCompanyMember(input(over))).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.getMemberRole).not.toHaveBeenCalled();
  });

  it('refuses a non-manager before reading the target', async () => {
    liveRoles({ actor: 'member', target: 'member' });
    expect(await removeCompanyMember(input())).toEqual({
      success: false,
      error: 'You do not have permission to do this.',
    });
    expect(mocks.getMemberRole).not.toHaveBeenCalledWith('company', COMPANY_ID, TARGET_ID);
    expect(mocks.endCompanyMembership).not.toHaveBeenCalled();
  });

  it('refuses self-removal without a write', async () => {
    expect(await removeCompanyMember(input({ userId: ACTOR_ID }))).toEqual({
      success: false,
      error: "You can't remove yourself from the team.",
    });
    expect(mocks.endCompanyMembership).not.toHaveBeenCalled();
  });

  it('treats a target who is no longer on the team as a quiet no-op', async () => {
    liveRoles({ actor: 'admin', target: undefined });
    expect(await removeCompanyMember(input())).toEqual({ success: true, removed: false });
    expect(mocks.endCompanyMembership).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('refuses to remove the owner', async () => {
    liveRoles({ actor: 'owner', target: 'owner' });
    const result = await removeCompanyMember(input());
    expect(result.success === false && result.error).toMatch(/one owner/);
    expect(mocks.endCompanyMembership).not.toHaveBeenCalled();
  });

  it('refuses an admin removing an admin', async () => {
    liveRoles({ actor: 'admin', target: 'admin' });
    expect(await removeCompanyMember(input())).toEqual({
      success: false,
      error: 'Only the owner can change or remove an admin.',
    });
    expect(mocks.endCompanyMembership).not.toHaveBeenCalled();
  });
});

describe('removeCompanyMember — removal', () => {
  it('lets an admin remove a member, passing the role it gated on', async () => {
    expect(await removeCompanyMember(input())).toEqual({ success: true, removed: true });
    expect(mocks.endCompanyMembership).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      userId: TARGET_ID,
      actorUserId: ACTOR_ID,
      expectedRole: 'member',
    });
  });

  it('lets the owner remove an admin', async () => {
    liveRoles({ actor: 'owner', target: 'admin' });
    expect(await removeCompanyMember(input())).toEqual({ success: true, removed: true });
    expect(mocks.endCompanyMembership).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRole: 'admin' })
    );
  });

  it('publishes the notification event after the commit', async () => {
    await removeCompanyMember(input());
    expect(mocks.publish).toHaveBeenCalledWith('party.member_removed', {
      correlationId: AUDIT_ID,
      partyType: 'company',
      partyId: COMPANY_ID,
      partyName: 'Northwind',
      userId: TARGET_ID,
      actorUserId: ACTOR_ID,
      removedName: 'Sam Lee',
      actorName: 'Dana',
    });
  });

  it('emits analytics with the open-request and upcoming-consultation counts', async () => {
    await removeCompanyMember(input());
    expect(mocks.countOpenCreatedBy).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      createdByUserId: TARGET_ID,
    });
    expect(mocks.emit).toHaveBeenCalledWith({
      partyType: 'company',
      role: 'member',
      joinMethod: 'invite',
      openRequestCount: 2,
      upcomingConsultationCount: 3,
      actorUserId: ACTOR_ID,
    });
  });

  it('reports zero upcoming consultations when the person booked none', async () => {
    mocks.countUpcoming.mockResolvedValue(new Map());
    await removeCompanyMember(input());
    expect(mocks.emit).toHaveBeenCalledWith(
      expect.objectContaining({ upcomingConsultationCount: 0 })
    );
  });

  it('falls back to the email, then a neutral name, when a person has no name', async () => {
    mocks.findNamesByIds.mockResolvedValue([]);
    mocks.findEmailById.mockImplementation(async (id: string) =>
      id === TARGET_ID ? { id, email: 'sam@northwind.test' } : undefined
    );
    await removeCompanyMember(input());
    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_removed',
      expect.objectContaining({ removedName: 'sam@northwind.test', actorName: 'A teammate' })
    );
  });

  it('uses a neutral party name when the company row is gone', async () => {
    mocks.findNameById.mockResolvedValue(undefined);
    await removeCompanyMember(input());
    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_removed',
      expect.objectContaining({ partyName: 'your team' })
    );
  });

  it('logs the removal and busts the team surface', async () => {
    await removeCompanyMember(input());
    expect(mocks.logInfo).toHaveBeenCalledWith(
      'Company member removed',
      expect.objectContaining({
        companyId: COMPANY_ID,
        targetUserId: TARGET_ID,
        actorUserId: ACTOR_ID,
        cancelledInviteCount: 1,
        personalWorkspaceCreated: false,
      })
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/settings/team');
  });

  it('still reports success and emits analytics when the notification publish throws', async () => {
    mocks.publish.mockRejectedValue(new Error('queue down'));
    expect(await removeCompanyMember(input())).toEqual({ success: true, removed: true });
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Member removal notification failed',
      expect.objectContaining({ error: 'queue down' })
    );
    expect(mocks.emit).toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalled();
  });

  it.each([
    ['the open-request count', () => mocks.countOpenCreatedBy.mockRejectedValue(new Error('db'))],
    ['the upcoming-booking count', () => mocks.countUpcoming.mockRejectedValue(new Error('db'))],
  ])('still publishes the notification when %s read fails', async (_label, arrange) => {
    arrange();
    expect(await removeCompanyMember(input())).toEqual({ success: true, removed: true });
    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_removed',
      expect.objectContaining({ userId: TARGET_ID })
    );
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Member removal analytics failed',
      expect.objectContaining({ error: 'db' })
    );
    expect(mocks.revalidatePath).toHaveBeenCalled();
  });

  it("never falls back to the actor's email in the notice to the removed person", async () => {
    mocks.findNamesByIds.mockResolvedValue([]);
    mocks.findEmailById.mockImplementation(async (id: string) => ({
      id,
      email: id === ACTOR_ID ? 'dana@northwind.test' : 'sam@northwind.test',
    }));
    await removeCompanyMember(input());
    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_removed',
      expect.objectContaining({ removedName: 'sam@northwind.test', actorName: 'A teammate' })
    );
    expect(mocks.findEmailById).not.toHaveBeenCalledWith(ACTOR_ID);
  });
});

describe('removeCompanyMember — repository outcomes', () => {
  it('maps not_found to a quiet no-op: nothing published or tracked', async () => {
    mocks.endCompanyMembership.mockResolvedValue({ outcome: 'not_found' });
    expect(await removeCompanyMember(input())).toEqual({ success: true, removed: false });
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('maps stale to the refresh message', async () => {
    mocks.endCompanyMembership.mockResolvedValue({ outcome: 'stale' });
    expect(await removeCompanyMember(input())).toEqual({
      success: false,
      error: 'Their access just changed. Refresh to see the latest.',
    });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('maps refused_owner to the one-owner message', async () => {
    mocks.endCompanyMembership.mockResolvedValue({ outcome: 'refused_owner' });
    const result = await removeCompanyMember(input());
    expect(result.success === false && result.error).toMatch(/one owner/);
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('logs and returns the generic error when the repository throws', async () => {
    mocks.endCompanyMembership.mockRejectedValue(new Error('boom'));
    expect(await removeCompanyMember(input())).toEqual({
      success: false,
      error: 'Could not remove this person. Please try again.',
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to remove company member',
      expect.objectContaining({ error: 'boom', targetUserId: TARGET_ID })
    );
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});
