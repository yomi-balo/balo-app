import { describe, it, expect } from 'vitest';
import { BILLING_CONFIG_AUDIT_ACTIONS } from '@balo/shared/tax';
import type { BillingEntityDto, TaxRuleDto } from './tax-config-types';
import {
  actorName,
  activationChecklist,
  changeWhat,
  chargeText,
  entityBadge,
  entityMetaLine,
  formatChangeDate,
  ruleAudience,
  ruleSavedMessage,
} from './tax-config-view';

const entity = (overrides: Partial<BillingEntityDto> = {}): BillingEntityDto => ({
  id: 'e1',
  code: 'IE',
  displayName: 'Balo IE',
  legalName: null,
  taxNumber: null,
  address: null,
  countryCode: 'IE',
  invoiceCurrency: 'EUR',
  status: 'inactive',
  activationBlockers: ['legal_name', 'tax_number', 'address', 'rule_rate_not_set'],
  ...overrides,
});

const rule = (overrides: Partial<TaxRuleDto> = {}): TaxRuleDto => ({
  id: 'r1',
  billingEntityId: 'e1',
  billingEntityCode: 'AU',
  clientScope: 'domestic',
  taxIdCondition: 'any',
  taxLabel: 'GST',
  rateBps: 1000,
  invoiceNote: null,
  enabled: true,
  ...overrides,
});

describe('ruleAudience', () => {
  it.each([
    ['AU', 'domestic', 'any', 'Clients in Australia'],
    ['AU', 'foreign', 'any', 'Clients outside Australia'],
    ['IE', 'domestic', 'any', 'Clients in Ireland'],
    ['IE', 'eu_other', 'valid', 'Other EU, with a valid VAT number'],
    ['IE', 'eu_other', 'invalid_or_missing', 'Other EU, no valid VAT number'],
    ['IE', 'foreign', 'any', 'Clients outside the EU'],
  ] as const)('%s %s %s → %s', (billingEntityCode, clientScope, taxIdCondition, expected) => {
    expect(ruleAudience({ billingEntityCode, clientScope, taxIdCondition })).toBe(expected);
  });

  it('falls back to the raw scope and condition for an unknown rule', () => {
    expect(
      ruleAudience({ billingEntityCode: 'AU', clientScope: 'eu_other', taxIdCondition: 'valid' })
    ).toBe('eu_other · valid');
  });
});

describe('chargeText', () => {
  it('words a set rate, a zero rate and an unset rate', () => {
    expect(chargeText({ taxLabel: 'GST', rateBps: 1000 })).toBe('GST 10%');
    expect(chargeText({ taxLabel: 'VAT', rateBps: 1350 })).toBe('VAT 13.5%');
    expect(chargeText({ taxLabel: 'None', rateBps: 0 })).toBe('No tax');
    expect(chargeText({ taxLabel: 'VAT', rateBps: null })).toBe('VAT — rate not set');
  });
});

describe('ruleSavedMessage', () => {
  it('names the audience, company and charge, or "rule off"', () => {
    expect(ruleSavedMessage(rule())).toBe(
      'Saved. Clients in Australia billed by Balo AU: GST 10%.'
    );
    expect(ruleSavedMessage(rule({ enabled: false }))).toBe(
      'Saved. Clients in Australia billed by Balo AU: rule off.'
    );
  });
});

describe('entityMetaLine', () => {
  it('invites setup when there is no legal name', () => {
    expect(entityMetaLine(entity())).toBe('Not set up yet. Add its details to switch it on.');
  });

  it('lists legal name, tax number and currency, with no Xero', () => {
    const line = entityMetaLine(
      entity({ legalName: 'Balo Ireland Ltd', taxNumber: 'IE 1234567TA' })
    );
    expect(line).toBe('Balo Ireland Ltd · VAT number IE 1234567TA · Invoices in EUR');
    expect(line).not.toMatch(/xero/i);
  });

  it('omits an unset tax number and uses the ABN label for AU', () => {
    expect(entityMetaLine(entity({ legalName: 'X', taxNumber: null }))).toBe('X · Invoices in EUR');
    expect(
      entityMetaLine(
        entity({ code: 'AU', legalName: 'Balo Pty', taxNumber: '12 345', invoiceCurrency: 'AUD' })
      )
    ).toBe('Balo Pty · ABN 12 345 · Invoices in AUD');
  });
});

