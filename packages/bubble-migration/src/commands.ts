import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { openAccountTarget, type AccountTargetHandle } from './accounts/account-target';
import { openBalanceTarget, type BalanceTargetHandle } from './balances/opening-balance-target';
import { createWorkosUsers, type WorkosUsers } from './accounts/workos-users';
import { USAGE, UUID_PATTERN } from './cli-usage';
import { fetchMeta } from './client';
import { ExtractError, safeErrorText, type LandingStore } from './contract';
import { createDataClient } from './data-client';
import { checkDrift, formatDriftReport, hasDrift, type TypeDrift } from './drift';
import { runExtraction } from './extract';
import { assertLandingTarget } from './landing-guard';
import { openLandingStore } from './landing-store';
import { runLoadAccounts } from './load-accounts-command';
import { runLoadOpeningBalances } from './load-opening-balances-command';
import { runTextCensus } from './text-census-command';
import { runStripeBalanceReport, writeReportFilesUnder } from './stripe-balance-command';
import { readMetaFile, readSnapshot, snapshotHash, writeSnapshot, type BubbleMeta } from './meta';

export type EnvName =
  | 'BUBBLE_API_TOKEN'
  | 'MIGRATION_LANDING_DATABASE_URL'
  | 'DATABASE_URL'
  | 'STRIPE_MIGRATION_READ_KEY'
  | 'WORKOS_API_KEY';

export interface CommandDeps {
  fetchMeta(): Promise<BubbleMeta>;
  readSnapshot(): Promise<BubbleMeta>;
  writeSnapshot(meta: BubbleMeta): Promise<void>;
  readLive(path: string): Promise<BubbleMeta>;
  out(text: string): void;
  err(text: string): void;
  env(name: EnvName): string | undefined;
  openLandingStore(url: string): LandingStore;
  fetchImpl: typeof fetch;
  sleep(ms: number): Promise<void>;
  now(): Date;
  newRunId(): string;
  snapshotHash(): Promise<string>;
  /** Writes the files into a new directory named `dirName` under the package's gitignored out/ and returns its absolute path. */
  writeReportFiles(
    dirName: string,
    files: readonly { name: string; content: string }[]
  ): Promise<string>;
  /** The contents of the gitignored `excluded-emails.txt`; empty when the file is absent. */
  readExcludedEmails(): Promise<string>;
  /** Loads `@balo/db` and connects: called only once every apply guard has passed. */
  openAccountTarget(): Promise<AccountTargetHandle>;
  /** Loads `@balo/db` and connects: the dry run calls it too, because it reads `id_map`. */
  openBalanceTarget(): Promise<BalanceTargetHandle>;
  createWorkosUsers(apiKey: string): Promise<WorkosUsers>;
}

const LIVE_FLAG = '--live=';
const RUN_FLAG = '--run=';

async function runSnapshot(deps: CommandDeps): Promise<number> {
  const meta = await deps.fetchMeta();
  await deps.writeSnapshot(meta);
  const types = Object.values(meta.types);
  const fields = types.reduce((sum, t) => sum + t.fields.length, 0);
  deps.out(`wrote ${types.length} types / ${fields} fields to schema/bubble-meta.snapshot.json\n`);
  return 0;
}

interface DriftPass {
  snapshot: BubbleMeta;
  results: TypeDrift[];
}

/** Prints the drift report; the snapshot and per-type results when the live schema still matches it. */
async function driftGate(live: BubbleMeta, deps: CommandDeps): Promise<DriftPass | undefined> {
  const snapshot = await deps.readSnapshot();
  const results = checkDrift(live, snapshot);
  const report = formatDriftReport(results);
  if (hasDrift(results)) {
    deps.err(report);
    return undefined;
  }
  deps.out(report);
  return { snapshot, results };
}

async function runCheckDrift(args: readonly string[], deps: CommandDeps): Promise<number> {
  const livePath = args.find((a) => a.startsWith(LIVE_FLAG))?.slice(LIVE_FLAG.length);
  const live = livePath ? await deps.readLive(livePath) : await deps.fetchMeta();
  return (await driftGate(live, deps)) === undefined ? 1 : 0;
}

/** Redaction matches Bubble's caption keys, so rows must come back keyed by caption. */
function assertCaptionKeys(live: BubbleMeta): void {
  if (live.app_data.use_captions_for_get !== true) {
    throw new ExtractError(
      'Bubble is not returning caption-keyed rows (use_captions_for_get is not true); redaction cannot be trusted'
    );
  }
}

