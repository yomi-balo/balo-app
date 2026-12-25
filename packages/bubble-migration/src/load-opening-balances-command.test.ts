import { describe, expect, it, vi } from 'vitest';
import type { BalanceTarget, OpeningOutcome } from './balances/opening-balance-target';
import { runCommand, type CommandDeps, type EnvName } from './commands';
import type { LandedRecord } from './contract';
import { BALO_DEV_PROJECT_REF } from './landing-guard';
import { CLIENT_COMPANY_TYPE, STRIPE_CUSTOMER_ID_CAPTION } from './stripe-balance';
import { createMemoryStore, type MemoryStore } from './test/fixtures/memory-store';

const RUN = '66666666-6666-4666-8666-666666666666';
const LANDING_URL = 'postgresql://u:p@landing-host:5432/landing';
const TARGET_URL = 'postgresql://postgres.abcd:pw@aws-0-ap.pooler.supabase.com:6543/postgres';
const NAME_SENTINEL = 'SENTINEL_COMPANY_NAME';
const EMAIL_SENTINEL = 'sentinel.person@pii-example.test';
const DAY = new Date('2022-01-01T00:00:00.000Z');

function user(id: string, company: string): LandedRecord {
  return {
    bubbleId: id,
    createdDate: DAY,
    modifiedDate: null,
    payload: { authentication: { email: { email: `${id}-${EMAIL_SENTINEL}` } }, Company: company },
  };
}

function company(id: string, customerId: string | null): LandedRecord {
  return {
    bubbleId: id,
    createdDate: DAY,
    modifiedDate: null,
    payload: { Name: NAME_SENTINEL, [STRIPE_CUSTOMER_ID_CAPTION]: customerId ?? undefined },
  };
}

interface Customer {
  id: string;
  balance: number;
  currency?: string | null;
  credit?: Record<string, number>;
}

interface Scenario {
  customers: Customer[];
  invoices?: { customer: string; currency?: string }[];
  /** bubble company id, customer id caption; each company gets one real member. */
  companies: [string, string | null][];
  landed?: string[];
}

const STANDARD: Scenario = {
  customers: [
    { id: 'cus_1', balance: -500 },
    { id: 'cus_2', balance: -250 },
  ],
  companies: [
    ['c1', 'cus_1'],
    ['c2', 'cus_2'],
  ],
};

async function seed(scenario: Scenario): Promise<MemoryStore> {
  const store = createMemoryStore();
  await store.beginRun({
    runId: RUN,
    startedAt: new Date(),
    snapshotHash: 'hash',
    typeKeys: ['user', CLIENT_COMPANY_TYPE],
  });
  await store.upsertRecords(
    RUN,
    'user',
    scenario.companies.map(([id]) => user(`u-${id}`, id))
  );
  await store.upsertRecords(
    RUN,
    CLIENT_COMPANY_TYPE,
    scenario.companies.map(([id, customerId]) => company(id, customerId))
  );
  for (const typeKey of ['user', CLIENT_COMPANY_TYPE]) {
    await store.setTypeEntry(RUN, typeKey, { status: 'complete', landed: 1 });
  }
  return store;
}

interface Options {
  env?: Partial<Record<EnvName, string>>;
  outcomes?: OpeningOutcome[];
}

function stripeData(scenario: Scenario, pathname: string): Record<string, unknown>[] {
  if (pathname === '/v1/customers') {
    return scenario.customers.map((c) => {
      const currency = c.currency === undefined ? 'aud' : c.currency;
      return {
        id: c.id,
        balance: c.balance,
        currency,
        invoice_credit_balance: c.credit ?? (currency === null ? {} : { [currency]: -c.balance }),
      };
    });
  }
  return (scenario.invoices ?? []).map((i) => ({
    id: 'in_1',
    customer: i.customer,
    status: 'open',
    currency: i.currency ?? 'aud',
    amount_due: 300,
    amount_remaining: 300,
  }));
}

