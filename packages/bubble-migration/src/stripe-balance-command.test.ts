import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCommand, type CommandDeps } from './commands';
import { writeReportFilesUnder } from './stripe-balance-command';
import { CLIENT_COMPANY_TYPE, STRIPE_CUSTOMER_ID_CAPTION } from './stripe-balance';
import { createMemoryStore, type MemoryStore } from './test/fixtures/memory-store';

const RUN = '33333333-3333-4333-8333-333333333333';
const APP_URL = 'postgresql://u:p@app-host:5432/app';
const LANDING_URL = 'postgresql://u:p@landing-host:5432/landing';
const SENTINELS = [
  'SENTINEL_NAME',
  'SENTINEL@x.test',
  'SENTINEL_DESC',
  'SENTINEL_ADDR',
  'SENTINEL_META',
];

interface Written {
  dirName: string;
  files: { name: string; content: string }[];
}

interface Harness {
  deps: CommandDeps;
  out: string[];
  err: string[];
  written: Written[];
  requests: { url: URL; method: string | undefined }[];
  opened: ReturnType<typeof vi.fn>;
}

function stripePage(data: Record<string, unknown>[]): Response {
  return new Response(JSON.stringify({ data, has_more: false }), { status: 200 });
}

function harness(
  env: Record<string, string | undefined>,
  over: { store?: MemoryStore; sleep?: CommandDeps['sleep'] } = {}
): Harness {
  const out: string[] = [];
  const err: string[] = [];
  const written: Written[] = [];
  const requests: Harness['requests'] = [];
  const opened = vi.fn();
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ url, method: init?.method });
    if (init?.method !== 'GET') throw new Error('non-GET request');
    if (url.pathname === '/v1/customers') {
      return stripePage([
        {
          id: 'cus_1',
          balance: -500,
          currency: 'aud',
          name: SENTINELS[0],
          email: SENTINELS[1],
          description: SENTINELS[2],
          address: { line1: SENTINELS[3] },
          metadata: { k: SENTINELS[4] },
          invoice_credit_balance: { aud: 500, usd: 700 },
        },
        { id: 'cus_2', balance: 0, currency: 'aud', name: SENTINELS[0] },
        { id: 'cus_3', balance: 250, currency: 'aud' },
      ]);
    }
    return stripePage([
      {
        id: 'in_1',
        customer: 'cus_3',
        status: 'open',
        currency: 'aud',
        amount_due: 250,
        amount_remaining: 250,
      },
    ]);
  }) as typeof fetch;
  const deps: CommandDeps = {
    fetchMeta: async () => {
      throw new Error('fetchMeta must not be called');
    },
    readSnapshot: async () => {
      throw new Error('readSnapshot must not be called');
    },
    writeSnapshot: async () => undefined,
    readLive: async () => {
      throw new Error('readLive must not be called');
    },
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    env: (name) => env[name],
    openLandingStore: () => {
      opened();
      if (over.store === undefined) throw new Error('openLandingStore must not be called');
      return over.store;
    },
    fetchImpl,
    sleep: over.sleep ?? (async () => undefined),
    now: () => new Date('2030-01-01T00:00:00.000Z'),
    newRunId: () => RUN,
    snapshotHash: async () => 'hash',
    writeReportFiles: async (dirName, files) => {
      written.push({ dirName, files: [...files] });
      return `/abs/out/${dirName}`;
    },
    readExcludedEmails: async () => {
      throw new Error('readExcludedEmails must not be called');
    },
    openAccountTarget: async () => {
      throw new Error('openAccountTarget must not be called');
    },
    createWorkosUsers: async () => {
      throw new Error('createWorkosUsers must not be called');
    },
    openBalanceTarget: async () => {
      throw new Error('openBalanceTarget must not be called');
    },
  };
  return { deps, out, err, written, requests, opened };
}

