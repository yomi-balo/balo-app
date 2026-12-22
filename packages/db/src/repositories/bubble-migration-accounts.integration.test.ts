import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { CAPABILITIES } from '@balo/shared/authz';
import { deriveWorkspaces } from '@balo/shared/workspaces';
import { db } from '../client';
import { companies, companyMembers, partyDomains, users } from '../schema';
import { userFactory } from '../test/factories';
import {
  bubbleMigrationAccountsRepository as repo,
  type MigratedCompanyInput,
  type MigratedMemberInput,
  type MigratedUserInput,
} from './bubble-migration-accounts';
import { partyMembershipsRepository } from './party-memberships';
import { usersRepository } from './users';

/**
 * Integration tests for the Bubble account loader's write path (BAL-682). Each test runs in the
 * harness's rolled-back transaction, so `bubble_migration.id_map`, which `ensureIdMap` creates,
 * is rolled back with everything else.
 *
 * `updated_at` is set with the JS clock, so a test that asserts "nothing changed" first moves it
 * to a fixed past instant: an unchanged write must leave that instant in place.
 */

const PAST = new Date('2020-01-01T00:00:00.000Z');

const NOTHING_SKIPPED = { memberships: 0, domain: false };

let seq = 0;

function userInput(overrides: Partial<MigratedUserInput> = {}): MigratedUserInput {
  seq++;
  return {
    id: randomUUID(),
    workosId: `user_bal682_${seq}_${Date.now()}`,
    legacyBubbleId: `1700000000000x${seq}${Date.now()}`,
    email: `migrated${seq}-${Date.now()}@example.com`,
    emailVerified: true,
    firstName: 'Ada',
    lastName: 'Lovelace',
    phone: null,
    timezone: null,
    currency: null,
    countryCode: 'AU',
    status: 'active',
    signupIntent: 'client',
    createdAt: new Date('2023-04-05T06:07:08.000Z'),
    ...overrides,
  };
}

function companyInput(overrides: Partial<MigratedCompanyInput> = {}): MigratedCompanyInput {
  seq++;
  return {
    entity: 'company',
    bubbleId: `1600000000000x${seq}${Date.now()}`,
    name: 'Northwind Industrial',
    isPersonal: false,
    createdAt: new Date('2022-02-03T04:05:06.000Z'),
    members: [],
    claimDomain: null,
    ...overrides,
  };
}

function memberEntry(userId: string, role: MigratedMemberInput['role']): MigratedMemberInput {
  return { userId, role, joinMethod: 'invite', joinedAt: PAST, setActiveWhenUnset: false };
}

async function userRow(id: string): Promise<typeof users.$inferSelect> {
  const [row] = await db.select().from(users).where(eq(users.id, id));
  if (row === undefined) throw new Error('expected a users row');
  return row;
}

async function companyRow(id: string): Promise<typeof companies.$inferSelect> {
  const [row] = await db.select().from(companies).where(eq(companies.id, id));
  if (row === undefined) throw new Error('expected a companies row');
  return row;
}

async function liveMembership(
  companyId: string,
  userId: string
): Promise<typeof companyMembers.$inferSelect> {
  const [row] = await db
    .select()
    .from(companyMembers)
    .where(
      and(
        eq(companyMembers.companyId, companyId),
        eq(companyMembers.userId, userId),
        isNull(companyMembers.deletedAt)
      )
    );
  if (row === undefined) throw new Error('expected a live company_members row');
  return row;
}

async function idMapBaloId(entity: string, bubbleId: string): Promise<string | undefined> {
  const rows = await db.execute<{ balo_id: string }>(
    sql`SELECT balo_id FROM bubble_migration.id_map WHERE entity = ${entity} AND bubble_id = ${bubbleId}`
  );
  const [row] = rows;
  return row?.balo_id;
}

describe('bubbleMigrationAccountsRepository.ensureIdMap', () => {
  it('creates the id_map table, and a second call keeps its rows', async () => {
    await repo.ensureIdMap();
    const [created] = await db.execute<{ reg: string | null }>(
      sql`SELECT to_regclass('bubble_migration.id_map')::text AS reg`
    );
    expect(created?.reg).toBe('bubble_migration.id_map');

    const companyId = randomUUID();
    await db.execute(
      sql`INSERT INTO bubble_migration.id_map (entity, bubble_id, balo_id) VALUES ('company', 'b1', ${companyId})`
    );
    await repo.ensureIdMap();

    expect(await idMapBaloId('company', 'b1')).toBe(companyId);
  });
});

