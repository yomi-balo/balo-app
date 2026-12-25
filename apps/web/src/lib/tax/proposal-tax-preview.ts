import { taxMinorFor } from '@balo/shared/tax';

/**
 * BAL-712 (ADR-1066) — the tax a client sees on a proposal, as a preview.
 *
 * `CompanyTaxBasis` is the amount-free half: which tax applies to this company (resolved
 * server-side by `resolveCompanyTaxBasis`). `ProposalTaxPreview` adds the cents once a
 * grossed-up client price is known. Both are pure data, client-safe, and never stored: the
 * preview is recomputed on every read, and it exists only on the client arm of a proposal doc
 * (the expert never sees it).
 *
 * - `applies`  — a rule with a positive rate; GST-style tax is added. `teamInAustralia` marks an
 *                overseas company that is taxed only because its team is in Australia.
 * - `none`     — a rule with a zero rate (e.g. GST-free); `note` is the rule's invoice note.
 * - `unknown`  — the company has no country yet, so nothing can be worked out.
 * - `no_rule`  — a country is known but no rule applies (or the lookup failed); no tax line.
 */
export type CompanyTaxBasis =
  | {
      state: 'applies';
      countryCode: string;
      label: string;
      rateBps: number;
      teamInAustralia?: boolean;
    }
  | { state: 'none'; countryCode: string; label: string; note: string | null }
  | { state: 'unknown' }
  | { state: 'no_rule' };

export type ProposalTaxPreview =
  | (Extract<CompanyTaxBasis, { state: 'applies' }> & { taxCents: number; totalCents: number })
  | Exclude<CompanyTaxBasis, { state: 'applies' }>;

export type TaxPreviewState = CompanyTaxBasis['state'];

/** Applies a resolved basis to the client's grossed-up price (integer cents). */
export function buildProposalTaxPreview(
  basis: CompanyTaxBasis,
  clientPriceCents: number
): ProposalTaxPreview {
  if (basis.state !== 'applies') {
    return basis;
  }
  const taxCents = taxMinorFor(clientPriceCents, basis.rateBps);
  return { ...basis, taxCents, totalCents: clientPriceCents + taxCents };
}

/** Tax on `cents` under this preview: 0 unless the state is `applies`. */
export function taxOn(preview: ProposalTaxPreview | undefined, cents: number): number {
  if (preview?.state !== 'applies') {
    return 0;
  }
  return taxMinorFor(cents, preview.rateBps);
}
