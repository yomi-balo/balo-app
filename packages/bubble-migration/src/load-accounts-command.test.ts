import { describe, expect, it, vi } from 'vitest';
import type { AccountTarget, AccountTargetHandle } from './accounts/account-target';
import type { WorkosUsers } from './accounts/workos-users';
import { runCommand, type CommandDeps, type EnvName } from './commands';
import { ExtractError, type LandedRecord } from './contract';
import { BALO_DEV_PROJECT_REF } from './landing-guard';
import { createMemoryStore, type MemoryStore } from './test/fixtures/memory-store';

const RUN = '55555555-5555-4555-8555-555555555555';
const LANDING_URL = 'postgresql://u:p@landing-host:5432/landing';
const TARGET_URL = 'postgresql://postgres.abcd:pw@aws-0-ap.pooler.supabase.com:6543/postgres';
const PII = ['ada@pii-example.test', 'grace@pii-example.test', 'Ada', 'Lovelace', 'Northwind PII'];

function user(id: string, email: string | null, first: string, company: string): LandedRecord {
  return {
    bubbleId: id,
    createdDate: new Date('2022-01-01T00:00:00.000Z'),
    modifiedDate: null,
    payload: {
      authentication: email === null ? {} : { email: { email } },
      'Name: First': first,
      'Name: Last': 'Lovelace',
      '⚙️ Email confirmed': true,
      Company: company,
    },
  };
}

function company(id: string, admin: string, staff: string[]): LandedRecord {
  return {
    bubbleId: id,
    createdDate: new Date('2022-01-02T00:00:00.000Z'),
    modifiedDate: null,
    payload: {
      Name: 'Northwind PII',
      Admin: admin,
      Staff: staff,
      '🆕 Company Domain': 'pii-example.test',
    },
  };
}

const USERS = [
  user('u1', 'ada@pii-example.test', 'Ada', 'c1'),
  user('u2', 'grace@pii-example.test', 'Grace', 'c1'),
  user('u3', null, 'Nomail', 'c1'),
];
const COMPANIES = [company('c1', 'u1', ['u1', 'u2', 'u3'])];

async function seed(store: MemoryStore, options: { incomplete?: string } = {}): Promise<void> {
  await store.beginRun({
    runId: RUN,
    startedAt: new Date(),
    snapshotHash: 'hash',
    typeKeys: ['user', '👥profile:clientcompany'],
  });
  await store.upsertRecords(RUN, 'user', USERS);
  await store.upsertRecords(RUN, '👥profile:clientcompany', COMPANIES);
  for (const typeKey of ['user', '👥profile:clientcompany']) {
    if (typeKey === options.incomplete) continue;
    await store.setTypeEntry(RUN, typeKey, { status: 'complete', landed: 1 });
  }
  store.writeCalls.length = 0;
}

function fakeTarget(): AccountTarget {
  return {
    ensureIdMap: vi.fn(async () => undefined),
    findAnyLiveWorkosId: vi.fn(async () => undefined),
    findUsersByLegacyIds: vi.fn(async () => []),
    findLiveUsersByEmails: vi.fn(async () => []),
    upsertUser: vi.fn(async () => 'created' as const),
    upsertCompanyWithMembers: vi.fn(async (input) => ({
      companyId: input.bubbleId,
      company: 'created' as const,
      memberships: { created: input.members.length, updated: 0, unchanged: 0 },
      domain: null,
      skippedDeleted: { memberships: 0, domain: false },
    })),
  };
}

function fakeWorkos(over: Partial<WorkosUsers> = {}): WorkosUsers {
  return {
    findByEmail: vi.fn(async () => undefined),
    getUser: vi.fn(async () => undefined),
    createUser: vi.fn(async (input) => ({
      id: 'wos',
      email: input.email,
      firstName: null,
      lastName: null,
      emailVerified: true,
      externalId: input.externalId,
      metadata: input.metadata,
    })),
    updateUser: vi.fn(),
    ...over,
  } as WorkosUsers;
}

interface Options {
  env?: Partial<Record<EnvName, string>>;
  excluded?: string;
  workos?: WorkosUsers;
  target?: AccountTarget;
}

