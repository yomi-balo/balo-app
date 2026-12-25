import { describe, expect, it } from 'vitest';

import type { TaxResolution } from './resolve-tax';
import {
  computeTopupTax,
  effectiveCompanyCountry,
  expectedTaxMinorFor,
  parseTopupTaxMetadata,
  splitTopupRefund,
  topupChargeTotalMinor,
  topupTaxCountry,
  topupTaxMetadata,
  topupTaxPreviewFor,
  type TopupTaxPin,
} from './topup-tax';

const ENTITIES = [
  { id: 'entity-au', code: 'AU' as const },
  { id: 'entity-ie', code: 'IE' as const },
];

const GST: TaxResolution = {
  outcome: 'rule',
  billingEntityCode: 'AU',
  clientScope: 'domestic',
  ruleId: 'rule-gst',
  label: 'GST',
  rateBps: 1000,
  note: null,
  taxabilityReason: 'standard_rated',
};

const FOREIGN: TaxResolution = {
  ...GST,
  clientScope: 'foreign',
  ruleId: 'rule-foreign',
  label: 'No tax',
  rateBps: 0,
  taxabilityReason: 'not_subject_to_tax',
};

const NO_RULE: TaxResolution = {
  outcome: 'no_rule',
  billingEntityCode: 'AU',
  clientScope: 'domestic',
  reason: 'rule_disabled',
};

describe('topupTaxCountry', () => {
  it('falls back to AU when neither country is held', () => {
    expect(topupTaxCountry(null, null)).toBe('AU');
    expect(topupTaxCountry(undefined, '')).toBe('AU');
  });

  it('prefers the billing country over the company country', () => {
    expect(topupTaxCountry('fr', 'AU')).toBe('FR');
    expect(topupTaxCountry(null, ' de ')).toBe('DE');
  });

  it('treats a malformed billing country as absent', () => {
    expect(topupTaxCountry('Australia', 'NZ')).toBe('NZ');
  });
});

describe('effectiveCompanyCountry', () => {
  it('is null when neither country is held', () => {
    expect(effectiveCompanyCountry(null, null)).toBeNull();
    expect(effectiveCompanyCountry(undefined, '')).toBeNull();
  });

  it('prefers the billing country over the company country', () => {
    expect(effectiveCompanyCountry('fr', 'AU')).toBe('FR');
    expect(effectiveCompanyCountry(null, ' de ')).toBe('DE');
  });

  it('treats a malformed value as absent', () => {
    expect(effectiveCompanyCountry('Australia', 'NZ')).toBe('NZ');
    expect(effectiveCompanyCountry('Australia', 'Oz1')).toBeNull();
  });
});

describe('computeTopupTax', () => {
  it('prices a domestic top-up with GST on top', () => {
    expect(computeTopupTax({ creditMinor: 200000, resolution: GST, entities: ENTITIES })).toEqual({
      kind: 'rule',
      creditMinor: 200000,
      taxMinor: 20000,
      rateBps: 1000,
      taxLabel: 'GST',
      taxRuleId: 'rule-gst',
      billingEntityId: 'entity-au',
      billingEntityCode: 'AU',
    });
  });

  it('records the rule with zero tax for an overseas company', () => {
    const pin = computeTopupTax({ creditMinor: 200000, resolution: FOREIGN, entities: ENTITIES });
    expect(pin).toMatchObject({ kind: 'rule', taxMinor: 0, taxRuleId: 'rule-foreign' });
    expect(topupChargeTotalMinor(pin)).toBe(200000);
  });

  it('carries a no-rule outcome with zero tax and its reason', () => {
    expect(
      computeTopupTax({ creditMinor: 30000, resolution: NO_RULE, entities: ENTITIES })
    ).toEqual({
      kind: 'no_rule',
      creditMinor: 30000,
      taxMinor: 0,
      reason: 'rule_disabled',
      billingEntityCode: 'AU',
    });
  });

  it('throws when the rule names an entity that is not loaded', () => {
    expect(() =>
      computeTopupTax({
        creditMinor: 30000,
        resolution: GST,
        entities: [{ id: 'entity-ie', code: 'IE' }],
      })
    ).toThrow(/No billing entity/);
  });
});

describe('topupTaxPreviewFor / expectedTaxMinorFor', () => {
  it('maps resolutions to rail states', () => {
    expect(topupTaxPreviewFor(GST)).toEqual({
      state: 'applies',
      rateBps: 1000,
      label: 'GST',
      billingEntityCode: 'AU',
    });
    expect(topupTaxPreviewFor(FOREIGN)).toEqual({ state: 'none', billingEntityCode: 'AU' });
    expect(topupTaxPreviewFor(NO_RULE)).toEqual({ state: 'blocked' });
  });

  it('expects tax only when the preview applies', () => {
    expect(expectedTaxMinorFor(topupTaxPreviewFor(GST), 200000)).toBe(20000);
    expect(expectedTaxMinorFor(topupTaxPreviewFor(FOREIGN), 200000)).toBe(0);
    expect(expectedTaxMinorFor({ state: 'blocked' }, 200000)).toBe(0);
    expect(expectedTaxMinorFor({ state: 'unavailable' }, 200000)).toBe(0);
  });
});

