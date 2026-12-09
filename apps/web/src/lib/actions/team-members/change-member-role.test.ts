import { describe, it, expect, vi, beforeEach } from 'vitest';

// @balo/db is mocked (repos only); @/lib/authz and @balo/shared/authz are REAL, so each gate
// resolves through the real capability map: owner → manage_org, admin → manage_members.

const mocks = vi.hoisted(() => ({
  getMemberRole: vi.fn(),
  changeRole: vi.fn(),
  listMemberUserIds: vi.fn(),
  listUserIdsWithCapability: vi.fn(),
  findNameById: vi.fn(),
  getSummaryById: vi.fn(),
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
    changeRole: mocks.changeRole,
    listMemberUserIds: mocks.listMemberUserIds,
    listUserIdsWithCapability: mocks.listUserIdsWithCapability,
  },
  companiesRepository: { findNameById: mocks.findNameById },
  agenciesRepository: { getSummaryById: mocks.getSummaryById },
}));
vi.mock('@/lib/auth/session', () => ({ requireOnboardedUser: () => mocks.requireUser() }));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mocks.publish(...a),
}));
vi.mock('@/lib/analytics/party-members', () => ({
  emitMemberRoleChanged: (...a: unknown[]) => mocks.emit(...a),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mocks.revalidatePath(...a) }));
vi.mock('@/lib/logging', () => ({
  log: { info: mocks.logInfo, warn: mocks.logWarn, error: mocks.logError },
}));

import { changeMemberRole } from './change-member-role';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
const OWNER_ID = '44444444-4444-4444-8444-444444444444';
const AUDIT_ID = '55555555-5555-4555-8555-555555555555';

type Roles = { actor: string | undefined; target: string | undefined };

function liveRoles({ actor, target }: Roles): void {
  mocks.getMemberRole.mockImplementation(async (_party: string, _id: string, userId: string) =>
    userId === ACTOR_ID ? actor : target
  );
}

function input(over: Record<string, unknown> = {}) {
  return {
    partyType: 'company' as const,
    partyId: PARTY_ID,
    userId: TARGET_ID,
    toRole: 'admin',
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: ACTOR_ID });
  mocks.changeRole.mockResolvedValue({
    outcome: 'changed',
    membershipId: 'mem-1',
    auditEventId: AUDIT_ID,
  });
  mocks.listMemberUserIds.mockResolvedValue([ACTOR_ID, TARGET_ID, OWNER_ID]);
  mocks.listUserIdsWithCapability.mockResolvedValue([OWNER_ID]);
  mocks.findNameById.mockResolvedValue({ id: PARTY_ID, name: 'Northwind' });
  mocks.getSummaryById.mockResolvedValue({ id: PARTY_ID, name: 'CloudPeak', memberCount: 3 });
  mocks.publish.mockResolvedValue(undefined);
});

