import { describe, expect, it, vi } from 'vitest';
import { fetchMeta } from './client';
import { runCommand, type CommandDeps } from './commands';
import { ExtractError, type LandingStore } from './contract';
import { SNAPSHOT_PATH, readSnapshot, serializeMeta, type BubbleMeta } from './meta';
import { EXTRACT_TYPES } from './inventory';
import { createFakeBubble, makeRows, type FakeRow } from './test/fixtures/fake-bubble';
import { createMemoryStore } from './test/fixtures/memory-store';

interface Harness {
  deps: CommandDeps;
  out: string[];
  err: string[];
  written: BubbleMeta[];
}

function harness(over: Partial<CommandDeps> = {}): Harness {
  const out: string[] = [];
  const err: string[] = [];
  const written: BubbleMeta[] = [];
  const deps: CommandDeps = {
    fetchMeta: () => readSnapshot(),
    readSnapshot: () => readSnapshot(),
    writeSnapshot: async (m) => {
      written.push(m);
    },
    readLive: () => readSnapshot(),
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    env: () => undefined,
    openLandingStore: () => {
      throw new Error('openLandingStore must not be called');
    },
    fetchImpl: async () => new Response('', { status: 404 }),
    sleep: async () => undefined,
    now: () => new Date('2030-01-01T00:00:00.000Z'),
    newRunId: () => '11111111-1111-4111-8111-111111111111',
    snapshotHash: async () => 'hash-1',
    writeReportFiles: async () => {
      throw new Error('writeReportFiles must not be called');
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
    ...over,
  };
  return { deps, out, err, written };
}

describe('runCommand', () => {
  it('snapshot fetches, writes and summarises', async () => {
    const h = harness();
    expect(await runCommand(['snapshot'], h.deps)).toBe(0);
    expect(h.written).toHaveLength(1);
    expect(h.out.join('')).toMatch(
      /^wrote 53 types \/ 947 fields to schema\/bubble-meta\.snapshot\.json\n$/
    );
  });

  it('drops a literal -- and checks drift against the real snapshot via --live', async () => {
    const h = harness();
    expect(await runCommand(['--', 'check-drift', `--live=${SNAPSHOT_PATH}`], h.deps)).toBe(0);
    expect(h.out.join('')).toContain('39 ok / 0 drift / 0 not exposed');
  });

  it('check-drift without --live fetches live meta', async () => {
    const h = harness();
    expect(await runCommand(['check-drift'], h.deps)).toBe(0);
  });

  it('exits 1 with a readable diff when a field is renamed', async () => {
    const live = structuredClone(await readSnapshot());
    const field = live.types['👤profile:expert']?.fields[0];
    if (field === undefined) throw new Error('no field');
    const oldId = field.id;
    field.id = `${oldId}_renamed`;
    const h = harness({ readLive: async () => live });
    expect(await runCommand(['check-drift', '--live=x'], h.deps)).toBe(1);
    expect(h.err.join('')).toContain(`- missing ${oldId}`);
    expect(h.err.join('')).toContain('1 drift');
  });

  it('dispatches stripe-balance-report and names it in the usage', async () => {
    const h = harness();
    expect(await runCommand(['stripe-balance-report'], h.deps)).toBe(1);
    expect(h.err.join('')).toContain('STRIPE_MIGRATION_READ_KEY is required');
    const usage = harness();
    await runCommand(['nope'], usage.deps);
    expect(usage.err.join('')).toContain('stripe-balance-report');
  });

  it('dispatches load-accounts and names it in the usage', async () => {
    const h = harness();
    expect(await runCommand(['load-accounts'], h.deps)).toBe(2);
    expect(h.err.join('')).toContain(
      'load-accounts --run=<uuid> [--apply --target-ref=<ref> --workos-env=live|test]'
    );
  });

  it('prints usage and returns 2 for an unknown command', async () => {
    const h = harness();
    expect(await runCommand(['nope'], h.deps)).toBe(2);
    expect(h.err.join('')).toContain('Usage');
  });

  it.each([
    ['an Error', new Error('boom'), 'boom\n'],
    ['a non-Error', 'plain', 'plain\n'],
  ])(
    'returns 1 with only the message when a dependency throws %s',
    async (_n, thrown, expected) => {
      const h = harness({
        fetchMeta: async () => {
          throw thrown;
        },
      });
      expect(await runCommand(['snapshot'], h.deps)).toBe(1);
      expect(h.err.join('')).toBe(expected);
    }
  );

  it('never prints the token or a response body', async () => {
    const snapshotJson = serializeMeta(await readSnapshot());
    const fake = (async () =>
      new Response(snapshotJson.replace('"get"', '"post": ["SENTINEL_BODY"], "get"'), {
        status: 200,
      })) as unknown as typeof fetch;
    const failing = (async () =>
      new Response('SENTINEL_BODY', { status: 500 })) as unknown as typeof fetch;
    for (const fetchImpl of [fake, failing]) {
      for (const command of ['snapshot', 'check-drift']) {
        const h = harness({ fetchMeta: () => fetchMeta({ token: 'SENTINEL_TOKEN', fetchImpl }) });
        await runCommand([command], h.deps);
        const all = [...h.out, ...h.err, ...JSON.stringify(h.written)].join('');
        expect(all).not.toContain('SENTINEL_TOKEN');
        expect(all).not.toContain('SENTINEL_BODY');
      }
    }
  });

  it('keeps a 2xx HTML body out of the output', async () => {
    const html = (async () =>
      new Response('<html>SENTINEL_BODY</html>', { status: 200 })) as unknown as typeof fetch;
    const h = harness({ fetchMeta: () => fetchMeta({ fetchImpl: html }) });
    expect(await runCommand(['snapshot'], h.deps)).toBe(1);
    expect(h.err.join('')).toBe('Bubble meta response was not valid JSON\n');
  });
});

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const LANDING_URL = 'postgres://landing:pw@landing.example.com:5432/landing';
const APP_URL = 'postgres://app:pw@app.example.com:5432/app';

function extractEnv(over: Record<string, string | undefined> = {}): CommandDeps['env'] {
  const values: Record<string, string | undefined> = {
    BUBBLE_API_TOKEN: 'tok',
    MIGRATION_LANDING_DATABASE_URL: LANDING_URL,
    DATABASE_URL: APP_URL,
    ...over,
  };
  return (name) => values[name];
}

/** A fake serving every inventory type; `rows` and `status` override individual types. */
function inventoryFake(
  rows: Record<string, FakeRow[]> = {},
  status: Record<string, number> = {}
): ReturnType<typeof createFakeBubble> {
  return createFakeBubble(
    Object.fromEntries(
      EXTRACT_TYPES.map((type) => [
        type.key,
        { rows: rows[type.key] ?? [], status: status[type.key] },
      ])
    )
  );
}

describe('runCommand extract', () => {
  it('extracts into the landing store and exits 0, printing the generated run id', async () => {
    const store = createMemoryStore();
    const fake = inventoryFake({ user: makeRows(3) });
    const opened: string[] = [];
    const closed = vi.spyOn(store, 'close');
    const h = harness({
      env: extractEnv(),
      fetchImpl: fake.fetchImpl,
      openLandingStore: (url) => {
        opened.push(url);
        return store;
      },
    });
    expect(await runCommand(['extract'], h.deps)).toBe(0);
    expect(opened).toEqual([LANDING_URL]);
    expect(closed).toHaveBeenCalledOnce();
    expect(h.out.join('')).toContain(`run id ${RUN_ID}`);
    expect(store.runs.get(RUN_ID)?.status).toBe('complete');
    expect(await store.countRecords(RUN_ID, 'user')).toBe(3);
  });

  it('uses --run when it is a UUID', async () => {
    const store = createMemoryStore();
    const other = '22222222-2222-4222-8222-222222222222';
    const h = harness({
      env: extractEnv(),
      fetchImpl: inventoryFake().fetchImpl,
      openLandingStore: () => store,
    });
    expect(await runCommand(['extract', `--run=${other}`], h.deps)).toBe(0);
    expect(store.runs.has(other)).toBe(true);
    expect(h.out.join('')).not.toContain('run id');
  });

  it('exits 1 with every type failed when the token is rejected for every listed type', async () => {
    const store = createMemoryStore();
    const fake = inventoryFake(
      {},
      Object.fromEntries(EXTRACT_TYPES.map((type) => [type.key, 401]))
    );
    const h = harness({
      env: extractEnv(),
      fetchImpl: fake.fetchImpl,
      openLandingStore: () => store,
    });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    const run = store.runs.get(RUN_ID);
    expect(run?.status).toBe('failed');
    expect(Object.values(run?.typeCounts ?? {})).toHaveLength(39);
    expect(Object.values(run?.typeCounts ?? {}).every((entry) => entry.status === 'failed')).toBe(
      true
    );
    expect(h.out.join('')).toContain('0 complete / 0 not exposed / 39 failed');
  });

  it('exits 1 when a listed type answers 404 on its first page', async () => {
    const store = createMemoryStore();
    const h = harness({
      env: extractEnv(),
      fetchImpl: inventoryFake({}, { '📂case': 404 }).fetchImpl,
      openLandingStore: () => store,
    });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    expect(store.runs.get(RUN_ID)?.typeCounts['📂case']).toEqual({ status: 'failed' });
  });

  it('records a type live meta does not list as not_exposed and never requests it', async () => {
    const live = structuredClone(await readSnapshot());
    live.get = live.get.filter((key) => key !== '📂case');
    const store = createMemoryStore();
    const fake = inventoryFake();
    const h = harness({
      env: extractEnv(),
      fetchMeta: async () => live,
      fetchImpl: fake.fetchImpl,
      openLandingStore: () => store,
    });
    expect(await runCommand(['extract'], h.deps)).toBe(0);
    expect(store.runs.get(RUN_ID)?.typeCounts['📂case']).toEqual({ status: 'not_exposed' });
    expect(fake.requests.some((r) => r.typeKey === '📂case')).toBe(false);
    expect(fake.requests.length).toBeGreaterThan(0);
    expect(h.out.join('')).toContain('38 complete / 1 not exposed / 0 failed');
  });

  it('exits 1 when a type fails', async () => {
    const store = createMemoryStore();
    const fake = inventoryFake({}, { user: 500 });
    const h = harness({
      env: extractEnv(),
      fetchImpl: fake.fetchImpl,
      openLandingStore: () => store,
    });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    expect(store.runs.get(RUN_ID)?.status).toBe('failed');
  });

  it('prints usage and exits 2 for a --run that is not a UUID, before touching anything', async () => {
    const h = harness({ env: extractEnv() });
    expect(await runCommand(['extract', '--run=not-a-uuid'], h.deps)).toBe(2);
    expect(h.err.join('')).toContain('Usage');
  });

  it('requires BUBBLE_API_TOKEN', async () => {
    const h = harness({ env: extractEnv({ BUBBLE_API_TOKEN: undefined }) });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    expect(h.err.join('')).toBe('BUBBLE_API_TOKEN is required\n');
  });

  it('refuses a landing URL equal to DATABASE_URL without echoing it', async () => {
    const h = harness({ env: extractEnv({ MIGRATION_LANDING_DATABASE_URL: APP_URL }) });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    expect(h.err.join('')).toContain('MIGRATION_LANDING_DATABASE_URL must not point at');
    expect(h.err.join('')).not.toContain('app.example.com');
  });

  it('aborts on drift with the report on err and never opens the landing store', async () => {
    const live = structuredClone(await readSnapshot());
    const field = live.types['👤profile:expert']?.fields[0];
    if (field === undefined) throw new Error('no field');
    field.id = `${field.id}_renamed`;
    const openLandingStore = vi.fn<CommandDeps['openLandingStore']>();
    const h = harness({ env: extractEnv(), fetchMeta: async () => live, openLandingStore });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    expect(h.err.join('')).toContain('1 drift');
    expect(openLandingStore).not.toHaveBeenCalled();
  });

  it('refuses to extract when live meta does not report caption-keyed rows, before opening the store', async () => {
    const live = structuredClone(await readSnapshot());
    live.app_data = { ...live.app_data, use_captions_for_get: false };
    const openLandingStore = vi.fn<CommandDeps['openLandingStore']>();
    const h = harness({ env: extractEnv(), fetchMeta: async () => live, openLandingStore });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    expect(h.err.join('')).toContain('use_captions_for_get is not true');
    expect(openLandingStore).not.toHaveBeenCalled();
  });

  it('refuses to extract when the flag is missing from live meta', async () => {
    const live = structuredClone(await readSnapshot());
    delete live.app_data.use_captions_for_get;
    const openLandingStore = vi.fn<CommandDeps['openLandingStore']>();
    const h = harness({ env: extractEnv(), fetchMeta: async () => live, openLandingStore });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    expect(openLandingStore).not.toHaveBeenCalled();
  });

  it('aborts on a field added since the snapshot, naming type and count only', async () => {
    const live = structuredClone(await readSnapshot());
    const type = live.types['👤profile:expert'];
    if (type === undefined) throw new Error('no type');
    type.fields.push({ id: 'SENTINEL_NEW_FIELD', display: 'SENTINEL_CAPTION', type: 'text' });
    const openLandingStore = vi.fn<CommandDeps['openLandingStore']>();
    const h = harness({ env: extractEnv(), fetchMeta: async () => live, openLandingStore });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    const err = h.err.join('');
    expect(err).toContain('👤profile:expert (1)');
    expect(err).toContain('re-run snapshot and review redaction');
    expect(err).not.toContain('SENTINEL');
    expect(openLandingStore).not.toHaveBeenCalled();
  });

  it('check-drift still only warns about an added field', async () => {
    const live = structuredClone(await readSnapshot());
    live.types['👤profile:expert']?.fields.push({ id: 'new_field', display: 'New', type: 'text' });
    const h = harness({ readLive: async () => live });
    expect(await runCommand(['check-drift', '--live=x'], h.deps)).toBe(0);
    expect(h.out.join('')).toContain('+ new new_field (warning)');
  });

  it('refuses an application database before bootstrapping or fetching anything', async () => {
    const store = createMemoryStore();
    const bootstrap = vi.spyOn(store, 'bootstrap');
    const closed = vi.spyOn(store, 'close');
    store.assertNotAppDatabase = async () => {
      throw new ExtractError('MIGRATION_LANDING_DATABASE_URL points at an app database');
    };
    const fake = createFakeBubble({});
    const h = harness({
      env: extractEnv(),
      fetchImpl: fake.fetchImpl,
      openLandingStore: () => store,
    });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    expect(h.err.join('')).toBe('MIGRATION_LANDING_DATABASE_URL points at an app database\n');
    expect(bootstrap).not.toHaveBeenCalled();
    expect(fake.requests).toHaveLength(0);
    expect(closed).toHaveBeenCalledOnce();
  });

  it('closes the store and prints safe text when the run is refused', async () => {
    const store = createMemoryStore();
    await store.beginRun({
      runId: RUN_ID,
      startedAt: new Date(),
      snapshotHash: 'older',
      typeKeys: [],
    });
    const closed = vi.spyOn(store, 'close');
    const h = harness({
      env: extractEnv(),
      fetchImpl: createFakeBubble({}).fetchImpl,
      openLandingStore: () => store,
    });
    expect(await runCommand(['extract', `--run=${RUN_ID}`], h.deps)).toBe(1);
    expect(h.err.join('')).toBe(
      `snapshot or inventory changed since run ${RUN_ID} started; start a new run\n`
    );
    expect(closed).toHaveBeenCalledOnce();
  });

  it('keeps every sentinel out of out and err', async () => {
    const sentinelRows = [
      {
        _id: 'a',
        'Created Date': '2021-01-01T00:00:00.000Z',
        Email: 'SENTINEL_EMAIL@example.com',
      },
    ];
    const store: LandingStore = {
      ...createMemoryStore(),
      upsertRecords: async (_runId, typeKey) => {
        if (typeKey === '⭐review') {
          throw Object.assign(new Error('invalid input syntax: "SENTINEL_DB"'), {
            name: 'PostgresError',
            code: '22P02',
          });
        }
      },
    };
    const fake = createFakeBubble({
      user: { rows: sentinelRows },
      '⭐review': { rows: sentinelRows },
      '📄project': { rows: [], status: 500 },
      '📞meeting': {
        rows: [
          { _id: 'n', 'Created Date': '2021-01-01T00:00:00.000Z', note: 'SENTINEL_NUL\u0000' },
        ],
      },
    });
    fake.intercept = (request) =>
      request.typeKey === '📄project' ? new Response('SENTINEL_BODY', { status: 500 }) : undefined;
    const h = harness({
      env: extractEnv({ BUBBLE_API_TOKEN: 'SENTINEL_TOKEN' }),
      fetchImpl: fake.fetchImpl,
      openLandingStore: () => store,
    });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    const all = [...h.out, ...h.err].join('');
    for (const sentinel of [
      'SENTINEL_TOKEN',
      'SENTINEL_EMAIL',
      'SENTINEL_BODY',
      'SENTINEL_NUL',
      'SENTINEL_DB',
    ]) {
      expect(all).not.toContain(sentinel);
    }
    expect(all).toContain('unexpected PostgresError 22P02');
    expect(all).toContain('payload contains NUL');
  });

  it('prints safe text when the landing store cannot bootstrap', async () => {
    const store: LandingStore = {
      ...createMemoryStore(),
      bootstrap: async () => {
        throw Object.assign(new Error('SENTINEL_DB'), { name: 'PostgresError', code: '28P01' });
      },
    };
    const h = harness({ env: extractEnv(), openLandingStore: () => store });
    expect(await runCommand(['extract'], h.deps)).toBe(1);
    expect(h.err.join('')).toBe('unexpected PostgresError 28P01\n');
  });
});
