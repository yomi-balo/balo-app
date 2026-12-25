import type { CaptionValue } from './contract';
import { ExtractError } from './contract';

export const STRIPE_CUSTOMER_ID_CAPTION = '🤑 Stripe: Customer ID';
export const CLIENT_COMPANY_TYPE = '👥profile:clientcompany';

const ZERO_DECIMAL: ReadonlySet<string> = new Set([
  'bif',
  'clp',
  'djf',
  'gnf',
  'jpy',
  'kmf',
  'krw',
  'mga',
  'pyg',
  'rwf',
  'ugx',
  'vnd',
  'vuv',
  'xaf',
  'xof',
  'xpf',
]);
const THREE_DECIMAL: ReadonlySet<string> = new Set(['bhd', 'jod', 'kwd', 'omr', 'tnd']);

export type BalanceKind = 'credit' | 'owed';
export type BalanceSource = 'balance' | 'invoice_credit_balance';
export type JoinReason = 'no_customer_id' | 'not_in_stripe';

export interface CustomerBalance {
  id: string;
  balance: number;
  currency: string | null;
  /** Stripe's `invoice_credit_balance`, in its own sign (positive is credit); null when the field is absent. */
  invoiceCreditBalance: Readonly<Record<string, number>> | null;
}

export interface OpenInvoice {
  customer: string;
  currency: string;
  amountDue: number;
  amountRemaining: number;
}

export interface BalanceRow {
  customerId: string;
  currency: string;
  /** Normalised to the `balance` convention: negative is credit, positive is owed. */
  balanceMinor: number;
  kind: BalanceKind;
  source: BalanceSource;
}

export interface InvoiceRow {
  customerId: string;
  currency: string;
  openInvoices: number;
  amountDueMinor: number;
  amountRemainingMinor: number;
}

export interface CurrencyTotals {
  currency: string;
  creditCustomers: number;
  creditTotalMinor: number;
  owedCustomers: number;
  owedTotalMinor: number;
  openInvoiceCustomers: number;
  openRemainingMinor: number;
}

export interface CompanyWithoutCustomer {
  bubbleId: string;
  stripeCustomerId: string;
  reason: JoinReason;
}

export interface MismatchRow {
  customerId: string;
  currency: string;
  balanceMinor: number;
  /** The credit map's figure for the default currency as Stripe signs it (0 when the key is absent). */
  invoiceCreditRawMinor: number;
  /** The same figure negated to the `balance` convention. */
  invoiceCreditBalanceMinor: number;
}

export type DuplicateRef = CustomerRef;

export interface JoinResult {
  runId: string;
  balancesWithoutCompany: BalanceRow[];
  companiesWithoutCustomer: CompanyWithoutCustomer[];
  duplicateCustomerRefs: number;
  duplicateRefs: DuplicateRef[];
}

export interface BalanceReport {
  mode: 'live' | 'test';
  customersScanned: number;
  balanceMismatches: MismatchRow[];
  balances: BalanceRow[];
  openInvoices: InvoiceRow[];
  currencies: CurrencyTotals[];
  join: JoinResult | undefined;
}

export interface ReportFile {
  name: string;
  content: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shapeError(path: string): ExtractError {
  return new ExtractError(`Stripe response has an unexpected shape: ${path}`);
}

function requireInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw shapeError(path);
  return value;
}

function parseCreditMap(value: unknown, path: string): Record<string, number> | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) throw shapeError(path);
  const map: Record<string, number> = {};
  for (const [currency, amount] of Object.entries(value)) {
    map[currency.toLowerCase()] = requireInteger(amount, `${path}.${currency}`);
  }
  return map;
}

/** Picks id, balance, currency and the credit map only; no other customer field is read. */
export function parseCustomer(
  item: Record<string, unknown>,
  index: number
): CustomerBalance | undefined {
  const path = `$.data[${index}]`;
  if (item['deleted'] === true) return undefined;
  const { id } = item;
  if (typeof id !== 'string') throw shapeError(`${path}.id`);
  const balance = requireInteger(item['balance'] ?? 0, `${path}.balance`);
  const rawCurrency = item['currency'];
  if (rawCurrency !== undefined && rawCurrency !== null && typeof rawCurrency !== 'string') {
    throw shapeError(`${path}.currency`);
  }
  const currency = typeof rawCurrency === 'string' ? rawCurrency.toLowerCase() : null;
  if (balance !== 0 && currency === null) {
    throw new ExtractError(`Stripe ${path} has a balance but no currency`);
  }
  return {
    id,
    balance,
    currency,
    invoiceCreditBalance: parseCreditMap(
      item['invoice_credit_balance'],
      `${path}.invoice_credit_balance`
    ),
  };
}

