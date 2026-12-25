import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { USAGE, UUID_PATTERN } from './cli-usage';
import type { CommandDeps } from './commands';
import { ExtractError, safeErrorText, type CaptionValue } from './contract';
import { assertLandingTarget } from './landing-guard';
import {
  CLIENT_COMPANY_TYPE,
  STRIPE_CUSTOMER_ID_CAPTION,
  buildReport,
  formatSummary,
  parseCustomer,
  parseOpenInvoice,
  renderFiles,
  type CustomerBalance,
  type OpenInvoice,
} from './stripe-balance';
import { stripeList } from './stripe-read';

const JOIN_FLAG = '--join-landing=';

export type StripeMode = 'live' | 'test';

/**
 * Only a restricted key is accepted; the prefix cannot prove it lacks write scopes. Read-only is
 * enforced by stripe-read.ts (GET literal, path allowlist, fixed host, no redirects). The reason
 * never echoes the key.
 */
export function modeFromKey(key: string | undefined): StripeMode {
  if (key === undefined || key === '') {
    throw new ExtractError('STRIPE_MIGRATION_READ_KEY is required');
  }
  if (key.startsWith('rk_live_')) return 'live';
  if (key.startsWith('rk_test_')) return 'test';
  throw new ExtractError(
    'STRIPE_MIGRATION_READ_KEY must be a restricted key (rk_live_ or rk_test_)'
  );
}

async function readCompanyCaptions(runId: string, deps: CommandDeps): Promise<CaptionValue[]> {
  const landingUrl = assertLandingTarget(
    deps.env('MIGRATION_LANDING_DATABASE_URL'),
    deps.env('DATABASE_URL')
  );
  const store = deps.openLandingStore(landingUrl);
  try {
    await store.assertNotAppDatabase();
    const entry = await store.getTypeEntry(runId, CLIENT_COMPANY_TYPE);
    if (entry?.status !== 'complete') {
      throw new ExtractError(`landing run ${runId} has no complete ${CLIENT_COMPANY_TYPE} extract`);
    }
    return await store.readCaptionValues(runId, CLIENT_COMPANY_TYPE, STRIPE_CUSTOMER_ID_CAPTION);
  } finally {
    await store.close();
  }
}

function parseAll<T>(
  items: readonly Record<string, unknown>[],
  parse: (item: Record<string, unknown>, index: number) => T | undefined
): T[] {
  return items.flatMap((item, index) => {
    const parsed = parse(item, index);
    return parsed === undefined ? [] : [parsed];
  });
}

export interface StripeBalances {
  customers: CustomerBalance[];
  invoices: OpenInvoice[];
}

/** Reads every customer and every open invoice from Stripe; GET-only through `stripeList`. */
export async function readStripeBalances(key: string, deps: CommandDeps): Promise<StripeBalances> {
  const read = { key, fetchImpl: deps.fetchImpl, sleep: deps.sleep };
  const rawCustomers = await stripeList(read, '/v1/customers', {
    'expand[]': 'data.invoice_credit_balance',
  });
  const rawInvoices = await stripeList(read, '/v1/invoices', { status: 'open' });
  return {
    customers: parseAll(rawCustomers, parseCustomer),
    invoices: parseAll(rawInvoices, parseOpenInvoice),
  };
}

async function runReport(
  joinRunId: string | undefined,
  mode: StripeMode,
  key: string,
  deps: CommandDeps
): Promise<void> {
  const values = joinRunId === undefined ? undefined : await readCompanyCaptions(joinRunId, deps);
  const { customers, invoices } = await readStripeBalances(key, deps);
  const report = buildReport({
    mode,
    customers,
    invoices,
    join:
      joinRunId === undefined || values === undefined ? undefined : { runId: joinRunId, values },
  });
  const dirName = `stripe-balance-${deps.now().toISOString().replaceAll(':', '-')}`;
  const dir = await deps.writeReportFiles(dirName, renderFiles(report, dirName));
  deps.out(formatSummary(report, dir));
}

/** Creates a new directory (never overwriting) under baseDir and writes each file owner-only. */
export async function writeReportFilesUnder(
  baseDir: string,
  dirName: string,
  files: readonly { name: string; content: string }[]
): Promise<string> {
  await mkdir(baseDir, { recursive: true });
  const dir = path.join(baseDir, dirName);
  await mkdir(dir, { mode: 0o700 });
  await Promise.all(
    files.map((file) => writeFile(path.join(dir, file.name), file.content, { mode: 0o600 }))
  );
  return dir;
}

export async function runStripeBalanceReport(
  args: readonly string[],
  deps: CommandDeps
): Promise<number> {
  const joinArgs = args.filter((a) => a.startsWith(JOIN_FLAG));
  const joinRunId = joinArgs[0]?.slice(JOIN_FLAG.length);
  const hasUnknownArg = args.length !== joinArgs.length;
  if (
    hasUnknownArg ||
    joinArgs.length > 1 ||
    (joinRunId !== undefined && !UUID_PATTERN.test(joinRunId))
  ) {
    deps.err(USAGE);
    return 2;
  }
  try {
    const key = deps.env('STRIPE_MIGRATION_READ_KEY');
    const mode = modeFromKey(key);
    await runReport(joinRunId, mode, key ?? '', deps);
    return 0;
  } catch (error) {
    deps.err(`${safeErrorText(error)}\n`);
    return 1;
  }
}