describe('bubbleMigrationAccountsRepository.readCompanyIdMap', () => {
  it('returns an empty map for empty input', async () => {
    expect((await repo.readCompanyIdMap([])).size).toBe(0);
  });

  it('returns an empty map, and creates nothing, when the id_map table is missing', async () => {
    await repo.ensureIdMap();
    await db.execute(sql`DROP SCHEMA bubble_migration CASCADE`);

    const map = await repo.readCompanyIdMap(['b1']);

    expect(map.size).toBe(0);
    const [after] = await db.execute<{ reg: string | null }>(
      sql`SELECT to_regclass('bubble_migration.id_map')::text AS reg`
    );
    expect(after?.reg).toBeNull();
  });

  it('maps company entries, ignores personal_workspace entries and ids not asked for', async () => {
    await repo.ensureIdMap();
    const first = randomUUID();
    const second = randomUUID();
    const personal = randomUUID();
    const unasked = randomUUID();
    await db.execute(sql`
      INSERT INTO bubble_migration.id_map (entity, bubble_id, balo_id) VALUES
        ('company', 'c1', ${first}),
        ('company', 'c2', ${second}),
        ('personal_workspace', 'c3', ${personal}),
        ('company', 'c4', ${unasked})
    `);

    const map = await repo.readCompanyIdMap(['c1', 'c2', 'c3', 'missing']);

    expect(Object.fromEntries(map)).toEqual({ c1: first, c2: second });
  });
});

describe('bubbleMigrationAccountsRepository.upsertUser', () => {
  it('creates the row with the insert-only columns fixed and explicit NULLs kept', async () => {
    const input = userInput({ timezone: null, currency: null });

    expect(await repo.upsertUser(input)).toBe('created');

    const row = await userRow(input.id);
    expect(row).toMatchObject({
      workosId: input.workosId,
      legacyBubbleId: input.legacyBubbleId,
      email: input.email,
      emailVerified: true,
      firstName: 'Ada',
      lastName: 'Lovelace',
      countryCode: 'AU',
      status: 'active',
      signupIntent: 'client',
      activeMode: 'client',
      platformRole: 'user',
      onboardingCompleted: true,
      acceptedUserTermsVersion: null,
      activeCompanyId: null,
      deletedAt: null,
    });
    // NULL, not the column defaults 'UTC' / 'AUD'.
    expect(row.timezone).toBeNull();
    expect(row.currency).toBeNull();
    expect(row.createdAt.toISOString()).toBe(input.createdAt.toISOString());
  });

  it('reports unchanged on an identical re-run and leaves updated_at alone', async () => {
    const input = userInput();
    await repo.upsertUser(input);
    await db.update(users).set({ updatedAt: PAST }).where(eq(users.id, input.id));

    expect(await repo.upsertUser(input)).toBe('unchanged');
    expect((await userRow(input.id)).updatedAt.toISOString()).toBe(PAST.toISOString());
  });

  it('updates the mapped columns on a change, but never the id or workos_id', async () => {
    const input = userInput({ timezone: 'Australia/Sydney', currency: 'AUD' });
    await repo.upsertUser(input);
    await db.update(users).set({ updatedAt: PAST }).where(eq(users.id, input.id));

    const changed = {
      ...input,
      id: randomUUID(),
      workosId: 'user_some_other_workos_id',
      email: `changed-${input.email}`,
      timezone: null,
      currency: 'USD',
    };
    expect(await repo.upsertUser(changed)).toBe('updated');

    const row = await userRow(input.id);
    expect(row.email).toBe(changed.email);
    expect(row.timezone).toBeNull();
    expect(row.currency).toBe('USD');
    expect(row.workosId).toBe(input.workosId);
    expect(row.updatedAt.getTime()).toBeGreaterThan(PAST.getTime());
    const [counted] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(eq(users.legacyBubbleId, input.legacyBubbleId));
    expect(counted?.count).toBe(1);
  });

  it('keeps a later active_mode change across a re-run', async () => {
    const input = userInput();
    await repo.upsertUser(input);
    await db.update(users).set({ activeMode: 'expert' }).where(eq(users.id, input.id));

    expect(await repo.upsertUser({ ...input, firstName: 'Augusta' })).toBe('updated');

    const row = await userRow(input.id);
    expect(row.firstName).toBe('Augusta');
    expect(row.activeMode).toBe('expert');
  });

  it('leaves a soft-deleted row untouched', async () => {
    const input = userInput();
    await repo.upsertUser(input);
    await db.update(users).set({ deletedAt: PAST, updatedAt: PAST }).where(eq(users.id, input.id));

    expect(await repo.upsertUser({ ...input, email: `revived-${input.email}` })).toBe('unchanged');

    const row = await userRow(input.id);
    expect(row.email).toBe(input.email);
    expect(row.deletedAt?.toISOString()).toBe(PAST.toISOString());
    expect(row.updatedAt.toISOString()).toBe(PAST.toISOString());
  });

  it('refuses a second Bubble id for a live email, case-insensitively', async () => {
    const first = userInput();
    await repo.upsertUser(first);

    await expect(
      repo.upsertUser(userInput({ email: first.email.toUpperCase() }))
    ).rejects.toThrow();
  });
});