export function parseOpenInvoice(item: Record<string, unknown>, index: number): OpenInvoice {
  const path = `$.data[${index}]`;
  const { customer, currency } = item;
  if (typeof customer !== 'string') throw shapeError(`${path}.customer`);
  if (item['status'] !== 'open') throw shapeError(`${path}.status`);
  if (typeof currency !== 'string') throw shapeError(`${path}.currency`);
  return {
    customer,
    currency: currency.toLowerCase(),
    amountDue: requireInteger(item['amount_due'], `${path}.amount_due`),
    amountRemaining: requireInteger(item['amount_remaining'], `${path}.amount_remaining`),
  };
}

function kindOf(balanceMinor: number): BalanceKind {
  return balanceMinor < 0 ? 'credit' : 'owed';
}

interface CustomerRows {
  rows: BalanceRow[];
  mismatch: MismatchRow | undefined;
}

/**
 * One row per non-zero currency. The default currency always comes from `balance`; the credit map
 * (opposite sign) only adds the other currencies and is cross-checked against `balance`.
 */
function rowsForCustomer(customer: CustomerBalance): CustomerRows {
  const rows: BalanceRow[] = [];
  let mismatch: MismatchRow | undefined;
  if (customer.balance !== 0 && customer.currency !== null) {
    rows.push({
      customerId: customer.id,
      currency: customer.currency,
      balanceMinor: customer.balance,
      kind: kindOf(customer.balance),
      source: 'balance',
    });
  }
  const credits = customer.invoiceCreditBalance;
  if (credits !== null && customer.currency !== null) {
    const raw = credits[customer.currency] ?? 0;
    if (-raw !== customer.balance) {
      mismatch = {
        customerId: customer.id,
        currency: customer.currency,
        balanceMinor: customer.balance,
        invoiceCreditRawMinor: raw,
        invoiceCreditBalanceMinor: -raw + 0,
      };
    }
  }
  for (const [currency, amount] of Object.entries(credits ?? {})) {
    const normalised = -amount;
    if (currency !== customer.currency && amount !== 0) {
      rows.push({
        customerId: customer.id,
        currency,
        balanceMinor: normalised,
        kind: kindOf(normalised),
        source: 'invoice_credit_balance',
      });
    }
  }
  return { rows, mismatch };
}

export function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function aggregateInvoices(invoices: readonly OpenInvoice[]): InvoiceRow[] {
  const byKey = new Map<string, InvoiceRow>();
  for (const invoice of invoices) {
    const key = `${invoice.customer}|${invoice.currency}`;
    const row = byKey.get(key) ?? {
      customerId: invoice.customer,
      currency: invoice.currency,
      openInvoices: 0,
      amountDueMinor: 0,
      amountRemainingMinor: 0,
    };
    row.openInvoices += 1;
    row.amountDueMinor += invoice.amountDue;
    row.amountRemainingMinor += invoice.amountRemaining;
    byKey.set(key, row);
  }
  return [...byKey.values()].sort(
    (a, b) => compareStrings(a.customerId, b.customerId) || compareStrings(a.currency, b.currency)
  );
}

function totalsFor(
  currencies: readonly string[],
  balances: readonly BalanceRow[],
  openInvoices: readonly InvoiceRow[]
): CurrencyTotals[] {
  return currencies.map((currency) => {
    const credit = balances.filter((b) => b.currency === currency && b.kind === 'credit');
    const owed = balances.filter((b) => b.currency === currency && b.kind === 'owed');
    const invoices = openInvoices.filter((i) => i.currency === currency);
    return {
      currency,
      creditCustomers: credit.length,
      creditTotalMinor: -credit.reduce((sum, b) => sum + b.balanceMinor, 0),
      owedCustomers: owed.length,
      owedTotalMinor: owed.reduce((sum, b) => sum + b.balanceMinor, 0),
      openInvoiceCustomers: invoices.length,
      openRemainingMinor: invoices.reduce((sum, i) => sum + i.amountRemainingMinor, 0),
    };
  });
}

