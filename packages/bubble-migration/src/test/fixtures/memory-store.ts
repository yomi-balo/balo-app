import type {
  BeginRunInput,
  CaptionValue,
  LandedRecord,
  LandingStore,
  Manifest,
  RunRow,
  RunStatus,
  TermCaptions,
  TermRow,
  TypeEntry,
} from '../../contract';

interface StoredRun extends RunRow {
  finishedAt: Date | null;
}

export interface MemoryStore extends LandingStore {
  runs: Map<string, StoredRun>;
  records: Map<string, Map<string, LandedRecord>>;
  /** Every mutating method called, by name, in order. */
  writeCalls: string[];
  upsertCalls: { runId: string; typeKey: string; rows: readonly LandedRecord[] }[];
}

function copyRun(run: StoredRun): RunRow {
  return {
    id: run.id,
    startedAt: run.startedAt,
    status: run.status,
    snapshotHash: run.snapshotHash,
    typeCounts: structuredClone(run.typeCounts),
  };
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

export function createMemoryStore(): MemoryStore {
  const runs = new Map<string, StoredRun>();
  const records = new Map<string, Map<string, LandedRecord>>();
  const upsertCalls: MemoryStore['upsertCalls'] = [];
  const writeCalls: string[] = [];

  function requireRun(runId: string): StoredRun {
    const run = runs.get(runId);
    if (!run) throw new Error(`unknown run ${runId}`);
    return run;
  }

  return {
    runs,
    records,
    upsertCalls,
    writeCalls,
    assertNotAppDatabase: async () => undefined,
    bootstrap: async () => {
      writeCalls.push('bootstrap');
    },
    beginRun: async (input: BeginRunInput) => {
      writeCalls.push('beginRun');
      if (!runs.has(input.runId)) {
        const typeCounts: Manifest = {};
        for (const key of input.typeKeys) typeCounts[key] = { status: 'pending' };
        runs.set(input.runId, {
          id: input.runId,
          startedAt: input.startedAt,
          status: 'running',
          snapshotHash: input.snapshotHash,
          typeCounts,
          finishedAt: null,
        });
      }
      return copyRun(requireRun(input.runId));
    },
    setRunStatus: async (runId: string, status: RunStatus, finishedAt: Date | null) => {
      writeCalls.push('setRunStatus');
      const run = requireRun(runId);
      run.status = status;
      run.finishedAt = finishedAt;
    },
    setTypeEntry: async (runId: string, typeKey: string, entry: TypeEntry) => {
      writeCalls.push('setTypeEntry');
      requireRun(runId).typeCounts[typeKey] = { ...entry };
    },
    upsertRecords: async (runId: string, typeKey: string, rows: readonly LandedRecord[]) => {
      writeCalls.push('upsertRecords');
      upsertCalls.push({ runId, typeKey, rows });
      const bucketKey = `${runId}|${typeKey}`;
      const bucket = records.get(bucketKey) ?? new Map<string, LandedRecord>();
      for (const row of rows) bucket.set(row.bubbleId, row);
      records.set(bucketKey, bucket);
    },
    countRecords: async (runId: string, typeKey: string) =>
      records.get(`${runId}|${typeKey}`)?.size ?? 0,
    getTypeEntry: async (runId: string, typeKey: string) => {
      const entry = runs.get(runId)?.typeCounts[typeKey];
      return entry === undefined ? undefined : structuredClone(entry);
    },
    readCaptionValues: async (runId: string, typeKey: string, caption: string) => {
      const bucket = records.get(`${runId}|${typeKey}`);
      const values: CaptionValue[] = [];
      for (const row of bucket?.values() ?? []) {
        const raw = row.payload[caption];
        let value: string | null;
        if (typeof raw === 'string') value = raw;
        else value = raw === undefined || raw === null ? null : JSON.stringify(raw);
        values.push({ bubbleId: row.bubbleId, value });
      }
      return values.sort((a, b) => compareIds(a.bubbleId, b.bubbleId));
    },
    readTermRows: async (runId: string, typeKey: string, captions: TermCaptions) => {
      const bucket = records.get(`${runId}|${typeKey}`);
      const rows: (TermRow & { bubbleId: string })[] = [];
      for (const row of bucket?.values() ?? []) {
        const content = row.payload[captions.content];
        const project = row.payload[captions.project];
        rows.push({
          bubbleId: row.bubbleId,
          content: typeof content === 'string' ? content : null,
          locked: row.payload[captions.locked],
          projectId: typeof project === 'string' ? project : null,
        });
      }
      return rows
        .sort((a, b) => compareIds(a.bubbleId, b.bubbleId))
        .map(({ content, locked, projectId }) => ({ content, locked, projectId }));
    },
    readRecords: async (runId: string, typeKey: string) => {
      const bucket = records.get(`${runId}|${typeKey}`);
      return [...(bucket?.values() ?? [])].sort((a, b) => compareIds(a.bubbleId, b.bubbleId));
    },
    deleteRecords: async (runId: string, typeKey: string) => {
      writeCalls.push('deleteRecords');
      records.delete(`${runId}|${typeKey}`);
    },
    close: async () => undefined,
  };
}