async function setup(scenario: Scenario, options: Options = {}) {
  const store = await seed(scenario);
  const out: string[] = [];
  const err: string[] = [];
  const requests: { url: URL; method: string | undefined }[] = [];
  const landed = scenario.landed ?? scenario.companies.map(([id]) => id);
  const outcomes = [...(options.outcomes ?? [])];
  const target: BalanceTarget = {
    readCompanyIdMap: vi.fn(
      async (ids: readonly string[]) =>
        new Map(ids.filter((id) => landed.includes(id)).map((id) => [id, `balo-${id}`]))
    ),
    postOpeningBalance: vi.fn(async () => outcomes.shift() ?? ('created' as const)),
  };
  const close = vi.fn(async () => undefined);
  const openBalanceTarget = vi.fn(async () => ({ target, close }));
  const openLandingStore = vi.fn(() => store);
  const env: Partial<Record<EnvName, string>> = {
    MIGRATION_LANDING_DATABASE_URL: LANDING_URL,
    DATABASE_URL: TARGET_URL,
    STRIPE_MIGRATION_READ_KEY: 'rk_live_key',
    ...options.env,
  };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ url, method: init?.method });
    const data = stripeData(scenario, url.pathname);
    return new Response(JSON.stringify({ data, has_more: false }), { status: 200 });
  }) as typeof fetch;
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
    openLandingStore,
    fetchImpl,
    sleep: async () => undefined,
    now: () => new Date('2030-01-01T00:00:00.000Z'),
    newRunId: () => RUN,
    snapshotHash: async () => 'hash',
    writeReportFiles: fail('writeReportFiles'),
    readExcludedEmails: async () => '',
    openAccountTarget: fail('openAccountTarget'),
    createWorkosUsers: fail('createWorkosUsers'),
    openBalanceTarget,
  };
  return { deps, out, err, requests, target, close, openBalanceTarget, openLandingStore };
}

type Harness = Awaited<ReturnType<typeof setup>>;

const APPLY = ['--apply', '--target-ref=abcd'];

function run(args: string[], h: Harness): Promise<number> {
  return runCommand(['load-opening-balances', `--run=${RUN}`, ...args], h.deps);
}

function expectUntouched(h: Harness): void {
  expect(h.openLandingStore).not.toHaveBeenCalled();
  expect(h.requests).toEqual([]);
  expect(h.openBalanceTarget).not.toHaveBeenCalled();
  expect(h.target.postOpeningBalance).not.toHaveBeenCalled();
}

function expectNothingIdentifying(h: Harness): void {
  const text = [...h.out, ...h.err].join('\n');
  expect(text).not.toContain('cus_');
  expect(text).not.toContain(NAME_SENTINEL);
  expect(text).not.toContain(EMAIL_SENTINEL);
  expect(text).not.toMatch(/\bc[0-9]\b/);
}

const BALO_DEV_URL = `postgresql://postgres.${BALO_DEV_PROJECT_REF}:pw@aws-0-ap.pooler.supabase.com:6543/postgres`;

describe('load-opening-balances arguments', () => {
  it.each([
    [[]],
    [['--run=nope']],
    [[`--run=${RUN}`, `--run=${RUN}`]],
    [[`--run=${RUN}`, 'extra']],
    [[`--run=${RUN}`, '--bogus']],
    [[`--run=${RUN}`, '--apply']],
    [[`--run=${RUN}`, '--target-ref=abcd']],
    [[`--run=${RUN}`, '--confirm-total=750']],
    [[`--run=${RUN}`, '--apply', '--target-ref=abcd']],
    [[`--run=${RUN}`, '--apply', '--confirm-total=750']],
    [[`--run=${RUN}`, '--apply', '--target-ref=', '--confirm-total=750']],
    [[`--run=${RUN}`, '--apply', '--target-ref=abcd', '--confirm-total=']],
    [[`--run=${RUN}`, '--apply', '--target-ref=abcd', '--confirm-total=-5']],
    [[`--run=${RUN}`, '--apply', '--target-ref=abcd', '--confirm-total=1.5']],
    [[`--run=${RUN}`, '--apply', '--target-ref=abcd', '--confirm-total=99999999999999999999']],
    [[`--run=${RUN}`, '--apply', '--apply', '--target-ref=abcd', '--confirm-total=1']],
    [[`--run=${RUN}`, '--apply', '--target-ref=a', '--target-ref=b', '--confirm-total=1']],
    [[`--run=${RUN}`, '--apply', '--target-ref=a', '--confirm-total=1', '--confirm-total=1']],
  ])('exits 2 with usage for %j', async (args) => {
    const h = await setup(STANDARD);
    expect(await runCommand(['load-opening-balances', ...args], h.deps)).toBe(2);
    expect(h.err.join('')).toContain('Usage:');
    expectUntouched(h);
  });
});

