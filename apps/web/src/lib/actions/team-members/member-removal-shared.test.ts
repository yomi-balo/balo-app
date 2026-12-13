import { beforeEach, describe, expect, it, vi } from 'vitest';

// @/lib/authz and @balo/shared/authz are REAL: owner → manage_org, admin → manage_members.

const mocks = vi.hoisted(() => ({
  actorRoles: [] as Array<string | undefined>,
  getMemberRole: vi.fn(),
  findNamesByIds: vi.fn(),
  findEmailById: vi.fn(),
  countAwaiting: vi.fn(),
  getSummaryById: vi.fn(),
  publish: vi.fn(),
  emit: vi.fn(),
  disconnect: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@balo/db', () => ({
  partyMembershipsRepository: { getMemberRole: mocks.getMemberRole },
  usersRepository: { findNamesByIds: mocks.findNamesByIds, findEmailById: mocks.findEmailById },
  agencyWorkRepository: { countAwaitingForMembership: mocks.countAwaiting },
  agenciesRepository: { getSummaryById: mocks.getSummaryById },
  companiesRepository: { findNameById: vi.fn() },
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mocks.publish(...a),
}));
vi.mock('@/lib/analytics/party-members', () => ({
  emitAgencyMemberDeparted: (...a: unknown[]) => mocks.emit(...a),
}));
vi.mock('@/lib/api/calendar-disconnect', () => ({
  disconnectAllCalendars: (...a: unknown[]) => mocks.disconnect(...a),
}));
vi.mock('@/lib/logging', () => ({ log: { warn: mocks.logWarn, error: mocks.logError } }));

import {
  displayNameOf,
  gateMemberRemoval,
  removalRefusalError,
  runAgencyDepartureEffects,
  type AgencyDepartureContext,
} from './member-removal-shared';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
const AUDIT_ID = '55555555-5555-4555-8555-555555555555';

function liveRoles(actor: string | undefined, target: string | undefined): void {
  mocks.getMemberRole.mockImplementation(async (_party: string, _id: string, userId: string) =>
    userId === ACTOR_ID ? actor : target
  );
}

const gateInput = (over: Record<string, unknown> = {}) => ({
  partyType: 'agency' as const,
  partyId: PARTY_ID,
  userId: TARGET_ID,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  liveRoles('admin', 'expert');
});

describe('gateMemberRemoval', () => {
  it('lets an admin remove a plain member and returns the live role', async () => {
    expect(await gateMemberRemoval({ id: ACTOR_ID }, gateInput())).toEqual({
      ok: true,
      role: 'expert',
      actorRole: 'admin',
    });
    expect(mocks.getMemberRole).toHaveBeenCalledWith('agency', PARTY_ID, TARGET_ID);
  });

  it('refuses a non-manager before reading the target', async () => {
    liveRoles('expert', 'expert');
    expect(await gateMemberRemoval({ id: ACTOR_ID }, gateInput())).toEqual({
      ok: false,
      refusal: 'no_permission',
    });
    expect(mocks.getMemberRole).not.toHaveBeenCalledWith('agency', PARTY_ID, TARGET_ID);
  });

  it('refuses an actor who holds no live role by the time it is read', async () => {
    mocks.getMemberRole.mockImplementation(async (_party: string, _id: string, userId: string) =>
      userId === ACTOR_ID ? mocks.actorRoles.shift() : 'expert'
    );
    mocks.actorRoles.push('admin', undefined);
    expect(await gateMemberRemoval({ id: ACTOR_ID }, gateInput())).toEqual({
      ok: false,
      refusal: 'no_permission',
    });
  });

  it('refuses an actor demoted between the coarse gate and the role read', async () => {
    mocks.getMemberRole.mockImplementation(async (_party: string, _id: string, userId: string) =>
      userId === ACTOR_ID ? mocks.actorRoles.shift() : 'expert'
    );
    mocks.actorRoles.push('admin', 'expert');
    expect(await gateMemberRemoval({ id: ACTOR_ID }, gateInput())).toEqual({
      ok: false,
      refusal: 'no_permission',
    });
  });

  it('refuses self-removal', async () => {
    expect(await gateMemberRemoval({ id: ACTOR_ID }, gateInput({ userId: ACTOR_ID }))).toEqual({
      ok: false,
      refusal: 'self',
    });
  });

  it('reports a target who is not a live member', async () => {
    liveRoles('admin', undefined);
    expect(await gateMemberRemoval({ id: ACTOR_ID }, gateInput())).toEqual({
      ok: false,
      refusal: 'not_member',
    });
  });

  it('refuses the owner', async () => {
    liveRoles('admin', 'owner');
    expect(await gateMemberRemoval({ id: ACTOR_ID }, gateInput())).toEqual({
      ok: false,
      refusal: 'owner',
    });
  });

  it('refuses an admin removing an admin, but lets the owner do it', async () => {
    liveRoles('admin', 'admin');
    expect(await gateMemberRemoval({ id: ACTOR_ID }, gateInput())).toEqual({
      ok: false,
      refusal: 'owner_only',
    });

    liveRoles('owner', 'admin');
    expect(await gateMemberRemoval({ id: ACTOR_ID }, gateInput())).toEqual({
      ok: true,
      role: 'admin',
      actorRole: 'owner',
    });
  });

  it('scopes a company by companyId', async () => {
    liveRoles('admin', 'member');
    expect(await gateMemberRemoval({ id: ACTOR_ID }, gateInput({ partyType: 'company' }))).toEqual({
      ok: true,
      role: 'member',
      actorRole: 'admin',
    });
    expect(mocks.getMemberRole).toHaveBeenCalledWith('company', PARTY_ID, TARGET_ID);
  });
});

