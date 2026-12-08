import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { ExtractError, type LandingStore } from './contract';
import { createDataClient } from './data-client';
import { runExtraction } from './extract';
import type { InventoryType } from './inventory';
import type { BubbleMeta } from './meta';
import { openLandingStore } from './landing-store';
import { createFakeBubble, makeRows } from './test/fixtures/fake-bubble';

declare module 'vitest' {
  interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const STARTED = new Date('2030-01-01T00:00:00.000Z');
const EMPTY_SNAPSHOT: BubbleMeta = { get: [], types: {}, app_data: {} };
const EMOJI_KEY = '🏞️image with space';
const TYPES: readonly InventoryType[] = [
  { display: 'Alpha', key: 'alpha', redactedFields: [] },
  { display: 'Beta', key: 'beta', redactedFields: [] },
];

const appUrl = inject('testDatabaseUrl');
if (!appUrl) throw new Error('testDatabaseUrl was not provided; run through pnpm test:integration');

// The shared test database carries the product schema, so the landing store gets its own database.
const landingName = `bubble_landing_${randomUUID().replaceAll('-', '')}`;
const landingUrl = (() => {
  const target = new URL(appUrl);
  target.pathname = `/${landingName}`;
  return target.toString();
})();
const appAdmin = postgres(appUrl, { max: 1, onnotice: () => undefined });
const admin = postgres(landingUrl, { max: 1, onnotice: () => undefined });
let store: LandingStore;

async function dropSchema(): Promise<void> {
  await admin`DROP SCHEMA IF EXISTS bubble_raw CASCADE`;
}

function begin(runId = RUN_ID, typeKeys: readonly string[] = ['alpha', 'beta']) {
  return store.beginRun({ runId, startedAt: STARTED, snapshotHash: 'hash-1', typeKeys });
}

beforeAll(async () => {
  await appAdmin.unsafe(`CREATE DATABASE "${landingName}"`);
  store = openLandingStore(landingUrl);
});

beforeEach(async () => {
  await dropSchema();
  await store.bootstrap();
});

afterAll(async () => {
  await store.close();
  await admin.end({ timeout: 5 });
  await appAdmin.unsafe(`DROP DATABASE IF EXISTS "${landingName}" WITH (FORCE)`);
  await appAdmin.end({ timeout: 5 });
});

describe('assertNotAppDatabase', () => {
  it('passes on a database that has no application schema', async () => {
    await expect(store.assertNotAppDatabase()).resolves.toBeUndefined();
  });

  it('throws on the application database itself', async () => {
    const appStore = openLandingStore(appUrl);
    try {
      await expect(appStore.assertNotAppDatabase()).rejects.toBeInstanceOf(ExtractError);
    } finally {
      await appStore.close();
    }
  });

  it('throws once the database has a public.users table', async () => {
    await admin`CREATE TABLE public.users (id int)`;
    try {
      await expect(store.assertNotAppDatabase()).rejects.toBeInstanceOf(ExtractError);
    } finally {
      await admin`DROP TABLE public.users`;
    }
  });

  it('throws once the database has the drizzle migrations table', async () => {
    await admin`CREATE SCHEMA drizzle`;
    await admin`CREATE TABLE drizzle.__drizzle_migrations (id int)`;
    try {
      await expect(store.assertNotAppDatabase()).rejects.toBeInstanceOf(ExtractError);
    } finally {
      await admin`DROP SCHEMA drizzle CASCADE`;
    }
  });
});

describe('openLandingStore', () => {
  it('bootstraps idempotently', async () => {
    await expect(store.bootstrap()).resolves.toBeUndefined();
    await expect(store.bootstrap()).resolves.toBeUndefined();
  });

  it('inserts a run with every key pending and keeps the first startedAt on a second begin', async () => {
    const first = await begin();
    expect(first.typeCounts).toEqual({ alpha: { status: 'pending' }, beta: { status: 'pending' } });
    expect(first.status).toBe('running');
    const second = await store.beginRun({
      runId: RUN_ID,
      startedAt: new Date('2031-06-06T00:00:00.000Z'),
      snapshotHash: 'hash-2',
      typeKeys: ['other'],
    });
    expect(second.startedAt).toEqual(STARTED);
    expect(second.snapshotHash).toBe('hash-1');
    expect(second.typeCounts).toEqual(first.typeCounts);
  });

  it('round-trips an emoji/space-key payload verbatim', async () => {
    await begin(RUN_ID, [EMOJI_KEY]);
    const payload = {
      '🙂 key with space': { nested: ['é', "it's", '\\u0000 text'] },
      n: 1,
      nil: null,
    };
    await store.upsertRecords(RUN_ID, EMOJI_KEY, [
      {
        bubbleId: 'a',
        createdDate: new Date('2021-02-03T04:05:06.007Z'),
        modifiedDate: null,
        payload,
      },
    ]);
    const [row] = await admin<
      { payload: unknown; created_date: Date; modified_date: Date | null }[]
    >`
      SELECT payload, created_date, modified_date FROM bubble_raw.records
      WHERE run_id = ${RUN_ID} AND bubble_type = ${EMOJI_KEY}`;
    expect(row?.payload).toEqual(payload);
    expect(row?.created_date).toEqual(new Date('2021-02-03T04:05:06.007Z'));
    expect(row?.modified_date).toBeNull();
  });

  it('upserts the same keys twice without duplicating and updates the payload', async () => {
    await begin();
    const rows = [
      { bubbleId: 'a', createdDate: STARTED, modifiedDate: STARTED, payload: { v: 1 } },
      { bubbleId: 'b', createdDate: STARTED, modifiedDate: null, payload: { v: 1 } },
    ];
    await store.upsertRecords(RUN_ID, 'alpha', rows);
    await store.upsertRecords(
      RUN_ID,
      'alpha',
      rows.map((r) => ({ ...r, payload: { v: 2 } }))
    );
    expect(await store.countRecords(RUN_ID, 'alpha')).toBe(2);
    const stored = await admin<{ payload: { v: number } }[]>`
      SELECT payload FROM bubble_raw.records WHERE run_id = ${RUN_ID}`;
    expect(stored.map((r) => r.payload.v)).toEqual([2, 2]);
  });

  it('treats an empty upsert as a no-op and counts per type', async () => {
    await begin();
    await store.upsertRecords(RUN_ID, 'alpha', []);
    await store.upsertRecords(RUN_ID, 'beta', [
      { bubbleId: 'a', createdDate: STARTED, modifiedDate: null, payload: {} },
    ]);
    expect(await store.countRecords(RUN_ID, 'alpha')).toBe(0);
    expect(await store.countRecords(RUN_ID, 'beta')).toBe(1);
  });

  it('keeps both entries when two setTypeEntry calls run concurrently on different keys', async () => {
    await begin();
    await Promise.all([
      store.setTypeEntry(RUN_ID, 'alpha', { status: 'complete', apiTotal: 3, landed: 3 }),
      store.setTypeEntry(RUN_ID, 'beta', { status: 'not_exposed' }),
    ]);
    const run = await begin();
    expect(run.typeCounts).toEqual({
      alpha: { status: 'complete', apiTotal: 3, landed: 3 },
      beta: { status: 'not_exposed' },
    });
  });

  it('records the run status and finish time', async () => {
    await begin();
    await store.setRunStatus(RUN_ID, 'complete', STARTED);
    const [row] = await admin<{ status: string; finished_at: Date | null }[]>`
      SELECT status, finished_at FROM bubble_raw.runs WHERE id = ${RUN_ID}`;
    expect(row).toEqual({ status: 'complete', finished_at: STARTED });
  });

  it('deletes only the rows of the named run and type', async () => {
    const other = '22222222-2222-4222-8222-222222222222';
    await begin();
    await begin(other);
    const row = { bubbleId: 'a', createdDate: STARTED, modifiedDate: null, payload: {} };
    await store.upsertRecords(RUN_ID, 'alpha', [row]);
    await store.upsertRecords(RUN_ID, 'beta', [row]);
    await store.upsertRecords(other, 'alpha', [row]);
    await store.deleteRecords(RUN_ID, 'alpha');
    expect(await store.countRecords(RUN_ID, 'alpha')).toBe(0);
    expect(await store.countRecords(RUN_ID, 'beta')).toBe(1);
    expect(await store.countRecords(other, 'alpha')).toBe(1);
  });

  it('cascades record deletion with the run', async () => {
    await begin();
    await store.upsertRecords(RUN_ID, 'alpha', [
      { bubbleId: 'a', createdDate: STARTED, modifiedDate: null, payload: {} },
    ]);
    await admin`DELETE FROM bubble_raw.runs WHERE id = ${RUN_ID}`;
    expect(await store.countRecords(RUN_ID, 'alpha')).toBe(0);
  });
});

describe('runExtraction against the real store', () => {
  it('a second run with the same id fetches nothing for complete types', async () => {
    const fake = createFakeBubble({
      alpha: { rows: makeRows(250) },
      beta: { rows: makeRows(3) },
    });
    const client = createDataClient({
      token: 'tok',
      fetchImpl: fake.fetchImpl,
      sleep: async () => undefined,
    });
    const options = {
      runId: RUN_ID,
      snapshotHash: 'hash-1',
      store,
      client,
      now: () => STARTED,
      out: () => undefined,
      types: TYPES,
      snapshot: EMPTY_SNAPSHOT,
      notExposed: new Set<string>(),
    };
    expect(await runExtraction(options)).toBe('complete');
    expect(await store.countRecords(RUN_ID, 'alpha')).toBe(250);
    const requestsAfterFirst = fake.requests.length;
    expect(await runExtraction(options)).toBe('complete');
    expect(fake.requests.length).toBe(requestsAfterFirst);
    const run = await begin();
    expect(run.status).toBe('complete');
    expect(run.typeCounts.alpha).toEqual({ status: 'complete', apiTotal: 250, landed: 250 });
  });

  it('drops a stale row from an earlier failed attempt so the count equals the API total', async () => {
    const fake = createFakeBubble({
      alpha: { rows: makeRows(250) },
      beta: { rows: makeRows(3) },
    });
    const client = createDataClient({
      token: 'tok',
      fetchImpl: fake.fetchImpl,
      sleep: async () => undefined,
    });
    await begin();
    await store.upsertRecords(RUN_ID, 'beta', [
      { bubbleId: 'stale', createdDate: STARTED, modifiedDate: null, payload: {} },
    ]);
    const outcome = await runExtraction({
      runId: RUN_ID,
      snapshotHash: 'hash-1',
      store,
      client,
      now: () => STARTED,
      out: () => undefined,
      types: TYPES,
      snapshot: EMPTY_SNAPSHOT,
      notExposed: new Set<string>(),
    });
    expect(outcome).toBe('complete');
    expect(await store.countRecords(RUN_ID, 'beta')).toBe(3);
    const stale = await admin`SELECT 1 FROM bubble_raw.records WHERE bubble_id = 'stale'`;
    expect(stale).toHaveLength(0);
    const run = await begin();
    expect(run.typeCounts.beta).toEqual({ status: 'complete', apiTotal: 3, landed: 3 });
  });
});

describe('read methods', () => {
  const OTHER_RUN = '22222222-2222-4222-8222-222222222222';
  const CAPTION = '🤑 Stripe: Customer ID';

  function record(bubbleId: string, payload: Record<string, unknown>) {
    return { bubbleId, createdDate: STARTED, modifiedDate: null, payload };
  }

  it('returns the entry written by setTypeEntry, and undefined for an unknown key or run', async () => {
    await begin();
    await store.setTypeEntry(RUN_ID, 'alpha', { status: 'complete', apiTotal: 2, landed: 2 });
    expect(await store.getTypeEntry(RUN_ID, 'alpha')).toEqual({
      status: 'complete',
      apiTotal: 2,
      landed: 2,
    });
    expect(await store.getTypeEntry(RUN_ID, 'missing')).toBeUndefined();
    expect(await store.getTypeEntry(OTHER_RUN, 'alpha')).toBeUndefined();
  });

  it('reads one caption per row of the type and run, ordered by bubble id', async () => {
    await begin();
    await begin(OTHER_RUN);
    await store.upsertRecords(RUN_ID, 'alpha', [
      record('b', { [CAPTION]: 'cus_b', other: 'x' }),
      record('a', { [CAPTION]: 'cus_a' }),
      record('c', { other: 'x' }),
      record('d', { [CAPTION]: null }),
    ]);
    await store.upsertRecords(RUN_ID, 'beta', [record('z', { [CAPTION]: 'cus_beta' })]);
    await store.upsertRecords(OTHER_RUN, 'alpha', [record('y', { [CAPTION]: 'cus_other' })]);
    expect(await store.readCaptionValues(RUN_ID, 'alpha', CAPTION)).toEqual([
      { bubbleId: 'a', value: 'cus_a' },
      { bubbleId: 'b', value: 'cus_b' },
      { bubbleId: 'c', value: null },
      { bubbleId: 'd', value: null },
    ]);
  });

  it('reads content, raw locked and project id per row, ordered by bubble id', async () => {
    await begin();
    await begin(OTHER_RUN);
    const captions = { content: 'content', locked: 'Locked', project: 'Project' };
    await store.upsertRecords(RUN_ID, 'alpha', [
      record('c', { content: 'third', Locked: 'true', Project: 'p2' }),
      record('a', { content: 'first', Locked: true, Project: 'p1' }),
      record('b', { content: 'second', Locked: false }),
      record('d', { Project: 'p3' }),
    ]);
    await store.upsertRecords(OTHER_RUN, 'alpha', [record('z', { content: 'other' })]);
    expect(await store.readTermRows(RUN_ID, 'alpha', captions)).toEqual([
      { content: 'first', locked: true, projectId: 'p1' },
      { content: 'second', locked: false, projectId: null },
      { content: 'third', locked: 'true', projectId: 'p2' },
      { content: null, locked: null, projectId: 'p3' },
    ]);
  });

  it('reads whole records of the type and run, ordered by bubble id', async () => {
    await begin();
    await begin(OTHER_RUN);
    const modified = new Date('2030-02-02T00:00:00.000Z');
    await store.upsertRecords(RUN_ID, 'alpha', [
      { ...record('b', { nested: { n: 1 }, Name: 'B' }), modifiedDate: modified },
      record('a', { Name: 'A' }),
    ]);
    await store.upsertRecords(RUN_ID, 'beta', [record('z', { Name: 'other type' })]);
    await store.upsertRecords(OTHER_RUN, 'alpha', [record('y', { Name: 'other run' })]);
    expect(await store.readRecords(RUN_ID, 'alpha')).toEqual([
      { bubbleId: 'a', createdDate: STARTED, modifiedDate: null, payload: { Name: 'A' } },
      {
        bubbleId: 'b',
        createdDate: STARTED,
        modifiedDate: modified,
        payload: { nested: { n: 1 }, Name: 'B' },
      },
    ]);
    expect(await store.readRecords(RUN_ID, 'missing')).toEqual([]);
  });
});
