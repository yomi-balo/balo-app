export type TypeStatus = 'complete' | 'not_exposed' | 'failed' | 'pending';

export interface TypeEntry {
  status: TypeStatus;
  apiTotal?: number;
  landed?: number;
}

/** Keyed by `InventoryType.key`, verbatim. */
export type Manifest = Record<string, TypeEntry>;

export type RunStatus = 'running' | 'complete' | 'failed';

export interface RunRow {
  id: string;
  startedAt: Date;
  status: RunStatus;
  /** sha256 over the snapshot file and the extraction inventory, so a resume only continues under both. */
  snapshotHash: string;
  typeCounts: Manifest;
}

export interface LandedRecord {
  bubbleId: string;
  createdDate: Date;
  modifiedDate: Date | null;
  payload: Record<string, unknown>;
}

export interface BeginRunInput {
  runId: string;
  startedAt: Date;
  snapshotHash: string;
  typeKeys: readonly string[];
}

export interface CaptionValue {
  bubbleId: string;
  value: string | null;
}

/** One per-term row: its content, the raw `Locked` value and the linked project's bubble id. */
export interface TermRow {
  content: string | null;
  /** Raw jsonb, so a boolean `true` and the string `"true"` stay distinct. */
  locked: unknown;
  projectId: string | null;
}

export interface TermCaptions {
  content: string;
  locked: string;
  project: string;
}

export interface LandingStore {
  /** Throws an ExtractError when the connected database already carries the application's schema. */
  assertNotAppDatabase(): Promise<void>;
  bootstrap(): Promise<void>;
  /** Inserts the run when absent (every key `pending`) and returns the stored row. */
  beginRun(input: BeginRunInput): Promise<RunRow>;
  setRunStatus(runId: string, status: RunStatus, finishedAt: Date | null): Promise<void>;
  setTypeEntry(runId: string, typeKey: string, entry: TypeEntry): Promise<void>;
  upsertRecords(runId: string, typeKey: string, rows: readonly LandedRecord[]): Promise<void>;
  countRecords(runId: string, typeKey: string): Promise<number>;
  /** The run's manifest entry for the type; undefined when the run or the key is absent. */
  getTypeEntry(runId: string, typeKey: string): Promise<TypeEntry | undefined>;
  /** One payload caption per row of the type, ordered by bubble id; null when the row lacks it. */
  readCaptionValues(runId: string, typeKey: string, caption: string): Promise<CaptionValue[]>;
  /** Content, locked and project link per row of a per-term type, ordered by bubble id. */
  readTermRows(runId: string, typeKey: string, captions: TermCaptions): Promise<TermRow[]>;
  /** Every landed record of the type, whole, ordered by bubble id. */
  readRecords(runId: string, typeKey: string): Promise<LandedRecord[]>;
  /** Removes every row landed for the type in this run, so a re-extract starts from nothing. */
  deleteRecords(runId: string, typeKey: string): Promise<void>;
  close(): Promise<void>;
}

/** Carries a message this package wrote itself, so it is safe to print. */
export class ExtractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExtractError';
  }
}

/** Foreign messages (e.g. postgres-js) can echo input values, so only the error name and code are printed. */
export function safeErrorText(error: unknown): string {
  if (error instanceof ExtractError) return error.message;
  if (typeof error !== 'object' || error === null) return 'unexpected error';
  const { name, code } = error as { name?: unknown; code?: unknown };
  const label = typeof name === 'string' && name.length > 0 ? name : 'error';
  return typeof code === 'string' ? `unexpected ${label} ${code}` : `unexpected ${label}`;
}
