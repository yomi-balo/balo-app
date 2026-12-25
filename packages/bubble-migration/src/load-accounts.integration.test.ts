import { randomUUID } from 'node:crypto';
import { bubbleMigrationAccountsRepository, db, sql } from '@balo/db';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type {
  WorkosCreateInput,
  WorkosUpdateInput,
  WorkosUser,
  WorkosUsers,
} from './accounts/workos-users';
import { runCommand, type CommandDeps, type EnvName } from './commands';
import type { LandedRecord, LandingStore } from './contract';
import { openLandingStore } from './landing-store';

declare module 'vitest' {
  interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

/**
 * End to end for `load-accounts` (BAL-682): a real landing database (its own, because the landing
 * guard refuses one that has `public.users`) and the product schema in the harness's rolled-back
 * transaction, with WorkOS replaced by an in-memory fake. `DATABASE_URL` is a fake pooler URL for
 * project `abcd`, which the apply guard checks `--target-ref` against; the repository itself writes
 * through the harness's connection, not through that URL.
 */

const RUN = '66666666-6666-4666-8666-666666666666';
const USER_TYPE = 'user';
const COMPANY_TYPE = '👥profile:clientcompany';
const TARGET_URL = 'postgresql://postgres.abcd:pw@aws-0-ap.pooler.supabase.com:6543/postgres';
const BUBBLE_DAY = new Date('2021-03-04T05:06:07.000Z');

const appUrl = inject('testDatabaseUrl');
if (!appUrl) throw new Error('testDatabaseUrl was not provided; run through pnpm test:integration');

const landingName = `bubble_accounts_${randomUUID().replaceAll('-', '')}`;
const landingUrl = (() => {
  const target = new URL(appUrl);
  target.pathname = `/${landingName}`;
  return target.toString();
})();
const appAdmin = postgres(appUrl, { max: 1, onnotice: () => undefined });
const landingAdmin = postgres(landingUrl, { max: 1, onnotice: () => undefined });
let seeding: LandingStore;

function userRecord(id: string, email: string, extra: Record<string, unknown> = {}): LandedRecord {
  return {
    bubbleId: id,
    createdDate: BUBBLE_DAY,
    modifiedDate: null,
    payload: {
      authentication: { email: { email } },
      'Name: First': id.toUpperCase(),
      'Name: Last': 'Tester',
      '⚙️ Email confirmed': true,
      ...extra,
    },
  };
}

function companyRecord(id: string, extra: Record<string, unknown>): LandedRecord {
  return { bubbleId: id, createdDate: BUBBLE_DAY, modifiedDate: null, payload: extra };
}

function userRecords(overrides: Record<string, string> = {}): LandedRecord[] {
  return [
    userRecord('u1', overrides.u1 ?? 'u1@northwind.test', {
      Company: 'c1',
      'Role: Active': 'client-admin',
    }),
    userRecord('u2', 'u2@northwind.test', { Company: 'c1', 'Role: Active': 'client-staff' }),
    userRecord('u3', 'u3@solo.test'),
    userRecord('u4', 'u4@solo.test', { Company: 'c2', 'Role: Active': 'client-admin' }),
    userRecord('u5', 'tester@revido.io', { Company: 'c2' }),
  ];
}

const COMPANIES: LandedRecord[] = [
  companyRecord('c1', {
    Name: 'Northwind Industrial',
    Admin: 'u1',
    Staff: ['u1', 'u2'],
    '🆕 Company Domain': 'northwind.test',
  }),
  companyRecord('c2', { Admin: 'u4', Staff: ['u4', 'u5'] }),
];

async function land(records: LandedRecord[]): Promise<void> {
  await seeding.beginRun({
    runId: RUN,
    startedAt: new Date(),
    snapshotHash: 'hash',
    typeKeys: [USER_TYPE, COMPANY_TYPE],
  });
  await seeding.upsertRecords(RUN, USER_TYPE, records);
  await seeding.upsertRecords(RUN, COMPANY_TYPE, COMPANIES);
  for (const typeKey of [USER_TYPE, COMPANY_TYPE]) {
    await seeding.setTypeEntry(RUN, typeKey, { status: 'complete' });
  }
}

interface FakeWorkos extends WorkosUsers {
  users: Map<string, WorkosUser>;
  creates: WorkosCreateInput[];
  updates: WorkosUpdateInput[];
}

/**
 * The right WorkOS environment knows every user already in the target. Rows other suites commit
 * to the shared database are platform users (no `legacy_bubble_id`), so the environment probe may
 * pick one; loaded users must still exist in the fake itself.
 */
async function platformUserInTarget(id: string): Promise<WorkosUser | undefined> {
  const rows = await db.execute(
    sql`SELECT 1 FROM users WHERE workos_id = ${id} AND legacy_bubble_id IS NULL LIMIT 1`
  );
  if (rows.length === 0) return undefined;
  return {
    id,
    email: `${id}@platform.test`,
    firstName: null,
    lastName: null,
    emailVerified: true,
    externalId: null,
    metadata: {},
  };
}

function fakeWorkos(): FakeWorkos {
  const users = new Map<string, WorkosUser>();
  const creates: WorkosCreateInput[] = [];
  const updates: WorkosUpdateInput[] = [];
  return {
    users,
    creates,
    updates,
    findByEmail: async (email) => [...users.values()].find((u) => u.email === email),
    getUser: async (id) => users.get(id) ?? (await platformUserInTarget(id)),
    createUser: async (input) => {
      creates.push(input);
      const user: WorkosUser = {
        id: `user_${users.size + 1}`,
        email: input.email,
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
        emailVerified: input.emailVerified,
        externalId: input.externalId,
        metadata: input.metadata,
      };
      users.set(user.id, user);
      return user;
    },
    updateUser: async (input) => {
      updates.push(input);
      const { userId, ...changes } = input;
      const current = users.get(userId);
      if (current === undefined) throw new Error('unknown WorkOS user');
      const next = { ...current, ...changes };
      users.set(current.id, next);
      return next;
    },
  };
}

interface Run {
  code: number;
  out: string;
  err: string;
  openAccountTarget: ReturnType<typeof vi.fn>;
}

async function load(workos: FakeWorkos, extra: string[] = []): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const env: Partial<Record<EnvName, string>> = {
    MIGRATION_LANDING_DATABASE_URL: landingUrl,
    DATABASE_URL: TARGET_URL,
    WORKOS_API_KEY: 'sk_test_fake',
  };
  const openAccountTarget = vi.fn(async () => ({
    target: bubbleMigrationAccountsRepository,
    close: async () => undefined,
  }));
  const fail = async (): Promise<never> => {
    throw new Error('must not be called');
  };
  const deps: CommandDeps = {
    fetchMeta: fail,
    readSnapshot: fail,
    writeSnapshot: fail,
    readLive: fail,
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    env: (name) => env[name],
    openLandingStore: (url) => openLandingStore(url),
    fetchImpl: fetch,
    sleep: async () => undefined,
    now: () => new Date('2030-01-01T00:00:00.000Z'),
    newRunId: () => RUN,
    snapshotHash: async () => 'hash',
    writeReportFiles: async (dirName) => `/abs/out/${dirName}`,
    readExcludedEmails: async () => '',
    openAccountTarget,
    createWorkosUsers: async () => workos,
    openBalanceTarget: async () => {
      throw new Error('openBalanceTarget must not be called');
    },
  };
  const code = await runCommand(['load-accounts', `--run=${RUN}`, ...extra], deps);
  return { code, out: out.join(''), err: err.join(''), openAccountTarget };
}

