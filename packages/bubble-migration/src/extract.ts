import { mapWithConcurrency } from '@balo/shared/async';
import {
  ExtractError,
  safeErrorText,
  type LandingStore,
  type RunRow,
  type TypeEntry,
} from './contract';
import { MAX_CONCURRENT_REQUESTS, type DataClient } from './data-client';
import { extractType } from './extract-type';
import { EXTRACT_TYPES, type InventoryType } from './inventory';
import type { BubbleMeta } from './meta';
import { redactionKeys } from './redact';

export interface RunExtractionOptions {
  runId: string;
  snapshotHash: string;
  store: LandingStore;
  client: DataClient;
  now(): Date;
  out(text: string): void;
  /** The reviewed snapshot; its captions feed redaction. */
  snapshot: BubbleMeta;
  /** Type keys live /meta `get` does not list. They are recorded as `not_exposed` and never requested. */
  notExposed: ReadonlySet<string>;
  types?: readonly InventoryType[];
}

function describeEntry(type: InventoryType, entry: TypeEntry, failureText?: string): string {
  const counts = `${entry.landed ?? 0}/${entry.apiTotal ?? 0}`;
  const suffix = failureText === undefined ? '' : ` — ${failureText}`;
  return `${type.display} [${type.key}]: ${entry.status} ${counts}${suffix}\n`;
}

async function extractOne(
  type: InventoryType,
  run: RunRow,
  keys: ReadonlySet<string>,
  options: RunExtractionOptions
): Promise<TypeEntry> {
  const { store, client, out, runId } = options;
  let entry: TypeEntry = { status: 'failed' };
  let failureText: string | undefined;
  try {
    // Rows from an earlier failed attempt must not count towards this one.
    await store.deleteRecords(runId, type.key);
    entry = await extractType(type, {
      runId,
      upperBound: run.startedAt,
      client,
      store,
      redactionKeys: keys,
      out,
    });
  } catch (error) {
    failureText = safeErrorText(error);
  }
  await store.setTypeEntry(runId, type.key, entry);
  out(describeEntry(type, entry, failureText));
  return entry;
}

async function recordNotExposed(
  type: InventoryType,
  options: RunExtractionOptions
): Promise<TypeEntry> {
  const entry: TypeEntry = { status: 'not_exposed' };
  await options.store.deleteRecords(options.runId, type.key);
  await options.store.setTypeEntry(options.runId, type.key, entry);
  options.out(describeEntry(type, entry));
  return entry;
}

function requireKeys(
  keysByType: ReadonlyMap<string, ReadonlySet<string>>,
  type: InventoryType
): ReadonlySet<string> {
  const keys = keysByType.get(type.key);
  if (keys === undefined) throw new ExtractError(`${type.key}: no redaction keys resolved`);
  return keys;
}

/** Resumable: types already `complete` in the stored run are skipped, and the original cut-off is reused. */
export async function runExtraction(options: RunExtractionOptions): Promise<'complete' | 'failed'> {
  const { runId, store, now, out, snapshot, types = EXTRACT_TYPES } = options;
  const unlisted = options.notExposed;
  const keysByType = new Map(types.map((type) => [type.key, redactionKeys(type, snapshot)]));
  const run = await store.beginRun({
    runId,
    startedAt: now(),
    snapshotHash: options.snapshotHash,
    typeKeys: types.map((type) => type.key),
  });
  if (run.snapshotHash !== options.snapshotHash) {
    throw new ExtractError(
      `snapshot or inventory changed since run ${runId} started; start a new run`
    );
  }
  await store.setRunStatus(runId, 'running', null);
  out(`extract run ${runId}\n`);

  const todo = types.filter((type) => run.typeCounts[type.key]?.status !== 'complete');
  for (const type of types) {
    if (!todo.includes(type)) out(`${type.display} [${type.key}]: skipped (already complete)\n`);
  }

  const entries = await mapWithConcurrency(todo, MAX_CONCURRENT_REQUESTS, (type) =>
    unlisted.has(type.key)
      ? recordNotExposed(type, options)
      : extractOne(type, run, requireKeys(keysByType, type), options)
  );

  const failed = entries.filter((entry) => entry.status === 'failed').length;
  const notExposed = entries.filter((entry) => entry.status === 'not_exposed').length;
  const complete = types.length - failed - notExposed;
  const final = failed === 0 ? 'complete' : 'failed';
  await store.setRunStatus(runId, final, now());
  out(`${complete} complete / ${notExposed} not exposed / ${failed} failed\n`);
  return final;
}
