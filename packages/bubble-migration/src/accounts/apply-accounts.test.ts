import type { MigratedCompanyInput, MigratedCompanyResult, MigratedUserRow } from '@balo/db';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { ExtractError } from '../contract';
import type { AccountTarget } from './account-target';
import { applyAccountPlan } from './apply-accounts';
import type { AccountPlan, MappedUser, PlannedCompany } from './types';
import type { WorkosUser, WorkosUsers } from './workos-users';

type Mocked<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R ? Mock<(...args: A) => R> : never;
};

const UUID = '0b0c6f1e-5b4b-4f0e-8d45-1a2b3c4d5e6f';

function mappedUser(id: string, over: Partial<MappedUser> = {}): MappedUser {
  return {
    bubbleId: id,
    email: `${id}@acme.test`,
    emailVerified: true,
    firstName: 'Ada',
    lastName: 'Lovelace',
    phone: null,
    timezone: null,
    currency: null,
    countryCode: null,
    status: 'active',
    signupIntent: 'client',
    createdAt: new Date('2022-01-01T00:00:00.000Z'),
    roleActive: null,
    companyBubbleId: null,
    hasExpertProfile: false,
    phoneDropped: false,
    timezoneNulled: false,
    ...over,
  };
}

function personal(userId: string): PlannedCompany {
  return {
    entity: 'personal_workspace',
    bubbleId: userId,
    name: 'Workspace',
    isPersonal: true,
    createdAt: new Date('2022-01-01T00:00:00.000Z'),
    members: [
      {
        userBubbleId: userId,
        role: 'owner',
        joinMethod: 'personal_workspace',
        joinedAt: new Date('2022-01-01T00:00:00.000Z'),
        setActiveWhenUnset: false,
      },
    ],
    claimDomain: null,
  };
}

function organisation(
  id: string,
  ownerId: string,
  memberIds: string[],
  domain: string | null = 'acme.test'
): PlannedCompany {
  const joinedAt = new Date('2022-01-02T00:00:00.000Z');
  return {
    entity: 'company',
    bubbleId: id,
    name: 'Acme',
    isPersonal: false,
    createdAt: joinedAt,
    members: [
      {
        userBubbleId: ownerId,
        role: 'owner',
        joinMethod: 'personal_workspace',
        joinedAt,
        setActiveWhenUnset: false,
      },
      ...memberIds.map((userBubbleId) => ({
        userBubbleId,
        role: 'member' as const,
        joinMethod: 'invite' as const,
        joinedAt,
        setActiveWhenUnset: true,
      })),
    ],
    claimDomain: domain === null ? null : { domain, actorBubbleId: ownerId },
  };
}

function plan(users: MappedUser[], companies: PlannedCompany[]): AccountPlan {
  return { users, companies, exceptions: [], counts: {} as AccountPlan['counts'] };
}

function row(id: string, over: Partial<MigratedUserRow> = {}): MigratedUserRow {
  return {
    id: `balo-${id}`,
    workosId: `wos-${id}`,
    legacyBubbleId: id,
    email: `${id}@acme.test`,
    firstName: 'Ada',
    lastName: 'Lovelace',
    emailVerified: true,
    deleted: false,
    ...over,
  };
}

function wosUser(over: Partial<WorkosUser> = {}): WorkosUser {
  return {
    id: 'wos-new',
    email: 'x@acme.test',
    firstName: null,
    lastName: null,
    emailVerified: true,
    externalId: null,
    metadata: {},
    ...over,
  };
}

/** A WorkOS user an earlier run created for this Bubble user: names and flag already level. */
function ourWosUser(bubbleId: string, over: Partial<WorkosUser> = {}): WorkosUser {
  return wosUser({
    id: 'wos-old',
    email: `${bubbleId}@acme.test`,
    firstName: 'Ada',
    lastName: 'Lovelace',
    metadata: { bubbleId },
    ...over,
  });
}