async function seededStore(status: 'complete' | 'failed' = 'complete'): Promise<MemoryStore> {
  const store = createMemoryStore();
  await store.beginRun({
    runId: RUN,
    startedAt: new Date('2030-01-01T00:00:00.000Z'),
    snapshotHash: 'hash',
    typeKeys: [CLIENT_COMPANY_TYPE],
  });
  await store.setTypeEntry(RUN, CLIENT_COMPANY_TYPE, { status });
  const created = new Date('2030-01-01T00:00:00.000Z');
  await store.upsertRecords(RUN, CLIENT_COMPANY_TYPE, [
    {
      bubbleId: 'b1',
      createdDate: created,
      modifiedDate: null,
      payload: { [STRIPE_CUSTOMER_ID_CAPTION]: 'cus_1' },
    },
    {
      bubbleId: 'b2',
      createdDate: created,
      modifiedDate: null,
      payload: { [STRIPE_CUSTOMER_ID_CAPTION]: 'cus_missing' },
    },
    { bubbleId: 'b3', createdDate: created, modifiedDate: null, payload: {} },
  ]);
  return store;
}

const KEY_ENV = { STRIPE_MIGRATION_READ_KEY: 'rk_live_abc' };
const JOIN_ENV = {
  ...KEY_ENV,
  MIGRATION_LANDING_DATABASE_URL: LANDING_URL,
  DATABASE_URL: APP_URL,
};

