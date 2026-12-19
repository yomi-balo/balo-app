import { describe, expect, it } from 'vitest';

import type { TaxRuleResolution } from './resolve-tax';
import { calculateTax, taxMinorFor } from './tax-amount';

describe('taxMinorFor', () => {
  it('rounds half away from zero', () => {
    expect(taxMinorFor(1005, 1000)).toBe(101);
    expect(taxMinorFor(-1005, 1000)).toBe(-101);
    expect(taxMinorFor(1004, 1000)).toBe(100);
  });

  it('returns 0 for a zero rate and for a zero amount', () => {
    expect(taxMinorFor(123456, 0)).toBe(0);
    expect(taxMinorFor(0, 1000)).toBe(0);
  });

  it('handles the full 100% rate', () => {
    expect(taxMinorFor(777, 10000)).toBe(777);
  });

  it('never returns negative zero', () => {
    expect(Object.is(taxMinorFor(-1, 1000), -0)).toBe(false);
  });

  it('throws RangeError on a fractional amount', () => {
    expect(() => taxMinorFor(10.5, 1000)).toThrow(RangeError);
  });

  it.each([10001, -1, 1.5, Number.NaN])('throws RangeError on rate %s', (rate) => {
    expect(() => taxMinorFor(100, rate)).toThrow(RangeError);
  });

  it('throws RangeError when the intermediate product is not a safe integer', () => {
    expect(() => taxMinorFor(Number.MAX_SAFE_INTEGER, 10000)).toThrow(RangeError);
  });
});

describe('calculateTax', () => {
  const resolution: TaxRuleResolution = {
    outcome: 'rule',
    billingEntityCode: 'AU',
    clientScope: 'domestic',
    ruleId: 'rule-1',
    label: 'GST',
    rateBps: 1000,
    note: null,
    taxabilityReason: 'standard_rated',
  };

  it('returns a Stripe Tax shaped calculation in integer minor units', () => {
    expect(calculateTax({ amountMinor: 10050, currency: 'aud', resolution })).toEqual({
      currency: 'aud',
      amountTotal: 11055,
      taxAmountExclusive: 1005,
      taxAmountInclusive: 0,
      taxBreakdown: [
        {
          amount: 1005,
          taxableAmount: 10050,
          inclusive: false,
          taxabilityReason: 'standard_rated',
          taxRateDetails: { percentageDecimal: '10.00', displayName: 'GST' },
        },
      ],
    });
  });

  it('formats a fractional percentage and a zero rate', () => {
    const half = calculateTax({
      amountMinor: 1000,
      currency: 'eur',
      resolution: { ...resolution, rateBps: 1350, label: 'VAT' },
    });
    expect(half.taxBreakdown[0]?.taxRateDetails.percentageDecimal).toBe('13.50');

    const zero = calculateTax({
      amountMinor: 1000,
      currency: 'aud',
      resolution: { ...resolution, rateBps: 0, taxabilityReason: 'not_subject_to_tax' },
    });
    expect(zero.amountTotal).toBe(1000);
    expect(zero.taxAmountExclusive).toBe(0);
    expect(zero.taxBreakdown[0]?.taxRateDetails.percentageDecimal).toBe('0.00');
  });
});
