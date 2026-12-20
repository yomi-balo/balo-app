import type { TaxRuleResolution } from './resolve-tax';
import { TAX_RATE_BPS_MAX } from './vocabulary';

/**
 * Tax on `amountMinor` at `rateBps`, in integer minor units. ONE rounding rule: round half away
 * from zero — `sign × floor((|amount| × rate + 5000) / 10000)`. Throws `RangeError` on a
 * non-integer amount, a rate that is not an integer in 0..10000, or an intermediate product
 * that is not a safe integer.
 */
export function taxMinorFor(amountMinor: number, rateBps: number): number {
  if (!Number.isInteger(amountMinor)) {
    throw new RangeError('amountMinor must be an integer');
  }
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > TAX_RATE_BPS_MAX) {
    throw new RangeError(`rateBps must be an integer from 0 to ${TAX_RATE_BPS_MAX}`);
  }
  const magnitude = Math.abs(amountMinor) * rateBps;
  if (!Number.isSafeInteger(magnitude)) {
    throw new RangeError('amountMinor × rateBps is not a safe integer');
  }
  const tax = Math.floor((magnitude + 5000) / 10_000);
  return amountMinor < 0 && tax !== 0 ? -tax : tax;
}

/** The rate as a decimal percentage string, e.g. 1000 → "10.00", 1350 → "13.50". */
function percentageDecimal(rateBps: number): string {
  const whole = Math.floor(rateBps / 100);
  const fraction = String(rateBps % 100).padStart(2, '0');
  return `${whole}.${fraction}`;
}

export interface TaxCalculationBreakdown {
  amount: number;
  taxableAmount: number;
  inclusive: false;
  taxabilityReason: TaxRuleResolution['taxabilityReason'];
  taxRateDetails: { percentageDecimal: string; displayName: string };
}

/** Shaped after Stripe Tax's calculation object; every amount is integer minor units. */
export interface TaxCalculation {
  currency: string;
  amountTotal: number;
  taxAmountExclusive: number;
  taxAmountInclusive: 0;
  taxBreakdown: TaxCalculationBreakdown[];
}

/** Applies a resolved tax rule to a tax-exclusive amount. */
export function calculateTax(input: {
  amountMinor: number;
  currency: string;
  resolution: TaxRuleResolution;
}): TaxCalculation {
  const { amountMinor, currency, resolution } = input;
  const tax = taxMinorFor(amountMinor, resolution.rateBps);
  return {
    currency,
    amountTotal: amountMinor + tax,
    taxAmountExclusive: tax,
    taxAmountInclusive: 0,
    taxBreakdown: [
      {
        amount: tax,
        taxableAmount: amountMinor,
        inclusive: false,
        taxabilityReason: resolution.taxabilityReason,
        taxRateDetails: {
          percentageDecimal: percentageDecimal(resolution.rateBps),
          displayName: resolution.label,
        },
      },
    ],
  };
}