describe('removalRefusalError', () => {
  it('maps each refusal to its copy and leaves not_member quiet', () => {
    expect(removalRefusalError('no_permission')).toBe('You do not have permission to do this.');
    expect(removalRefusalError('self')).toBe("You can't remove yourself from the team.");
    expect(removalRefusalError('owner')).toContain('keeps one owner');
    expect(removalRefusalError('owner_only')).toBe('Only the owner can change or remove an admin.');
    expect(removalRefusalError('not_member')).toBeUndefined();
  });
});

describe('displayNameOf', () => {
  const names = [{ id: TARGET_ID, firstName: 'Sam', lastName: 'Lee' }];

  it('joins first and last name', async () => {
    expect(await displayNameOf(TARGET_ID, names, { emailFallback: true })).toBe('Sam Lee');
  });

  it('falls back to the email when allowed', async () => {
    mocks.findEmailById.mockResolvedValue({ email: 'sam@example.com' });
    expect(await displayNameOf(ACTOR_ID, names, { emailFallback: true })).toBe('sam@example.com');
  });

  it('falls back to a neutral name when the email is unavailable or not allowed', async () => {
    mocks.findEmailById.mockResolvedValue(undefined);
    expect(await displayNameOf(ACTOR_ID, names, { emailFallback: true })).toBe('A teammate');
    expect(await displayNameOf(ACTOR_ID, names, { emailFallback: false })).toBe('A teammate');
    expect(mocks.findEmailById).toHaveBeenCalledTimes(1);
  });
});