function setup(store: MemoryStore, options: Options = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const written: { dirName: string; files: { name: string; content: string }[] }[] = [];
  const target = options.target ?? fakeTarget();
  const workos = options.workos ?? fakeWorkos();
  const close = vi.fn(async () => undefined);
  const openAccountTarget = vi.fn(async (): Promise<AccountTargetHandle> => ({ target, close }));
  const createWorkosUsers = vi.fn(async () => workos);
  const env: Partial<Record<EnvName, string>> = {
    MIGRATION_LANDING_DATABASE_URL: LANDING_URL,
    DATABASE_URL: TARGET_URL,
    WORKOS_API_KEY: 'sk_test_key',
    ...options.env,
  };
  const fail = (name: string) => async () => {
    throw new Error(`${name} must not be called`);
  };
  const deps: CommandDeps = {
    fetchMeta: fail('fetchMeta'),
    readSnapshot: fail('readSnapshot'),
    writeSnapshot: fail('writeSnapshot'),
    readLive: fail('readLive'),
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    env: (name) => env[name],
    openLandingStore: () => store,
    fetchImpl: fetch,
    sleep: async () => undefined,
    now: () => new Date('2030-01-01T00:00:00.000Z'),
    newRunId: () => RUN,
    snapshotHash: async () => 'hash',
    writeReportFiles: async (dirName, files) => {
      written.push({ dirName, files: [...files] });
      return `/abs/out/${dirName}`;
    },
    readExcludedEmails: async () => options.excluded ?? '',
    openAccountTarget,
    createWorkosUsers,
    openBalanceTarget: async () => {
      throw new Error('openBalanceTarget must not be called');
    },
  };
  return { deps, out, err, written, target, workos, close, openAccountTarget, createWorkosUsers };
}

function expectNoPii(...streams: string[][]): void {
  const text = streams.map((s) => s.join('')).join('\n');
  for (const value of PII) expect(text).not.toContain(value);
}

describe('load-accounts arguments', () => {
  it.each([
    [[]],
    [['--apply']],
    [['--run=nope']],
    [[`--run=${RUN}`, 'extra']],
    [[`--run=${RUN}`, `--run=${RUN}`]],
    [[`--run=${RUN}`, '--target-ref=abcd']],
    [[`--run=${RUN}`, '--apply']],
    [[`--run=${RUN}`, '--apply', '--target-ref=', '--workos-env=test']],
    [[`--run=${RUN}`, '--apply', '--target-ref=a', '--target-ref=b', '--workos-env=test']],
    [[`--run=${RUN}`, '--apply', '--apply', '--target-ref=a', '--workos-env=test']],
    [[`--run=${RUN}`, '--apply', '--target-ref=abcd']],
    [[`--run=${RUN}`, '--apply', '--target-ref=abcd', '--workos-env=']],
    [[`--run=${RUN}`, '--apply', '--target-ref=abcd', '--workos-env=prod']],
    [[`--run=${RUN}`, '--apply', '--target-ref=abcd', '--workos-env=live', '--workos-env=live']],
    [[`--run=${RUN}`, '--workos-env=test']],
    [[`--run=${RUN}`, '--target-ref=abcd', '--workos-env=test']],
    [['--other=1', `--run=${RUN}`]],
  ])('exits 2 with usage for %j and touches nothing', async (args) => {
    const store = createMemoryStore();
    const open = vi.spyOn(store, 'assertNotAppDatabase');
    const h = setup(store);
    expect(await runCommand(['load-accounts', ...args], h.deps)).toBe(2);
    expect(h.err.join('')).toContain('load-accounts');
    expect(open).not.toHaveBeenCalled();
    expect(h.openAccountTarget).not.toHaveBeenCalled();
    expect(h.written).toEqual([]);
  });
});

