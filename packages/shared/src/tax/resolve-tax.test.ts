import { describe, expect, it } from 'vitest';

import {
  clientScopeFor,
  resolveClientTax,
  resolveTax,
  type TaxRuleForResolution,
} from './resolve-tax';

function rule(overrides: Partial<TaxRuleForResolution>): TaxRuleForResolution {
  return {
    id: 'rule',
    billingEntityCode: 'AU',
    clientScope: 'domestic',
    taxIdCondition: 'any',
    taxLabel: 'GST',
    rateBps: 1000,
    invoiceNote: null,
    enabled: true,
    ...overrides,
  };
}

const SEEDED: TaxRuleForResolution[] = [
  rule({ id: 'au-dom' }),
  rule({
    id: 'au-for',
    clientScope: 'foreign',
    taxLabel: 'None',
    rateBps: 0,
    invoiceNote: 'GST-free: export of services',
  }),
  rule({ id: 'ie-dom', billingEntityCode: 'IE', taxLabel: 'VAT', rateBps: 2300 }),
  rule({
    id: 'ie-eu-valid',
    billingEntityCode: 'IE',
    clientScope: 'eu_other',
    taxIdCondition: 'valid',
    taxLabel: 'None',
    rateBps: 0,
    invoiceNote: 'Reverse charge: customer accounts for VAT',
  }),
  rule({
    id: 'ie-eu-invalid',
    billingEntityCode: 'IE',
    clientScope: 'eu_other',
    taxIdCondition: 'invalid_or_missing',
    taxLabel: 'VAT',
    rateBps: 2300,
  }),
  rule({
    id: 'ie-for',
    billingEntityCode: 'IE',
    clientScope: 'foreign',
    taxLabel: 'None',
    rateBps: 0,
    invoiceNote: 'Outside the scope of EU VAT',
  }),
];

describe('clientScopeFor', () => {
  it('treats the home country as domestic, ignoring case and whitespace', () => {
    expect(
      clientScopeFor({ entityCode: 'AU', clientCountry: ' au ', deliveredToAustralia: false })
    ).toBe('domestic');
    expect(
      clientScopeFor({ entityCode: 'IE', clientCountry: 'IE', deliveredToAustralia: false })
    ).toBe('domestic');
  });

  it('treats an EU client as eu_other for IE and foreign for AU', () => {
    expect(
      clientScopeFor({ entityCode: 'IE', clientCountry: 'DE', deliveredToAustralia: false })
    ).toBe('eu_other');
    expect(
      clientScopeFor({ entityCode: 'AU', clientCountry: 'DE', deliveredToAustralia: false })
    ).toBe('foreign');
  });

  it('makes a non-AU client domestic for AU when delivered to Australia, and ignores it for IE', () => {
    expect(
      clientScopeFor({ entityCode: 'AU', clientCountry: 'US', deliveredToAustralia: true })
    ).toBe('domestic');
    expect(
      clientScopeFor({ entityCode: 'IE', clientCountry: 'US', deliveredToAustralia: true })
    ).toBe('foreign');
  });

  it('treats a well-formed country outside the home and EU as foreign', () => {
    expect(
      clientScopeFor({ entityCode: 'IE', clientCountry: 'US', deliveredToAustralia: false })
    ).toBe('foreign');
  });

  it('returns null for a blank or malformed country, never a scope', () => {
    for (const clientCountry of ['', '  ', 'A', 'AUS', '12']) {
      expect(
        clientScopeFor({ entityCode: 'AU', clientCountry, deliveredToAustralia: true })
      ).toBeNull();
    }
  });
});

