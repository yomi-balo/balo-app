import type { ProposalContactEmailSummary } from '@balo/shared/notifications';
import {
  buildProposalSummaryCells,
  pricingMethodLabel,
} from '@/components/balo/project-request/proposal/proposal-summary-cells';
import type { ProposalReviewDoc } from '@/components/balo/project-request/proposal/proposal-review-types';
import { taxAmountSuffix } from '@/components/balo/project-request/proposal/proposal-tax-copy';
import { formatWholeCurrency } from '@/lib/utils/currency';

/** The payload schema caps each summary string at 200 characters. */
const SUMMARY_MAX_CHARS = 200;

function clamp(value: string): string {
  return value.length > SUMMARY_MAX_CHARS ? `${value.slice(0, SUMMARY_MAX_CHARS - 1)}…` : value;
}

function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function totalOf(doc: ProposalReviewDoc): string {
  const price = formatWholeCurrency(doc.priceCents, doc.currency);
  const estimate = doc.pricingMethod === 'tm' ? ' est.' : '';
  return `${price}${estimate}${taxAmountSuffix(doc)}, ${pricingMethodLabel(doc.pricingMethod).toLowerCase()}`;
}

function timelineOf(doc: ProposalReviewDoc): string {
  const parts: string[] = [];
  if (doc.timeframeWeeks !== null) parts.push(`About ${counted(doc.timeframeWeeks, 'week')}`);
  if (doc.milestones.length > 0) parts.push(counted(doc.milestones.length, 'deliverable'));
  return parts.length > 0 ? parts.join(', ') : 'To be confirmed';
}

function paymentOf(doc: ProposalReviewDoc): string {
  if (doc.pricingMethod !== 'fixed') {
    // The one T&M wording shared with the proposal summary box.
    const cell = buildProposalSummaryCells(doc).find((c) => c.key === 'payment');
    return cell?.value ?? 'To be confirmed';
  }
  if (doc.installments.length === 0) return 'Due in full';
  return doc.installments.map((i) => `${i.pct}% ${i.label.trim().toLowerCase()}`).join(', ');
}

/**
 * The three-line summary box of the email to the client's contact. Build it ONLY from a
 * `'client'`-audience doc: `priceCents` is then the grossed-up figure, and nothing here reads
 * `adminPricing`, so no expert quote or margin can reach the email.
 */
export function buildContactEmailSummary(doc: ProposalReviewDoc): ProposalContactEmailSummary {
  return {
    total: clamp(totalOf(doc)),
    timeline: clamp(timelineOf(doc)),
    payment: clamp(paymentOf(doc)),
  };
}
