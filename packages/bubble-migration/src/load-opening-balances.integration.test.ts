import { randomUUID } from 'node:crypto';
import {
  LedgerIdempotencyConflictError,
  applyLedgerEntry,
  bubbleMigrationAccountsRepository,
  creditLedgerRepository,
  creditWalletsRepository,
  db,
  deriveIdempotencyKey,
  sql,
} from '@balo/db';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createBalanceTarget } from './balances/opening-balance-target';
import { runCommand, type CommandDeps, type EnvName } from './commands';
import type { LandedRecord, LandingStore } from './contract';
import { openLandingStore } from './landing-store';
import { CLIENT_COMPANY_TYPE, STRIPE_CUSTOMER_ID_CAPTION } from './stripe-balance';

declare module 'vitest' {
  interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

/**
 * End to end for `load-opening-balances` (BAL-683): a real landing database (its own, because the
 * landing guard refuses one that has `public.users`), the product schema in the harness's
 * rolled-back transaction, and Stripe replaced by canned pages. `DATABASE_URL` is a fake pooler URL
 * for project `abcd`; the repositories write through the harness's connection, not through it.
 *
 *   c1  real member, loaded          cus_1  -500
 *   c6  real member, loaded          cus_6  -250
 *   c2  only an excluded member      cus_2  -100
 *   c3  no member                    cus_3   -50
 *   c4  real member, never loaded    cus_4   -75
 *   (none)                           cus_x   -10
 */

const RUN = '77777777-7777-4777-8777-777777777777';
const USER_TYPE = 'user';
const TARGET_URL = 'postgresql://postgres.abcd:pw@aws-0-ap.pooler.supabase.com:6543/postgres';
const BUBBLE_DAY = new Date('2021-03-04T05:06:07.000Z');
const TOTAL = 750;
const APPLY = ['--apply', '--target-ref=abcd'];
const NAME_SENTINEL = 'SENTINEL_OPENING_NAME';

const appUrl = inject('testDatabaseUrl');
if (!appUrl) throw new Error('testDatabaseUrl was not provided; run through pnpm test:integration');

const landingName = `bubble_balances_${randomUUID().replaceAll('-', '')}`;
const landingUrl = (() => {
  const target = new URL(appUrl);
  target.pathname = `/${landingName}`;
  return target.toString();
})();
const appAdmin = postgres(appUrl, { max: 1, onnotice: () => undefined });
const landingAdmin = postgres(landingUrl, { max: 1, onnotice: () => undefined });
let seeding: LandingStore;

function userRecord(id: string, company: string, email: string): LandedRecord {
  return {
    bubbleId: id,
    createdDate: BUBBLE_DAY,
    modifiedDate: null,
    payload: { authentication: { email: { email } }, Company: company, 'Name: First': 'Ada' },
  };
}

function companyRecord(id: string, customerId: string | null): LandedRecord {
  return {
    bubbleId: id,
    createdDate: BUBBLE_DAY,
    modifiedDate: null,
    payload: { Name: NAME_SENTINEL, [STRIPE_CUSTOMER_ID_CAPTION]: customerId ?? undefined },
  };
}

const USERS: LandedRecord[] = [
  userRecord('u1', 'c1', 'u1@northwind.test'),
  userRecord('u6', 'c6', 'u6@acme.test'),
  userRecord('u2', 'c2', 'tester@revido.io'),
  userRecord('u4', 'c4', 'u4@solo.test'),
];

const COMPANIES: LandedRecord[] = [
  companyRecord('c1', ' cus_1 '),
  companyRecord('c6', 'cus_6'),
  companyRecord('c2', 'cus_2'),
  companyRecord('c3', 'cus_3'),
  companyRecord('c4', 'cus_4'),
];

async function land(): Promise<void> {
  await seeding.beginRun({
    runId: RUN,
    startedAt: new Date(),
    snapshotHash: 'hash',
    typeKeys: [USER_TYPE, CLIENT_COMPANY_TYPE],
  });
  await seeding.upsertRecords(RUN, USER_TYPE, USERS);
  await seeding.upsertRecords(RUN, CLIENT_COMPANY_TYPE, COMPANIES);
  for (const typeKey of [USER_TYPE, CLIENT_COMPANY_TYPE]) {
    await seeding.setTypeEntry(RUN, typeKey, { status: 'complete' });
  }
}

async function landCompanyInTarget(bubbleId: string): Promise<string> {
  await bubbleMigrationAccountsRepository.ensureIdMap();
  const result = await bubbleMigrationAccountsRepository.upsertCompanyWithMembers({
    entity: 'company',
    bubbleId,
    name: `Landed ${bubbleId}`,
    isPersonal: false,
    createdAt: BUBBLE_DAY,
    members: [],
    claimDomain: null,
  });
  return result.companyId;
}

type Balances = Record<string, number>;

const DEFAULT_BALANCES: Balances = {
  cus_1: -500,
  cus_6: -250,
  cus_2: -100,
  cus_3: -50,
  cus_4: -75,
  cus_x: -10,
};

interface Run {
  code: number;
  out: string;
  err: string;
}

async function load(args: string[], balances: Balances = DEFAULT_BALANCES): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const env: Partial<Record<EnvName, string>> = {
    MIGRATION_LANDING_DATABASE_URL: landingUrl,
    DATABASE_URL: TARGET_URL,
    STRIPE_MIGRATION_READ_KEY: 'rk_test_fake',
  };
  const fetchImpl = (async (input: string | URL | Request) => {
    const { pathname } = new URL(String(input));
    const data =
      pathname === '/v1/customers'
        ? Object.entries(balances).map(([id, balance]) => ({
            id,
            balance,
            currency: 'aud',
            invoice_credit_balance: { aud: -balance },
          }))
        : [];
    return new Response(JSON.stringify({ data, has_more: false }), { status: 200 });
  }) as typeof fetch;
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
    fetchImpl,
    sleep: async () => undefined,
    now: () => new Date('2030-01-01T00:00:00.000Z'),
    newRunId: () => RUN,
    snapshotHash: async () => 'hash',
    writeReportFiles: fail,
    readExcludedEmails: async () => '',
    openAccountTarget: fail,
    createWorkosUsers: fail,
    openBalanceTarget: async () => ({
      target: createBalanceTarget({
        db,
        bubbleMigrationAccountsRepository,
        creditWalletsRepository,
        applyLedgerEntry,
        deriveIdempotencyKey,
        LedgerIdempotencyConflictError,
      }),
      close: async () => undefined,
    }),
  };
  const code = await runCommand(['load-opening-balances', `--run=${RUN}`, ...args], deps);
  return { code, out: out.join(''), err: err.join('') };
}

