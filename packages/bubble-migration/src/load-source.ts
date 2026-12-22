import { readFile } from 'node:fs/promises';
import type { LandedRecord } from './contract';
import { parseExcludedEmails } from './accounts/exclusions';
import { assertLandingTarget } from './landing-guard';
import { openLandingStore } from './landing-store';
import { snapshotHash } from './meta';

type Reader = Pick<
  ReturnType<typeof openLandingStore>,
  'getRun' | 'assertNotAppDatabase' | 'readRecords' | 'close'
>;

export async function exclusions(): Promise<Set<string>> {
  try {
    return parseExcludedEmails(
      await readFile(new URL('../excluded-emails.txt', import.meta.url), 'utf8')
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
    throw error;
  }
}

/** Read only. In particular, never call beginRun (which inserts), bootstrap, or extract. */
export async function loadSource<K extends string>(
  runId: string,
  types: Record<K, string>,
  open: (url: string) => Reader = openLandingStore,
  env: NodeJS.ProcessEnv = process.env
): Promise<Record<K, LandedRecord[]>> {
  const url = assertLandingTarget(env.MIGRATION_LANDING_DATABASE_URL, env.DATABASE_URL);
  const store = open(url);
  try {
    await store.assertNotAppDatabase();
    const run = await store.getRun(runId);
    if (!run || run.status !== 'complete' || run.snapshotHash !== (await snapshotHash()))
      throw new Error('incomplete_or_stale_run');
    const data = {} as Record<K, LandedRecord[]>;
    for (const key of Object.keys(types) as K[]) {
      const type = types[key];
      const entry = run.typeCounts[type];
      if (entry?.status !== 'complete' || entry.apiTotal !== entry.landed)
        throw new Error('incomplete_type');
      const rows = await store.readRecords(runId, type);
      if (rows.length !== entry.landed) throw new Error('count_mismatch');
      data[key] = rows;
    }
    return data;
  } finally {
    await store.close();
  }
}