export interface CustomerRef {
  stripeCustomerId: string;
  bubbleId: string;
}

export interface CustomerRefs {
  refs: CustomerRef[];
  /** Bubble ids of companies whose caption value is blank. */
  withoutId: string[];
}

/** One entry per company, in order; a blank or missing caption value gives an empty customer id. */
function trimmedRefs(values: readonly CaptionValue[]): CustomerRef[] {
  return values.map(({ bubbleId, value }) => ({ bubbleId, stripeCustomerId: value?.trim() ?? '' }));
}

/** Pairs each company with the Stripe customer id its caption names, trimmed; a blank value has none. */
export function customerRefsOf(values: readonly CaptionValue[]): CustomerRefs {
  const all = trimmedRefs(values);
  return {
    refs: all.filter((ref) => ref.stripeCustomerId !== ''),
    withoutId: all.filter((ref) => ref.stripeCustomerId === '').map((ref) => ref.bubbleId),
  };
}

function buildJoin(
  runId: string,
  values: readonly CaptionValue[],
  customerIds: ReadonlySet<string>,
  balances: readonly BalanceRow[]
): JoinResult {
  const companiesWithoutCustomer: CompanyWithoutCustomer[] = [];
  const refCounts = new Map<string, number>();
  const refs: DuplicateRef[] = [];
  for (const ref of trimmedRefs(values)) {
    const { bubbleId, stripeCustomerId } = ref;
    if (stripeCustomerId === '') {
      companiesWithoutCustomer.push({ bubbleId, stripeCustomerId, reason: 'no_customer_id' });
      continue;
    }
    refs.push(ref);
    refCounts.set(stripeCustomerId, (refCounts.get(stripeCustomerId) ?? 0) + 1);
    if (!customerIds.has(stripeCustomerId)) {
      companiesWithoutCustomer.push({ bubbleId, stripeCustomerId, reason: 'not_in_stripe' });
    }
  }
  return {
    runId,
    balancesWithoutCompany: balances.filter((b) => !refCounts.has(b.customerId)),
    companiesWithoutCustomer,
    duplicateCustomerRefs: [...refCounts.values()].filter((n) => n >= 2).length,
    duplicateRefs: refs
      .filter((r) => (refCounts.get(r.stripeCustomerId) ?? 0) >= 2)
      .sort(
        (a, b) =>
          compareStrings(a.stripeCustomerId, b.stripeCustomerId) ||
          compareStrings(a.bubbleId, b.bubbleId)
      ),
  };
}

export interface BuildReportInput {
  mode: 'live' | 'test';
  customers: readonly CustomerBalance[];
  invoices: readonly OpenInvoice[];
  join?: { runId: string; values: readonly CaptionValue[] };
}

export function buildReport(input: BuildReportInput): BalanceReport {
  const sorted = [...input.customers].sort((a, b) => compareStrings(a.id, b.id));
  const balances: BalanceRow[] = [];
  const balanceMismatches: MismatchRow[] = [];
  for (const customer of sorted) {
    const { rows, mismatch } = rowsForCustomer(customer);
    balances.push(...rows);
    if (mismatch !== undefined) balanceMismatches.push(mismatch);
  }
  const openInvoices = aggregateInvoices(input.invoices);
  const currencies = [
    ...new Set([...balances.map((b) => b.currency), ...openInvoices.map((i) => i.currency)]),
  ].sort(compareStrings);
  const customerIds = new Set(sorted.map((c) => c.id));
  return {
    mode: input.mode,
    customersScanned: sorted.length,
    balanceMismatches,
    balances,
    openInvoices,
    currencies: totalsFor(currencies, balances, openInvoices),
    join:
      input.join === undefined
        ? undefined
        : buildJoin(input.join.runId, input.join.values, customerIds, balances),
  };
}

/** Integer arithmetic only, so no float rounding reaches a money figure. */
export function formatMajor(minor: number, currency: string): string {
  if (ZERO_DECIMAL.has(currency)) return String(minor);
  const digits = THREE_DECIMAL.has(currency) ? 3 : 2;
  const scale = 10 ** digits;
  const abs = Math.abs(minor);
  const whole = (abs - (abs % scale)) / scale;
  const fraction = String(abs % scale).padStart(digits, '0');
  return `${minor < 0 ? '-' : ''}${whole}.${fraction}`;
}