describe('changeMemberRole — gates', () => {
  it('refuses a signed-out caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('no session'));
    expect(await changeMemberRole(input())).toEqual({
      success: false,
      error: 'You must be signed in to do this.',
    });
    expect(mocks.changeRole).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid party', { partyId: 'nope' }],
    ['a non-uuid user', { userId: 'nope' }],
    ['an empty role', { toRole: '' }],
    ['an unknown party type', { partyType: 'team' }],
  ])('refuses %s as an invalid request', async (_label, over) => {
    expect(await changeMemberRole(input(over))).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.getMemberRole).not.toHaveBeenCalled();
  });

  it('refuses a target who is no longer on the team', async () => {
    liveRoles({ actor: 'admin', target: undefined });
    expect(await changeMemberRole(input())).toEqual({
      success: false,
      error: 'This person is no longer on the team.',
    });
    expect(mocks.changeRole).not.toHaveBeenCalled();
  });

  it('refuses an unassignable role as an invalid request', async () => {
    liveRoles({ actor: 'owner', target: 'member' });
    expect(await changeMemberRole(input({ toRole: 'expert' }))).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.changeRole).not.toHaveBeenCalled();
  });

  it('refuses to assign the owner role before any repository write', async () => {
    liveRoles({ actor: 'owner', target: 'member' });
    const result = await changeMemberRole(input({ toRole: 'owner' }));
    expect(result).toMatchObject({ success: false });
    expect(result.success === false && result.error).toMatch(/one owner/);
    expect(mocks.changeRole).not.toHaveBeenCalled();
  });

  it('refuses to change the current owner', async () => {
    liveRoles({ actor: 'owner', target: 'owner' });
    const result = await changeMemberRole(input({ toRole: 'member' }));
    expect(result.success === false && result.error).toMatch(/one owner/);
    expect(mocks.changeRole).not.toHaveBeenCalled();
  });

  it('refuses a plain member trying to change a member', async () => {
    liveRoles({ actor: 'member', target: 'member' });
    expect(await changeMemberRole(input())).toEqual({
      success: false,
      error: 'You do not have permission to do this.',
    });
    expect(mocks.changeRole).not.toHaveBeenCalled();
  });

  it('refuses an admin acting on another admin — owner-only', async () => {
    liveRoles({ actor: 'admin', target: 'admin' });
    expect(await changeMemberRole(input({ toRole: 'member' }))).toEqual({
      success: false,
      error: 'Only the owner can change or remove an admin.',
    });
    expect(mocks.changeRole).not.toHaveBeenCalled();
  });

  it('refuses a demoted admin whose session is stale: the live role decides', async () => {
    // The session cookie may still say admin; the gate reads the LIVE role.
    liveRoles({ actor: 'member', target: 'member' });
    expect(await changeMemberRole(input())).toMatchObject({
      success: false,
      error: 'You do not have permission to do this.',
    });
    expect(mocks.changeRole).not.toHaveBeenCalled();
  });

  it.each([
    ['an outsider', undefined],
    ['a plain member', 'member'],
  ])(
    'gives %s one identical refusal whatever the target is, never reading the target',
    async (_label, actorRole) => {
      const results: unknown[] = [];
      for (const targetRole of [undefined, 'owner', 'admin', 'member']) {
        mocks.getMemberRole.mockClear();
        liveRoles({ actor: actorRole, target: targetRole });
        results.push(await changeMemberRole(input({ toRole: 'member' })));
        const targetReads = mocks.getMemberRole.mock.calls.filter(([, , id]) => id === TARGET_ID);
        expect(targetReads).toHaveLength(0);
      }
      for (const result of results) {
        expect(result).toEqual({ success: false, error: 'You do not have permission to do this.' });
      }
      expect(mocks.changeRole).not.toHaveBeenCalled();
    }
  );

  it.each(['constructor', '__proto__', 'superadmin'])(
    'refuses the unknown role %s as an invalid request',
    async (toRole) => {
      expect(await changeMemberRole(input({ toRole }))).toEqual({
        success: false,
        error: 'Invalid request.',
      });
      expect(mocks.getMemberRole).not.toHaveBeenCalled();
    }
  );

  it('refuses a non-member actor', async () => {
    liveRoles({ actor: undefined, target: 'member' });
    expect(await changeMemberRole(input())).toMatchObject({ success: false });
    expect(mocks.changeRole).not.toHaveBeenCalled();
  });
});

