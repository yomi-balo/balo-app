import { describe, expect, it, vi } from 'vitest';
import { createDataClient } from './data-client';
import { WINDOW_SPLIT_THRESHOLD, extractType } from './extract-type';
import { EXTRACT_TYPES, type InventoryType } from './inventory';
import {
  createFakeBubble,
  makeRows,
  type FakeBubble,
  type FakeRow,
} from './test/fixtures/fake-bubble';
import { createMemoryStore } from './test/fixtures/memory-store';
import { readSnapshot } from './meta';
import { redactionKeys } from './redact';

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const UPPER_BOUND = new Date('2030-01-01T00:00:00.000Z');
const PLAIN: InventoryType = { display: 'Plain', key: 'plain', redactedFields: [] };
const USER = EXTRACT_TYPES[0];

function setup(fake: FakeBubble) {
  const store = createMemoryStore();
  const out: string[] = [];
  const client = createDataClient({
    token: 'tok',
    fetchImpl: fake.fetchImpl,
    sleep: async () => undefined,
  });
  const ctx = {
    runId: RUN_ID,
    upperBound: UPPER_BOUND,
    client,
    store,
    redactionKeys: new Set<string>(),
    out: (t: string) => out.push(t),
  };
  return { store, out, ctx };
}

describe('extractType paging', () => {
  it('pages 250 rows with cursors 0/100/200 and lands all of them', async () => {
    const fake = createFakeBubble({ plain: { rows: makeRows(250) } });
    const { ctx, store } = setup(fake);
    const entry = await extractType(PLAIN, ctx);
    expect(entry).toEqual({ status: 'complete', apiTotal: 250, landed: 250 });
    expect(fake.requests.map((r) => r.cursor)).toEqual([0, 100, 200]);
    expect(await store.countRecords(RUN_ID, 'plain')).toBe(250);
  });

  it('lands an empty type as complete', async () => {
    const fake = createFakeBubble({ plain: { rows: [] } });
    const { ctx, store } = setup(fake);
    expect(await extractType(PLAIN, ctx)).toEqual({ status: 'complete', apiTotal: 0, landed: 0 });
    expect(store.upsertCalls).toHaveLength(0);
  });

  it('excludes rows created at or after the upper bound', async () => {
    const rows: FakeRow[] = [
      { _id: 'in', 'Created Date': '2029-12-31T23:59:59.999Z' },
      { _id: 'out', 'Created Date': UPPER_BOUND.toISOString() },
    ];
    const { ctx, store } = setup(createFakeBubble({ plain: { rows } }));
    expect(await extractType(PLAIN, ctx)).toMatchObject({ status: 'complete', landed: 1 });
    expect([...(store.records.get(`${RUN_ID}|plain`)?.keys() ?? [])]).toEqual(['in']);
  });

  it('maps Created and Modified dates and keeps the payload as returned', async () => {
    const rows: FakeRow[] = [
      {
        _id: 'a',
        'Created Date': '2021-02-03T04:05:06.007Z',
        'Modified Date': '2021-03-03T00:00:00.000Z',
        Name: 'x',
      },
      { _id: 'b', 'Created Date': '2021-02-04T04:05:06.007Z' },
    ];
    const { ctx, store } = setup(createFakeBubble({ plain: { rows } }));
    await extractType(PLAIN, ctx);
    const landed = store.records.get(`${RUN_ID}|plain`);
    expect(landed?.get('a')).toEqual({
      bubbleId: 'a',
      createdDate: new Date('2021-02-03T04:05:06.007Z'),
      modifiedDate: new Date('2021-03-03T00:00:00.000Z'),
      payload: rows[0],
    });
    expect(landed?.get('b')?.modifiedDate).toBeNull();
  });

  it('throws "paging stalled" when a page is empty but rows remain', async () => {
    const fake = createFakeBubble({ plain: { rows: makeRows(250) } });
    fake.intercept = (request) =>
      request.cursor === 100
        ? new Response(JSON.stringify({ response: { results: [], count: 0, remaining: 150 } }))
        : undefined;
    const { ctx } = setup(fake);
    await expect(extractType(PLAIN, ctx)).rejects.toThrow('plain: paging stalled');
  });
});

describe('extractType redaction and NUL', () => {
  it('stores User payloads without the cronofy captions', async () => {
    const rows: FakeRow[] = [
      {
        _id: 'u1',
        'Created Date': '2021-01-01T00:00:00.000Z',
        'Cronofy Access token': 'SECRET',
        'Cronofy Refresh token': 'SECRET',
        'Cronofy Temp Link Token': 'SECRET',
        Email: 'a@b.c',
      },
    ];
    const { ctx, store } = setup(createFakeBubble({ user: { rows } }));
    await extractType(USER, { ...ctx, redactionKeys: redactionKeys(USER, await readSnapshot()) });
    const payload = store.records.get(`${RUN_ID}|user`)?.get('u1')?.payload;
    expect(payload).toEqual({
      _id: 'u1',
      'Created Date': '2021-01-01T00:00:00.000Z',
      Email: 'a@b.c',
    });
    expect(JSON.stringify(store.upsertCalls)).not.toContain('SECRET');
  });

  it('fails the type on a NUL and never upserts that page', async () => {
    const rows: FakeRow[] = [
      { _id: 'a', 'Created Date': '2021-01-01T00:00:00.000Z', note: 'bad\u0000' },
    ];
    const { ctx, store } = setup(createFakeBubble({ plain: { rows } }));
    await expect(extractType(PLAIN, ctx)).rejects.toThrow(
      'plain: payload contains NUL; jsonb cannot store it'
    );
    expect(store.upsertCalls).toHaveLength(0);
  });
});