describe('bubbleMigrationAccountsRepository reads', () => {
  it('findUsersByLegacyIds returns live and soft-deleted rows, flagged', async () => {
    const live = userInput();
    const gone = userInput();
    await repo.upsertUser(live);
    await repo.upsertUser(gone);
    await db.update(users).set({ deletedAt: PAST }).where(eq(users.id, gone.id));
    await userFactory();

    const rows = await repo.findUsersByLegacyIds([
      live.legacyBubbleId,
      gone.legacyBubbleId,
      'never-loaded',
    ]);

    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          id: live.id,
          workosId: live.workosId,
          legacyBubbleId: live.legacyBubbleId,
          email: live.email,
          firstName: 'Ada',
          lastName: 'Lovelace',
          emailVerified: true,
          deleted: false,
        },
        expect.objectContaining({ id: gone.id, deleted: true }),
      ])
    );
    expect(await repo.findUsersByLegacyIds([])).toEqual([]);
  });

  it('findLiveUsersByEmails matches case-insensitively among live rows only', async () => {
    const platformUser = await userFactory({ email: `Platform-${Date.now()}@Example.com` });
    const migrated = userInput();
    await repo.upsertUser(migrated);
    const gone = userInput();
    await repo.upsertUser(gone);
    await db.update(users).set({ deletedAt: PAST }).where(eq(users.id, gone.id));

    const rows = await repo.findLiveUsersByEmails([
      platformUser.email.toUpperCase(),
      migrated.email,
      gone.email,
    ]);

    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { email: platformUser.email.toLowerCase(), legacyBubbleId: null },
        { email: migrated.email, legacyBubbleId: migrated.legacyBubbleId },
      ])
    );
    expect(await repo.findLiveUsersByEmails([])).toEqual([]);
  });

  it('findAnyLiveWorkosId prefers a loaded user, then the oldest, and skips deleted rows', async () => {
    // Retire any live row another suite left committed; rolled back with the test.
    await db.update(users).set({ deletedAt: PAST }).where(isNull(users.deletedAt));
    expect(await repo.findAnyLiveWorkosId()).toBeUndefined();

    await userFactory();
    const oldest = await userFactory({ createdAt: PAST });
    expect(await repo.findAnyLiveWorkosId()).toBe(oldest.workosId);

    // Newer than every platform row, and still preferred.
    const migrated = userInput({ createdAt: new Date('2030-01-01T00:00:00.000Z') });
    await repo.upsertUser(migrated);
    expect(await repo.findAnyLiveWorkosId()).toBe(migrated.workosId);

    await db.update(users).set({ deletedAt: PAST }).where(eq(users.id, migrated.id));
    expect(await repo.findAnyLiveWorkosId()).toBe(oldest.workosId);
  });
});