function fakeWorkos(over: Partial<Mocked<WorkosUsers>> = {}): Mocked<WorkosUsers> {
  let n = 0;
  return {
    findByEmail: vi.fn<WorkosUsers['findByEmail']>(async () => undefined),
    getUser: vi.fn<WorkosUsers['getUser']>(async () => wosUser()),
    createUser: vi.fn<WorkosUsers['createUser']>(async (input) => {
      n += 1;
      return wosUser({ id: `wos-created-${n}`, email: input.email, externalId: input.externalId });
    }),
    updateUser: vi.fn<WorkosUsers['updateUser']>(async () => wosUser()),
    ...over,
  };
}

function fakeTarget(over: Partial<Mocked<AccountTarget>> = {}): Mocked<AccountTarget> {
  return {
    ensureIdMap: vi.fn<AccountTarget['ensureIdMap']>(async () => undefined),
    findAnyLiveWorkosId: vi.fn<AccountTarget['findAnyLiveWorkosId']>(async () => undefined),
    findUsersByLegacyIds: vi.fn<AccountTarget['findUsersByLegacyIds']>(async () => []),
    findLiveUsersByEmails: vi.fn<AccountTarget['findLiveUsersByEmails']>(async () => []),
    upsertUser: vi.fn<AccountTarget['upsertUser']>(async () => 'created'),
    upsertCompanyWithMembers: vi.fn<AccountTarget['upsertCompanyWithMembers']>(
      async (input: MigratedCompanyInput): Promise<MigratedCompanyResult> => ({
        companyId: `company-${input.bubbleId}`,
        company: 'created',
        memberships: { created: input.members.length, updated: 0, unchanged: 0 },
        skippedDeleted: { memberships: 0, domain: false },
        domain:
          input.claimDomain === null
            ? null
            : { outcome: 'captured', partyType: 'company', source: 'auto_captured' },
      })
    ),
    ...over,
  };
}

