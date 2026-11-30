import { describe, expect, it } from 'vitest';
import { ExtractError } from './contract';
import { createDataClient } from './data-client';
import { runExtraction } from './extract';
import { EXTRACT_TYPES, NEVER_EXTRACT_TYPES, type InventoryType } from './inventory';
import { SNAPSHOT_PATH, snapshotHash } from './meta';
import { createFakeBubble, makeRows, type FakeBubble } from './test/fixtures/fake-bubble';
import { createMemoryStore, type MemoryStore } from './test/fixtures/memory-store';

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const STARTED = new Date('2030-01-01T00:00:00.000Z');
const TYPES: readonly InventoryType[] = [
  { display: 'Alpha', key: 'alpha', redactedFields: [] },
  { display: 'Beta', key: 'beta', redactedFields: [] },
  { display: 'Gamma', key: 'gamma', redactedFields: [] },
];

function build(fake: FakeBubble, store: MemoryStore = createMemoryStore()) {
  const out: string[] = [];
  const client = createDataClient({
    token: 'tok',
    fetchImpl: fake.fetchImpl,
    sleep: async () => undefined,
  });
  const run = (over: { runId?: string; hash?: string; types?: readonly InventoryType[] } = {}) =>
    runExtraction({
      runId: over.runId ?? RUN_ID,
      snapshotHash: over.hash ?? 'hash-1',
      store,
      client,
      now: () => STARTED,
      out: (text) => out.push(text),
      types: over.types ?? TYPES,
    });
  return { store, out, run };
}

function threeTypes(overrides: Record<string, { status?: number }> = {}): FakeBubble {
  return createFakeBubble({
    alpha: { rows: makeRows(150), ...overrides.alpha },
    beta: { rows: makeRows(20), ...overrides.beta },
    gamma: { rows: makeRows(5), ...overrides.gamma },
  });
}