const APPLY = ['--apply', '--target-ref=abcd', '--workos-env=test'];

async function rows<T extends Record<string, unknown>>(
  query: ReturnType<typeof sql>
): Promise<T[]> {
  return [...(await db.execute(query))] as unknown as T[];
}

async function count(query: ReturnType<typeof sql>): Promise<number> {
  const [row] = await rows<{ n: number | string }>(query);
  return Number(row?.n);
}

async function snapshotRows(): Promise<string> {
  const parts = await Promise.all([
    rows(sql`SELECT to_jsonb(t) AS r FROM users t WHERE legacy_bubble_id IS NOT NULL ORDER BY id`),
    rows(sql`SELECT to_jsonb(t) AS r FROM companies t ORDER BY id`),
    rows(sql`SELECT to_jsonb(t) AS r FROM company_members t ORDER BY id`),
    rows(sql`SELECT to_jsonb(t) AS r FROM party_domains t ORDER BY id`),
  ]);
  return JSON.stringify(parts);
}

beforeAll(async () => {
  await appAdmin.unsafe(`CREATE DATABASE "${landingName}"`);
  seeding = openLandingStore(landingUrl);
});

beforeEach(async () => {
  await landingAdmin`DROP SCHEMA IF EXISTS bubble_raw CASCADE`;
  await seeding.bootstrap();
  await land(userRecords());
});

