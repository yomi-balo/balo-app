import { describe, it, expect } from 'vitest';
import type { BillingConfigChangeRow, BillingConfigSnapshot } from '@balo/db';
import { toConfigChangeDtos, toTaxConfigDto } from './tax-config-projection';

const snapshot: BillingConfigSnapshot = {
  entities: [
    {
      id: 'e-au',
      code: 'AU',
      displayName: 'Balo AU',
      legalName: 'Balo Pty',
      taxNumber: '12',
      address: 'Sydney',
      countryCode: 'AU',
      invoiceCurrency: 'AUD',
      status: 'active',
      activatedAt: new Date('2026-01-01T00:00:00Z'),
      activatedByUserId: null,
    },
    {
      id: 'e-ie',
      code: 'IE',
      displayName: 'Balo IE',
      legalName: null,
      taxNumber: null,
      address: null,
      countryCode: 'IE',
      invoiceCurrency: 'EUR',
      status: 'inactive',
      activatedAt: null,
      activatedByUserId: null,
    },
  ],
  routing: [{ id: 'rt1', region: 'EU', billingEntityId: 'e-au', billingEntityCode: 'AU' }],
  rules: [
    {
      id: 'r-au',
      billingEntityId: 'e-au',
      billingEntityCode: 'AU',
      clientScope: 'domestic',
      taxIdCondition: 'any',
      taxLabel: 'GST',
      rateBps: 1000,
      invoiceNote: null,
      enabled: true,
    },
    {
      id: 'r-ie',
      billingEntityId: 'e-ie',
      billingEntityCode: 'IE',
      clientScope: 'domestic',
      taxIdCondition: 'any',
      taxLabel: 'VAT',
      rateBps: null,
      invoiceNote: null,
      enabled: true,
    },
  ],
};

describe('toTaxConfigDto', () => {
  it('computes each company’s blockers from its own rules only', () => {
    const dto = toTaxConfigDto(snapshot);
    expect(dto.entities.map((e) => [e.code, e.activationBlockers])).toEqual([
      ['AU', []],
      ['IE', ['legal_name', 'tax_number', 'address', 'rule_rate_not_set']],
    ]);
  });

  it('projects routing and rules without extra repository fields', () => {
    const dto = toTaxConfigDto(snapshot);
    expect(dto.routing).toEqual([
      { id: 'rt1', region: 'EU', billingEntityId: 'e-au', billingEntityCode: 'AU' },
    ]);
    expect(dto.rules).toHaveLength(2);
    expect(Object.keys(dto.entities[0] ?? {})).not.toContain('activatedAt');
  });
});

describe('toConfigChangeDtos', () => {
  const row = (overrides: Partial<BillingConfigChangeRow>): BillingConfigChangeRow => ({
    id: 'c1',
    action: 'billing_config.entity_activated',
    createdAt: new Date('2026-12-15T05:00:00.000Z'),
    metadata: { before: {}, after: {}, reason: 'VAT registered', billingEntityCode: 'IE' },
    actorFirstName: 'Yomi',
    actorLastName: 'Joseph',
    ...overrides,
  });

  it('words the change, names the actor and carries the reason', () => {
    expect(toConfigChangeDtos([row({})], snapshot.entities)).toEqual([
      {
        id: 'c1',
        what: 'Switched on Balo IE',
        who: 'Yomi Joseph',
        whenIso: '2026-12-15T05:00:00.000Z',
        reason: 'VAT registered',
      },
    ]);
  });

  it('falls back on malformed metadata, with no reason and no actor', () => {
    expect(
      toConfigChangeDtos(
        [row({ metadata: null, actorFirstName: null, actorLastName: null })],
        snapshot.entities
      )
    ).toEqual([
      {
        id: 'c1',
        what: 'Changed tax and billing settings',
        who: 'Balo',
        whenIso: '2026-12-15T05:00:00.000Z',
        reason: null,
      },
    ]);
  });

  it('treats a blank reason as none', () => {
    const [dto] = toConfigChangeDtos(
      [row({ metadata: { before: {}, after: {}, reason: '  ', billingEntityCode: 'IE' } })],
      snapshot.entities
    );
    expect(dto?.reason).toBeNull();
  });
});