describe('load-accounts dry run', () => {
  it('writes only the report, prints counts, and never opens the target or WorkOS', async () => {
    const store = createMemoryStore();
    await seed(store);
    const h = setup(store, { env: { WORKOS_API_KEY: undefined, DATABASE_URL: undefined } });

    expect(await runCommand(['load-accounts', `--run=${RUN}`], h.deps)).toBe(0);

    expect(store.writeCalls).toEqual([]);
    expect(h.openAccountTarget).not.toHaveBeenCalled();
    expect(h.createWorkosUsers).not.toHaveBeenCalled();
    expect(h.written).toHaveLength(1);
    expect(h.written[0]?.dirName).toBe('load-accounts-2030-01-01T00-00-00.000Z');
    expect(h.written[0]?.files.map((f) => f.name)).toEqual(['exceptions.csv']);
    expect(h.written[0]?.files[0]?.content).toBe(
      'kind,bubble_type,bubble_id\nuser_no_email,user,u3\n'
    );
    const summary = h.out.join('');
    expect(summary).toContain('load-accounts (dry run)');
    expect(summary).toContain('  to load: 2');
    expect(summary).toContain('  organisations: 1');
    expect(summary).toContain('report: /abs/out/load-accounts-2030-01-01T00-00-00.000Z');
    expectNoPii(h.out, h.err);
  });

  it('applies the excluded-emails file to the plan', async () => {
    const store = createMemoryStore();
    await seed(store);
    const h = setup(store, { excluded: '# test accounts\nGrace@pii-example.test\n' });
    expect(await runCommand(['load-accounts', `--run=${RUN}`], h.deps)).toBe(0);
    expect(h.out.join('')).toContain('  to load: 1');
    expect(h.out.join('')).toContain('  excluded: 1');
  });

  it.each([['user'], ['👥profile:clientcompany']])(
    'exits 1 and writes no report when %s is not a complete extract',
    async (incomplete) => {
      const store = createMemoryStore();
      await seed(store, { incomplete });
      const h = setup(store);
      expect(await runCommand(['load-accounts', `--run=${RUN}`], h.deps)).toBe(1);
      expect(h.err.join('')).toContain(`has no complete ${incomplete} extract`);
      expect(h.written).toEqual([]);
    }
  );

  it('exits 1 for an unknown run', async () => {
    const h = setup(createMemoryStore());
    expect(await runCommand(['load-accounts', `--run=${RUN}`], h.deps)).toBe(1);
    expect(h.written).toEqual([]);
  });

  it('refuses a landing URL equal to DATABASE_URL before opening the store', async () => {
    const store = createMemoryStore();
    const open = vi.spyOn(store, 'assertNotAppDatabase');
    const h = setup(store, { env: { MIGRATION_LANDING_DATABASE_URL: TARGET_URL } });
    expect(await runCommand(['load-accounts', `--run=${RUN}`], h.deps)).toBe(1);
    expect(h.err.join('')).toContain('must not point at');
    expect(h.err.join('')).not.toContain('pooler.supabase.com');
    expect(open).not.toHaveBeenCalled();
  });

  it('reads nothing when the store reports the application schema', async () => {
    const store = createMemoryStore();
    await seed(store);
    store.assertNotAppDatabase = async () => {
      throw new ExtractError('landing database has the application schema');
    };
    const reads = vi.spyOn(store, 'readRecords');
    const h = setup(store);
    expect(await runCommand(['load-accounts', `--run=${RUN}`], h.deps)).toBe(1);
    expect(reads).not.toHaveBeenCalled();
    expect(h.written).toEqual([]);
  });

  it('fails the run on an unmapped option value, before any report', async () => {
    const store = createMemoryStore();
    await seed(store);
    const archived = user('u1', 'ada@pii-example.test', 'Ada', 'c1');
    archived.payload.Status = 'archived';
    await store.upsertRecords(RUN, 'user', [archived]);
    const h = setup(store);
    expect(await runCommand(['load-accounts', `--run=${RUN}`], h.deps)).toBe(1);
    expect(h.written).toEqual([]);
  });
});