/** A field added since the snapshot has not been reviewed for redaction, so the run stops. */
function assertNoUnreviewedFields(results: readonly TypeDrift[]): void {
  const added = results.filter((r) => r.added.length > 0);
  if (added.length === 0) return;
  const named = added.map((r) => `${r.key} (${r.added.length})`).join(', ');
  throw new ExtractError(
    `new Bubble fields since the snapshot: ${named}; re-run snapshot and review redaction`
  );
}

async function landAll(
  runId: string,
  token: string,
  landingUrl: string,
  pass: DriftPass,
  deps: CommandDeps
): Promise<number> {
  const store = deps.openLandingStore(landingUrl);
  try {
    await store.assertNotAppDatabase();
    await store.bootstrap();
    const client = createDataClient({ token, fetchImpl: deps.fetchImpl, sleep: deps.sleep });
    const outcome = await runExtraction({
      runId,
      snapshotHash: await deps.snapshotHash(),
      store,
      client,
      now: deps.now,
      out: deps.out,
      snapshot: pass.snapshot,
      notExposed: new Set(pass.results.filter((r) => r.status === 'not_exposed').map((r) => r.key)),
    });
    return outcome === 'complete' ? 0 : 1;
  } finally {
    await store.close();
  }
}

async function runExtract(args: readonly string[], deps: CommandDeps): Promise<number> {
  const requested = args.find((a) => a.startsWith(RUN_FLAG))?.slice(RUN_FLAG.length);
  if (requested !== undefined && !UUID_PATTERN.test(requested)) {
    deps.err(USAGE);
    return 2;
  }
  const runId = requested ?? deps.newRunId();
  if (requested === undefined) deps.out(`run id ${runId}\n`);
  try {
    const token = deps.env('BUBBLE_API_TOKEN');
    if (token === undefined || token === '') {
      deps.err('BUBBLE_API_TOKEN is required\n');
      return 1;
    }
    const landingUrl = assertLandingTarget(
      deps.env('MIGRATION_LANDING_DATABASE_URL'),
      deps.env('DATABASE_URL')
    );
    const live = await deps.fetchMeta();
    assertCaptionKeys(live);
    const pass = await driftGate(live, deps);
    if (pass === undefined) return 1;
    assertNoUnreviewedFields(pass.results);
    return await landAll(runId, token, landingUrl, pass, deps);
  } catch (error) {
    deps.err(`${safeErrorText(error)}\n`);
    return 1;
  }
}

export async function runCommand(argv: readonly string[], deps: CommandDeps): Promise<number> {
  const [command, ...args] = argv.filter((a) => a !== '--');
  try {
    if (command === 'snapshot') return await runSnapshot(deps);
    if (command === 'check-drift') return await runCheckDrift(args, deps);
    if (command === 'extract') return await runExtract(args, deps);
    if (command === 'stripe-balance-report') return await runStripeBalanceReport(args, deps);
    if (command === 'text-census') return await runTextCensus(args, deps);
    if (command === 'load-accounts') return await runLoadAccounts(args, deps);
    if (command === 'load-opening-balances') return await runLoadOpeningBalances(args, deps);
    deps.err(USAGE);
    return 2;
  } catch (error) {
    deps.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

const OUT_DIR = fileURLToPath(new URL('../out/', import.meta.url));
const EXCLUDED_EMAILS_FILE = fileURLToPath(new URL('../excluded-emails.txt', import.meta.url));

async function readExcludedEmailsFile(): Promise<string> {
  try {
    return await readFile(EXCLUDED_EMAILS_FILE, 'utf8');
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return '';
    throw error;
  }
}

function sleepFor(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function defaultDeps(): CommandDeps {
  return {
    fetchMeta: () => fetchMeta(),
    readSnapshot: () => readSnapshot(),
    writeSnapshot: (meta) => writeSnapshot(meta),
    readLive: (path) => readMetaFile(path),
    out: (text) => {
      process.stdout.write(text);
    },
    err: (text) => {
      process.stderr.write(text);
    },
    env: (name) => process.env[name],
    openLandingStore: (url) => openLandingStore(url),
    fetchImpl: fetch,
    sleep: sleepFor,
    now: () => new Date(),
    newRunId: () => randomUUID(),
    snapshotHash: () => snapshotHash(),
    writeReportFiles: (dirName, files) => writeReportFilesUnder(OUT_DIR, dirName, files),
    readExcludedEmails: () => readExcludedEmailsFile(),
    openAccountTarget: () => openAccountTarget(),
    openBalanceTarget: () => openBalanceTarget(),
    createWorkosUsers: (apiKey) => createWorkosUsers(apiKey, sleepFor),
  };
}