describe('runExtraction', () => {
  it('lands every type, prints a summary and completes the run', async () => {
    const { run, store, out } = build(threeTypes());
    expect(await run()).toBe('complete');
    const stored = store.runs.get(RUN_ID);
    expect(stored?.status).toBe('complete');
    expect(stored?.typeCounts).toEqual({
      alpha: { status: 'complete', apiTotal: 150, landed: 150 },
      beta: { status: 'complete', apiTotal: 20, landed: 20 },
      gamma: { status: 'complete', apiTotal: 5, landed: 5 },
    });
    const text = out.join('');
    expect(text).toContain(`extract run ${RUN_ID}`);
    expect(text).toContain('Alpha [alpha]: complete 150/150');
    expect(text).toContain('3 complete / 0 not exposed / 0 failed');
  });

  it('counts a not-exposed type without failing the run', async () => {
    const { run, store, out } = build(threeTypes({ beta: { status: 404 } }));
    expect(await run()).toBe('complete');
    expect(store.runs.get(RUN_ID)?.typeCounts.beta).toEqual({ status: 'not_exposed' });
    expect(out.join('')).toContain('2 complete / 1 not exposed / 0 failed');
  });

  it('prints a failure line that says the data page was not valid JSON', async () => {
    const fake = threeTypes();
    fake.intercept = (request) =>
      request.typeKey === 'beta' ? new Response('<html>SECRET</html>', { status: 200 }) : undefined;
    const { run, out } = build(fake);
    expect(await run()).toBe('failed');
    const line = out.find((text) => text.startsWith('Beta [beta]: failed')) ?? '';
    expect(line).toContain('not valid JSON');
    expect(out.join('')).not.toContain('SECRET');
  });

  it('records a failure with safe error text and fails the run', async () => {
    const { run, store, out } = build(threeTypes({ gamma: { status: 500 } }));
    expect(await run()).toBe('failed');
    expect(store.runs.get(RUN_ID)?.typeCounts.gamma).toEqual({ status: 'failed' });
    expect(store.runs.get(RUN_ID)?.status).toBe('failed');
    const text = out.join('');
    expect(text).toContain('Gamma [gamma]: failed 0/0 — Bubble data request failed: HTTP 500');
    expect(text).toContain('2 complete / 0 not exposed / 1 failed');
  });

  it('prints only the name and code of an unexpected error', async () => {
    const { run, store, out } = build(threeTypes());
    const original = store.upsertRecords;
    store.upsertRecords = async (runId, typeKey, rows) => {
      if (typeKey === 'beta') {
        throw Object.assign(new Error('SENTINEL'), { name: 'PostgresError', code: '22P02' });
      }
      return original(runId, typeKey, rows);
    };
    expect(await run()).toBe('failed');
    const text = out.join('');
    expect(text).toContain('unexpected PostgresError 22P02');
    expect(text).not.toContain('SENTINEL');
  });

  it('resumes: re-fetches only non-complete types, keeps startedAt and ends complete', async () => {
    const fake = threeTypes({ gamma: { status: 500 } });
    const { run, store } = build(fake);
    expect(await run()).toBe('failed');

    const second = createFakeBubble({ gamma: { rows: makeRows(5) } });
    const resumed = build(second, store);
    const later = new Date('2031-01-01T00:00:00.000Z');
    const outcome = await runExtraction({
      runId: RUN_ID,
      snapshotHash: 'hash-1',
      store,
      client: createDataClient({
        token: 'tok',
        fetchImpl: second.fetchImpl,
        sleep: async () => undefined,
      }),
      now: () => later,
      out: (text) => resumed.out.push(text),
      types: TYPES,
    });
    expect(outcome).toBe('complete');
    expect(new Set(second.requests.map((r) => r.typeKey))).toEqual(new Set(['gamma']));
    expect(store.runs.get(RUN_ID)?.startedAt).toEqual(STARTED);
    expect(store.runs.get(RUN_ID)?.typeCounts.gamma?.status).toBe('complete');
    expect(resumed.out.join('')).toContain('Alpha [alpha]: skipped (already complete)');
    expect(resumed.out.join('')).toContain('3 complete / 0 not exposed / 0 failed');
  });

  it('refuses a changed snapshot hash before any write or fetch', async () => {
    const fake = threeTypes();
    const { run, store } = build(fake);
    await run();
    fake.requests.length = 0;
    store.upsertCalls.length = 0;
    const before = structuredClone(store.runs.get(RUN_ID)?.typeCounts);
    await expect(run({ hash: 'hash-2' })).rejects.toThrow(
      new ExtractError(`snapshot changed since run ${RUN_ID} started; start a new run`)
    );
    expect(fake.requests).toHaveLength(0);
    expect(store.upsertCalls).toHaveLength(0);
    expect(store.runs.get(RUN_ID)?.typeCounts).toEqual(before);
  });

  it('a new run id makes a separate full copy', async () => {
    const fake = threeTypes();
    const { run, store } = build(fake);
    await run();
    const other = '22222222-2222-4222-8222-222222222222';
    await run({ runId: other });
    expect(await store.countRecords(other, 'alpha')).toBe(150);
    expect(await store.countRecords(RUN_ID, 'alpha')).toBe(150);
  });

  it('requests all 39 inventory types and never a never-extract type', async () => {
    const types = Object.fromEntries(EXTRACT_TYPES.map((t) => [t.key, { rows: makeRows(1) }]));
    const fake = createFakeBubble(types);
    const { run } = build(fake);
    expect(await run({ types: EXTRACT_TYPES })).toBe('complete');
    const requested = new Set(fake.requests.map((r) => r.typeKey));
    expect(requested).toEqual(new Set(EXTRACT_TYPES.map((t) => t.key)));
    expect(EXTRACT_TYPES).toHaveLength(39);
    for (const never of NEVER_EXTRACT_TYPES) {
      expect(requested.has(never.key)).toBe(false);
      expect(fake.requests.some((r) => r.url.includes(encodeURIComponent(never.key)))).toBe(false);
    }
  });

  it('defaults to the full inventory', async () => {
    const fake = createFakeBubble({});
    const out: string[] = [];
    const store = createMemoryStore();
    const result = await runExtraction({
      runId: RUN_ID,
      snapshotHash: 'h',
      store,
      client: createDataClient({
        token: 't',
        fetchImpl: fake.fetchImpl,
        sleep: async () => undefined,
      }),
      now: () => STARTED,
      out: (text) => out.push(text),
    });
    expect(result).toBe('complete');
    expect(out.join('')).toContain('0 complete / 39 not exposed / 0 failed');
  });
});

describe('snapshotHash', () => {
  it('is a stable sha256 hex digest of the snapshot file', async () => {
    const first = await snapshotHash(SNAPSHOT_PATH);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await snapshotHash()).toBe(first);
  });
});