describe('load-accounts --apply', () => {
  const args = [
    'load-accounts',
    `--run=${RUN}`,
    '--apply',
    '--target-ref=abcd',
    '--workos-env=test',
  ];

  it('loads the plan, writes the report, closes the target and exits 0', async () => {
    const store = createMemoryStore();
    await seed(store);
    const h = setup(store);

    expect(await runCommand(args, h.deps)).toBe(0);

    expect(h.createWorkosUsers).toHaveBeenCalledWith('sk_test_key');
    expect(h.workos.createUser).toHaveBeenCalledTimes(2);
    expect(h.target.upsertUser).toHaveBeenCalledTimes(2);
    // The organisation, plus the second member's own workspace.
    expect(h.target.upsertCompanyWithMembers).toHaveBeenCalledTimes(2);
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(h.written).toHaveLength(1);
    const summary = h.out.join('');
    expect(summary).toContain('load-accounts (apply)');
    expect(summary).toContain('  users: 2 created / 0 updated / 0 unchanged');
    expectNoPii(h.out, h.err);
  });

  it.each([
    [
      'a mismatched ref',
      ['load-accounts', `--run=${RUN}`, '--apply', '--target-ref=zzzz', '--workos-env=test'],
      {},
    ],
    [
      'a live environment with a test key',
      ['load-accounts', `--run=${RUN}`, '--apply', '--target-ref=abcd', '--workos-env=live'],
      {},
    ],
    ['a test environment with a live key', args, { WORKOS_API_KEY: 'sk_live_key' }],
    [
      'balo-dev',
      [
        'load-accounts',
        `--run=${RUN}`,
        '--apply',
        `--target-ref=${BALO_DEV_PROJECT_REF}`,
        '--workos-env=test',
      ],
      {
        DATABASE_URL: `postgresql://postgres.${BALO_DEV_PROJECT_REF}:pw@h.pooler.supabase.com:6543/postgres`,
      },
    ],
    ['a local database', args, { DATABASE_URL: 'postgresql://u:p@localhost:5432/balo' }],
    ['no DATABASE_URL', args, { DATABASE_URL: '' }],
  ] as const)('refuses %s and opens nothing', async (_name, argv, env) => {
    const store = createMemoryStore();
    await seed(store);
    const open = vi.spyOn(store, 'assertNotAppDatabase');
    const h = setup(store, { env });
    expect(await runCommand([...argv], h.deps)).toBe(1);
    expect(h.openAccountTarget).not.toHaveBeenCalled();
    expect(h.createWorkosUsers).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(h.written).toEqual([]);
    expect(h.err.join('')).not.toContain('pooler.supabase.com');
    expect(h.err.join('')).not.toContain('pw@');
    expect(h.err.join('')).not.toContain('sk_');
  });

  it('accepts a live environment with a live key', async () => {
    const store = createMemoryStore();
    await seed(store);
    const h = setup(store, { env: { WORKOS_API_KEY: 'sk_live_key' } });
    const liveArgs = [...args.slice(0, -1), '--workos-env=live'];
    expect(await runCommand(liveArgs, h.deps)).toBe(0);
    expect(h.createWorkosUsers).toHaveBeenCalledWith('sk_live_key');
  });

  it('requires WORKOS_API_KEY and opens nothing without it', async () => {
    const store = createMemoryStore();
    await seed(store);
    const h = setup(store, { env: { WORKOS_API_KEY: '' } });
    expect(await runCommand(args, h.deps)).toBe(1);
    expect(h.err.join('')).toContain('WORKOS_API_KEY is required');
    expect(h.openAccountTarget).not.toHaveBeenCalled();
  });

  it('exits 1 when a user fails to load, still reports, and prints no email', async () => {
    const store = createMemoryStore();
    await seed(store);
    const workos = fakeWorkos({
      createUser: vi.fn(async (input) => {
        throw Object.assign(new Error(`${input.email} is taken`), { name: 'ConflictException' });
      }),
    });
    const h = setup(store, { workos });

    expect(await runCommand(args, h.deps)).toBe(1);

    expect(h.written[0]?.files[0]?.content).toContain('user_failed,user,u1');
    expect(h.out.join('')).toContain('failed (unexpected ConflictException): 2');
    expect(h.close).toHaveBeenCalledTimes(1);
    expectNoPii(h.out, h.err);
  });

  it('closes the target and prints a safe message when the environment check fails', async () => {
    const store = createMemoryStore();
    await seed(store);
    const target = fakeTarget();
    target.findAnyLiveWorkosId = vi.fn(async () => 'wos-existing');
    const h = setup(store, { target });

    expect(await runCommand(args, h.deps)).toBe(1);

    expect(h.err.join('')).toContain('WORKOS_API_KEY does not match the target environment');
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(h.written).toEqual([]);
    expect(target.upsertUser).not.toHaveBeenCalled();
  });

  it('prints only the error name and code for a foreign error', async () => {
    const store = createMemoryStore();
    await seed(store);
    const h = setup(store);
    h.openAccountTarget.mockRejectedValueOnce(
      Object.assign(new Error('connect ECONNREFUSED ada@pii-example.test'), {
        name: 'PostgresError',
        code: '08006',
      })
    );
    expect(await runCommand(args, h.deps)).toBe(1);
    expect(h.err.join('')).toBe('unexpected PostgresError 08006\n');
  });
});