describe('load-opening-balances dry run', () => {
  it('prints the target ref, counts and totals, and writes nothing', async () => {
    const h = await setup(STANDARD);
    expect(await run([], h)).toBe(0);
    const text = h.out.join('');
    expect(text).toContain('load-opening-balances (dry run), Stripe live, target abcd');
    expect(text).toContain('customers with a balance: 2');
    expect(text).toContain(
      'loaded: 2 customers, 2 companies, aud 750 minor (7.50); total 750 minor (7.50)'
    );
    expect(h.target.postOpeningBalance).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalledTimes(1);
    expectNothingIdentifying(h);
  });

  it('fails without DATABASE_URL, before anything is read', async () => {
    const h = await setup(STANDARD, { env: { DATABASE_URL: undefined } });
    expect(await run([], h)).toBe(1);
    expect(h.err.join('')).toContain('DATABASE_URL is required');
    expect(h.requests).toEqual([]);
    expect(h.openBalanceTarget).not.toHaveBeenCalled();
  });

  it('reports a company that is not loaded as left behind', async () => {
    const h = await setup({ ...STANDARD, landed: ['c1'] });
    expect(await run([], h)).toBe(0);
    const text = h.out.join('');
    expect(text).toContain(
      'left behind, company not loaded: 1 customers, 1 companies, aud 250 minor (2.50)'
    );
    expect(text).toContain('total 500 minor (5.00)');
  });

  it('prints a shared customer by its company count and amount', async () => {
    const h = await setup({
      customers: [{ id: 'cus_1', balance: -900 }],
      companies: [
        ['c1', 'cus_1'],
        ['c2', 'cus_1'],
      ],
    });
    expect(await run([], h)).toBe(0);
    expect(h.out.join('')).toContain('shared customer 1: 2 companies, 900 minor (9.00)');
    expectNothingIdentifying(h);
  });

  it('reads Stripe with GET only, from the two allowed paths', async () => {
    const h = await setup(STANDARD);
    await run([], h);
    expect(h.requests.length).toBeGreaterThan(0);
    for (const request of h.requests) {
      expect(request.method).toBe('GET');
      expect(['/v1/customers', '/v1/invoices']).toContain(request.url.pathname);
    }
  });

  it('reports balance mismatches by count', async () => {
    const h = await setup({
      customers: [{ id: 'cus_1', balance: -500, credit: { aud: 300 } }],
      companies: [['c1', 'cus_1']],
    });
    expect(await run([], h)).toBe(0);
    expect(h.out.join('')).toContain('balance mismatches: 1');
  });
});

