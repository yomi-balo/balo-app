/**
 * The ONE definition of the client proposal's tax copy (BAL-712, ADR-1066).
 *
 * Consumed by every client-facing surface: the web `ProposalDoc`, the accept dialog, the PDF
 * and the contact email. Like `proposal-summary-cells.ts` it is pure and surface-neutral: no
 * React, no hooks, no `server-only`, no environment reads, so a client component and
 * server-only PDF code can both import it and the statements cannot drift.
 *
 * Every tax name and rate comes from the preview's own `label` and `rateBps`, never a literal
 * "GST". The one exception is the `unknown` sentence, which has no rule to name yet.
 *
 * Only a client doc carries a `taxPreview`. For any other doc, or a `no_rule` preview, every
 * export here says nothing.
 */
import { formatRatePercent } from '@balo/shared/tax';
import { billingCountryName } from '@/lib/billing/tax-id-labels';
import { taxOn } from '@/lib/tax/proposal-tax-preview';
import { formatWholeCurrency } from '@/lib/utils/currency';
import type { ProposalReviewDoc } from './proposal-review-types';

/** The `unknown` sentence: no rule exists yet to name, so it is the one literal "GST". */
export const TAX_ASK_COUNTRY_PROMPT = "Add your company's country to see if GST applies.";

export interface TaxStripRow {
  label: string;
  /** Null for a note-only row (a zero-rate rule's invoice note). */
  value: string | null;
  strong: boolean;
}

export type TaxStripView = { kind: 'rows'; rows: TaxStripRow[]; fine: string } | { kind: 'ask' };

type TaxDoc = Pick<ProposalReviewDoc, 'taxPreview' | 'pricingMethod' | 'priceCents' | 'currency'>;

/** A running total on a T&M proposal is an estimate, so its figures read "about …". */
function figure(doc: TaxDoc, cents: number): string {
  const amount = formatWholeCurrency(cents, doc.currency);
  return doc.pricingMethod === 'tm' ? `about ${amount}` : amount;
}

/** `" + GST"` after an amount the tax is added to, else nothing. */
export function taxAmountSuffix(doc: Pick<ProposalReviewDoc, 'taxPreview'>): string {
  return doc.taxPreview?.state === 'applies' ? ` + ${doc.taxPreview.label}` : '';
}

/** `" · GST-free"` for a zero-rate rule, else nothing. */
export function taxFreeSuffix(doc: Pick<ProposalReviewDoc, 'taxPreview'>): string {
  return doc.taxPreview?.state === 'none' ? ` · ${doc.taxPreview.label}-free` : '';
}

/** "Each invoice adds GST at 10%." when a tax applies, else null. */
export function taxInvoiceNote(doc: Pick<ProposalReviewDoc, 'taxPreview'>): string | null {
  const preview = doc.taxPreview;
  if (preview?.state !== 'applies') return null;
  return `Each invoice adds ${preview.label} at ${formatRatePercent(preview.rateBps)}.`;
}

/**
 * `cents` with its tax added, and the `, incl. A$y GST` note to follow the figure's sub-label.
 * Unchanged, with an empty note, unless a tax applies.
 */
export function withTax(
  doc: Pick<ProposalReviewDoc, 'taxPreview' | 'currency'>,
  cents: number
): { cents: number; note: string } {
  const preview = doc.taxPreview;
  if (preview?.state !== 'applies') return { cents, note: '' };
  const tax = taxOn(preview, cents);
  return {
    cents: cents + tax,
    note: `, incl. ${formatWholeCurrency(tax, doc.currency)} ${preview.label}`,
  };
}

function finePrint(doc: TaxDoc, countryCode: string): string {
  const preview = doc.taxPreview;
  const why =
    preview?.state === 'applies' && preview.teamInAustralia === true
      ? ` ${preview.label} applies because the team is in Australia.`
      : '';
  const base = `Worked out for a company in ${billingCountryName(countryCode)}.${why} Confirmed when you add billing details.`;
  if (doc.pricingMethod === 'tm' && preview?.state === 'applies') {
    return `${base} ${preview.label} is added to each invoice.`;
  }
  return base;
}

/** The summary box's tax strip: its rows and fine print, an invitation to add a country, or nothing. */
export function taxStripView(doc: TaxDoc): TaxStripView | null {
  const preview = doc.taxPreview;
  if (preview === undefined || preview.state === 'no_rule') return null;
  if (preview.state === 'unknown') return { kind: 'ask' };

  const isTM = doc.pricingMethod === 'tm';
  if (preview.state === 'applies') {
    return {
      kind: 'rows',
      rows: [
        {
          label: `${preview.label} (${formatRatePercent(preview.rateBps)})`,
          value: figure(doc, preview.taxCents),
          strong: false,
        },
        {
          label: `${isTM ? 'Estimated total' : 'Total'} including ${preview.label}`,
          value: figure(doc, preview.totalCents),
          strong: true,
        },
      ],
      fine: finePrint(doc, preview.countryCode),
    };
  }

  const rows: TaxStripRow[] = [];
  if (preview.note !== null) {
    rows.push({ label: preview.note, value: null, strong: false });
  }
  rows.push({
    label: isTM ? 'Estimated total' : 'Total',
    value: figure(doc, doc.priceCents),
    strong: true,
  });
  return { kind: 'rows', rows, fine: finePrint(doc, preview.countryCode) };
}
