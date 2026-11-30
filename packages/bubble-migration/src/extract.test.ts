import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { ExtractError } from './contract';
import { createDataClient } from './data-client';
import { runExtraction } from './extract';
import { EXTRACT_TYPES, NEVER_EXTRACT_TYPES, type InventoryType } from './inventory';
import { SNAPSHOT_PATH, fingerprint, readSnapshot, snapshotHash, type BubbleMeta } from './meta';
import { createFakeBubble, makeRows, type FakeBubble } from './test/fixtures/fake-bubble';
import { createMemoryStore, type MemoryStore } from './test/fixtures/memory-store';

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const STARTED = new Date('2030-01-01T00:00:00.000Z');
const TYPES: readonly InventoryType[] = [
  { display: 'Alpha', key: 'alpha', redactedFields: [] },
  { display: 'Beta', key: 'beta', redactedFields: [] },
  { display: 'Gamma', key: 'gamma', redactedFields: [] },
];

const EMPTY_SNAPSHOT: BubbleMeta = { get: [], types: {}, app_data: {} };

function build(fake: FakeBubble, store: MemoryStore = createMemoryStore()) {
  const out: string[] = [];
  const client = createDataClient({
    token: 'tok',
    fetchImpl: fake.fetchImpl,
    sleep: async () => undefined,
  });
  const run = (
    over: {
      runId?: string;
      hash?: string;
      types?: readonly InventoryType[];
      notExposed?: ReadonlySet<string>;
      snapshot?: BubbleMeta;
    } = {}
  ) =>
    runExtraction({
      runId: over.runId ?? RUN_ID,
      snapshotHash: over.hash ?? 'hash-1',
      store,
      client,
      now: () => STARTED,
      out: (text) => out.push(text),
      types: over.types ?? TYPES,
      snapshot: over.snapshot ?? EMPTY_SNAPSHOT,
      notExposed: over.notExposed ?? new Set<string>(),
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

  it('records a type absent from live meta as not_exposed without ever requesting it', async () => {
    const fake = threeTypes();
    const { run, store, out } = build(fake);
    expect(await run({ notExposed: new Set(['beta']) })).toBe('complete');
    expect(store.runs.get(RUN_ID)?.typeCounts.beta).toEqual({ status: 'not_exposed' });
    expect(fake.requests.some((r) => r.typeKey === 'beta')).toBe(false);
    expect(fake.requests.some((r) => r.url.includes('beta'))).toBe(false);
    expect(out.join('')).toContain('2 complete / 1 not exposed / 0 failed');
  });

  it("drops a resumed type's partial rows when it has since become not_exposed", async () => {
    const { run, store } = build(threeTypes({ beta: { status: 404 } }));
    expect(await run()).toBe('failed');
    await store.upsertRecords(RUN_ID, 'beta', [
      { bubbleId: 'stale', createdDate: new Date(0), modifiedDate: null, payload: {} },
    ]);
    expect(await run({ notExposed: new Set(['beta']) })).toBe('complete');
    expect(await store.countRecords(RUN_ID, 'beta')).toBe(0);
    expect(store.runs.get(RUN_ID)?.typeCounts.beta).toEqual({ status: 'not_exposed' });
  });

  it.each([401, 403, 404])(
    'fails a listed type that answers %i on its first page',
    async (status) => {
      const { run, store, out } = build(threeTypes({ beta: { status } }));
      expect(await run()).toBe('failed');
      expect(store.runs.get(RUN_ID)?.typeCounts.beta).toEqual({ status: 'failed' });
      expect(store.runs.get(RUN_ID)?.status).toBe('failed');
      expect(out.join('')).toContain(
        `Beta [beta]: failed 0/0 — Bubble data request failed: HTTP ${status}`
      );
      expect(out.join('')).toContain('2 complete / 0 not exposed / 1 failed');
    }
  );

  it('fails every type and the run when the token is rejected everywhere', async () => {
    const { run, store, out } = build(
      threeTypes({
        alpha: { status: 401 },
        beta: { status: 401 },
        gamma: { status: 401 },
      })
    );
    expect(await run()).toBe('failed');
    const stored = store.runs.get(RUN_ID);
    expect(stored?.status).toBe('failed');
    expect(Object.values(stored?.typeCounts ?? {}).map((entry) => entry.status)).toEqual([
      'failed',
      'failed',
      'failed',
    ]);
    expect(out.join('')).toContain('0 complete / 0 not exposed / 3 failed');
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
      snapshot: EMPTY_SNAPSHOT,
      notExposed: new Set<string>(),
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
      new ExtractError(`snapshot or inventory changed since run ${RUN_ID} started; start a new run`)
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
    expect(await run({ types: EXTRACT_TYPES, snapshot: await readSnapshot() })).toBe('complete');
    const requested = new Set(fake.requests.map((r) => r.typeKey));
    expect(requested).toEqual(new Set(EXTRACT_TYPES.map((t) => t.key)));
    expect(EXTRACT_TYPES).toHaveLength(39);
    for (const never of NEVER_EXTRACT_TYPES) {
      expect(requested.has(never.key)).toBe(false);
      expect(fake.requests.some((r) => r.url.includes(encodeURIComponent(never.key)))).toBe(false);
    }
  });

  it('defaults to the full inventory and fails every type the API does not serve', async () => {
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
      snapshot: await readSnapshot(),
      notExposed: new Set<string>(),
    });
    expect(result).toBe('failed');
    expect(out.join('')).toContain('0 complete / 0 not exposed / 39 failed');
  });

  it('redacts a key spelled like the raw snapshot caption', async () => {
    const field = { id: 'secret_text', display: 'Secret' };
    const type: InventoryType = { display: 'Vault', key: 'vault', redactedFields: [field] };
    const snapshot: BubbleMeta = {
      get: [],
      app_data: {},
      types: {
        vault: {
          display: 'Vault',
          fields: [{ id: 'secret_text', display: '🔑 Secret', type: 'text' }],
        },
      },
    };
    const rows = [
      { _id: 'v1', 'Created Date': '2021-01-01T00:00:00.000Z', '🔑 Secret': 'SECRET', ok: 1 },
    ];
    const { run, store } = build(createFakeBubble({ vault: { rows } }));
    expect(await run({ types: [type], snapshot })).toBe('complete');
    const payload = store.records.get(`${RUN_ID}|vault`)?.get('v1')?.payload;
    expect(payload).toEqual({ _id: 'v1', 'Created Date': '2021-01-01T00:00:00.000Z', ok: 1 });
  });

  it('stops before any write or request when the snapshot lacks a redacted field', async () => {
    const type: InventoryType = {
      display: 'Vault',
      key: 'vault',
      redactedFields: [{ id: 'secret_text', display: 'Secret' }],
    };
    const fake = createFakeBubble({ vault: { rows: makeRows(1) } });
    const { run, store } = build(fake);
    await expect(run({ types: [type] })).rejects.toThrow(ExtractError);
    expect(fake.requests).toHaveLength(0);
    expect(store.runs.size).toBe(0);
  });

  it('removes rows left by an earlier failed attempt before re-extracting', async () => {
    const store = createMemoryStore();
    await store.beginRun({
      runId: RUN_ID,
      startedAt: STARTED,
      snapshotHash: 'hash-1',
      typeKeys: ['alpha', 'beta', 'gamma'],
    });
    await store.upsertRecords(RUN_ID, 'beta', [
      { bubbleId: 'stale', createdDate: STARTED, modifiedDate: null, payload: {} },
    ]);
    const { run } = build(threeTypes(), store);
    expect(await run()).toBe('complete');
    expect(store.records.get(`${RUN_ID}|beta`)?.has('stale')).toBe(false);
    expect(store.runs.get(RUN_ID)?.typeCounts.beta).toEqual({
      status: 'complete',
      apiTotal: 20,
      landed: 20,
    });
  });

  it('leaves a complete type untouched on resume', async () => {
    const fake = threeTypes();
    const { run, store } = build(fake);
    await run();
    const before = await store.countRecords(RUN_ID, 'alpha');
    const second = build(threeTypes({ gamma: { status: 500 } }), store);
    await second.run();
    expect(await store.countRecords(RUN_ID, 'alpha')).toBe(before);
  });
});