describe('runAgencyDepartureEffects', () => {
  const ended = {
    outcome: 'ended' as const,
    membershipId: 'mem-1',
    auditEventId: AUDIT_ID,
    endedRole: 'expert',
    joinMethod: 'invite' as const,
    loginRetired: true,
    hadExpertProfile: true,
    departedExpertProfileId: 'profile-1',
    soloAgencyId: null,
    cancelledInviteIds: [],
  };

  function ctx(over: Partial<AgencyDepartureContext> = {}): AgencyDepartureContext {
    return {
      kind: 'removed',
      agencyId: PARTY_ID,
      userId: TARGET_ID,
      actorUserId: ACTOR_ID,
      ended,
      ...over,
    };
  }

  beforeEach(() => {
    mocks.countAwaiting.mockResolvedValue(2);
    mocks.getSummaryById.mockResolvedValue({ name: 'Lattice' });
    mocks.findNamesByIds.mockResolvedValue([
      { id: TARGET_ID, firstName: 'Sam', lastName: 'Lee' },
      { id: ACTOR_ID, firstName: 'Dana', lastName: null },
    ]);
    mocks.publish.mockResolvedValue(undefined);
    mocks.disconnect.mockResolvedValue(undefined);
  });

  it('publishes the exact removal payload, disconnects calendars and tracks', async () => {
    await runAgencyDepartureEffects(ctx());

    expect(mocks.publish).toHaveBeenCalledWith('party.member_removed', {
      correlationId: AUDIT_ID,
      partyType: 'agency',
      partyId: PARTY_ID,
      partyName: 'Lattice',
      userId: TARGET_ID,
      actorUserId: ACTOR_ID,
      removedName: 'Sam Lee',
      actorName: 'Dana',
      liveWorkCount: 2,
      loginRetired: true,
      hadExpertProfile: true,
      continuesSolo: false,
    });
    expect(mocks.disconnect).toHaveBeenCalledWith('profile-1', 'mem-1');
    expect(mocks.emit).toHaveBeenCalledWith({
      kind: 'removed',
      role: 'expert',
      joinMethod: 'invite',
      liveWorkCount: 2,
      loginRetired: true,
      actorUserId: ACTOR_ID,
    });
  });

  it('publishes the exact leave payload, naming only the leaver', async () => {
    await runAgencyDepartureEffects(ctx({ kind: 'left', actorUserId: TARGET_ID }));

    expect(mocks.findNamesByIds).toHaveBeenCalledWith([TARGET_ID]);
    expect(mocks.publish).toHaveBeenCalledWith('party.member_left', {
      correlationId: AUDIT_ID,
      partyType: 'agency',
      partyId: PARTY_ID,
      partyName: 'Lattice',
      userId: TARGET_ID,
      leaverName: 'Sam Lee',
      liveWorkCount: 2,
    });
    expect(mocks.emit).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'left', actorUserId: TARGET_ID })
    );
  });

  it('skips the calendar disconnect when no profile was departed', async () => {
    await runAgencyDepartureEffects(
      ctx({
        ended: {
          ...ended,
          loginRetired: false,
          departedExpertProfileId: null,
          soloAgencyId: 'solo-1',
        },
      })
    );

    expect(mocks.disconnect).not.toHaveBeenCalled();
    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_removed',
      expect.objectContaining({ loginRetired: false, hadExpertProfile: true, continuesSolo: true })
    );
  });

  it('marks a member with no profile as not having had an expert profile', async () => {
    await runAgencyDepartureEffects(
      ctx({
        ended: {
          ...ended,
          hadExpertProfile: false,
          departedExpertProfileId: null,
          soloAgencyId: null,
        },
      })
    );

    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_removed',
      expect.objectContaining({ hadExpertProfile: false, continuesSolo: false })
    );
  });

  it('falls back to a neutral agency name', async () => {
    mocks.getSummaryById.mockResolvedValue(undefined);

    await runAgencyDepartureEffects(ctx());

    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_removed',
      expect.objectContaining({ partyName: 'your agency' })
    );
  });

  it('counts zero and warns when the live-work read fails, still running every effect', async () => {
    mocks.countAwaiting.mockRejectedValue(new Error('db down'));

    await runAgencyDepartureEffects(ctx());

    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Agency departure live-work count failed',
      expect.objectContaining({ agencyId: PARTY_ID, error: 'db down' })
    );
    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_removed',
      expect.objectContaining({ liveWorkCount: 0 })
    );
    expect(mocks.disconnect).toHaveBeenCalled();
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({ liveWorkCount: 0 }));
  });

  it('logs a calendar failure at error level without stopping the notification or analytics', async () => {
    mocks.disconnect.mockRejectedValue(new Error('api 500'));

    await expect(runAgencyDepartureEffects(ctx())).resolves.toBe(2);

    expect(mocks.logError).toHaveBeenCalledWith(
      'Calendar disconnect after agency departure failed',
      expect.objectContaining({
        expertProfileId: 'profile-1',
        agencyId: PARTY_ID,
        error: 'api 500',
      })
    );
    expect(mocks.publish).toHaveBeenCalled();
    expect(mocks.emit).toHaveBeenCalled();
  });

  it('warns on a notification failure without stopping the calendar disconnect or analytics', async () => {
    mocks.publish.mockRejectedValue(new Error('queue down'));

    await expect(runAgencyDepartureEffects(ctx())).resolves.toBe(2);

    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Agency departure notification failed',
      expect.objectContaining({ agencyId: PARTY_ID, kind: 'removed', error: 'queue down' })
    );
    expect(mocks.disconnect).toHaveBeenCalled();
    expect(mocks.emit).toHaveBeenCalled();
  });

  it('warns on an analytics failure without stopping the others', async () => {
    mocks.emit.mockImplementation(() => {
      throw new Error('posthog down');
    });

    await expect(runAgencyDepartureEffects(ctx())).resolves.toBe(2);

    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Agency departure analytics failed',
      expect.objectContaining({ agencyId: PARTY_ID, error: 'posthog down' })
    );
    expect(mocks.publish).toHaveBeenCalled();
    expect(mocks.disconnect).toHaveBeenCalled();
  });
});
