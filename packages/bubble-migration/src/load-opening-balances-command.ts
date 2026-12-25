import { mapWithConcurrency } from '@balo/shared/async';
import { COMPANY_TYPE_KEY, USER_TYPE_KEY } from './accounts/captions';
import { parseExcludedEmails } from './accounts/exclusions';
import { planAccounts } from './accounts/plan-accounts';
import type { BalanceTarget, OpeningOutcome } from './balances/opening-balance-target';
import {
  OPENING_CURRENCY,
  planOpeningBalances,
  type Bucket,
  type LeftBehindReason,
  type OpeningBalancePlan,
  type RefusalReason,
} from './balances/plan-opening-balances';
import { USAGE, UUID_PATTERN } from './cli-usage';
import type { CommandDeps } from './commands';
import { ExtractError, safeErrorText } from './contract';
import { assertApplyTarget, assertLandingTarget, describeTargetRef } from './landing-guard';
import { readComplete } from './load-accounts-command';
import {
  CLIENT_COMPANY_TYPE,
  STRIPE_CUSTOMER_ID_CAPTION,
  buildReport,
  compareStrings,
  customerRefsOf,
  money,
  type BalanceReport,
  type CustomerRefs,
} from './stripe-balance';
import { modeFromKey, readStripeBalances } from './stripe-balance-command';
import type { PlanException } from './accounts/types';

const RUN_FLAG = '--run=';
const TARGET_REF_FLAG = '--target-ref=';
const CONFIRM_TOTAL_FLAG = '--confirm-total=';
const APPLY_FLAG = '--apply';
const MINOR_UNITS = /^\d+$/;

interface ApplyArgs {
  targetRef: string;
  confirmTotal: number;
}

interface LoadOpeningBalancesArgs {
  runId: string;
  /** Present only with `--apply`. */
  apply: ApplyArgs | undefined;
}

function flagValue(args: readonly string[], flag: string): string[] {
  return args.filter((a) => a.startsWith(flag)).map((a) => a.slice(flag.length));
}

/**
 * Undefined for anything but `--run=<uuid>` plus, together or not at all,
 * `--apply --target-ref=<ref> --confirm-total=<minor units>`.
 */
function parseArgs(args: readonly string[]): LoadOpeningBalancesArgs | undefined {
  const runs = flagValue(args, RUN_FLAG);
  const refs = flagValue(args, TARGET_REF_FLAG);
  const totals = flagValue(args, CONFIRM_TOTAL_FLAG);
  const applies = args.filter((a) => a === APPLY_FLAG);
  const known = runs.length + refs.length + totals.length + applies.length;
  const [runId] = runs;
  if (known !== args.length || runs.length !== 1 || applies.length > 1) return undefined;
  if (refs.length > 1 || totals.length > 1) return undefined;
  if (runId === undefined || !UUID_PATTERN.test(runId)) return undefined;
  const [ref] = refs;
  const [total] = totals;
  if (applies.length === 0) {
    return refs.length === 0 && totals.length === 0 ? { runId, apply: undefined } : undefined;
  }
  if (ref === undefined || ref.trim() === '') return undefined;
  if (total === undefined || !MINOR_UNITS.test(total)) return undefined;
  const confirmTotal = Number(total);
  if (!Number.isSafeInteger(confirmTotal)) return undefined;
  return { runId, apply: { targetRef: ref, confirmTotal } };
}

interface LandedAccounts {
  refs: CustomerRefs;
  accountExceptions: readonly PlanException[];
}

/** One landing store: the account plan's exceptions and the company to Stripe customer pairing. */
async function readLanded(
  runId: string,
  landingUrl: string,
  deps: CommandDeps
): Promise<LandedAccounts> {
  const store = deps.openLandingStore(landingUrl);
  try {
    await store.assertNotAppDatabase();
    const users = await readComplete(store, runId, USER_TYPE_KEY);
    const companies = await readComplete(store, runId, COMPANY_TYPE_KEY);
    const values = await store.readCaptionValues(
      runId,
      CLIENT_COMPANY_TYPE,
      STRIPE_CUSTOMER_ID_CAPTION
    );
    const plan = planAccounts({
      users,
      companies,
      excludedEmails: parseExcludedEmails(await deps.readExcludedEmails()),
    });
    return { refs: customerRefsOf(values), accountExceptions: plan.exceptions };
  } finally {
    await store.close();
  }
}

/** The Bubble ids of the companies that name a customer holding a balance. */
function bubbleIdsWithBalance(report: BalanceReport, refs: CustomerRefs): string[] {
  const holders = new Set(report.balances.map((row) => row.customerId));
  return refs.refs.filter((ref) => holders.has(ref.stripeCustomerId)).map((ref) => ref.bubbleId);
}

function moneyByCurrency(byCurrency: Readonly<Record<string, number>>): string {
  const entries = Object.entries(byCurrency).sort(([a], [b]) => compareStrings(a, b));
  if (entries.length === 0) return money(0, OPENING_CURRENCY);
  return entries.map(([currency, minor]) => `${currency} ${money(minor, currency)}`).join(', ');
}

function bucketLine(label: string, bucket: Bucket): string {
  return `${label}: ${bucket.customers} customers, ${bucket.companies} companies, ${moneyByCurrency(bucket.byCurrency)}`;
}

const LEFT_BEHIND_LABELS: Record<LeftBehindReason, string> = {
  no_company: 'left behind, no company',
  excluded: 'left behind, company excluded',
  no_member: 'left behind, company has no member',
  not_loaded: 'left behind, company not loaded',
};