async function rows<T extends Record<string, unknown>>(
  query: ReturnType<typeof sql>
): Promise<T[]> {
  return [...(await db.execute(query))] as unknown as T[];
}

async function count(query: ReturnType<typeof sql>): Promise<number> {
  const [row] = await rows<{ n: number | string }>(query);
  return Number(row?.n);
}

const OPENING_ENTRIES = sql`SELECT count(*) AS n FROM credit_ledger WHERE idempotency_key LIKE 'adjustment:bubble-opening:%'`;

type Wallet = {
  id: string;
  balance_minor: string;
  expires_at: string | null;
  stripe_customer_id: string | null;
};

async function walletOf(companyId: string): Promise<Wallet> {
  const [wallet] = await rows<Wallet>(
    sql`SELECT id, balance_minor, expires_at, stripe_customer_id FROM credit_wallets WHERE company_id = ${companyId}`
  );
  if (wallet === undefined) throw new Error('expected a wallet');
  return wallet;
}

let companyIds: Record<string, string>;

beforeAll(async () => {
  await appAdmin.unsafe(`CREATE DATABASE "${landingName}"`);
  seeding = openLandingStore(landingUrl);
});

beforeEach(async () => {
  await landingAdmin`DROP SCHEMA IF EXISTS bubble_raw CASCADE`;
  await seeding.bootstrap();
  await land();
  companyIds = { c1: await landCompanyInTarget('c1'), c6: await landCompanyInTarget('c6') };
});

afterAll(async () => {
  await seeding.close();
  await landingAdmin.end({ timeout: 5 });
  await appAdmin.unsafe(`DROP DATABASE IF EXISTS "${landingName}" WITH (FORCE)`);
  await appAdmin.end({ timeout: 5 });
});

