import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { runCommand, type CommandDeps } from './commands';
import { openLandingStore } from './landing-store';
import { readSnapshot } from './meta';
import { TEXT_FIELDS } from './text-fields';

declare module 'vitest' {
  interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

const RUN_ID = '55555555-5555-4555-8555-555555555555';
const STARTED = new Date('2030-01-01T00:00:00.000Z');
const SENTINEL_TEXT = 'SENTINEL_TEXT_VALUE';
const SENTINEL_ID = 'SENTINEL_BUBBLE_ID';

const appUrl = inject('testDatabaseUrl');
if (!appUrl) throw new Error('testDatabaseUrl was not provided; run through pnpm test:integration');

const landingName = `bubble_census_${randomUUID().replaceAll('-', '')}`;
const landingUrl = (() => {
  const target = new URL(appUrl);
  target.pathname = `/${landingName}`;
  return target.toString();
})();
const appAdmin = postgres(appUrl, { max: 1, onnotice: () => undefined });
const admin = postgres(landingUrl, { max: 1, onnotice: () => undefined });

function record(bubbleId: string, payload: Record<string, unknown>) {
  return { bubbleId, createdDate: STARTED, modifiedDate: null, payload };
}

async function recordCount(): Promise<number> {
  const [row] = await admin<{ n: number }[]>`SELECT count(*)::int AS n FROM bubble_raw.records`;
  return row?.n ?? 0;
}

async function seed(): Promise<void> {
  const store = openLandingStore(landingUrl);
  try {
    await store.bootstrap();
    const typeKeys = [...new Set(TEXT_FIELDS.map((e) => e.typeKey))];
    await store.beginRun({ runId: RUN_ID, startedAt: STARTED, snapshotHash: 'hash', typeKeys });
    for (const entry of TEXT_FIELDS) {
      if (entry.output.kind === 'clauses' && entry.output.mode === 'row') continue;
      await store.upsertRecords(RUN_ID, entry.typeKey, [
        record(`${SENTINEL_ID}_${entry.caption}`, {
          ...Object.fromEntries(
            TEXT_FIELDS.filter((e) => e.typeKey === entry.typeKey).map((e) => [
              e.caption,
              `${SENTINEL_TEXT} [b]bold[/b]`,
            ])
          ),
        }),
      ]);
    }
    for (const typeKey of ['📄project:assumptions', '📄project:exclusions', '📄project:terms']) {
      await store.upsertRecords(RUN_ID, typeKey, [
        record(`${SENTINEL_ID}_1`, { content: SENTINEL_TEXT, Locked: false, Project: SENTINEL_ID }),
        record(`${SENTINEL_ID}_2`, {
          content: SENTINEL_TEXT,
          Locked: 'true',
          Project: SENTINEL_ID,
        }),
      ]);
    }
    for (const typeKey of typeKeys) {
      await store.setTypeEntry(RUN_ID, typeKey, { status: 'complete' });
    }
  } finally {
    await store.close();
  }
}

beforeAll(async () => {
  await appAdmin.unsafe(`CREATE DATABASE "${landingName}"`);
  await seed();
});

afterAll(async () => {
  await admin.end({ timeout: 5 });
  await appAdmin.unsafe(`DROP DATABASE IF EXISTS "${landingName}" WITH (FORCE)`);
  await appAdmin.end({ timeout: 5 });
});

describe('text-census against a real landing database', () => {
  it('prints counts only, exits 0, and leaves the landing rows unchanged', async () => {
    const before = await recordCount();
    const out: string[] = [];
    const err: string[] = [];
    const fail = async (): Promise<never> => {
      throw new Error('must not be called');
    };
    const deps: CommandDeps = {
      fetchMeta: fail,
      readSnapshot: () => readSnapshot(),
      writeSnapshot: fail,
      readLive: fail,
      out: (s) => out.push(s),
      err: (s) => err.push(s),
      env: (name) =>
        ({ MIGRATION_LANDING_DATABASE_URL: landingUrl, DATABASE_URL: appUrl })[
          name as 'DATABASE_URL'
        ],
      openLandingStore: (url) => openLandingStore(url),
      fetchImpl: fetch,
      sleep: async () => undefined,
      now: () => STARTED,
      newRunId: () => RUN_ID,
      snapshotHash: async () => 'hash',
      writeReportFiles: fail,
      readExcludedEmails: fail,
      openAccountTarget: fail,
      createWorkosUsers: fail,
      openBalanceTarget: fail,
    };
    expect(await runCommand(['text-census', `--run=${RUN_ID}`], deps)).toBe(0);
    const report = out.join('');
    expect(report).toContain('skipped types: none');
    expect(report).toContain('📄project:terms · content');
    expect(report).toContain('defaultsSkipped=0 lockedSkipped=1');
    expect(report).toContain('maxTermsPerProject=1 projectsOverMaxItems=0 termsWithoutProject=0');
    const everything = report + err.join('');
    expect(everything).not.toContain(SENTINEL_TEXT);
    expect(everything).not.toContain(SENTINEL_ID);
    expect(await recordCount()).toBe(before);
  });
});