export function money(minor: number, currency: string): string {
  return `${minor} minor (${formatMajor(minor, currency)})`;
}

function currencyLine(totals: CurrencyTotals): string {
  const { currency } = totals;
  return (
    `${currency}: credit ${totals.creditCustomers} customers, ${money(totals.creditTotalMinor, currency)}; ` +
    `owed ${totals.owedCustomers} customers, ${money(totals.owedTotalMinor, currency)}; ` +
    `open invoices ${totals.openInvoiceCustomers} customers, ${money(totals.openRemainingMinor, currency)} remaining`
  );
}

function joinLine(join: JoinResult): string {
  const without = (reason: JoinReason): number =>
    join.companiesWithoutCustomer.filter((c) => c.reason === reason).length;
  const rows = join.balancesWithoutCompany.length;
  const customers = new Set(join.balancesWithoutCompany.map((b) => b.customerId)).size;
  return (
    `join landing run ${join.runId}: ${customers} customers (${rows} rows) with a balance but no company, ` +
    `${without('no_customer_id')} companies without customer id, ` +
    `${without('not_in_stripe')} not in Stripe, ${join.duplicateCustomerRefs} duplicate_customer_refs`
  );
}

export function formatSummary(report: BalanceReport, outDir: string): string {
  const lines = [
    `Stripe balance report (${report.mode})`,
    `customers scanned: ${report.customersScanned}`,
    `balance mismatches: ${report.balanceMismatches.length}`,
    ...report.currencies.map(currencyLine),
  ];
  if (report.join !== undefined) lines.push(joinLine(report.join));
  lines.push(`output: ${outDir}`);
  return `${lines.join('\n')}\n`;
}

/** Spreadsheet formula prefixes are neutralised and CSV metacharacters quoted. */
export function csvField(value: string | number): string {
  if (typeof value === 'number') return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function csv(header: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  return [header.join(','), ...rows.map((row) => row.map(csvField).join(','))].join('\n') + '\n';
}

const BALANCE_HEADER = ['customer_id', 'currency', 'balance_minor', 'kind', 'source'] as const;

function balanceCells(row: BalanceRow): (string | number)[] {
  return [row.customerId, row.currency, row.balanceMinor, row.kind, row.source];
}

export function renderFiles(report: BalanceReport, outDir: string): ReportFile[] {
  const files: ReportFile[] = [
    {
      name: 'customer-balances.csv',
      content: csv(BALANCE_HEADER, report.balances.map(balanceCells)),
    },
    {
      name: 'open-invoices.csv',
      content: csv(
        ['customer_id', 'currency', 'open_invoices', 'amount_due_minor', 'amount_remaining_minor'],
        report.openInvoices.map((r) => [
          r.customerId,
          r.currency,
          r.openInvoices,
          r.amountDueMinor,
          r.amountRemainingMinor,
        ])
      ),
    },
    {
      name: 'balance-mismatches.csv',
      content: csv(
        [
          'customer_id',
          'currency',
          'balance_minor',
          'invoice_credit_balance_raw_minor',
          'invoice_credit_balance_normalised_minor',
        ],
        report.balanceMismatches.map((m) => [
          m.customerId,
          m.currency,
          m.balanceMinor,
          m.invoiceCreditRawMinor,
          m.invoiceCreditBalanceMinor,
        ])
      ),
    },
    { name: 'summary.txt', content: formatSummary(report, outDir) },
  ];
  if (report.join !== undefined) {
    files.push(
      {
        name: 'balances-without-company.csv',
        content: csv(BALANCE_HEADER, report.join.balancesWithoutCompany.map(balanceCells)),
      },
      {
        name: 'duplicate-customer-refs.csv',
        content: csv(
          ['stripe_customer_id', 'bubble_id'],
          report.join.duplicateRefs.map((r) => [r.stripeCustomerId, r.bubbleId])
        ),
      },
      {
        name: 'companies-without-customer.csv',
        content: csv(
          ['bubble_id', 'stripe_customer_id', 'reason'],
          report.join.companiesWithoutCustomer.map((c) => [
            c.bubbleId,
            c.stripeCustomerId,
            c.reason,
          ])
        ),
      }
    );
  }
  return files;
}
