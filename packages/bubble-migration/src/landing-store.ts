import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import {
  ExtractError,
  type BeginRunInput,
  type CaptionValue,
  type LandedRecord,
  type LandingStore,
  type Manifest,
  type RunRow,
  type RunStatus,
  type TermCaptions,
  type TermRow,
  type TypeEntry,
} from './contract';

const SCHEMA_PATH = fileURLToPath(new URL('../schema/bubble-raw.sql', import.meta.url));

interface RunDbRow {
  id: string;
  started_at: Date;
  status: RunStatus;
  snapshot_hash: string;
  type_counts: Manifest;
}

function toRunRow(row: RunDbRow): RunRow {
  return {
    id: row.id,
    startedAt: row.started_at,
    status: row.status,
    snapshotHash: row.snapshot_hash,
    typeCounts: row.type_counts,
  };
}

/** Opens the raw landing store. `prepare: false` keeps it safe behind a transaction pooler. */
export function openLandingStore(url: string): LandingStore & {
  getRun(runId: string): Promise<RunRow | undefined>;
} {
  const sql = postgres(url, { max: 2, prepare: false, onnotice: () => undefined });

  return {
    async assertNotAppDatabase(): Promise<void> {
      const [row] = await sql<{ migrations: string | null; users: string | null }[]>`
        SELECT to_regclass('drizzle.__drizzle_migrations')::text AS migrations,
               to_regclass('public.users')::text AS users`;
      if (row !== undefined && (row.migrations !== null || row.users !== null)) {
        throw new ExtractError(
          'MIGRATION_LANDING_DATABASE_URL points at a database that has the application schema'
        );
      }
    },

    async getRun(runId: string): Promise<RunRow | undefined> {
      const [row] = await sql<RunDbRow[]>`
        SELECT id, started_at, status, snapshot_hash, type_counts
        FROM bubble_raw.runs WHERE id = ${runId}`;
      return row && toRunRow(row);
    },

    async bootstrap(): Promise<void> {
      await sql.unsafe(await readFile(SCHEMA_PATH, 'utf8'));
    },

    async beginRun(input: BeginRunInput): Promise<RunRow> {
      const pending: Manifest = {};
      for (const key of input.typeKeys) pending[key] = { status: 'pending' };
      await sql`
        INSERT INTO bubble_raw.runs (id, started_at, status, snapshot_hash, type_counts)
        VALUES (${input.runId}, ${input.startedAt}, 'running', ${input.snapshotHash}, ${JSON.stringify(pending)}::text::jsonb)
        ON CONFLICT (id) DO NOTHING`;
      const [row] = await sql<RunDbRow[]>`
        SELECT id, started_at, status, snapshot_hash, type_counts
        FROM bubble_raw.runs WHERE id = ${input.runId}`;
      if (row === undefined) throw new Error('run row missing after insert');
      return toRunRow(row);
    },

    async setRunStatus(runId: string, status: RunStatus, finishedAt: Date | null): Promise<void> {
      await sql`
        UPDATE bubble_raw.runs SET status = ${status}, finished_at = ${finishedAt}
        WHERE id = ${runId}`;
    },

    async setTypeEntry(runId: string, typeKey: string, entry: TypeEntry): Promise<void> {
      await sql`
        UPDATE bubble_raw.runs
        SET type_counts = type_counts || jsonb_build_object(${typeKey}::text, ${JSON.stringify(entry)}::text::jsonb)
        WHERE id = ${runId}`;
    },

    async upsertRecords(
      runId: string,
      typeKey: string,
      rows: readonly LandedRecord[]
    ): Promise<void> {
      if (rows.length === 0) return;
      const ids = rows.map((row) => row.bubbleId);
      const created = rows.map((row) => row.createdDate.toISOString());
      const modified = rows.map((row) => row.modifiedDate?.toISOString() ?? null);
      const payloads = rows.map((row) => JSON.stringify(row.payload));
      await sql`
        INSERT INTO bubble_raw.records
          (run_id, bubble_type, bubble_id, created_date, modified_date, payload)
        SELECT ${runId}::uuid, ${typeKey}::text, t.id, t.created::timestamptz,
               t.modified::timestamptz, t.payload::jsonb
        FROM unnest(${ids}::text[], ${created}::text[], ${modified}::text[], ${payloads}::text[])
          AS t(id, created, modified, payload)
        ON CONFLICT (run_id, bubble_type, bubble_id) DO UPDATE SET
          created_date = EXCLUDED.created_date,
          modified_date = EXCLUDED.modified_date,
          payload = EXCLUDED.payload,
          extracted_at = now()`;
    },

    async countRecords(runId: string, typeKey: string): Promise<number> {
      const [row] = await sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM bubble_raw.records
        WHERE run_id = ${runId} AND bubble_type = ${typeKey}`;
      return row?.n ?? 0;
    },

    async getTypeEntry(runId: string, typeKey: string): Promise<TypeEntry | undefined> {
      const [row] = await sql<{ entry: TypeEntry | null }[]>`
        SELECT type_counts -> ${typeKey}::text AS entry
        FROM bubble_raw.runs WHERE id = ${runId}`;
      return row?.entry ?? undefined;
    },

    async readCaptionValues(
      runId: string,
      typeKey: string,
      caption: string
    ): Promise<CaptionValue[]> {
      const rows = await sql<{ bubble_id: string; value: string | null }[]>`
        SELECT bubble_id, payload ->> ${caption}::text AS value
        FROM bubble_raw.records
        WHERE run_id = ${runId} AND bubble_type = ${typeKey}
        ORDER BY bubble_id`;
      return rows.map((row) => ({ bubbleId: row.bubble_id, value: row.value }));
    },

    async readTermRows(runId: string, typeKey: string, captions: TermCaptions): Promise<TermRow[]> {
      const rows = await sql<{ content: string | null; locked: unknown; project: string | null }[]>`
        SELECT payload ->> ${captions.content}::text AS content,
               payload -> ${captions.locked}::text AS locked,
               payload ->> ${captions.project}::text AS project
        FROM bubble_raw.records
        WHERE run_id = ${runId} AND bubble_type = ${typeKey}
        ORDER BY bubble_id`;
      return rows.map((row) => ({
        content: row.content,
        locked: row.locked,
        projectId: row.project,
      }));
    },

    async readRecords(runId: string, typeKey: string): Promise<LandedRecord[]> {
      const rows = await sql<
        {
          bubble_id: string;
          created_date: Date;
          modified_date: Date | null;
          payload: Record<string, unknown>;
        }[]
      >`
        SELECT bubble_id, created_date, modified_date, payload
        FROM bubble_raw.records
        WHERE run_id = ${runId} AND bubble_type = ${typeKey}
        ORDER BY bubble_id`;
      return rows.map((row) => ({
        bubbleId: row.bubble_id,
        createdDate: row.created_date,
        modifiedDate: row.modified_date,
        payload: row.payload,
      }));
    },

    async deleteRecords(runId: string, typeKey: string): Promise<void> {
      await sql`
        DELETE FROM bubble_raw.records
        WHERE run_id = ${runId} AND bubble_type = ${typeKey}`;
    },

    async close(): Promise<void> {
      await sql.end({ timeout: 5 });
    },
  };
}