describe('fingerprint', () => {
  const bytes = Buffer.from('{"snapshot":true}\n');
  const inventory = { extract: EXTRACT_TYPES, neverExtract: NEVER_EXTRACT_TYPES };

  it('is a stable sha256 hex digest over the snapshot bytes and the inventory', () => {
    expect(fingerprint(bytes, inventory)).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint(bytes, inventory)).toBe(fingerprint(bytes));
  });

  it('changes when a snapshot byte changes', () => {
    expect(fingerprint(Buffer.from('{"snapshot":false}\n'), inventory)).not.toBe(
      fingerprint(bytes, inventory)
    );
  });

  it('changes when a redactedFields entry changes, and the resumed run is refused', async () => {
    const [first, ...rest] = EXTRACT_TYPES;
    const edited = [
      { ...first, redactedFields: [...first.redactedFields, { id: 'extra', display: 'Extra' }] },
      ...rest,
    ];
    const original = fingerprint(bytes, inventory);
    const changed = fingerprint(bytes, { ...inventory, extract: edited });
    expect(changed).not.toBe(original);

    const fake = threeTypes();
    const { run, store } = build(fake);
    await run({ hash: original });
    fake.requests.length = 0;
    store.upsertCalls.length = 0;
    await expect(run({ hash: changed })).rejects.toThrow(
      `snapshot or inventory changed since run ${RUN_ID} started; start a new run`
    );
    expect(fake.requests).toHaveLength(0);
    expect(store.upsertCalls).toHaveLength(0);
  });

  it('changes when a never-extract entry changes', () => {
    const edited = { ...inventory, neverExtract: [] };
    expect(fingerprint(bytes, edited)).not.toBe(fingerprint(bytes, inventory));
  });
});

describe('snapshotHash', () => {
  it('is a stable sha256 hex digest of the snapshot file', async () => {
    const first = await snapshotHash(SNAPSHOT_PATH);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await snapshotHash()).toBe(first);
  });

  it('is the fingerprint of the snapshot file under the current inventory', async () => {
    expect(await snapshotHash(SNAPSHOT_PATH)).toBe(fingerprint(await readFile(SNAPSHOT_PATH)));
  });
});