describe('changeMemberRole — outcomes', () => {
  it('lets an admin make a member an admin, then notifies with an owner FYI', async () => {
    liveRoles({ actor: 'admin', target: 'member' });
    expect(await changeMemberRole(input())).toEqual({ success: true, changed: true });
    expect(mocks.changeRole).toHaveBeenCalledWith({
      partyType: 'company',
      partyId: PARTY_ID,
      userId: TARGET_ID,
      fromRole: 'member',
      toRole: 'admin',
      actorUserId: ACTOR_ID,
    });
    expect(mocks.publish).toHaveBeenCalledWith('party.member_role_changed', {
      correlationId: AUDIT_ID,
      partyType: 'company',
      partyId: PARTY_ID,
      partyName: 'Northwind',
      userId: TARGET_ID,
      actorUserId: ACTOR_ID,
      change: 'made_admin',
      ownerUserId: OWNER_ID,
    });
    expect(mocks.emit).toHaveBeenCalledWith({
      partyType: 'company',
      fromRole: 'member',
      toRole: 'admin',
      memberCount: 3,
      actorUserId: ACTOR_ID,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/settings/team');
    expect(mocks.logInfo).toHaveBeenCalledWith(
      'Member role changed',
      expect.objectContaining({ targetUserId: TARGET_ID, fromRole: 'member', toRole: 'admin' })
    );
  });

  it('omits the owner FYI when the owner is the actor', async () => {
    mocks.listUserIdsWithCapability.mockResolvedValue([ACTOR_ID]);
    liveRoles({ actor: 'owner', target: 'member' });
    await changeMemberRole(input());
    const [, payload] = mocks.publish.mock.calls[0] ?? [];
    expect(payload).not.toHaveProperty('ownerUserId');
    expect(payload).toMatchObject({ change: 'made_admin' });
  });

  it('lets the owner demote an admin, with no owner FYI', async () => {
    mocks.listUserIdsWithCapability.mockResolvedValue([ACTOR_ID]);
    liveRoles({ actor: 'owner', target: 'admin' });
    expect(await changeMemberRole(input({ toRole: 'member' }))).toEqual({
      success: true,
      changed: true,
    });
    expect(mocks.changeRole).toHaveBeenCalledWith(
      expect.objectContaining({ fromRole: 'admin', toRole: 'member' })
    );
    const [, payload] = mocks.publish.mock.calls[0] ?? [];
    expect(payload).toMatchObject({ change: 'made_base' });
    expect(payload).not.toHaveProperty('ownerUserId');
  });

  it('uses the agency name, scope and revalidation path for an agency', async () => {
    liveRoles({ actor: 'admin', target: 'expert' });
    await changeMemberRole(input({ partyType: 'agency' }));
    expect(mocks.getMemberRole).toHaveBeenCalledWith('agency', PARTY_ID, TARGET_ID);
    expect(mocks.getSummaryById).toHaveBeenCalledWith(PARTY_ID);
    expect(mocks.findNameById).not.toHaveBeenCalled();
    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_role_changed',
      expect.objectContaining({ partyType: 'agency', partyName: 'CloudPeak' })
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/expert/settings');
  });

  it('falls back to a generic party name when the lookup finds nothing', async () => {
    mocks.findNameById.mockResolvedValue(undefined);
    liveRoles({ actor: 'admin', target: 'member' });
    await changeMemberRole(input());
    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_role_changed',
      expect.objectContaining({ partyName: 'your team' })
    );
  });

  it('reports an already-matching role as success without writing or publishing', async () => {
    liveRoles({ actor: 'admin', target: 'member' });
    expect(await changeMemberRole(input({ toRole: 'member' }))).toEqual({
      success: true,
      changed: false,
    });
    expect(mocks.changeRole).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('still requires manage_members for an unchanged request', async () => {
    liveRoles({ actor: 'member', target: 'member' });
    expect(await changeMemberRole(input({ toRole: 'member' }))).toMatchObject({
      success: false,
    });
  });

  it('reports a repository "unchanged" (concurrent identical change) as success, no publish', async () => {
    liveRoles({ actor: 'admin', target: 'member' });
    mocks.changeRole.mockResolvedValue({ outcome: 'unchanged' });
    expect(await changeMemberRole(input())).toEqual({ success: true, changed: false });
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('reports a stale compare-and-set', async () => {
    liveRoles({ actor: 'admin', target: 'member' });
    mocks.changeRole.mockResolvedValue({ outcome: 'stale' });
    expect(await changeMemberRole(input())).toEqual({
      success: false,
      error: 'Their access just changed. Refresh to see the latest.',
    });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('reports a repository owner refusal', async () => {
    liveRoles({ actor: 'admin', target: 'member' });
    mocks.changeRole.mockResolvedValue({ outcome: 'refused_owner' });
    const result = await changeMemberRole(input());
    expect(result.success === false && result.error).toMatch(/one owner/);
  });
});

describe('changeMemberRole — failure handling', () => {
  it('logs and returns a friendly error when the write throws', async () => {
    liveRoles({ actor: 'admin', target: 'member' });
    mocks.changeRole.mockRejectedValue(new Error('db down'));
    expect(await changeMemberRole(input())).toEqual({
      success: false,
      error: 'Could not change this role. Please try again.',
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to change member role',
      expect.objectContaining({ error: 'db down', actorUserId: ACTOR_ID })
    );
  });

  it('never fails the action when a post-commit read throws', async () => {
    liveRoles({ actor: 'admin', target: 'member' });
    mocks.listMemberUserIds.mockRejectedValue(new Error('read failed'));
    expect(await changeMemberRole(input())).toEqual({ success: true, changed: true });
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Member role change side effects failed',
      expect.objectContaining({ error: 'read failed' })
    );
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/settings/team');
  });
});