describe('applyAccountPlan', () => {
  it('creates a new user in WorkOS without a password, then loads its company', async () => {
    const target = fakeTarget();
    const workos = fakeWorkos();
    const result = await applyAccountPlan(
      plan([mappedUser('u1'), mappedUser('u2')], [organisation('c1', 'u1', ['u2'])]),
      target,
      workos
    );

    expect(workos.createUser).toHaveBeenCalledTimes(2);
    const [created] = workos.createUser.mock.calls[0] ?? [];
    expect(created).toEqual({
      email: 'u1@acme.test',
      firstName: 'Ada',
      lastName: 'Lovelace',
      emailVerified: true,
      externalId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      metadata: { bubbleId: 'u1' },
    });
    expect(created).not.toHaveProperty('password');
    const [upserted] = target.upsertUser.mock.calls[0] ?? [];
    expect(upserted?.id).toBe(created?.externalId);
    expect(upserted?.workosId).toBe('wos-created-1');
    expect(upserted?.legacyBubbleId).toBe('u1');

    const [company] = target.upsertCompanyWithMembers.mock.calls[0] ?? [];
    expect(company?.members.map((m) => m.userId)).toEqual([
      upserted?.id,
      target.upsertUser.mock.calls[1]?.[0].id,
    ]);
    expect(company?.claimDomain?.actorUserId).toBe(upserted?.id);
    expect(result.users).toEqual({ created: 2, updated: 0, unchanged: 0 });
    expect(result.workos).toEqual({ created: 2, reused: 0 });
    expect(result.companies.created).toBe(1);
    expect(result.memberships.created).toBe(2);
    expect(result.domains.captured).toBe(1);
    expect(result.exceptions).toEqual([]);
  });

  it('omits a null name from the WorkOS create call', async () => {
    const workos = fakeWorkos();
    await applyAccountPlan(
      plan([mappedUser('u1', { firstName: null, lastName: null })], []),
      fakeTarget(),
      workos
    );
    const [created] = workos.createUser.mock.calls[0] ?? [];
    expect(created).not.toHaveProperty('firstName');
    expect(created).not.toHaveProperty('lastName');
  });

  it('keeps an existing row’s ids and makes no WorkOS call when nothing differs', async () => {
    const target = fakeTarget({
      findUsersByLegacyIds: vi.fn(async () => [row('u1')]),
      findLiveUsersByEmails: vi.fn(async () => [{ email: 'u1@acme.test', legacyBubbleId: 'u1' }]),
      upsertUser: vi.fn(async () => 'unchanged' as const),
    });
    const workos = fakeWorkos();
    const result = await applyAccountPlan(
      plan([mappedUser('u1')], [personal('u1')]),
      target,
      workos
    );

    expect(workos.createUser).not.toHaveBeenCalled();
    expect(workos.findByEmail).not.toHaveBeenCalled();
    expect(workos.updateUser).not.toHaveBeenCalled();
    expect(target.upsertUser.mock.calls[0]?.[0]).toMatchObject({
      id: 'balo-u1',
      workosId: 'wos-u1',
    });
    expect(result.users.unchanged).toBe(1);
  });

  it('pushes a changed email, name and verified flag to WorkOS before the row', async () => {
    const order: string[] = [];
    const target = fakeTarget({
      findUsersByLegacyIds: vi.fn(async () => [
        row('u1', { email: 'old@acme.test', firstName: 'A', lastName: 'L', emailVerified: false }),
      ]),
      upsertUser: vi.fn(async () => {
        order.push('upsert');
        return 'updated' as const;
      }),
    });
    const workos = fakeWorkos({
      updateUser: vi.fn(async () => {
        order.push('workos');
        return wosUser();
      }),
    });
    const result = await applyAccountPlan(plan([mappedUser('u1')], []), target, workos);

    expect(workos.updateUser).toHaveBeenCalledWith({
      userId: 'wos-u1',
      email: 'u1@acme.test',
      firstName: 'Ada',
      lastName: 'Lovelace',
      emailVerified: true,
    });
    expect(order).toEqual(['workos', 'upsert']);
    expect(result.users.updated).toBe(1);
  });

  it('does not send a null name to WorkOS', async () => {
    const target = fakeTarget({
      findUsersByLegacyIds: vi.fn(async () => [row('u1', { firstName: 'A', lastName: 'L' })]),
    });
    const workos = fakeWorkos();
    await applyAccountPlan(
      plan([mappedUser('u1', { firstName: null, lastName: null })], []),
      target,
      workos
    );
    expect(workos.updateUser).not.toHaveBeenCalled();
  });

  it('reports a soft-deleted target row and loads nothing for it', async () => {
    const target = fakeTarget({
      findUsersByLegacyIds: vi.fn(async () => [row('u1', { deleted: true })]),
    });
    const workos = fakeWorkos();
    const result = await applyAccountPlan(
      plan([mappedUser('u1')], [personal('u1')]),
      target,
      workos
    );

    expect(target.upsertUser).not.toHaveBeenCalled();
    expect(workos.createUser).not.toHaveBeenCalled();
    expect(result.exceptions).toEqual([
      { kind: 'user_deleted_in_target', bubbleType: 'user', bubbleId: 'u1' },
      { kind: 'company_owner_not_loaded', bubbleType: 'user', bubbleId: 'u1' },
    ]);
  });

  it.each([[null], ['someone-else']])(
    'reports a live row with this email held under legacy id %s, with no WorkOS call',
    async (legacyBubbleId) => {
      const target = fakeTarget({
        findLiveUsersByEmails: vi.fn(async () => [{ email: 'u1@acme.test', legacyBubbleId }]),
      });
      const workos = fakeWorkos();
      const result = await applyAccountPlan(plan([mappedUser('u1')], []), target, workos);

      expect(workos.findByEmail).not.toHaveBeenCalled();
      expect(workos.createUser).not.toHaveBeenCalled();
      expect(target.upsertUser).not.toHaveBeenCalled();
      expect(result.exceptions).toEqual([
        { kind: 'user_email_in_target', bubbleType: 'user', bubbleId: 'u1' },
      ]);
    }
  );

  it('heals a WorkOS user the loader created whose insert never landed: reuses it and adopts its external id', async () => {
    const target = fakeTarget();
    const workos = fakeWorkos({
      findByEmail: vi.fn(async () => ourWosUser('u1', { externalId: UUID })),
    });
    const result = await applyAccountPlan(plan([mappedUser('u1')], []), target, workos);

    expect(workos.createUser).not.toHaveBeenCalled();
    expect(workos.updateUser).not.toHaveBeenCalled();
    expect(target.upsertUser.mock.calls[0]?.[0]).toMatchObject({ id: UUID, workosId: 'wos-old' });
    expect(result.workos).toEqual({ created: 0, reused: 1 });
  });

  it('stamps an external id on a reused WorkOS user that has none', async () => {
    const target = fakeTarget();
    const workos = fakeWorkos({
      findByEmail: vi.fn(async () => ourWosUser('u1', { externalId: null })),
    });
    await applyAccountPlan(plan([mappedUser('u1')], []), target, workos);

    expect(workos.updateUser).toHaveBeenCalledTimes(1);
    const [update] = workos.updateUser.mock.calls[0] ?? [];
    expect(update?.userId).toBe('wos-old');
    expect(update?.externalId).toBe(target.upsertUser.mock.calls[0]?.[0].id);
    expect(workos.createUser).not.toHaveBeenCalled();
  });

  it.each([
    ['no metadata', {}],
    ['another Bubble user’s tag', { bubbleId: 'someone-else' }],
    ['an unrelated metadata key', { source: 'signup' }],
  ])(
    'neither reuses nor changes a WorkOS user with %s, and reports it',
    async (_label, metadata) => {
      const target = fakeTarget();
      const workos = fakeWorkos({
        findByEmail: vi.fn(async () =>
          wosUser({ id: 'wos-live', externalId: UUID, emailVerified: false, metadata })
        ),
      });
      const result = await applyAccountPlan(
        plan([mappedUser('u1')], [personal('u1')]),
        target,
        workos
      );

      expect(workos.createUser).not.toHaveBeenCalled();
      expect(workos.updateUser).not.toHaveBeenCalled();
      expect(target.upsertUser).not.toHaveBeenCalled();
      expect(result.workos).toEqual({ created: 0, reused: 0 });
      expect(result.exceptions).toEqual([
        { kind: 'workos_user_not_ours', bubbleType: 'user', bubbleId: 'u1' },
        { kind: 'company_owner_not_loaded', bubbleType: 'user', bubbleId: 'u1' },
      ]);
    }
  );

  it('brings a reused WorkOS user’s names and verified flag level with the plan', async () => {
    const target = fakeTarget();
    const workos = fakeWorkos({
      findByEmail: vi.fn(async () =>
        ourWosUser('u1', {
          externalId: UUID,
          firstName: 'A',
          lastName: null,
          emailVerified: false,
        })
      ),
    });
    await applyAccountPlan(plan([mappedUser('u1')], []), target, workos);

    expect(workos.updateUser).toHaveBeenCalledTimes(1);
    expect(workos.updateUser).toHaveBeenCalledWith({
      userId: 'wos-old',
      firstName: 'Ada',
      lastName: 'Lovelace',
      emailVerified: true,
    });
  });

  it('sends the external id and the differences in one update, and never a null name', async () => {
    const workos = fakeWorkos({
      findByEmail: vi.fn(async () =>
        ourWosUser('u1', {
          externalId: null,
          firstName: 'Old',
          lastName: 'Name',
          emailVerified: false,
        })
      ),
    });
    await applyAccountPlan(
      plan([mappedUser('u1', { firstName: null, lastName: null })], []),
      fakeTarget(),
      workos
    );

    expect(workos.updateUser).toHaveBeenCalledTimes(1);
    const [update] = workos.updateUser.mock.calls[0] ?? [];
    expect(update).toEqual({
      userId: 'wos-old',
      externalId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      emailVerified: true,
    });
  });

  it('reports a loader-created WorkOS user whose external id is not a Balo id, and loads nothing', async () => {
    const target = fakeTarget();
    const workos = fakeWorkos({
      findByEmail: vi.fn(async () => ourWosUser('u1', { externalId: 'not-a-uuid' })),
    });
    const result = await applyAccountPlan(plan([mappedUser('u1')], []), target, workos);

    expect(workos.updateUser).not.toHaveBeenCalled();
    expect(target.upsertUser).not.toHaveBeenCalled();
    expect(result.exceptions).toEqual([
      { kind: 'user_workos_external_id_conflict', bubbleType: 'user', bubbleId: 'u1' },
    ]);
  });

  it('records a failed user by safe reason, carries on, and drops it from its company', async () => {
    const target = fakeTarget();
    const workos = fakeWorkos({
      createUser: vi.fn(async (input) => {
        if (input.email === 'u2@acme.test') {
          throw Object.assign(new Error('u2@acme.test is already taken'), {
            name: 'ConflictException',
            code: 'email_not_available',
          });
        }
        return wosUser({ id: 'wos-ok' });
      }),
    });
    const result = await applyAccountPlan(
      plan([mappedUser('u1'), mappedUser('u2')], [organisation('c1', 'u1', ['u2'])]),
      target,
      workos
    );

    expect(result.users.created).toBe(1);
    expect(result.exceptions).toEqual([
      { kind: 'user_failed', bubbleType: 'user', bubbleId: 'u2' },
    ]);
    expect(result.failureReasons).toEqual({
      'unexpected ConflictException email_not_available': 1,
    });
    expect(JSON.stringify(result)).not.toContain('already taken');
    const [company] = target.upsertCompanyWithMembers.mock.calls[0] ?? [];
    expect(company?.members).toHaveLength(1);
  });

  it('stops before any write when the WorkOS key cannot see a user the target already has', async () => {
    const target = fakeTarget({ findAnyLiveWorkosId: vi.fn(async () => 'wos-existing') });
    const workos = fakeWorkos({ getUser: vi.fn(async () => undefined) });

    await expect(applyAccountPlan(plan([mappedUser('u1')], []), target, workos)).rejects.toEqual(
      new ExtractError('WORKOS_API_KEY does not match the target environment')
    );
    expect(target.ensureIdMap).toHaveBeenCalledTimes(1);
    expect(workos.createUser).not.toHaveBeenCalled();
    expect(target.upsertUser).not.toHaveBeenCalled();
    expect(target.findUsersByLegacyIds).not.toHaveBeenCalled();
  });

  it('passes the environment check when WorkOS knows the target’s user', async () => {
    const target = fakeTarget({ findAnyLiveWorkosId: vi.fn(async () => 'wos-existing') });
    const workos = fakeWorkos();
    await applyAccountPlan(plan([mappedUser('u1')], []), target, workos);
    expect(workos.getUser).toHaveBeenCalledWith('wos-existing');
    expect(target.upsertUser).toHaveBeenCalledTimes(1);
  });

  it('reports a company whose owner did not load, and loads members who did', async () => {
    const target = fakeTarget();
    const workos = fakeWorkos({
      createUser: vi.fn(async (input) => {
        if (input.email === 'u1@acme.test') throw new Error('boom');
        return wosUser({ id: 'wos-ok' });
      }),
    });
    const result = await applyAccountPlan(
      plan([mappedUser('u1'), mappedUser('u2')], [organisation('c1', 'u1', ['u2'])]),
      target,
      workos
    );

    expect(target.upsertCompanyWithMembers).not.toHaveBeenCalled();
    expect(result.exceptions.map((e) => [e.kind, e.bubbleType, e.bubbleId])).toEqual([
      ['user_failed', 'user', 'u1'],
      ['company_owner_not_loaded', '👥profile:clientcompany', 'c1'],
    ]);
  });

  it('drops the domain claim when its actor did not load', async () => {
    const target = fakeTarget();
    const company: PlannedCompany = {
      ...organisation('c1', 'u1', []),
      claimDomain: { domain: 'acme.test', actorBubbleId: 'ghost' },
    };
    await applyAccountPlan(plan([mappedUser('u1')], [company]), target, fakeWorkos());
    expect(target.upsertCompanyWithMembers.mock.calls[0]?.[0].claimDomain).toBeNull();
  });

  it('counts domain outcomes and reports a claim another company already holds', async () => {
    const outcomes: MigratedCompanyResult['domain'][] = [
      { outcome: 'already_owned' },
      { outcome: 'skipped', reason: 'already_claimed' },
      { outcome: 'skipped', reason: 'blocked_domain' },
    ];
    let call = 0;
    const target = fakeTarget({
      upsertCompanyWithMembers: vi.fn(async (input: MigratedCompanyInput) => ({
        companyId: input.bubbleId,
        company: 'unchanged' as const,
        memberships: { created: 0, updated: 1, unchanged: 1 },
        skippedDeleted: { memberships: 0, domain: false },
        domain: outcomes[call++] ?? null,
      })),
    });
    const result = await applyAccountPlan(
      plan(
        [mappedUser('u1'), mappedUser('u2'), mappedUser('u3')],
        [organisation('c1', 'u1', []), organisation('c2', 'u2', []), organisation('c3', 'u3', [])]
      ),
      target,
      fakeWorkos()
    );

    expect(result.domains).toEqual({ captured: 0, alreadyOwned: 1, skipped: 2 });
    expect(result.companies.unchanged).toBe(3);
    expect(result.memberships).toEqual({ created: 0, updated: 3, unchanged: 3 });
    expect(result.exceptions).toEqual([
      { kind: 'org_domain_already_claimed', bubbleType: '👥profile:clientcompany', bubbleId: 'c2' },
    ]);
  });

  it('reports a soft-removed membership and a released domain the repository left alone', async () => {
    const target = fakeTarget({
      upsertCompanyWithMembers: vi.fn(async (input: MigratedCompanyInput) => ({
        companyId: input.bubbleId,
        company: 'unchanged' as const,
        memberships: { created: 0, updated: 0, unchanged: 1 },
        domain: null,
        skippedDeleted: { memberships: 2, domain: input.bubbleId === 'c2' },
      })),
    });
    const result = await applyAccountPlan(
      plan(
        [mappedUser('u1'), mappedUser('u2')],
        [organisation('c1', 'u1', []), organisation('c2', 'u2', [])]
      ),
      target,
      fakeWorkos()
    );

    expect(result.exceptions).toEqual([
      {
        kind: 'membership_removed_in_target',
        bubbleType: '👥profile:clientcompany',
        bubbleId: 'c1',
      },
      {
        kind: 'membership_removed_in_target',
        bubbleType: '👥profile:clientcompany',
        bubbleId: 'c2',
      },
      {
        kind: 'org_domain_released_in_target',
        bubbleType: '👥profile:clientcompany',
        bubbleId: 'c2',
      },
    ]);
  });

  it('files a failed personal workspace under its owner’s user id', async () => {
    const target = fakeTarget({
      upsertCompanyWithMembers: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    const result = await applyAccountPlan(
      plan([mappedUser('u1')], [personal('u1'), organisation('c1', 'u1', [])]),
      target,
      fakeWorkos()
    );

    expect(result.exceptions).toEqual([
      { kind: 'company_failed', bubbleType: 'user', bubbleId: 'u1' },
      { kind: 'company_failed', bubbleType: '👥profile:clientcompany', bubbleId: 'c1' },
    ]);
    expect(result.failureReasons).toEqual({ 'unexpected Error': 2 });
  });
});