describe('load-opening-balances apply guards', () => {
  it.each([
    ['a ref that does not match', ['--apply', '--target-ref=zzzz'], {}],
    [
      'the balo-dev project',
      ['--apply', `--target-ref=${BALO_DEV_PROJECT_REF}`],
      { DATABASE_URL: BALO_DEV_URL },
    ],
    [
      'a localhost DATABASE_URL',
      ['--apply', '--target-ref=abcd'],
      { DATABASE_URL: 'postgresql://u:p@localhost:5432/app' },
    ],
    [
      'a non-Supabase host',
      ['--apply', '--target-ref=abcd'],
      { DATABASE_URL: 'postgresql://postgres.abcd:p@db.example.com:5432/app' },
    ],
  ])('refuses %s before anything is read or opened', async (_name, args, env) => {
    const h = await setup(STANDARD, { env });
    expect(await run([...args, '--confirm-total=750'], h)).toBe(1);
    expect(h.err.join('')).not.toBe('');
    expectUntouched(h);
  });

  it('refuses a confirm-total that is off by one, naming both totals, and posts nothing', async () => {
    const h = await setup(STANDARD);
    expect(await run([...APPLY, '--confirm-total=751'], h)).toBe(1);
    expect(h.err.join('')).toContain('751');
    expect(h.err.join('')).toContain('750');
    expect(h.target.postOpeningBalance).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  const SINGLE: [string, string][] = [['c1', 'cus_1']];
  it.each([
    [
      'a matched customer that owes',
      { customers: [{ id: 'cus_1', balance: 400 }], companies: SINGLE },
      'owes 1',
    ],
    [
      'an open invoice, even for an unmatched customer',
      { ...STANDARD, invoices: [{ customer: 'cus_other' }] },
      'open_invoice 1',
    ],
    [
      'a non-AUD balance',
      { customers: [{ id: 'cus_1', balance: -500, currency: 'usd' }], companies: SINGLE },
      'non_aud 1',
    ],
    [
      'a credit that is not an AUD balance',
      {
        customers: [{ id: 'cus_1', balance: 0, currency: null, credit: { aud: 500 } }],
        companies: SINGLE,
      },
      'unreadable_balance 1',
    ],
    [
      'a shared customer',
      {
        customers: [{ id: 'cus_1', balance: -900 }],
        companies: [
          ['c1', 'cus_1'],
          ['c2', 'cus_1'],
        ] as [string, string][],
      },
      'shared_customer 1',
    ],
  ])(
    'refuses apply for %s, naming the reason, and posts nothing',
    async (_name, scenario, reason) => {
      const h = await setup(scenario);
      expect(await run([...APPLY, '--confirm-total=0'], h)).toBe(1);
      expect(h.err.join('')).toContain(reason);
      expect(h.target.postOpeningBalance).not.toHaveBeenCalled();
      expectNothingIdentifying(h);
    }
  );
});

describe('load-opening-balances apply', () => {
  it('posts each load once and reports the outcomes', async () => {
    const h = await setup(STANDARD, { outcomes: ['created', 'deduped'] });
    expect(await run([...APPLY, '--confirm-total=750'], h)).toBe(0);
    expect(h.target.postOpeningBalance).toHaveBeenCalledTimes(2);
    expect(h.target.postOpeningBalance).toHaveBeenCalledWith({
      bubbleCompanyId: 'c1',
      companyId: 'balo-c1',
      amountMinor: 500,
    });
    expect(h.out.join('')).toContain('applied: created 1, deduped 1, conflict 0');
    expect(h.out.join('')).toContain('load-opening-balances (apply)');
    expectNothingIdentifying(h);
  });

  it('exits 1 when a wallet conflicts, and still posts the others', async () => {
    const h = await setup(STANDARD, { outcomes: ['conflict', 'deduped'] });
    expect(await run([...APPLY, '--confirm-total=750'], h)).toBe(1);
    expect(h.target.postOpeningBalance).toHaveBeenCalledTimes(2);
    expect(h.out.join('')).toContain('applied: created 0, deduped 1, conflict 1');
  });

  it('is not blocked by a balance mismatch', async () => {
    const h = await setup({
      customers: [{ id: 'cus_1', balance: -500, credit: { aud: 300 } }],
      companies: [['c1', 'cus_1']],
    });
    expect(await run([...APPLY, '--confirm-total=500'], h)).toBe(0);
    expect(h.target.postOpeningBalance).toHaveBeenCalledTimes(1);
  });

  it('posts nothing and exits 0 for an empty plan confirmed at zero', async () => {
    const h = await setup({ customers: [], companies: [] });
    expect(await run([...APPLY, '--confirm-total=0'], h)).toBe(0);
    expect(h.target.postOpeningBalance).not.toHaveBeenCalled();
    expect(h.out.join('')).toContain('applied: created 0, deduped 0, conflict 0');
  });

  it('exits 1 on an unexpected error, closing the target', async () => {
    const h = await setup(STANDARD);
    vi.mocked(h.target.postOpeningBalance).mockRejectedValueOnce(new Error('db down'));
    expect(await run([...APPLY, '--confirm-total=750'], h)).toBe(1);
    expect(h.err.join('')).toContain('unexpected');
    expect(h.err.join('')).not.toContain('db down');
    expect(h.close).toHaveBeenCalledTimes(1);
  });
});