describe('extractType count check', () => {
  it('reports failed when fewer rows land than the API reported', async () => {
    const fake = createFakeBubble({ plain: { rows: makeRows(9), hideRows: 1 } });
    const { ctx } = setup(fake);
    expect(await extractType(PLAIN, ctx)).toEqual({ status: 'failed', apiTotal: 10, landed: 9 });
  });
});

describe('extractType request failures', () => {
  it.each([401, 403, 404])('rejects on %i for the first page', async (status) => {
    const { ctx } = setup(createFakeBubble({ plain: { rows: [], status } }));
    await expect(extractType(PLAIN, ctx)).rejects.toThrow(
      `Bubble data request failed: HTTP ${status}`
    );
  });

  it('fails when a later page is 404', async () => {
    const fake = createFakeBubble({ plain: { rows: makeRows(250) } });
    fake.intercept = (request) =>
      request.cursor === 100 ? new Response('', { status: 404 }) : undefined;
    const { ctx } = setup(fake);
    await expect(extractType(PLAIN, ctx)).rejects.toThrow('Bubble data request failed: HTTP 404');
  });

  it('fails when the first page keeps returning 500', async () => {
    const { ctx } = setup(createFakeBubble({ plain: { rows: [], status: 500 } }));
    await expect(extractType(PLAIN, ctx)).rejects.toThrow('Bubble data request failed: HTTP 500');
  });
});

describe('extractType window splitting', () => {
  it('lands 120,000 rows without ever passing the cursor ceiling', async () => {
    const fake = createFakeBubble({ plain: { rows: makeRows(120_000) } });
    const { ctx, store, out } = setup(fake);
    const entry = await extractType(PLAIN, ctx);
    expect(entry).toEqual({ status: 'complete', apiTotal: 120_000, landed: 120_000 });
    expect(await store.countRecords(RUN_ID, 'plain')).toBe(120_000);
    expect(Math.max(...fake.requests.map((r) => r.cursor))).toBeLessThan(WINDOW_SPLIT_THRESHOLD);
    expect(out.join('')).toContain('plain: split window (120000 rows)');
  }, 60_000);

  it('splits a window between the threshold and the ceiling instead of paging it', async () => {
    const start = Date.UTC(2020, 0, 1);
    const rows = makeRows(55_000, start, 1);
    const fake = createFakeBubble({ plain: { rows } });
    const { ctx } = setup(fake);
    const entry = await extractType(PLAIN, { ...ctx, upperBound: new Date(start + rows.length) });
    expect(entry).toEqual({ status: 'complete', apiTotal: 55_000, landed: 55_000 });
    expect(Math.max(...fake.requests.map((r) => r.cursor))).toBeLessThan(WINDOW_SPLIT_THRESHOLD);
  }, 60_000);

  it('lands a row sitting exactly on the midpoint once', async () => {
    const start = Date.UTC(2020, 0, 1);
    const rows = makeRows(WINDOW_SPLIT_THRESHOLD + 5, start, 1);
    const fake = createFakeBubble({ plain: { rows } });
    const { ctx, store } = setup(fake);
    const entry = await extractType(PLAIN, { ...ctx, upperBound: new Date(start + rows.length) });
    expect(entry).toEqual({ status: 'complete', apiTotal: rows.length, landed: rows.length });
    const upserted = store.upsertCalls.flatMap((call) => call.rows.map((row) => row.bubbleId));
    expect(upserted).toHaveLength(rows.length);
    expect(new Set(upserted).size).toBe(rows.length);
  }, 60_000);

  it('fails when more than the threshold share one millisecond', async () => {
    const at = '2021-01-01T00:00:00.000Z';
    const rows: FakeRow[] = Array.from({ length: WINDOW_SPLIT_THRESHOLD + 1 }, (_, i) => ({
      _id: `r${i}`,
      'Created Date': at,
    }));
    const { ctx } = setup(createFakeBubble({ plain: { rows } }));
    await expect(extractType(PLAIN, ctx)).rejects.toThrow(
      'plain: window cannot be split below 1 ms'
    );
  }, 60_000);

  it('makes a single request for a short type', async () => {
    const fake = createFakeBubble({ plain: { rows: makeRows(3) } });
    const spy = vi.spyOn(fake, 'fetchImpl');
    const { ctx } = setup(fake);
    await extractType(PLAIN, ctx);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
