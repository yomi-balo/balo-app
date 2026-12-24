import { normalizeCountryCode } from './regions';
import type { NoRuleReason, TaxResolution } from './resolve-tax';
import { taxMinorFor } from './tax-amount';
import type { BillingEntityCode } from './vocabulary';

/**
 * BAL-714 — the tax on one cash-in charge (manual purchase, auto-top-up, overdraft settlement),
 * resolved once, pinned against the charge's Stripe idempotency key and stamped on the
 * PaymentIntent. The card is charged credit + tax; the wallet is credited the credit only.
 *
 * PURE and client-safe: no I/O, no logging, no `@balo/db`.
 *
 * ⚠ NO `.js` EXTENSIONS ON RELATIVE IMPORTS IN `packages/shared`. EVER.
 */
export type TopupTaxPin =
  | {
      kind: 'rule';
      creditMinor: number;
      taxMinor: number;
      rateBps: number;
      taxLabel: string;
      taxRuleId: string;
      billingEntityId: string;
      billingEntityCode: BillingEntityCode;
    }
  | {
      kind: 'no_rule';
      creditMinor: number;
      taxMinor: 0;
      reason: NoRuleReason;
      billingEntityCode: BillingEntityCode | null;
    };

/** What the client rail shows before Pay. */
export type TopupTaxPreview =
  | { state: 'applies'; rateBps: number; label: string; billingEntityCode: BillingEntityCode }
  | { state: 'none'; billingEntityCode: BillingEntityCode }
  | { state: 'blocked' }
  | { state: 'unavailable' };

export interface TopupTaxEntity {
  id: string;
  code: BillingEntityCode;
}

const DEFAULT_TOPUP_COUNTRY = 'AU';

/**
 * The company's own country: the billing country, else the company's, else `null`. A value that
 * is not a two-letter code counts as absent, so it can never route a client abroad. Callers that
 * need a country to tax in use {@link topupTaxCountry}; callers that must tell "none held" apart
 * from a default use this.
 */
export function effectiveCompanyCountry(
  billingCountry: string | null | undefined,
  companyCountry: string | null | undefined
): string | null {
  return (
    normalizeCountryCode(billingCountry ?? '') ?? normalizeCountryCode(companyCountry ?? '') ?? null
  );
}

/**
 * The country a top-up is taxed in: the billing country, else the company's, else `'AU'`.
 */
export function topupTaxCountry(
  billingCountry: string | null | undefined,
  companyCountry: string | null | undefined
): string {
  return effectiveCompanyCountry(billingCountry, companyCountry) ?? DEFAULT_TOPUP_COUNTRY;
}

/** Applies a resolution to a credit amount. Throws when a rule names an entity that is not loaded. */
export function computeTopupTax(input: {
  creditMinor: number;
  resolution: TaxResolution;
  entities: readonly TopupTaxEntity[];
}): TopupTaxPin {
  const { creditMinor, resolution, entities } = input;
  if (resolution.outcome === 'no_rule') {
    return {
      kind: 'no_rule',
      creditMinor,
      taxMinor: 0,
      reason: resolution.reason,
      billingEntityCode: resolution.billingEntityCode,
    };
  }
  const entity = entities.find((candidate) => candidate.code === resolution.billingEntityCode);
  if (entity === undefined) {
    throw new Error(`No billing entity loaded for code ${resolution.billingEntityCode}`);
  }
  return {
    kind: 'rule',
    creditMinor,
    taxMinor: taxMinorFor(creditMinor, resolution.rateBps),
    rateBps: resolution.rateBps,
    taxLabel: resolution.label,
    taxRuleId: resolution.ruleId,
    billingEntityId: entity.id,
    billingEntityCode: resolution.billingEntityCode,
  };
}

/** The rail's view of a resolution: a rate of 0 shows nothing, no rule blocks a manual top-up. */
export function topupTaxPreviewFor(resolution: TaxResolution): TopupTaxPreview {
  if (resolution.outcome === 'no_rule') {
    return { state: 'blocked' };
  }
  if (resolution.rateBps === 0) {
    return { state: 'none', billingEntityCode: resolution.billingEntityCode };
  }
  return {
    state: 'applies',
    rateBps: resolution.rateBps,
    label: resolution.label,
    billingEntityCode: resolution.billingEntityCode,
  };
}

/** The tax the rail showed for `creditMinor`; 0 unless the preview applies. */
export function expectedTaxMinorFor(preview: TopupTaxPreview, creditMinor: number): number {
  return preview.state === 'applies' ? taxMinorFor(creditMinor, preview.rateBps) : 0;
}