const REFUSAL_LABELS: Record<RefusalReason, string> = {
  owes: 'refused, owes money',
  open_invoice: 'refused, open invoice',
  non_aud: 'refused, not AUD',
  unreadable_balance: 'refused, no AUD balance to post',
  shared_customer: 'refused, shared customer',
};

function entriesOf<K extends string>(record: Record<K, Bucket>): [K, Bucket][] {
  return (Object.keys(record) as K[]).map((key) => [key, record[key]]);
}

function formatPlan(
  plan: OpeningBalancePlan,
  heading: string,
  customersWithBalance: number
): string {
  const lines = [
    heading,
    `customers with a balance: ${customersWithBalance}`,
    `balance mismatches: ${plan.balanceMismatches}`,
    `${bucketLine('loaded', plan.loaded)}; total ${money(plan.totalMinor, OPENING_CURRENCY)}`,
    ...entriesOf(plan.leftBehind).map(([reason, bucket]) =>
      bucketLine(LEFT_BEHIND_LABELS[reason], bucket)
    ),
    ...entriesOf(plan.refused).map(([reason, bucket]) =>
      bucketLine(REFUSAL_LABELS[reason], bucket)
    ),
    ...plan.sharedCustomers.map(
      (shared, index) =>
        `shared customer ${index + 1}: ${shared.companies} companies, ${money(shared.amountMinor, OPENING_CURRENCY)}`
    ),
    `open invoices: ${plan.openInvoices.count}, remaining ${moneyByCurrency(plan.openInvoices.remainingByCurrency)}`,
  ];
  return `${lines.join('\n')}\n`;
}

function assertNothingRefused(plan: OpeningBalancePlan): void {
  const reasons = entriesOf(plan.refused)
    .filter(([, bucket]) => bucket.customers > 0)
    .map(([reason, bucket]) => `${reason} ${bucket.customers}`);
  if (reasons.length > 0) {
    throw new ExtractError(`apply refused: ${reasons.join(', ')}`);
  }
}

function assertTotalConfirmed(confirmTotal: number, plan: OpeningBalancePlan): void {
  if (confirmTotal !== plan.totalMinor) {
    throw new ExtractError(
      `--confirm-total ${confirmTotal} does not match the planned total ${plan.totalMinor}`
    );
  }
}

/** Posts one wallet at a time: each entry is its own transaction and a failure stops the rest. */
async function postAll(
  plan: OpeningBalancePlan,
  target: BalanceTarget
): Promise<Record<OpeningOutcome, number>> {
  const tally: Record<OpeningOutcome, number> = { created: 0, deduped: 0, conflict: 0 };
  await mapWithConcurrency(plan.loads, 1, async (load) => {
    tally[await target.postOpeningBalance(load)] += 1;
  });
  return tally;
}

async function run(parsed: LoadOpeningBalancesArgs, deps: CommandDeps): Promise<number> {
  const appUrl = deps.env('DATABASE_URL');
  const landingUrl = assertLandingTarget(deps.env('MIGRATION_LANDING_DATABASE_URL'), appUrl);
  // The apply guard comes before anything is read or opened, so a refused apply touches nothing.
  if (parsed.apply !== undefined) assertApplyTarget(parsed.apply.targetRef, appUrl);
  const ref = describeTargetRef(appUrl);
  const key = deps.env('STRIPE_MIGRATION_READ_KEY');
  const mode = modeFromKey(key);
  const { refs, accountExceptions } = await readLanded(parsed.runId, landingUrl, deps);
  const { customers, invoices } = await readStripeBalances(key ?? '', deps);
  const report = buildReport({ mode, customers, invoices });

  const handle = await deps.openBalanceTarget();
  try {
    const idMap = await handle.target.readCompanyIdMap(bubbleIdsWithBalance(report, refs));
    const plan = planOpeningBalances({ report, refs, accountExceptions, idMap });
    const label = parsed.apply === undefined ? 'dry run' : 'apply';
    const withBalance = new Set(report.balances.map((row) => row.customerId)).size;
    deps.out(
      formatPlan(
        plan,
        `load-opening-balances (${label}), Stripe ${mode}, target ${ref}`,
        withBalance
      )
    );
    if (parsed.apply === undefined) return 0;

    assertNothingRefused(plan);
    assertTotalConfirmed(parsed.apply.confirmTotal, plan);
    const tally = await postAll(plan, handle.target);
    deps.out(
      `applied: created ${tally.created}, deduped ${tally.deduped}, conflict ${tally.conflict}\n`
    );
    return tally.conflict > 0 ? 1 : 0;
  } finally {
    await handle.close();
  }
}

/**
 * Turns each landed company's Stripe credit into one opening `adjustment` entry on its wallet.
 * Without `--apply` it reads and prints only; it never writes to the target. With `--apply
 * --target-ref=<ref> --confirm-total=<minor units>` it posts once the target is proven, no
 * customer is refused, and the confirmed total equals the planned one. It prints counts and
 * totals only; every error goes through `safeErrorText`.
 */
export async function runLoadOpeningBalances(
  args: readonly string[],
  deps: CommandDeps
): Promise<number> {
  const parsed = parseArgs(args);
  if (parsed === undefined) {
    deps.err(USAGE);
    return 2;
  }
  try {
    return await run(parsed, deps);
  } catch (error) {
    deps.err(`${safeErrorText(error)}\n`);
    return 1;
  }
}