describe('entityBadge', () => {
  it('is active, ready or off', () => {
    expect(entityBadge(entity({ status: 'active', activationBlockers: [] }))).toBe('active');
    expect(entityBadge(entity({ activationBlockers: [] }))).toBe('ready');
    expect(entityBadge(entity())).toBe('off');
  });
});

describe('activationChecklist', () => {
  it('has no Xero item and follows the blockers', () => {
    const items = activationChecklist(entity({ activationBlockers: ['address'] }));
    expect(items).toEqual([
      { label: 'Legal name', done: true },
      { label: 'VAT number', done: true },
      { label: 'Address', done: false },
      { label: 'Irish VAT rate set in the tax rules below', done: true },
    ]);
    expect(items.some((item) => /xero/i.test(item.label))).toBe(false);
  });

  it('uses AU wording for the AU company', () => {
    const labels = activationChecklist(entity({ code: 'AU' })).map((item) => item.label);
    expect(labels).toEqual(['Legal name', 'ABN', 'Address', 'GST rate set in the tax rules below']);
  });
});

describe('changeWhat', () => {
  const entities = [{ code: 'AU' as const, displayName: 'Balo AU' }];
  const metadata = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    before: {},
    after: {},
    reason: 'why',
    billingEntityCode: 'AU',
    ...extra,
  });

  it('words every audit action', () => {
    const scope = { clientScope: 'domestic', taxIdCondition: 'any' };
    expect(
      changeWhat(
        { action: BILLING_CONFIG_AUDIT_ACTIONS.RULE_UPDATED, metadata: metadata(scope) },
        entities
      )
    ).toBe('Edited Balo AU · Clients in Australia');
    expect(
      changeWhat(
        {
          action: BILLING_CONFIG_AUDIT_ACTIONS.RULE_ENABLED_CHANGED,
          metadata: metadata({ ...scope, after: { enabled: false } }),
        },
        entities
      )
    ).toBe('Switched off Balo AU · Clients in Australia');
    expect(
      changeWhat(
        {
          action: BILLING_CONFIG_AUDIT_ACTIONS.RULE_ENABLED_CHANGED,
          metadata: metadata({ ...scope, after: { enabled: true } }),
        },
        entities
      )
    ).toBe('Switched on Balo AU · Clients in Australia');
    expect(
      changeWhat(
        {
          action: BILLING_CONFIG_AUDIT_ACTIONS.ROUTING_CHANGED,
          metadata: metadata({ region: 'EU', billingEntityCode: 'IE' }),
        },
        entities
      )
    ).toBe('European Union now billed by Balo IE');
    expect(
      changeWhat(
        { action: BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_UPDATED, metadata: metadata() },
        entities
      )
    ).toBe('Updated Balo AU details');
    expect(
      changeWhat(
        { action: BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_ACTIVATED, metadata: metadata() },
        entities
      )
    ).toBe('Switched on Balo AU');
  });

  it('names the rule by company only when the scope is absent', () => {
    expect(
      changeWhat({ action: BILLING_CONFIG_AUDIT_ACTIONS.RULE_UPDATED, metadata: metadata() }, [])
    ).toBe('Edited Balo AU');
  });

  it('falls back on malformed metadata, an unknown action and a routing row with no region', () => {
    const generic = 'Changed tax and billing settings';
    expect(
      changeWhat({ action: BILLING_CONFIG_AUDIT_ACTIONS.RULE_UPDATED, metadata: 'junk' }, entities)
    ).toBe(generic);
    expect(changeWhat({ action: 'billing_config.other', metadata: metadata() }, entities)).toBe(
      generic
    );
    expect(
      changeWhat(
        { action: BILLING_CONFIG_AUDIT_ACTIONS.ROUTING_CHANGED, metadata: metadata() },
        entities
      )
    ).toBe(generic);
  });
});

describe('actorName and formatChangeDate', () => {
  it('joins the names, or says Balo when there is no actor', () => {
    expect(actorName('Yomi', 'Joseph')).toBe('Yomi Joseph');
    expect(actorName('Yomi', null)).toBe('Yomi');
    expect(actorName(null, null)).toBe('Balo');
    expect(actorName(' ', '')).toBe('Balo');
  });

  it('formats the day in en-AU, in Sydney time', () => {
    expect(formatChangeDate('2026-12-15T05:00:00.000Z')).toBe('15 Dec 2026');
    expect(formatChangeDate('2026-12-15T15:00:00.000Z')).toBe('16 Dec 2026');
  });
});