describe('load-opening-balances against a real database', () => {
  it('a dry run prints the target and the plan, and writes nothing', async () => {
    const run = await load([]);

    expect(run.code, run.err).toBe(0);
    expect(run.out).toContain('load-opening-balances (dry run), Stripe test, target abcd');
    expect(run.out).toContain(`total ${TOTAL} minor (7.50)`);
    expect(run.out).toContain('left behind, no company: 1 customers');
    expect(run.out).toContain('left behind, company excluded: 1 customers');
    expect(run.out).toContain('left behind, company has no member: 1 customers');
    expect(run.out).toContain('left behind, company not loaded: 1 customers');
    expect(await count(sql`SELECT count(*) AS n FROM credit_wallets`)).toBe(0);
    expect(await count(OPENING_ENTRIES)).toBe(0);
    expect(run.out).not.toContain(NAME_SENTINEL);
    expect(run.out).not.toContain('cus_');
  });

  it('a dry run on a target with no id_map creates none and leaves every company not loaded', async () => {
    await db.execute(sql`DROP SCHEMA bubble_migration CASCADE`);

    const run = await load([]);

    expect(run.code, run.err).toBe(0);
    expect(run.out).toContain('loaded: 0 customers');
    expect(run.out).toContain('left behind, company not loaded: 3 customers');
    const [{ id_map: idMap }] = (await rows<{ id_map: string | null }>(
      sql`SELECT to_regclass('bubble_migration.id_map') AS id_map`
    )) as [{ id_map: string | null }];
    expect(idMap).toBeNull();
  });

  it('apply posts one adjustment entry per wallet that equals the dry run total', async () => {
    const dry = await load([]);
    const run = await load([...APPLY, `--confirm-total=${TOTAL}`]);

    expect(dry.out).toContain(`total ${TOTAL} minor`);
    expect(run.code, run.err).toBe(0);
    expect(run.out).toContain('applied: created 2, deduped 0, conflict 0');
    expect(await count(OPENING_ENTRIES)).toBe(2);

    const expected: Record<string, number> = { c1: 500, c6: 250 };
    let sum = 0;
    for (const [bubbleId, amount] of Object.entries(expected)) {
      const wallet = await walletOf(companyIds[bubbleId] ?? '');
      const [entry] = await rows<{
        entry_type: string;
        reason: string;
        member_id: string | null;
        amount_minor: number;
        idempotency_key: string;
      }>(
        sql`SELECT entry_type, reason, member_id, amount_minor, idempotency_key FROM credit_ledger WHERE wallet_id = ${wallet.id}`
      );
      expect(entry).toEqual({
        entry_type: 'adjustment',
        reason: 'adjustment',
        member_id: null,
        amount_minor: amount,
        idempotency_key: `adjustment:bubble-opening:${bubbleId}`,
      });
      expect(Number(wallet.balance_minor)).toBe(amount);
      expect(Number(wallet.balance_minor)).toBe(
        await creditLedgerRepository.sumAmountByWallet(wallet.id)
      );
      expect(wallet.stripe_customer_id).toBeNull();
      const [window] = await rows<{ months: boolean }>(
        sql`SELECT (${wallet.expires_at}::timestamptz BETWEEN now() + interval '12 months' - interval '1 minute' AND now() + interval '12 months' + interval '1 minute') AS months`
      );
      expect(window?.months).toBe(true);
      sum += Number(wallet.balance_minor);
    }
    expect(sum).toBe(TOTAL);
  });

  it('a second apply is deduped and changes no balance', async () => {
    await load([...APPLY, `--confirm-total=${TOTAL}`]);
    const before = await walletOf(companyIds.c1 ?? '');

    const run = await load([...APPLY, `--confirm-total=${TOTAL}`]);

    expect(run.code, run.err).toBe(0);
    expect(run.out).toContain('applied: created 0, deduped 2, conflict 0');
    expect(await count(OPENING_ENTRIES)).toBe(2);
    expect(await walletOf(companyIds.c1 ?? '')).toEqual(before);
  });

  it('a changed Stripe balance is a conflict for that wallet only, and exits 1', async () => {
    await load([...APPLY, `--confirm-total=${TOTAL}`]);

    const run = await load([...APPLY, `--confirm-total=${TOTAL + 50}`], {
      ...DEFAULT_BALANCES,
      cus_6: -300,
    });

    expect(run.code).toBe(1);
    expect(run.out).toContain('applied: created 0, deduped 1, conflict 1');
    expect(Number((await walletOf(companyIds.c6 ?? '')).balance_minor)).toBe(250);
    expect(Number((await walletOf(companyIds.c1 ?? '')).balance_minor)).toBe(500);
  });

  it('a confirm-total that does not match writes nothing', async () => {
    const run = await load([...APPLY, `--confirm-total=${TOTAL - 1}`]);

    expect(run.code).toBe(1);
    expect(run.err).toContain(String(TOTAL));
    expect(await count(sql`SELECT count(*) AS n FROM credit_wallets`)).toBe(0);
    expect(await count(OPENING_ENTRIES)).toBe(0);
  });
});