/** What the card is charged: the credit plus its tax. */
export function topupChargeTotalMinor(pin: TopupTaxPin): number {
  return pin.creditMinor + pin.taxMinor;
}

/** The PaymentIntent metadata that carries the pin to the webhook. Values are strings. */
export function topupTaxMetadata(pin: TopupTaxPin): Record<string, string> {
  const base = { creditMinor: String(pin.creditMinor), taxMinor: String(pin.taxMinor) };
  if (pin.kind === 'no_rule') {
    return base;
  }
  return {
    ...base,
    taxRuleId: pin.taxRuleId,
    billingEntityId: pin.billingEntityId,
    billingEntity: pin.billingEntityCode,
    taxRateBps: String(pin.rateBps),
    taxLabel: pin.taxLabel,
  };
}

export interface ParsedTopupTaxMetadata {
  creditMinor: number;
  taxMinor: number;
  taxRuleId: string | null;
  billingEntityId: string | null;
  billingEntityCode: BillingEntityCode | null;
  taxRateBps: number | null;
  taxLabel: string | null;
}

const NON_NEGATIVE_INTEGER = /^\d{1,15}$/;

function parseMinor(meta: Record<string, string>, key: string): number {
  const raw = meta[key];
  if (raw === undefined || !NON_NEGATIVE_INTEGER.test(raw)) {
    throw new Error(`Malformed top-up tax metadata: ${key}`);
  }
  return Number(raw);
}

function parseEntityCode(raw: string | undefined): BillingEntityCode | null {
  if (raw === 'AU' || raw === 'IE') {
    return raw;
  }
  if (raw === undefined) {
    return null;
  }
  throw new Error('Malformed top-up tax metadata: billingEntity');
}

/**
 * Reads the pin back off a PaymentIntent. `null` when `creditMinor` is absent (a PaymentIntent
 * created before BAL-714); throws on a present-but-malformed figure so a half-written pin can
 * never credit the wrong amount.
 */
export function parseTopupTaxMetadata(
  meta: Record<string, string> | null | undefined
): ParsedTopupTaxMetadata | null {
  if (meta?.creditMinor === undefined) {
    return null;
  }
  return {
    creditMinor: parseMinor(meta, 'creditMinor'),
    taxMinor: parseMinor(meta, 'taxMinor'),
    taxRuleId: meta.taxRuleId ?? null,
    billingEntityId: meta.billingEntityId ?? null,
    billingEntityCode: parseEntityCode(meta.billingEntity),
    taxRateBps: meta.taxRateBps === undefined ? null : parseMinor(meta, 'taxRateBps'),
    taxLabel: meta.taxLabel ?? null,
  };
}

/** Integer `n × k / c`, rounded half away from zero (all operands non-negative). */
function proportion(n: number, k: number, c: number): number {
  const numerator = 2 * n * k + c;
  if (!Number.isSafeInteger(numerator)) {
    throw new RangeError('refund proportion is not a safe integer');
  }
  return Math.floor(numerator / (2 * c));
}

/**
 * Splits one refund into the credit and tax it returns. The credit portion is
 * `round(cumAfter·K/C) − round(cumBefore·K/C)`, so a series of partial refunds never drifts past
 * the credit `K`; the tax portion is the remainder. Pass `chargedMinor = creditMinor` when the
 * charge carried no tax.
 */
export function splitTopupRefund(input: {
  chargedMinor: number;
  creditMinor: number;
  refundedBeforeMinor: number;
  refundMinor: number;
}): { creditMinor: number; taxMinor: number } {
  const { chargedMinor, creditMinor, refundedBeforeMinor, refundMinor } = input;
  const values = [chargedMinor, creditMinor, refundedBeforeMinor, refundMinor];
  if (!values.every((value) => Number.isInteger(value) && value >= 0)) {
    throw new RangeError('refund amounts must be non-negative integers');
  }
  const cumulativeAfter = refundedBeforeMinor + refundMinor;
  if (chargedMinor === 0 || creditMinor > chargedMinor || cumulativeAfter > chargedMinor) {
    throw new RangeError('refund exceeds the charge');
  }
  const credit =
    proportion(cumulativeAfter, creditMinor, chargedMinor) -
    proportion(refundedBeforeMinor, creditMinor, chargedMinor);
  return { creditMinor: credit, taxMinor: refundMinor - credit };
}