afterAll(async () => {
  await seeding.close();
  await landingAdmin.end({ timeout: 5 });
  await appAdmin.unsafe(`DROP DATABASE IF EXISTS "${landingName}" WITH (FORCE)`);
  await appAdmin.end({ timeout: 5 });
});

describe('load-accounts against a real database', () => {
  it('a dry run leaves the target untouched and never opens it', async () => {
    const workos = fakeWorkos();
    const run = await load(workos);

    expect(run.code, run.err).toBe(0);
    expect(run.out).toContain('load-accounts (dry run)');
    expect(run.openAccountTarget).not.toHaveBeenCalled();
    expect(workos.creates).toEqual([]);
    expect(workos.updates).toEqual([]);
    const [{ id_map: idMap }] = (await rows<{ id_map: string | null }>(
      sql`SELECT to_regclass('bubble_migration.id_map') AS id_map`
    )) as [{ id_map: string | null }];
    expect(idMap).toBeNull();
    expect(
      await count(sql`SELECT count(*) AS n FROM users WHERE legacy_bubble_id IS NOT NULL`)
    ).toBe(0);
  });

  it('applies the plan: users, organisation, personal workspaces, and the domain', async () => {
    const workos = fakeWorkos();
    const run = await load(workos, APPLY);

    expect(run.code, run.err).toBe(0);
    expect(workos.creates).toHaveLength(4);
    expect(workos.creates.every((c) => !('password' in c))).toBe(true);

    const migrated = await rows<{
      legacy_bubble_id: string;
      email: string;
      created_at: string;
      onboarding_completed: boolean;
      active_mode: string;
    }>(
      sql`SELECT legacy_bubble_id, email, created_at, onboarding_completed, active_mode FROM users WHERE legacy_bubble_id IS NOT NULL ORDER BY legacy_bubble_id`
    );
    expect(migrated.map((u) => u.legacy_bubble_id)).toEqual(['u1', 'u2', 'u3', 'u4']);
    expect(migrated.every((u) => u.onboarding_completed && u.active_mode === 'client')).toBe(true);
    expect(migrated.every((u) => new Date(u.created_at).getTime() === BUBBLE_DAY.getTime())).toBe(
      true
    );

    const [org] = await rows<{
      id: string;
      name: string;
      is_personal: boolean;
      created_at: string;
    }>(
      sql`SELECT c.id, c.name, c.is_personal, c.created_at FROM companies c JOIN bubble_migration.id_map m ON m.balo_id = c.id WHERE m.entity = 'company' AND m.bubble_id = 'c1'`
    );
    expect(org).toMatchObject({ name: 'Northwind Industrial', is_personal: false });
    expect(new Date(org?.created_at ?? 0).getTime()).toBe(BUBBLE_DAY.getTime());
    expect(await count(sql`SELECT count(*) AS n FROM bubble_migration.id_map`)).toBe(4);
    expect(
      await count(
        sql`SELECT count(*) AS n FROM party_domains WHERE domain = 'northwind.test' AND party_id = ${org?.id ?? ''}`
      )
    ).toBe(1);
    expect(run.out).toContain('users: 4 created / 0 updated / 0 unchanged');
    expect(run.out).toContain('workos users created: 4');
  });

  it('lands a non-owner in the organisation and leaves an owner with no active company set', async () => {
    await load(fakeWorkos(), APPLY);
    const active = await rows<{
      legacy_bubble_id: string;
      active: string | null;
      org: string | null;
    }>(
      sql`SELECT u.legacy_bubble_id, u.active_company_id AS active,
            (SELECT m.balo_id FROM bubble_migration.id_map m WHERE m.entity = 'company' AND m.bubble_id = 'c1') AS org
          FROM users u WHERE u.legacy_bubble_id IN ('u1', 'u2') ORDER BY u.legacy_bubble_id`
    );
    const [owner, member] = active;
    expect(owner?.active).toBeNull();
    expect(member?.active).not.toBeNull();
    expect(member?.active).toBe(member?.org);
  });

  it('a second apply changes nothing: no WorkOS call, no new row, no touched updated_at', async () => {
    const workos = fakeWorkos();
    await load(workos, APPLY);
    const before = await snapshotRows();
    const calls = { creates: workos.creates.length, updates: workos.updates.length };

    const second = await load(workos, APPLY);

    expect(second.code, second.err).toBe(0);
    expect(workos.creates).toHaveLength(calls.creates);
    expect(workos.updates).toHaveLength(calls.updates);
    expect(await snapshotRows()).toBe(before);
    expect(second.out).toContain('users: 0 created / 0 updated / 4 unchanged');
    expect(second.out).toContain('companies: 0 created / 0 updated / 4 unchanged');
    expect(second.out).toContain('domains already owned: 1');
  });

  it('pushes a changed email to WorkOS and updates the row', async () => {
    const workos = fakeWorkos();
    await load(workos, APPLY);
    await land(userRecords({ u1: 'renamed@northwind.test' }));

    const run = await load(workos, APPLY);

    expect(run.code, run.err).toBe(0);
    const [update] = workos.updates;
    expect(update).toMatchObject({ email: 'renamed@northwind.test' });
    const [row] = await rows<{ email: string }>(
      sql`SELECT email FROM users WHERE legacy_bubble_id = 'u1'`
    );
    expect(row?.email).toBe('renamed@northwind.test');
    expect(run.out).toContain('users: 0 created / 1 updated / 3 unchanged');
  });

  it('heals a WorkOS user created by an earlier run whose insert never landed', async () => {
    const workos = fakeWorkos();
    const orphanId = randomUUID();
    workos.users.set('user_orphan', {
      id: 'user_orphan',
      email: 'u1@northwind.test',
      firstName: 'U1',
      lastName: 'Tester',
      emailVerified: true,
      externalId: orphanId,
      metadata: { bubbleId: 'u1' },
    });

    const run = await load(workos, APPLY);

    expect(run.code, run.err).toBe(0);
    expect(workos.creates.map((c) => c.email)).not.toContain('u1@northwind.test');
    expect(workos.creates).toHaveLength(3);
    const [row] = await rows<{ id: string; workos_id: string }>(
      sql`SELECT id, workos_id FROM users WHERE legacy_bubble_id = 'u1'`
    );
    expect(row).toEqual({ id: orphanId, workos_id: 'user_orphan' });
    expect(run.out).toContain('workos users reused: 1');
  });

  it('does not reuse or change a WorkOS user the loader did not create, and loads no row for it', async () => {
    const workos = fakeWorkos();
    workos.users.set('user_abandoned', {
      id: 'user_abandoned',
      email: 'u1@northwind.test',
      firstName: null,
      lastName: null,
      emailVerified: false,
      externalId: null,
      metadata: {},
    });

    const run = await load(workos, APPLY);

    expect(run.code, run.err).toBe(0);
    expect(workos.creates.map((c) => c.email)).not.toContain('u1@northwind.test');
    expect(workos.updates).toEqual([]);
    expect(workos.users.get('user_abandoned')).toMatchObject({
      externalId: null,
      emailVerified: false,
      metadata: {},
    });
    expect(await count(sql`SELECT count(*) AS n FROM users WHERE legacy_bubble_id = 'u1'`)).toBe(0);
    expect(run.out).toContain('workos_user_not_ours: 1');
    expect(run.out).toContain('company_owner_not_loaded');
    expect(run.out).toContain('workos users reused: 0');
  });

  it('loads an organisation whose owner email is unverified without claiming its domain', async () => {
    await land(
      userRecords().map((record) =>
        record.bubbleId === 'u1'
          ? userRecord('u1', 'u1@northwind.test', {
              Company: 'c1',
              'Role: Active': 'client-admin',
              '⚙️ Email confirmed': false,
            })
          : record
      )
    );

    const run = await load(fakeWorkos(), APPLY);

    expect(run.code, run.err).toBe(0);
    expect(run.out).toContain('domain_unproven: 1');
    expect(
      await count(sql`SELECT count(*) AS n FROM party_domains WHERE domain = 'northwind.test'`)
    ).toBe(0);
    expect(
      await count(
        sql`SELECT count(*) AS n FROM companies c JOIN bubble_migration.id_map m ON m.balo_id = c.id
            WHERE m.entity = 'company' AND m.bubble_id = 'c1' AND c.is_personal = false`
      )
    ).toBe(1);
    expect(
      await count(sql`SELECT count(*) AS n FROM company_members WHERE join_method = 'domain_match'`)
    ).toBe(0);
  });

  it('does not add back a membership that was soft-removed, and reports it', async () => {
    const workos = fakeWorkos();
    await load(workos, APPLY);
    await db.execute(
      sql`UPDATE company_members SET deleted_at = now()
          WHERE user_id = (SELECT id FROM users WHERE legacy_bubble_id = 'u2')
            AND company_id = (SELECT balo_id FROM bubble_migration.id_map WHERE entity = 'company' AND bubble_id = 'c1')`
    );

    const run = await load(workos, APPLY);

    expect(run.code, run.err).toBe(0);
    expect(run.out).toContain('membership_removed_in_target: 1');
    expect(
      await count(
        sql`SELECT count(*) AS n FROM company_members
            WHERE user_id = (SELECT id FROM users WHERE legacy_bubble_id = 'u2')
              AND company_id = (SELECT balo_id FROM bubble_migration.id_map WHERE entity = 'company' AND bubble_id = 'c1')`
      )
    ).toBe(1);
  });

  it('leaves each loaded user one live owner membership and no duplicate email or domain', async () => {
    await load(fakeWorkos(), APPLY);

    const owners = await rows<{ legacy_bubble_id: string; n: number | string }>(
      sql`SELECT u.legacy_bubble_id, count(*) AS n
          FROM users u
          JOIN company_members cm ON cm.user_id = u.id AND cm.deleted_at IS NULL AND cm.role = 'owner'
          WHERE u.legacy_bubble_id IS NOT NULL
          GROUP BY u.legacy_bubble_id ORDER BY u.legacy_bubble_id`
    );
    expect(owners.map((o) => [o.legacy_bubble_id, Number(o.n)])).toEqual([
      ['u1', 1],
      ['u2', 1],
      ['u3', 1],
      ['u4', 1],
    ]);
    expect(
      await count(sql`SELECT count(*) AS n FROM companies c
        WHERE c.is_personal = false
          AND NOT EXISTS (SELECT 1 FROM company_members cm WHERE cm.company_id = c.id AND cm.role = 'owner' AND cm.deleted_at IS NULL)`)
    ).toBe(0);
    expect(
      await count(
        sql`SELECT count(*) AS n FROM (SELECT lower(email) FROM users WHERE deleted_at IS NULL GROUP BY 1 HAVING count(*) > 1) d`
      )
    ).toBe(0);
    expect(
      await count(
        sql`SELECT count(*) AS n FROM (SELECT domain FROM party_domains WHERE deleted_at IS NULL GROUP BY 1 HAVING count(*) > 1) d`
      )
    ).toBe(0);
  });

  it('refuses a mismatched target ref and writes nothing', async () => {
    const workos = fakeWorkos();
    const run = await load(workos, ['--apply', '--target-ref=zzzz', '--workos-env=test']);

    expect(run.code).toBe(1);
    expect(run.openAccountTarget).not.toHaveBeenCalled();
    expect(workos.creates).toEqual([]);
    expect(
      await count(sql`SELECT count(*) AS n FROM users WHERE legacy_bubble_id IS NOT NULL`)
    ).toBe(0);
  });
});