describe('resolveTax', () => {
  const base = { deliveredToAustralia: false, rules: SEEDED } as const;

  it.each(['', '  ', 'garbage', '1A'])(
    'fails closed with unknown_country for the blank or malformed country %j',
    (clientCountry) => {
      expect(
        resolveTax({ ...base, entityCode: 'AU', clientCountry, taxIdState: 'missing' })
      ).toEqual({
        outcome: 'no_rule',
        billingEntityCode: 'AU',
        clientScope: null,
        reason: 'unknown_country',
      });
    }
  );

  it('does not let delivery to Australia rescue an unknown country', () => {
    expect(
      resolveTax({
        ...base,
        entityCode: 'AU',
        clientCountry: '',
        taxIdState: 'missing',
        deliveredToAustralia: true,
      })
    ).toMatchObject({ outcome: 'no_rule', reason: 'unknown_country' });
  });

  it('resolves a domestic AU client to GST', () => {
    expect(
      resolveTax({ ...base, entityCode: 'AU', clientCountry: 'AU', taxIdState: 'missing' })
    ).toEqual({
      outcome: 'rule',
      billingEntityCode: 'AU',
      clientScope: 'domestic',
      ruleId: 'au-dom',
      label: 'GST',
      rateBps: 1000,
      note: null,
      taxabilityReason: 'standard_rated',
    });
  });

  it('resolves an AU export to a zero rate that is not subject to tax', () => {
    const result = resolveTax({
      ...base,
      entityCode: 'AU',
      clientCountry: 'US',
      taxIdState: 'valid',
    });
    expect(result).toMatchObject({
      outcome: 'rule',
      ruleId: 'au-for',
      rateBps: 0,
      note: 'GST-free: export of services',
      taxabilityReason: 'not_subject_to_tax',
    });
  });

  it('ignores the tax-id state for an `any` rule', () => {
    for (const taxIdState of ['valid', 'invalid', 'missing'] as const) {
      expect(
        resolveTax({ ...base, entityCode: 'AU', clientCountry: 'AU', taxIdState })
      ).toMatchObject({ outcome: 'rule', ruleId: 'au-dom' });
    }
  });

  it('gives an EU client with a valid tax id reverse charge', () => {
    expect(
      resolveTax({ ...base, entityCode: 'IE', clientCountry: 'DE', taxIdState: 'valid' })
    ).toMatchObject({
      outcome: 'rule',
      ruleId: 'ie-eu-valid',
      rateBps: 0,
      taxabilityReason: 'reverse_charge',
    });
  });

  it.each(['invalid', 'missing'] as const)(
    'charges VAT to an EU client whose tax id is %s',
    (taxIdState) => {
      expect(
        resolveTax({ ...base, entityCode: 'IE', clientCountry: 'DE', taxIdState })
      ).toMatchObject({
        outcome: 'rule',
        ruleId: 'ie-eu-invalid',
        rateBps: 2300,
        taxabilityReason: 'standard_rated',
      });
    }
  );

  it('prefers a specific condition over `any`', () => {
    const rules = [
      rule({
        id: 'any',
        billingEntityCode: 'IE',
        clientScope: 'eu_other',
        taxLabel: 'VAT',
        rateBps: 2300,
      }),
      rule({
        id: 'valid',
        billingEntityCode: 'IE',
        clientScope: 'eu_other',
        taxIdCondition: 'valid',
        taxLabel: 'None',
        rateBps: 0,
      }),
    ];
    expect(
      resolveTax({
        entityCode: 'IE',
        clientCountry: 'DE',
        taxIdState: 'valid',
        deliveredToAustralia: false,
        rules,
      })
    ).toMatchObject({ ruleId: 'valid' });
    expect(
      resolveTax({
        entityCode: 'IE',
        clientCountry: 'DE',
        taxIdState: 'missing',
        deliveredToAustralia: false,
        rules,
      })
    ).toMatchObject({ ruleId: 'any' });
  });

  it('does not fall back to `any` when the specific rule is disabled', () => {
    const rules = [
      rule({ id: 'any', billingEntityCode: 'IE', clientScope: 'eu_other', rateBps: 2300 }),
      rule({
        id: 'valid',
        billingEntityCode: 'IE',
        clientScope: 'eu_other',
        taxIdCondition: 'valid',
        enabled: false,
      }),
    ];
    expect(
      resolveTax({
        entityCode: 'IE',
        clientCountry: 'DE',
        taxIdState: 'valid',
        deliveredToAustralia: false,
        rules,
      })
    ).toEqual({
      outcome: 'no_rule',
      billingEntityCode: 'IE',
      clientScope: 'eu_other',
      reason: 'rule_disabled',
    });
  });

  it('returns rule_disabled for a disabled rule', () => {
    const rules = [rule({ enabled: false })];
    expect(
      resolveTax({
        entityCode: 'AU',
        clientCountry: 'AU',
        taxIdState: 'valid',
        deliveredToAustralia: false,
        rules,
      })
    ).toMatchObject({
      outcome: 'no_rule',
      reason: 'rule_disabled',
    });
  });

  it('never defaults a null rate to zero', () => {
    const rules = [rule({ billingEntityCode: 'IE', taxLabel: 'VAT', rateBps: null })];
    expect(
      resolveTax({
        entityCode: 'IE',
        clientCountry: 'IE',
        taxIdState: 'valid',
        deliveredToAustralia: false,
        rules,
      })
    ).toEqual({
      outcome: 'no_rule',
      billingEntityCode: 'IE',
      clientScope: 'domestic',
      reason: 'rate_not_set',
    });
  });

  it('returns no_matching_rule when no rule fits', () => {
    expect(
      resolveTax({
        entityCode: 'AU',
        clientCountry: 'AU',
        taxIdState: 'valid',
        deliveredToAustralia: false,
        rules: [],
      })
    ).toEqual({
      outcome: 'no_rule',
      billingEntityCode: 'AU',
      clientScope: 'domestic',
      reason: 'no_matching_rule',
    });
  });

  it('makes a non-AU client domestic for AU when delivered to Australia', () => {
    expect(
      resolveTax({
        ...base,
        entityCode: 'AU',
        clientCountry: 'US',
        taxIdState: 'missing',
        deliveredToAustralia: true,
      })
    ).toMatchObject({
      ruleId: 'au-dom',
      clientScope: 'domestic',
    });
  });
});