describe('topupTaxMetadata / parseTopupTaxMetadata', () => {
  const rulePin: TopupTaxPin = computeTopupTax({
    creditMinor: 200000,
    resolution: GST,
    entities: ENTITIES,
  });

  it('round-trips a rule pin', () => {
    expect(topupTaxMetadata(rulePin)).toEqual({
      creditMinor: '200000',
      taxMinor: '20000',
      taxRuleId: 'rule-gst',
      billingEntityId: 'entity-au',
      billingEntity: 'AU',
      taxRateBps: '1000',
      taxLabel: 'GST',
    });
    expect(parseTopupTaxMetadata(topupTaxMetadata(rulePin))).toEqual({
      creditMinor: 200000,
      taxMinor: 20000,
      taxRuleId: 'rule-gst',
      billingEntityId: 'entity-au',
      billingEntityCode: 'AU',
      taxRateBps: 1000,
      taxLabel: 'GST',
    });
  });

  it('carries only the figures for a no-rule pin', () => {
    const pin = computeTopupTax({ creditMinor: 30000, resolution: NO_RULE, entities: ENTITIES });
    expect(topupTaxMetadata(pin)).toEqual({ creditMinor: '30000', taxMinor: '0' });
    expect(parseTopupTaxMetadata(topupTaxMetadata(pin))).toEqual({
      creditMinor: 30000,
      taxMinor: 0,
      taxRuleId: null,
      billingEntityId: null,
      billingEntityCode: null,
      taxRateBps: null,
      taxLabel: null,
    });
  });

  it('returns null for a PaymentIntent from before the tax pin', () => {
    expect(parseTopupTaxMetadata({ kind: 'manual_purchase' })).toBeNull();
    expect(parseTopupTaxMetadata(null)).toBeNull();
    expect(parseTopupTaxMetadata(undefined)).toBeNull();
  });

  it('throws on a malformed figure or a missing tax', () => {
    expect(() => parseTopupTaxMetadata({ creditMinor: '20x', taxMinor: '0' })).toThrow(
      /creditMinor/
    );
    expect(() => parseTopupTaxMetadata({ creditMinor: '2000' })).toThrow(/taxMinor/);
    expect(() => parseTopupTaxMetadata({ creditMinor: '2000', taxMinor: '-1' })).toThrow(
      /taxMinor/
    );
    expect(() =>
      parseTopupTaxMetadata({ creditMinor: '2000', taxMinor: '0', billingEntity: 'US' })
    ).toThrow(/billingEntity/);
  });
});

describe('splitTopupRefund', () => {
  it('splits a full refund into the whole credit and tax', () => {
    expect(
      splitTopupRefund({
        chargedMinor: 220000,
        creditMinor: 200000,
        refundedBeforeMinor: 0,
        refundMinor: 220000,
      })
    ).toEqual({ creditMinor: 200000, taxMinor: 20000 });
  });

  it('returns the whole refund as credit when the charge carried no tax', () => {
    expect(
      splitTopupRefund({
        chargedMinor: 30000,
        creditMinor: 30000,
        refundedBeforeMinor: 0,
        refundMinor: 12345,
      })
    ).toEqual({ creditMinor: 12345, taxMinor: 0 });
  });

  it('keeps cumulative partial refunds from drifting past the credit and tax', () => {
    const charged = 33333;
    const credit = 30303;
    const tax = charged - credit;
    const refunds = [1, 7777, 11111, 14444];
    let before = 0;
    let creditSum = 0;
    let taxSum = 0;
    for (const refundMinor of refunds) {
      const split = splitTopupRefund({
        chargedMinor: charged,
        creditMinor: credit,
        refundedBeforeMinor: before,
        refundMinor,
      });
      expect(split.creditMinor + split.taxMinor).toBe(refundMinor);
      creditSum += split.creditMinor;
      taxSum += split.taxMinor;
      before += refundMinor;
    }
    expect(before).toBe(charged);
    expect(creditSum).toBe(credit);
    expect(taxSum).toBe(tax);
  });

  it('rounds halves away from zero on each cumulative step', () => {
    const first = splitTopupRefund({
      chargedMinor: 11,
      creditMinor: 10,
      refundedBeforeMinor: 0,
      refundMinor: 1,
    });
    expect(first).toEqual({ creditMinor: 1, taxMinor: 0 });
  });

  it('rejects a refund beyond the charge and non-integer input', () => {
    expect(() =>
      splitTopupRefund({
        chargedMinor: 100,
        creditMinor: 90,
        refundedBeforeMinor: 50,
        refundMinor: 51,
      })
    ).toThrow(RangeError);
    expect(() =>
      splitTopupRefund({
        chargedMinor: 100,
        creditMinor: 90,
        refundedBeforeMinor: 0,
        refundMinor: 1.5,
      })
    ).toThrow(RangeError);
    expect(() =>
      splitTopupRefund({ chargedMinor: 0, creditMinor: 0, refundedBeforeMinor: 0, refundMinor: 0 })
    ).toThrow(RangeError);
  });
});
