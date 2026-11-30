import type {
  BeginRunInput,
  LandedRecord,
  LandingStore,
  Manifest,
  RunRow,
  RunStatus,
  TypeEntry,
} from '../../contract';

interface StoredRun extends RunRow {
  finishedAt: Date | null;
}

export interface MemoryStore extends LandingStore {
  runs: Map<string, StoredRun>;
  records: Map<string, Map<string, LandedRecord>>;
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

export function createMemoryStore(): MemoryStore {
  const runs = new Map<string, StoredRun>();
  const records = new Map<string, Map<string, LandedRecord>>();
  const upsertCalls: MemoryStore['upsertCalls'] = [];

  function requireRun(runId: string): StoredRun {
    const run = runs.get(runId);
    if (!run) throw new Error(`unknown run ${runId}`);
    return run;
  }

  return {
    runs,
    records,
    upsertCalls,
    assertNotAppDatabase: async () => undefined,
    bootstrap: async () => undefined,
    beginRun: async (input: BeginRunInput) => {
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
      const run = requireRun(runId);
      run.status = status;
      run.finishedAt = finishedAt;
    },
    setTypeEntry: async (runId: string, typeKey: string, entry: TypeEntry) => {
      requireRun(runId).typeCounts[typeKey] = { ...entry };
    },
    upsertRecords: async (runId: string, typeKey: string, rows: readonly LandedRecord[]) => {
      upsertCalls.push({ runId, typeKey, rows });
      const bucketKey = `${runId}|${typeKey}`;
      const bucket = records.get(bucketKey) ?? new Map<string, LandedRecord>();
      for (const row of rows) bucket.set(row.bubbleId, row);
      records.set(bucketKey, bucket);
    },
    countRecords: async (runId: string, typeKey: string) =>
      records.get(`${runId}|${typeKey}`)?.size ?? 0,
    deleteRecords: async (runId: string, typeKey: string) => {
      records.delete(`${runId}|${typeKey}`);
    },
    close: async () => undefined,
  };
}
