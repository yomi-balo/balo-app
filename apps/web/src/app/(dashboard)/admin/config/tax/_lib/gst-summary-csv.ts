import { formatInTimeZone } from 'date-fns-tz';
import type { IssuedTaxDocumentReportRow } from '@balo/db';

/** The header row, in column order. */
export const GST_SUMMARY_COLUMNS = [
  'Date',
  'Number',
  'Type',
  'Adjusts',
  'Company',
  'Amount before tax',
  'GST',
  'Total',
] as const;

const TYPE_LABEL: Record<IssuedTaxDocumentReportRow['kind'], string> = {
  tax_invoice: 'Tax invoice',
  adjustment_note: 'Adjustment note',
};

/** Characters a spreadsheet treats as the start of a formula. */
const FORMULA_LEAD = new Set(['=', '+', '-', '@', '\t', '\r']);

/**
 * One CSV cell holding TEXT. Quotes it when it holds a comma, quote or line break. A leading
 * formula character is neutralised with a leading apostrophe: company names are free text typed
 * by clients, and the file is opened in a spreadsheet by staff.
 */
export function csvTextCell(value: string): string {
  const safe = value !== '' && FORMULA_LEAD.has(value.charAt(0)) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Minor units as a plain decimal: 220000 → "2200.00", -11000 → "-110.00". */
export function formatMinorDecimal(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

interface Amounts {
  exTax: number;
  tax: number;
  total: number;
}

function addAmounts(a: Amounts, b: Amounts): Amounts {
  return { exTax: a.exTax + b.exTax, tax: a.tax + b.tax, total: a.total + b.total };
}

const ZERO: Amounts = { exTax: 0, tax: 0, total: 0 };

/** Signed amounts: an adjustment note reduces what was invoiced, so its stored positives negate. */
function signedAmounts(row: IssuedTaxDocumentReportRow): Amounts {
  const sign = row.kind === 'adjustment_note' ? -1 : 1;
  return {
    exTax: sign * row.amountExTaxMinor,
    tax: sign * row.taxMinor,
    total: sign * row.totalMinor,
  };
}

function amountCells(amounts: Amounts): string[] {
  return [
    formatMinorDecimal(amounts.exTax),
    formatMinorDecimal(amounts.tax),
    formatMinorDecimal(amounts.total),
  ];
}

function footerRow(label: string, amounts: Amounts): string {
  return [csvTextCell(label), '', '', '', '', ...amountCells(amounts)].join(',');
}

/**
 * The GST summary for one billing company and month (BAL-714): one row per issued tax invoice
 * and adjustment note, then Charges, Refunds and adjustment notes, and Net totals. `rows` are
 * issue-ordered and already limited to the month; dates print in `timeZone`, the billing
 * company's own. Amounts are decimals without a currency symbol, so they sum in a spreadsheet.
 */
export function buildGstSummaryCsv(
  rows: readonly IssuedTaxDocumentReportRow[],
  timeZone: string
): string {
  const lines: string[] = [GST_SUMMARY_COLUMNS.join(',')];
  let charges = ZERO;
  let adjustments = ZERO;

  for (const row of rows) {
    const amounts = signedAmounts(row);
    if (row.kind === 'adjustment_note') {
      adjustments = addAmounts(adjustments, amounts);
    } else {
      charges = addAmounts(charges, amounts);
    }
    lines.push(
      [
        formatInTimeZone(row.issuedAt, timeZone, 'yyyy-MM-dd'),
        csvTextCell(row.number),
        TYPE_LABEL[row.kind],
        csvTextCell(row.originalNumber ?? ''),
        csvTextCell(row.companyName),
        ...amountCells(amounts),
      ].join(',')
    );
  }

  lines.push(
    footerRow('Charges', charges),
    footerRow('Refunds and adjustment notes', adjustments),
    footerRow('Net', addAmounts(charges, adjustments))
  );
  return `${lines.join('\r\n')}\r\n`;
}
