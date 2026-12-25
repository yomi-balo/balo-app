import { describe, expect, it, vi } from 'vitest';
import { ExtractError } from './contract';
import { runCommand, type CommandDeps } from './commands';
import { EXTRACT_TYPES } from './inventory';
import { readSnapshot, type BubbleMeta } from './meta';
import { TEXT_FIELDS } from './text-fields';
import { createMemoryStore, type MemoryStore } from './test/fixtures/memory-store';

const RUN = '44444444-4444-4444-8444-444444444444';
const APP_URL = 'postgresql://u:p@app-host:5432/app';
const LANDING_URL = 'postgresql://u:p@landing-host:5432/landing';
const MAPPED_TYPES = [...new Set(TEXT_FIELDS.map((e) => e.typeKey))];

function setup(
  snapshot: Promise<BubbleMeta>,
  store: MemoryStore,
  landingUrl: string = LANDING_URL
) {
  const out: string[] = [];
  const err: string[] = [];
  const opened = vi.fn();
  const fail = (name: string) => async () => {
    throw new Error(`${name} must not be called`);
  };
  const deps: CommandDeps = {
    fetchMeta: fail('fetchMeta'),
    readSnapshot: () => snapshot,
    writeSnapshot: fail('writeSnapshot'),
    readLive: fail('readLive'),
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    env: (name) =>
      ({ MIGRATION_LANDING_DATABASE_URL: landingUrl, DATABASE_URL: APP_URL })[
        name as 'DATABASE_URL'
      ],
    openLandingStore: () => {
      opened();
      return store;
    },
    fetchImpl: fetch,
    sleep: async () => undefined,
    now: () => new Date('2030-01-01T00:00:00.000Z'),
    newRunId: () => RUN,
    snapshotHash: async () => 'hash',
    writeReportFiles: fail('writeReportFiles'),
    readExcludedEmails: fail('readExcludedEmails'),
    openAccountTarget: fail('openAccountTarget'),
    createWorkosUsers: fail('createWorkosUsers'),
    openBalanceTarget: fail('openBalanceTarget'),
  };
  return { deps, out, err, opened };
}

async function seed(store: MemoryStore, incomplete: readonly string[] = []): Promise<void> {
  await store.beginRun({
    runId: RUN,
    startedAt: new Date(),
    snapshotHash: 'hash',
    typeKeys: MAPPED_TYPES,
  });
  for (const typeKey of MAPPED_TYPES) {
    if (incomplete.includes(typeKey)) continue;
    await store.setTypeEntry(RUN, typeKey, { status: 'complete', landed: 0 });
  }
}

describe('text-census command', () => {
  it.each([[[]], [['--run=nope']], [['--run=' + RUN, 'extra']], [['--other=' + RUN]]])(
    'exits 2 with usage for %j',
    async (args) => {
      const store = createMemoryStore();
      const { deps, err, opened } = setup(readSnapshot(), store);
      expect(await runCommand(['text-census', ...args], deps)).toBe(2);
      expect(err.join('')).toContain('Usage');
      expect(opened).not.toHaveBeenCalled();
    }
  );

  it('exits 1 before opening the store when a mapped caption is missing', async () => {
    const snapshot = await readSnapshot();
    const type = snapshot.types['📄project:terms'];
    if (type === undefined) throw new Error('fixture type missing');
    const broken: BubbleMeta = {
      ...snapshot,
      types: {
        ...snapshot.types,
        '📄project:terms': { ...type, fields: type.fields.filter((f) => f.display !== 'Locked') },
      },
    };
    const store = createMemoryStore();
    const { deps, err, opened } = setup(Promise.resolve(broken), store);
    expect(await runCommand(['text-census', `--run=${RUN}`], deps)).toBe(1);
    expect(err.join('')).toContain('Locked');
    expect(opened).not.toHaveBeenCalled();
  });

  it('reports an incomplete type as skipped, still prints, and exits 1', async () => {
    const store = createMemoryStore();
    await seed(store, ['💬message']);
    store.writeCalls.length = 0;
    const { deps, out } = setup(readSnapshot(), store);
    expect(await runCommand(['text-census', `--run=${RUN}`], deps)).toBe(1);
    const report = out.join('');
    expect(report).toContain('skipped types:\n  💬message');
    expect(report).toContain('📂case · Description');
    expect(store.writeCalls).toEqual([]);
  });

  it('exits 0 when every type is complete, and writes nothing', async () => {
    const store = createMemoryStore();
    await seed(store);
    store.writeCalls.length = 0;
    const { deps, out } = setup(readSnapshot(), store);
    expect(await runCommand(['text-census', `--run=${RUN}`], deps)).toBe(0);
    expect(out.join('')).toContain('skipped types: none');
    expect(store.writeCalls).toEqual([]);
  });

  it('refuses a landing URL equal to DATABASE_URL and never opens the store', async () => {
    const store = createMemoryStore();
    const { deps, err, opened } = setup(readSnapshot(), store, APP_URL);
    expect(await runCommand(['text-census', `--run=${RUN}`], deps)).toBe(1);
    expect(err.join('')).toContain('must not point at');
    expect(err.join('')).not.toContain('app-host');
    expect(opened).not.toHaveBeenCalled();
  });

  it('reads nothing when the store reports the application schema', async () => {
    const store = createMemoryStore();
    await seed(store);
    store.assertNotAppDatabase = async () => {
      throw new ExtractError(
        'MIGRATION_LANDING_DATABASE_URL points at a database that has the application schema'
      );
    };
    const reads = vi.spyOn(store, 'readCaptionValues');
    const termReads = vi.spyOn(store, 'readTermRows');
    const entries = vi.spyOn(store, 'getTypeEntry');
    const { deps, out, err } = setup(readSnapshot(), store);
    expect(await runCommand(['text-census', `--run=${RUN}`], deps)).toBe(1);
    expect(err.join('')).toContain('application schema');
    expect(out).toEqual([]);
    expect(reads).not.toHaveBeenCalled();
    expect(termReads).not.toHaveBeenCalled();
    expect(entries).not.toHaveBeenCalled();
  });

  it('only maps types the extraction inventory carries', () => {
    const keys = new Set<string>(EXTRACT_TYPES.map((t) => t.key));
    expect(MAPPED_TYPES.every((k) => keys.has(k))).toBe(true);
  });
});