describe('stripe-balance-report', () => {
  it('reads only allowlisted GETs and writes the base files', async () => {
    const h = harness(KEY_ENV);
    expect(await runCommand(['stripe-balance-report'], h.deps)).toBe(0);
    expect(h.requests.length).toBeGreaterThan(0);
    for (const request of h.requests) {
      expect(request.method).toBe('GET');
      expect(request.url.host).toBe('api.stripe.com');
      expect(['/v1/customers', '/v1/invoices']).toContain(request.url.pathname);
    }
    expect(h.requests[0]?.url.searchParams.get('expand[]')).toBe('data.invoice_credit_balance');
    expect(h.requests[1]?.url.searchParams.get('status')).toBe('open');
    expect(h.written[0]?.dirName).toBe('stripe-balance-2030-01-01T00-00-00.000Z');
    expect(h.written[0]?.files.map((f) => f.name)).toEqual([
      'customer-balances.csv',
      'open-invoices.csv',
      'balance-mismatches.csv',
      'summary.txt',
    ]);
    const text = h.out.join('');
    expect(text).toMatch(/^Stripe balance report \(live\)\n/);
    expect(text).toContain('balance mismatches: 0');
    expect(text).toContain('output: /abs/out/stripe-balance-2030-01-01T00-00-00.000Z');
    expect(text).not.toContain('customer_id,');
  });

  it('keeps customer names, emails and addresses out of out, err and every file', async () => {
    const h = harness(KEY_ENV);
    await runCommand(['stripe-balance-report'], h.deps);
    const all = [
      ...h.out,
      ...h.err,
      ...h.written.flatMap((w) => w.files.map((f) => f.content)),
    ].join('\n');
    for (const sentinel of SENTINELS) expect(all).not.toContain(sentinel);
  });

  it('joins landed companies, writes five files and closes the store', async () => {
    const store = await seededStore();
    const close = vi.spyOn(store, 'close');
    const bootstrap = vi.spyOn(store, 'bootstrap');
    const h = harness(JOIN_ENV, { store });
    expect(await runCommand(['stripe-balance-report', `--join-landing=${RUN}`], h.deps)).toBe(0);
    expect(h.written[0]?.files).toHaveLength(7);
    expect(h.out.join('')).toContain(
      `join landing run ${RUN}: 1 customers (1 rows) with a balance but no company, 1 companies without customer id, 1 not in Stripe, 0 duplicate_customer_refs`
    );
    const missing = h.written[0]?.files.find((f) => f.name === 'companies-without-customer.csv');
    expect(missing?.content).toBe(
      'bubble_id,stripe_customer_id,reason\nb2,cus_missing,not_in_stripe\nb3,,no_customer_id\n'
    );
    expect(close).toHaveBeenCalledTimes(1);
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it.each([
    ['a failed extract', () => seededStore('failed')],
    ['an unknown run', async () => createMemoryStore()],
  ])('refuses the join for %s before any Stripe request', async (_name, make) => {
    const store = await make();
    const close = vi.spyOn(store, 'close');
    const h = harness(JOIN_ENV, { store });
    expect(await runCommand(['stripe-balance-report', `--join-landing=${RUN}`], h.deps)).toBe(1);
    expect(h.err.join('')).toContain('has no complete');
    expect(h.requests).toHaveLength(0);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('refuses a landing URL equal to the application database before opening a store', async () => {
    const h = harness({ ...JOIN_ENV, MIGRATION_LANDING_DATABASE_URL: APP_URL });
    expect(await runCommand(['stripe-balance-report', `--join-landing=${RUN}`], h.deps)).toBe(1);
    expect(h.opened).not.toHaveBeenCalled();
    expect(h.requests).toHaveLength(0);
  });

  it('prints usage and exits 2 for a malformed run id, with no request', async () => {
    const h = harness(KEY_ENV);
    expect(await runCommand(['stripe-balance-report', '--join-landing=nope'], h.deps)).toBe(2);
    expect(h.err.join('')).toContain('Usage');
    expect(h.requests).toHaveLength(0);
  });

  it.each([
    [['--join-landing']],
    [['--join-landing', RUN]],
    [['--bogus']],
    [[`--join-landing=${RUN}`, '--bogus']],
  ])('refuses %j with usage and no request', async (args) => {
    const h = harness(JOIN_ENV);
    expect(await runCommand(['stripe-balance-report', ...args], h.deps)).toBe(2);
    expect(h.err.join('')).toContain('Usage');
    expect(h.requests).toHaveLength(0);
  });

  it('requires a key and refuses a secret key without echoing it', async () => {
    const missing = harness({});
    expect(await runCommand(['stripe-balance-report'], missing.deps)).toBe(1);
    expect(missing.err.join('')).toContain('is required');
    const publishable = harness({ STRIPE_MIGRATION_READ_KEY: 'pk_live_PUBLISHABLE' });
    expect(await runCommand(['stripe-balance-report'], publishable.deps)).toBe(1);
    expect(publishable.err.join('')).toContain('restricted key');
    expect(publishable.err.join('')).not.toContain('PUBLISHABLE');
    expect(publishable.requests).toHaveLength(0);
    const secret = harness({ STRIPE_MIGRATION_READ_KEY: 'sk_live_SECRET' });
    expect(await runCommand(['stripe-balance-report'], secret.deps)).toBe(1);
    expect(secret.err.join('')).toContain('restricted key');
    expect(secret.err.join('')).not.toContain('SECRET');
    expect(secret.requests).toHaveLength(0);
  });

  it('reports test mode for an rk_test_ key', async () => {
    const h = harness({ STRIPE_MIGRATION_READ_KEY: 'rk_test_abc' });
    expect(await runCommand(['stripe-balance-report'], h.deps)).toBe(0);
    expect(h.out.join('')).toMatch(/^Stripe balance report \(test\)\n/);
  });

  it('prints a Stripe failure without the key or a body', async () => {
    const h = harness(KEY_ENV);
    h.deps.fetchImpl = (async () =>
      new Response('SENTINEL_BODY', { status: 401 })) as unknown as typeof fetch;
    expect(await runCommand(['stripe-balance-report'], h.deps)).toBe(1);
    const all = h.err.join('');
    expect(all).toContain('HTTP 401');
    expect(all).not.toContain('SENTINEL_BODY');
    expect(all).not.toContain('rk_live_abc');
    expect(h.written).toHaveLength(0);
  });
});

describe('writeReportFilesUnder', () => {
  it('writes owner-only files into a new directory and refuses to overwrite', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'bal672-'));
    try {
      const base = path.join(tmp, 'out');
      const files = [{ name: 'a.csv', content: 'x\n' }];
      const dir = await writeReportFilesUnder(base, 'run-1', files);
      expect(dir).toBe(path.join(base, 'run-1'));
      expect(await readFile(path.join(dir, 'a.csv'), 'utf8')).toBe('x\n');
      expect((await stat(path.join(dir, 'a.csv'))).mode & 0o777).toBe(0o600);
      expect((await stat(dir)).mode & 0o777).toBe(0o700);
      await expect(writeReportFilesUnder(base, 'run-1', files)).rejects.toThrow();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
