import type {
  ActivationBlocker,
  BillingEntityCode,
  BillingEntityStatus,
  BillingRegion,
  TaxClientScope,
  TaxIdCondition,
} from '@balo/shared/tax';

/** The fields an action can attach a validation message to. */
export type TaxConfigField =
  | 'reason'
  | 'taxLabel'
  | 'ratePercent'
  | 'legalName'
  | 'taxNumber'
  | 'address';

export type TaxConfigFailureCode =
  | 'denied'
  | 'not_found'
  | 'region_locked'
  | 'entity_inactive'
  | 'incomplete';

export type TaxConfigActionResult =
  | { success: true; message: string }
  | { success: false; error: string; code?: TaxConfigFailureCode; field?: TaxConfigField };

/** One billing company, projected for the browser. No `xeroTenantId`: the UI never reads it. */
export interface BillingEntityDto {
  id: string;
  code: BillingEntityCode;
  displayName: string;
  legalName: string | null;
  taxNumber: string | null;
  address: string | null;
  countryCode: string;
  invoiceCurrency: string;
  status: BillingEntityStatus;
  activationBlockers: ActivationBlocker[];
}

export interface RoutingRowDto {
  id: string;
  region: BillingRegion;
  billingEntityId: string;
  billingEntityCode: BillingEntityCode;
}

export interface TaxRuleDto {
  id: string;
  billingEntityId: string;
  billingEntityCode: BillingEntityCode;
  clientScope: TaxClientScope;
  taxIdCondition: TaxIdCondition;
  taxLabel: string;
  rateBps: number | null;
  invoiceNote: string | null;
  enabled: boolean;
}

/** One "Recent changes" row, already worded. */
export interface ConfigChangeDto {
  id: string;
  what: string;
  who: string;
  whenIso: string;
  reason: string | null;
}

export interface TaxConfigDto {
  entities: BillingEntityDto[];
  routing: RoutingRowDto[];
  rules: TaxRuleDto[];
}