describe('bubbleMigrationAccountsRepository.upsertCompanyWithMembers', () => {
  it('creates the company, its id_map row and the memberships', async () => {
    await repo.ensureIdMap();
    const owner = await userFactory();
    const member = await userFactory();
    const input = companyInput({
      members: [
        {
          userId: owner.id,
          role: 'owner',
          joinMethod: 'personal_workspace',
          joinedAt: new Date('2022-02-03T04:05:06.000Z'),
          setActiveWhenUnset: false,
        },
        {
          userId: member.id,
          role: 'member',
          joinMethod: 'invite',
          joinedAt: new Date('2023-01-01T00:00:00.000Z'),
          setActiveWhenUnset: true,
        },
      ],
    });

    const result = await repo.upsertCompanyWithMembers(input);

    expect(result).toEqual({
      companyId: expect.any(String),
      company: 'created',
      memberships: { created: 2, updated: 0, unchanged: 0 },
      domain: null,
      skippedDeleted: NOTHING_SKIPPED,
    });
    expect(await idMapBaloId('company', input.bubbleId)).toBe(result.companyId);
    const company = await companyRow(result.companyId);
    expect(company).toMatchObject({
      name: 'Northwind Industrial',
      isPersonal: false,
      domain: null,
      domainJoinMode: 'auto',
      membershipAuthority: 'balo',
    });
    expect(company.createdAt.toISOString()).toBe(input.createdAt.toISOString());
    expect(await liveMembership(result.companyId, owner.id)).toMatchObject({
      role: 'owner',
      joinMethod: 'personal_workspace',
      joinedAt: new Date('2022-02-03T04:05:06.000Z'),
    });
    expect(await liveMembership(result.companyId, member.id)).toMatchObject({
      role: 'member',
      joinMethod: 'invite',
    });
  });

  it('is a no-op on an identical re-run: same id, nothing written', async () => {
    await repo.ensureIdMap();
    const owner = await userFactory();
    const input = companyInput({
      entity: 'personal_workspace',
      name: "Ada's Workspace",
      isPersonal: true,
      members: [
        {
          userId: owner.id,
          role: 'owner',
          joinMethod: 'personal_workspace',
          joinedAt: PAST,
          setActiveWhenUnset: false,
        },
      ],
    });
    const first = await repo.upsertCompanyWithMembers(input);
    await db.update(companies).set({ updatedAt: PAST }).where(eq(companies.id, first.companyId));

    const second = await repo.upsertCompanyWithMembers(input);

    expect(second).toEqual({
      companyId: first.companyId,
      company: 'unchanged',
      memberships: { created: 0, updated: 0, unchanged: 1 },
      domain: null,
      skippedDeleted: NOTHING_SKIPPED,
    });
    expect((await companyRow(first.companyId)).updatedAt.toISOString()).toBe(PAST.toISOString());
    // The two entities are separate key spaces.
    expect(await idMapBaloId('company', input.bubbleId)).toBeUndefined();
  });

  it('updates a changed name, and a changed role or join method, in place', async () => {
    await repo.ensureIdMap();
    const owner = await userFactory();
    const member = await userFactory();
    const membersOf = (role: 'admin' | 'member'): MigratedCompanyInput['members'] => [
      {
        userId: owner.id,
        role: 'owner',
        joinMethod: 'personal_workspace',
        joinedAt: PAST,
        setActiveWhenUnset: false,
      },
      { userId: member.id, role, joinMethod: 'invite', joinedAt: PAST, setActiveWhenUnset: true },
    ];
    const input = companyInput({ members: membersOf('member') });
    const first = await repo.upsertCompanyWithMembers(input);

    const renamed = await repo.upsertCompanyWithMembers({ ...input, name: 'Northwind Pty Ltd' });
    expect(renamed.company).toBe('updated');
    expect(renamed.memberships).toEqual({ created: 0, updated: 0, unchanged: 2 });
    expect((await companyRow(first.companyId)).name).toBe('Northwind Pty Ltd');

    const promoted = await repo.upsertCompanyWithMembers({
      ...input,
      name: 'Northwind Pty Ltd',
      members: membersOf('admin'),
    });
    expect(promoted.company).toBe('unchanged');
    expect(promoted.memberships).toEqual({ created: 0, updated: 1, unchanged: 1 });
    expect((await liveMembership(first.companyId, member.id)).role).toBe('admin');
  });

  it('writes a company with no members, and counts none', async () => {
    await repo.ensureIdMap();

    const result = await repo.upsertCompanyWithMembers(companyInput({ members: [] }));

    expect(result.company).toBe('created');
    expect(result.memberships).toEqual({ created: 0, updated: 0, unchanged: 0 });
  });

  it('keeps a membership that has dropped out of the input', async () => {
    await repo.ensureIdMap();
    const owner = await userFactory();
    const member = await userFactory();
    const ownerEntry = {
      userId: owner.id,
      role: 'owner',
      joinMethod: 'personal_workspace',
      joinedAt: PAST,
      setActiveWhenUnset: false,
    } as const;
    const input = companyInput({
      members: [
        ownerEntry,
        {
          userId: member.id,
          role: 'member',
          joinMethod: 'invite',
          joinedAt: PAST,
          setActiveWhenUnset: false,
        },
      ],
    });
    const first = await repo.upsertCompanyWithMembers(input);

    await repo.upsertCompanyWithMembers({ ...input, members: [ownerEntry] });

    expect((await liveMembership(first.companyId, member.id)).role).toBe('member');
  });

  it.each(['admin', 'member'] as const)(
    'hands ownership to a new owner listed first, and the old owner becomes %s',
    async (oldOwnerRole) => {
      await repo.ensureIdMap();
      const oldOwner = await userFactory();
      const newOwner = await userFactory();
      const input = companyInput({
        members: [memberEntry(newOwner.id, 'member'), memberEntry(oldOwner.id, 'owner')],
      });
      const first = await repo.upsertCompanyWithMembers(input);

      // The new owner's row is written first, so one statement would hold two owners.
      const second = await repo.upsertCompanyWithMembers({
        ...input,
        members: [memberEntry(newOwner.id, 'owner'), memberEntry(oldOwner.id, oldOwnerRole)],
      });

      expect(second.memberships).toEqual({ created: 0, updated: 2, unchanged: 0 });
      expect((await liveMembership(first.companyId, newOwner.id)).role).toBe('owner');
      expect((await liveMembership(first.companyId, oldOwner.id)).role).toBe(oldOwnerRole);
    }
  );

  it('demotes an old owner who has dropped out of the input to admin', async () => {
    await repo.ensureIdMap();
    const oldOwner = await userFactory();
    const newOwner = await userFactory();
    const input = companyInput({
      members: [memberEntry(oldOwner.id, 'owner'), memberEntry(newOwner.id, 'member')],
    });
    const first = await repo.upsertCompanyWithMembers(input);

    const second = await repo.upsertCompanyWithMembers({
      ...input,
      members: [memberEntry(newOwner.id, 'owner')],
    });

    expect(second.memberships).toEqual({ created: 0, updated: 2, unchanged: 0 });
    expect((await liveMembership(first.companyId, newOwner.id)).role).toBe('owner');
    expect((await liveMembership(first.companyId, oldOwner.id)).role).toBe('admin');
  });

  it('sets active_company_id only while it is NULL, and only for flagged live members', async () => {
    await repo.ensureIdMap();
    const owner = await userFactory();
    const unset = await userFactory();
    const alreadySet = await userFactory();
    const deleted = await userFactory();
    const elsewhere = await repo.upsertCompanyWithMembers(
      companyInput({
        members: [
          {
            userId: alreadySet.id,
            role: 'owner',
            joinMethod: 'personal_workspace',
            joinedAt: PAST,
            setActiveWhenUnset: false,
          },
        ],
      })
    );
    await db
      .update(users)
      .set({ activeCompanyId: elsewhere.companyId })
      .where(eq(users.id, alreadySet.id));
    await db.update(users).set({ deletedAt: PAST }).where(eq(users.id, deleted.id));

    const member = (userId: string): MigratedCompanyInput['members'][number] => ({
      userId,
      role: 'member',
      joinMethod: 'invite',
      joinedAt: PAST,
      setActiveWhenUnset: true,
    });
    const org = await repo.upsertCompanyWithMembers(
      companyInput({
        members: [
          {
            userId: owner.id,
            role: 'owner',
            joinMethod: 'personal_workspace',
            joinedAt: PAST,
            setActiveWhenUnset: false,
          },
          member(unset.id),
          member(alreadySet.id),
          member(deleted.id),
        ],
      })
    );

    expect((await userRow(owner.id)).activeCompanyId).toBeNull();
    expect((await userRow(unset.id)).activeCompanyId).toBe(org.companyId);
    expect((await userRow(alreadySet.id)).activeCompanyId).toBe(elsewhere.companyId);
    expect((await userRow(deleted.id)).activeCompanyId).toBeNull();
  });

  it('claims the domain once, and reports a second company asking for it as already claimed', async () => {
    await repo.ensureIdMap();
    const ownerA = await userFactory();
    const ownerB = await userFactory();
    const domain = `northwind-${Date.now()}.com.au`;
    const orgOwnedBy = (userId: string): MigratedCompanyInput =>
      companyInput({
        members: [
          {
            userId,
            role: 'owner',
            joinMethod: 'personal_workspace',
            joinedAt: PAST,
            setActiveWhenUnset: false,
          },
        ],
        claimDomain: { domain: domain.toUpperCase(), actorUserId: userId },
      });
    const inputA = orgOwnedBy(ownerA.id);

    const a = await repo.upsertCompanyWithMembers(inputA);
    expect(a.domain).toEqual({
      outcome: 'captured',
      partyType: 'company',
      source: 'auto_captured',
    });
    expect((await repo.upsertCompanyWithMembers(inputA)).domain).toEqual({
      outcome: 'already_owned',
    });

    const b = await repo.upsertCompanyWithMembers(orgOwnedBy(ownerB.id));
    expect(b.domain).toEqual({ outcome: 'skipped', reason: 'already_claimed' });

    const claims = await db
      .select({ partyId: partyDomains.partyId })
      .from(partyDomains)
      .where(and(eq(partyDomains.domain, domain), isNull(partyDomains.deletedAt)));
    expect(claims).toEqual([{ partyId: a.companyId }]);
  });

  it('does not add back a member whose membership was soft-removed', async () => {
    await repo.ensureIdMap();
    const owner = await userFactory();
    const removed = await userFactory();
    const returning = await userFactory();
    const member = (userId: string): MigratedCompanyInput['members'][number] => ({
      userId,
      role: 'member',
      joinMethod: 'invite',
      joinedAt: PAST,
      setActiveWhenUnset: true,
    });
    const input = companyInput({
      members: [
        {
          userId: owner.id,
          role: 'owner',
          joinMethod: 'personal_workspace',
          joinedAt: PAST,
          setActiveWhenUnset: false,
        },
        member(removed.id),
      ],
    });
    const first = await repo.upsertCompanyWithMembers(input);
    await db
      .update(companyMembers)
      .set({ deletedAt: PAST })
      .where(
        and(eq(companyMembers.companyId, first.companyId), eq(companyMembers.userId, removed.id))
      );
    await db.update(users).set({ activeCompanyId: null }).where(eq(users.id, removed.id));

    const second = await repo.upsertCompanyWithMembers({
      ...input,
      members: [...input.members, member(returning.id)],
    });

    expect(second.memberships).toEqual({ created: 1, updated: 0, unchanged: 1 });
    expect(second.skippedDeleted).toEqual({ memberships: 1, domain: false });
    const rows = await db
      .select({ deletedAt: companyMembers.deletedAt })
      .from(companyMembers)
      .where(
        and(eq(companyMembers.companyId, first.companyId), eq(companyMembers.userId, removed.id))
      );
    expect(rows).toEqual([{ deletedAt: PAST }]);
    expect((await userRow(removed.id)).activeCompanyId).toBeNull();
    expect((await userRow(returning.id)).activeCompanyId).toBe(first.companyId);
  });

  it('does not claim a domain the company held and released', async () => {
    await repo.ensureIdMap();
    const owner = await userFactory();
    const domain = `released-${Date.now()}.com.au`;
    const input = companyInput({
      members: [
        {
          userId: owner.id,
          role: 'owner',
          joinMethod: 'personal_workspace',
          joinedAt: PAST,
          setActiveWhenUnset: false,
        },
      ],
      claimDomain: { domain, actorUserId: owner.id },
    });
    const first = await repo.upsertCompanyWithMembers(input);
    expect(first.domain?.outcome).toBe('captured');
    await db
      .update(partyDomains)
      .set({ deletedAt: PAST })
      .where(and(eq(partyDomains.partyId, first.companyId), eq(partyDomains.domain, domain)));

    const second = await repo.upsertCompanyWithMembers(input);

    expect(second.domain).toBeNull();
    expect(second.skippedDeleted).toEqual({ memberships: 0, domain: true });
    const claims = await db
      .select({ deletedAt: partyDomains.deletedAt })
      .from(partyDomains)
      .where(eq(partyDomains.domain, domain));
    expect(claims).toEqual([{ deletedAt: PAST }]);
  });

  it('rolls the whole company back when a member write fails', async () => {
    await repo.ensureIdMap();
    const input = companyInput({
      members: [
        {
          userId: randomUUID(),
          role: 'owner',
          joinMethod: 'personal_workspace',
          joinedAt: PAST,
          setActiveWhenUnset: false,
        },
      ],
    });

    await expect(repo.upsertCompanyWithMembers(input)).rejects.toThrow();
    expect(await idMapBaloId('company', input.bubbleId)).toBeUndefined();
  });

  /**
   * A non-owner member of an organisation who also owns a personal workspace signs in to the
   * organisation. The materials are read and projected exactly as
   * `apps/web/src/lib/workspaces/derive-workspaces.ts` does before calling `deriveWorkspaces`.
   */
  it('lands a non-owner member in the organisation on sign-in', async () => {
    await repo.ensureIdMap();
    const orgOwner = await userFactory();
    const memberUser = userInput({ firstName: 'Dana' });
    await repo.upsertUser(memberUser);
    const memberUserId = memberUser.id;

    const personal = await repo.upsertCompanyWithMembers(
      companyInput({
        entity: 'personal_workspace',
        bubbleId: memberUser.legacyBubbleId,
        name: "Dana's Workspace",
        isPersonal: true,
        members: [
          {
            userId: memberUserId,
            role: 'owner',
            joinMethod: 'personal_workspace',
            joinedAt: PAST,
            setActiveWhenUnset: false,
          },
        ],
      })
    );
    const org = await repo.upsertCompanyWithMembers(
      companyInput({
        members: [
          {
            userId: orgOwner.id,
            role: 'owner',
            joinMethod: 'personal_workspace',
            joinedAt: PAST,
            setActiveWhenUnset: false,
          },
          {
            userId: memberUserId,
            role: 'member',
            joinMethod: 'domain_match',
            joinedAt: PAST,
            setActiveWhenUnset: true,
          },
        ],
      })
    );

    const eligible = await partyMembershipsRepository.listCapabilityEligibleCompanies(
      memberUserId,
      CAPABILITIES.PARTICIPATE
    );
    const withCompany = await usersRepository.findWithCompany(memberUserId);
    if (withCompany === undefined) throw new Error('expected the loaded user');
    const input = {
      expertWorkspace: {
        expertProfile: 'none' as const,
        hasLiveAgencyMembership: false,
        managesNonSoloAgency: false,
      },
      memberships: withCompany.companyMemberships.map((m) => ({
        companyId: m.company.id,
        name: m.company.name,
        isPersonal: m.company.isPersonal,
        role: m.role,
      })),
      eligibleCompanyIds: eligible.map((c) => c.id),
      representedCompanies: [],
    };

    const derived = deriveWorkspaces(input, {
      activeMode: withCompany.activeMode,
      activeCompanyId: withCompany.activeCompanyId,
    });

    expect(withCompany.activeCompanyId).toBe(org.companyId);
    expect(derived?.session).toMatchObject({
      activeMode: 'client',
      companyId: org.companyId,
      companyRole: 'member',
    });
    // Control: without the stored choice the owner row sorts first, so the user would land in
    // the personal workspace. The stored `active_company_id` is what lands them in the org.
    expect(
      deriveWorkspaces(input, { activeMode: 'client', activeCompanyId: null })?.session.companyId
    ).toBe(personal.companyId);
  });
});
