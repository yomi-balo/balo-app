import { vi } from 'vitest';
import type {
  BillingEntityDto,
  ConfigChangeDto,
  RoutingRowDto,
  TaxConfigDto,
  TaxRuleDto,
} from '../_lib/tax-config-types';
import type { OpenPanel, PanelControl } from './panel-state';

export const AU_ENTITY: BillingEntityDto = {
  id: 'e-au',
  code: 'AU',
  displayName: 'Balo AU',
  legalName: 'Balo Technologies Pty Ltd',
  taxNumber: '12 345 678 901',
  address: '1 Sample Street, Sydney NSW 2000',
  countryCode: 'AU',
  invoiceCurrency: 'AUD',
  status: 'active',
  activationBlockers: [],
};

export const IE_ENTITY: BillingEntityDto = {
  id: 'e-ie',
  code: 'IE',
  displayName: 'Balo IE',
  legalName: null,
  taxNumber: null,
  address: null,
  countryCode: 'IE',
  invoiceCurrency: 'EUR',
  status: 'inactive',
  activationBlockers: ['legal_name', 'tax_number', 'address', 'rule_rate_not_set'],
};

const rule = (overrides: Partial<TaxRuleDto> & Pick<TaxRuleDto, 'id'>): TaxRuleDto => ({
  billingEntityId: 'e-au',
  billingEntityCode: 'AU',
  clientScope: 'domestic',
  taxIdCondition: 'any',
  taxLabel: 'GST',
  rateBps: 1000,
  invoiceNote: null,
  enabled: true,
  ...overrides,
});

export const AU_DOMESTIC_RULE = rule({ id: 'r-au-in' });
export const AU_FOREIGN_RULE = rule({
  id: 'r-au-out',
  clientScope: 'foreign',
  taxLabel: 'None',
  rateBps: 0,
  invoiceNote: 'GST-free: export of services',
});
export const IE_DOMESTIC_RULE = rule({
  id: 'r-ie-in',
  billingEntityId: 'e-ie',
  billingEntityCode: 'IE',
  taxLabel: 'VAT',
  rateBps: null,
});
export const IE_EU_VALID_RULE = rule({
  id: 'r-ie-eu-valid',
  billingEntityId: 'e-ie',
  billingEntityCode: 'IE',
  clientScope: 'eu_other',
  taxIdCondition: 'valid',
  taxLabel: 'None',
  rateBps: 0,
  invoiceNote: 'Reverse charge: customer accounts for VAT',
});

export const RULES: TaxRuleDto[] = [
  AU_DOMESTIC_RULE,
  AU_FOREIGN_RULE,
  IE_DOMESTIC_RULE,
  IE_EU_VALID_RULE,
];

export const ROUTING: RoutingRowDto[] = (['AU', 'EU', 'EUROPE_OTHER', 'ROW'] as const).map(
  (region) => ({
    id: `rt-${region}`,
    region,
    billingEntityId: 'e-au',
    billingEntityCode: 'AU',
  })
);

export const CONFIG: TaxConfigDto = {
  entities: [AU_ENTITY, IE_ENTITY],
  routing: ROUTING,
  rules: RULES,
};

export const CHANGES: ConfigChangeDto[] = [
  {
    id: 'c1',
    what: 'Edited Balo AU · Clients in Australia',
    who: 'Yomi Joseph',
    whenIso: '2026-12-15T05:00:00.000Z',
    reason: 'GST rate changed by law',
  },
  {
    id: 'c2',
    what: 'Changed tax and billing settings',
    who: 'Balo',
    whenIso: '2026-12-01T05:00:00.000Z',
    reason: null,
  },
];

export function makeControl(open: OpenPanel | null = null): PanelControl {
  return {
    open,
    toggle: vi.fn(),
    select: vi.fn(),
    close: vi.fn(),
    done: vi.fn(),
  };
}