describe('resolveClientTax', () => {
  const allToAu = (['AU', 'EU', 'EUROPE_OTHER', 'ROW'] as const).map((region) => ({
    region,
    billingEntityCode: 'AU' as const,
  }));
  const entities = [
    { code: 'AU', status: 'active' },
    { code: 'IE', status: 'inactive' },
  ] as const;
  const input = {
    entities,
    rules: SEEDED,
    taxIdState: 'missing',
    deliveredToAustralia: false,
  } as const;

  it('routes an Irish client to AU while every region points at AU, so Ireland is foreign', () => {
    expect(resolveClientTax({ ...input, routing: allToAu, clientCountry: 'IE' })).toMatchObject({
      outcome: 'rule',
      billingEntityCode: 'AU',
      clientScope: 'foreign',
      ruleId: 'au-for',
    });
  });

  it.each(['', 'garbage'])(
    'returns unknown_country, not the ROW zero rate, for the country %j',
    (clientCountry) => {
      const withRow = [...allToAu];
      expect(resolveClientTax({ ...input, routing: withRow, clientCountry })).toEqual({
        outcome: 'no_rule',
        billingEntityCode: null,
        clientScope: null,
        reason: 'unknown_country',
      });
    }
  );

  it('returns no_route when the region has no routing row', () => {
    expect(resolveClientTax({ ...input, routing: [], clientCountry: 'AU' })).toEqual({
      outcome: 'no_rule',
      billingEntityCode: null,
      clientScope: null,
      reason: 'no_route',
    });
  });

  it('returns entity_inactive when the routed entity is not active', () => {
    const routing = [{ region: 'EU', billingEntityCode: 'IE' }] as const;
    expect(resolveClientTax({ ...input, routing, clientCountry: 'DE' })).toEqual({
      outcome: 'no_rule',
      billingEntityCode: 'IE',
      clientScope: null,
      reason: 'entity_inactive',
    });
  });

  it('fails closed when the routed entity is missing from the entity list', () => {
    const routing = [{ region: 'AU', billingEntityCode: 'AU' }] as const;
    expect(
      resolveClientTax({ ...input, entities: [], routing, clientCountry: 'AU' })
    ).toMatchObject({
      outcome: 'no_rule',
      reason: 'entity_inactive',
    });
  });

  it('resolves through an active IE entity once routed to it', () => {
    const routing = [{ region: 'EU', billingEntityCode: 'IE' }] as const;
    const active = [
      { code: 'AU', status: 'active' },
      { code: 'IE', status: 'active' },
    ] as const;
    expect(
      resolveClientTax({ ...input, entities: active, routing, clientCountry: 'IE' })
    ).toMatchObject({
      outcome: 'rule',
      billingEntityCode: 'IE',
      clientScope: 'domestic',
      ruleId: 'ie-dom',
    });
  });
});
