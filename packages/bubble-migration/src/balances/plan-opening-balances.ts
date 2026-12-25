import { COMPANY_TYPE_KEY } from '../accounts/captions';
import type { PlanException } from '../accounts/types';
import {
  compareStrings,
  type BalanceReport,
  type BalanceRow,
  type CustomerRef,
  type CustomerRefs,
  type InvoiceRow,
} from '../stripe-balance';

/**
 * Classifies every Stripe customer that holds a balance as loaded, left behind or refused, and
 * says what each wallet would be opened with. Pure: it reads nothing and writes nothing, and its
 * result carries counts and totals only, never a customer id, Bubble id, email or name.
 */

export const OPENING_CURRENCY = 'aud';

export type LeftBehindReason = 'no_company' | 'excluded' | 'no_member' | 'not_loaded';
export type RefusalReason =
  | 'owes'
  | 'open_invoice'
  | 'non_aud'
  | 'unreadable_balance'
  | 'shared_customer';

/** `byCurrency` is the net credit held: the negated sum of `balanceMinor`, so negative when the customer owes. */
export interface Bucket {
  customers: number;
  companies: number;
  byCurrency: Record<string, number>;
}

export interface OpeningLoad {
  bubbleCompanyId: string;
  companyId: string;
  amountMinor: number;
}

export interface OpeningBalancePlan {
  loads: OpeningLoad[];
  loaded: Bucket;
  totalMinor: number;
  leftBehind: Record<LeftBehindReason, Bucket>;
  refused: Record<RefusalReason, Bucket>;
  sharedCustomers: { companies: number; amountMinor: number }[];
  openInvoices: { count: number; remainingByCurrency: Record<string, number> };
  balanceMismatches: number;
}

export interface PlanOpeningBalancesInput {
  report: BalanceReport;
  refs: CustomerRefs;
  accountExceptions: readonly PlanException[];
  idMap: ReadonlyMap<string, string>;
}

const LEFT_BEHIND_ORDER = ['excluded', 'no_member', 'not_loaded'] as const;

function emptyBucket(): Bucket {
  return { customers: 0, companies: 0, byCurrency: {} };
}

