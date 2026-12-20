/**
 * tax vocabulary — the closed sets shared by the billing-config tables (`@balo/db`), the pure
 * resolver in this folder and the staff Tax and billing page (BAL-711, ADR-1066).
 *
 * PURE and client-safe: no I/O, no logging, no `@balo/db`. The DB enums are pinned to these
 * tuples by type-agreement checks in `packages/db/src/schema/billing-config.ts`.
 *
 * ⚠ NO `.js` EXTENSIONS ON RELATIVE IMPORTS IN `packages/shared`. EVER.
 */

/** The Balo companies that can issue an invoice. */
export const BILLING_ENTITY_CODES = ['AU', 'IE'] as const;
export type BillingEntityCode = (typeof BILLING_ENTITY_CODES)[number];

/** The currencies a billing company may invoice in. Mirrored by a CHECK on `billing_entities`. */
export const INVOICE_CURRENCIES = ['AUD', 'EUR'] as const;
export type InvoiceCurrency = (typeof INVOICE_CURRENCIES)[number];

/** Whether a billing company may be routed to and issue invoices. */
export const BILLING_ENTITY_STATUSES = ['active', 'inactive'] as const;
export type BillingEntityStatus = (typeof BILLING_ENTITY_STATUSES)[number];

/** The client regions invoices are routed by. */
export const BILLING_REGIONS = ['AU', 'EU', 'EUROPE_OTHER', 'ROW'] as const;
export type BillingRegion = (typeof BILLING_REGIONS)[number];

/** Where a client sits relative to the billing company issuing the invoice. */
export const TAX_CLIENT_SCOPES = ['domestic', 'eu_other', 'foreign'] as const;
export type TaxClientScope = (typeof TAX_CLIENT_SCOPES)[number];

/** Which client tax-id state a rule applies to. */
export const TAX_ID_CONDITIONS = ['any', 'valid', 'invalid_or_missing'] as const;
export type TaxIdCondition = (typeof TAX_ID_CONDITIONS)[number];

/** The client's tax-id state as the caller knows it. */
export const TAX_ID_STATES = ['valid', 'invalid', 'missing'] as const;
export type TaxIdState = (typeof TAX_ID_STATES)[number];

/** 100.00% in basis points. */
export const TAX_RATE_BPS_MAX = 10_000;

/** The region whose routing can never be changed: Australia is always billed by Balo AU. */
export const LOCKED_BILLING_REGION: BillingRegion = 'AU';

/** Each billing company's home country, tax area and the time zone its documents are dated in. */
export const BILLING_ENTITY_HOME: Record<
  BillingEntityCode,
  { countryCode: string; taxArea: 'AU' | 'EU'; timeZone: string }
> = {
  AU: { countryCode: 'AU', taxArea: 'AU', timeZone: 'Australia/Sydney' },
  IE: { countryCode: 'IE', taxArea: 'EU', timeZone: 'Europe/Dublin' },
};

/** `audit_events.action` values written by the billing-config repository. */
export const BILLING_CONFIG_AUDIT_ACTIONS = {
  RULE_UPDATED: 'billing_config.tax_rule_updated',
  RULE_ENABLED_CHANGED: 'billing_config.tax_rule_enabled_changed',
  ROUTING_CHANGED: 'billing_config.routing_changed',
  ENTITY_UPDATED: 'billing_config.entity_updated',
  ENTITY_ACTIVATED: 'billing_config.entity_activated',
} as const;

export type BillingConfigAuditAction =
  (typeof BILLING_CONFIG_AUDIT_ACTIONS)[keyof typeof BILLING_CONFIG_AUDIT_ACTIONS];

/** `audit_events.entity_type` values written by the billing-config repository. */
export const BILLING_CONFIG_AUDIT_ENTITY_TYPES = {
  TAX_RULE: 'tax_rule',
  BILLING_ENTITY: 'billing_entity',
  ROUTING: 'billing_entity_routing',
} as const;

/** Every billing-config audit action starts with this; "Recent changes" filters on it. */
export const BILLING_CONFIG_AUDIT_ACTION_PREFIX = 'billing_config.';