function addToBucket(bucket: Bucket, rows: readonly BalanceRow[], companies: number): void {
  bucket.customers += 1;
  bucket.companies += companies;
  for (const row of rows) {
    bucket.byCurrency[row.currency] = (bucket.byCurrency[row.currency] ?? 0) - row.balanceMinor;
  }
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

/** The Bubble ids of the companies a plan exception of one of these kinds names. */
function companiesWith(
  exceptions: readonly PlanException[],
  kind: 'company_excluded' | 'company_no_member'
): Set<string> {
  return new Set(
    exceptions
      .filter((e) => e.kind === kind && e.bubbleType === COMPANY_TYPE_KEY)
      .map((e) => e.bubbleId)
  );
}

type CompanyState = LeftBehindReason | 'loadable';

function leftBehindReasonOf(states: readonly CompanyState[]): LeftBehindReason {
  return LEFT_BEHIND_ORDER.find((reason) => states.includes(reason)) ?? 'not_loaded';
}

function refusalsOf(
  rows: readonly BalanceRow[],
  invoices: readonly InvoiceRow[],
  named: boolean
): RefusalReason[] {
  const reasons: RefusalReason[] = [];
  if (named && rows.some((row) => row.kind === 'owed')) reasons.push('owes');
  const nonAud =
    rows.some((row) => row.currency !== OPENING_CURRENCY) ||
    invoices.some((invoice) => invoice.currency !== OPENING_CURRENCY);
  if (named && nonAud) reasons.push('non_aud');
  if (invoices.length > 0) reasons.push('open_invoice');
  const hasAudBalance = rows.some(
    (row) => row.source === 'balance' && row.currency === OPENING_CURRENCY
  );
  if (named && reasons.length === 0 && rows.length > 0 && !hasAudBalance) {
    reasons.push('unreadable_balance');
  }
  return reasons;
}

interface Lookups {
  excluded: ReadonlySet<string>;
  noMember: ReadonlySet<string>;
  idMap: ReadonlyMap<string, string>;
}

function stateOf(bubbleId: string, lookups: Lookups): CompanyState {
  if (lookups.excluded.has(bubbleId)) return 'excluded';
  if (lookups.noMember.has(bubbleId)) return 'no_member';
  return lookups.idMap.has(bubbleId) ? 'loadable' : 'not_loaded';
}

/** The credit a customer holds, positive, across the rows it has. */
function totalCredit(rows: readonly BalanceRow[]): number {
  return -rows.reduce((sum, row) => sum + row.balanceMinor, 0);
}

/** Loads the customer's AUD `balance` credit onto its one loadable company; a zero or owed figure is never posted. */
function addLoad(
  plan: OpeningBalancePlan,
  rows: readonly BalanceRow[],
  loadable: readonly CustomerRef[],
  idMap: ReadonlyMap<string, string>
): void {
  const [company] = loadable;
  const credit = rows.find((row) => row.source === 'balance' && row.currency === OPENING_CURRENCY);
  const companyId = company === undefined ? undefined : idMap.get(company.bubbleId);
  if (company === undefined || companyId === undefined || credit === undefined) return;
  const amountMinor = -credit.balanceMinor;
  if (amountMinor <= 0) return;
  plan.loads.push({ bubbleCompanyId: company.bubbleId, companyId, amountMinor });
  plan.totalMinor += amountMinor;
  addToBucket(plan.loaded, [credit], 1);
}

export function planOpeningBalances(input: PlanOpeningBalancesInput): OpeningBalancePlan {
  const { report, refs, accountExceptions, idMap } = input;
  const excluded = companiesWith(accountExceptions, 'company_excluded');
  const noMember = companiesWith(accountExceptions, 'company_no_member');
  const companiesOf = groupBy(refs.refs, (ref) => ref.stripeCustomerId);
  const rowsOf = groupBy(report.balances, (row) => row.customerId);
  const invoicesOf = groupBy(report.openInvoices, (row) => row.customerId);

  const plan: OpeningBalancePlan = {
    loads: [],
    loaded: emptyBucket(),
    totalMinor: 0,
    leftBehind: {
      no_company: emptyBucket(),
      excluded: emptyBucket(),
      no_member: emptyBucket(),
      not_loaded: emptyBucket(),
    },
    refused: {
      owes: emptyBucket(),
      open_invoice: emptyBucket(),
      non_aud: emptyBucket(),
      unreadable_balance: emptyBucket(),
      shared_customer: emptyBucket(),
    },
    sharedCustomers: [],
    openInvoices: {
      count: report.openInvoices.reduce((sum, row) => sum + row.openInvoices, 0),
      remainingByCurrency: {},
    },
    balanceMismatches: report.balanceMismatches.length,
  };
  for (const row of report.openInvoices) {
    const { remainingByCurrency } = plan.openInvoices;
    remainingByCurrency[row.currency] =
      (remainingByCurrency[row.currency] ?? 0) + row.amountRemainingMinor;
  }

  const lookups: Lookups = { excluded, noMember, idMap };
  const customerIds = new Set([...rowsOf.keys(), ...invoicesOf.keys()]);
  for (const customerId of [...customerIds].sort(compareStrings)) {
    const rows = rowsOf.get(customerId) ?? [];
    const invoices = invoicesOf.get(customerId) ?? [];
    const companies = companiesOf.get(customerId) ?? [];
    const states = companies.map((c) => stateOf(c.bubbleId, lookups));
    const loadable = companies.filter((_, index) => states[index] === 'loadable');
    const refusals = refusalsOf(rows, invoices, companies.length > 0);
    if (rows.length > 0 && loadable.length >= 2) {
      refusals.push('shared_customer');
      plan.sharedCustomers.push({ companies: loadable.length, amountMinor: totalCredit(rows) });
    }
    for (const reason of refusals) addToBucket(plan.refused[reason], rows, companies.length);
    if (rows.length === 0) continue;
    if (companies.length === 0) {
      addToBucket(plan.leftBehind.no_company, rows, 0);
    } else if (loadable.length === 0) {
      addToBucket(plan.leftBehind[leftBehindReasonOf(states)], rows, companies.length);
    } else if (refusals.length === 0) {
      addLoad(plan, rows, loadable, idMap);
    }
  }
  return plan;
}
