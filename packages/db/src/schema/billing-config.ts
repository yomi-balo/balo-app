import {
  pgTable,
  uuid,
  text,
  char,
  integer,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import type {
  BillingEntityCode as SharedBillingEntityCode,
  BillingEntityStatus as SharedBillingEntityStatus,
  BillingRegion as SharedBillingRegion,
  InvoiceCurrency as SharedInvoiceCurrency,
  TaxClientScope as SharedTaxClientScope,
  TaxIdCondition as SharedTaxIdCondition,
} from '@balo/shared/tax';
import {
  billingEntityCodeEnum,
  billingEntityStatusEnum,
  billingRegionEnum,
  taxClientScopeEnum,
  taxIdConditionEnum,
} from './enums';
import { users } from './users';
import { timestamps, softDelete } from './helpers';

/*
 * Billing companies, the region → company routing and the tax rules (BAL-711, ADR-1066).
 *
 * Seeded by their creating migration (0146): Balo AU (active), Balo IE (inactive), every region
 * routed to Balo AU, and the six tax rules. Staff change them on `/admin/config/tax` through
 * `billingConfigRepository`, whose every write records its `audit_events` row in the same
 * transaction (ADR-1030). The pure resolver in `@balo/shared/tax` reads a snapshot of all three.
 *
 * Tax FAILS CLOSED: a missing route, an inactive company, a disabled rule or a null rate all
 * resolve to "no rule", never to zero. That is why these are real tables with foreign keys and
 * not `platform_settings` keys, which fall back to a code default.
 *
 * ── NO RLS — A KNOWING DEVIATION, RECORDED ────────────────────────────────────────────
 * No schema file in this package calls `.enableRLS()` or `pgPolicy()`: Balo authenticates with
 * WorkOS + iron-session, so `auth.uid()` is always null and every reader is the admin `db`
 * client (which bypasses RLS). Same deviation as `platform-settings.ts` and
 * `contact-messages.ts`. Nothing here is per-user or secret.
 */

/**
 * billing_entities — one row per Balo company that can issue an invoice.
 *
 * `legal_name`, `tax_number` and `address` are NULL until staff set them ("not set"); a CHECK
 * refuses a blank string so "not set" has one spelling. A company cannot be switched on until
 * all three are set and every one of its tax rules has a rate (`entityActivationBlockers`).
 *
 * `xero_tenant_id` is reserved for the Xero connection (BAL-200 v2). Nothing reads it yet and the
 * staff page never shows it.
 */
export const billingEntities = pgTable(
  'billing_entities',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    code: billingEntityCodeEnum('code').notNull(),

    /** "Balo AU", "Balo IE". */
    displayName: text('display_name').notNull(),

    /** NULL = not set. Never blank (CHECK). */
    legalName: text('legal_name'),

    /** ABN for Balo AU, VAT number for Balo IE. NULL = not set. Never blank (CHECK). */
    taxNumber: text('tax_number'),

    /** NULL = not set. Never blank (CHECK). */
    address: text('address'),

    /** ISO 3166-1 alpha-2 home country. */
    countryCode: char('country_code', { length: 2 }).notNull(),

    /** ISO 4217 currency the company invoices in. AUD or EUR only (CHECK). */
    invoiceCurrency: char('invoice_currency', { length: 3 }).notNull(),

    /** Reserved for BAL-200 v2. Never read by the staff page. */
    xeroTenantId: text('xero_tenant_id'),

    status: billingEntityStatusEnum('status').notNull().default('inactive'),

    /** Set when the company is switched on. Required while `active` (CHECK). */
    activatedAt: timestamp('activated_at', { withTimezone: true }),

    /** Who switched it on. NULL for the migration-seeded Balo AU. RESTRICT keeps attribution. */
    activatedByUserId: uuid('activated_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),

    ...timestamps,
    ...softDelete,
  },
  (t) => [
    /** One LIVE row per code; soft-deleting frees the code for a replacement. */
    uniqueIndex('billing_entities_code_live_uidx')
      .on(t.code)
      .where(sql`${t.deletedAt} IS NULL`),
    index('billing_entities_activated_by_user_id_idx').on(t.activatedByUserId),
    check(
      'billing_entities_active_has_activated_at',
      sql`${t.status} = 'inactive' OR ${t.activatedAt} IS NOT NULL`
    ),
    check('billing_entities_invoice_currency_allowed', sql`${t.invoiceCurrency} IN ('AUD', 'EUR')`),
    check(
      'billing_entities_legal_name_not_blank',
      sql`${t.legalName} IS NULL OR btrim(${t.legalName}) <> ''`
    ),
    check(
      'billing_entities_tax_number_not_blank',
      sql`${t.taxNumber} IS NULL OR btrim(${t.taxNumber}) <> ''`
    ),
    check(
      'billing_entities_address_not_blank',
      sql`${t.address} IS NULL OR btrim(${t.address}) <> ''`
    ),
  ]
);

/**
 * billing_entity_routing — which billing company invoices clients in each region. One live row
 * per region. `AU` is always Balo AU: `setRouting` refuses to change it, even to the same company.
 * A region with no live row routes nowhere, and the resolver answers "no rule".
 */
export const billingEntityRouting = pgTable(
  'billing_entity_routing',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    region: billingRegionEnum('region').notNull(),

    billingEntityId: uuid('billing_entity_id')
      .notNull()
      .references(() => billingEntities.id, { onDelete: 'restrict' }),

    ...timestamps,
    ...softDelete,
  },
  (t) => [
    uniqueIndex('billing_entity_routing_region_live_uidx')
      .on(t.region)
      .where(sql`${t.deletedAt} IS NULL`),
    index('billing_entity_routing_billing_entity_id_idx').on(t.billingEntityId),
  ]
);

/**
 * tax_rules — what tax a billing company adds for a client scope and tax-id condition. One live
 * row per (company, scope, condition). There is no "add rule": the migration seeds the full set
 * and staff edit or switch rows off.
 *
 * `rate_bps` is basis points (1000 = 10%). NULL means "rate not set" and resolves to "no rule",
 * never to zero; once set, `updateRule` cannot clear it. A positive rate needs a non-blank
 * `tax_label`; a zero rate may have a blank one.
 *
 * A disabled rule (`enabled = false`) also resolves to "no rule" and never falls back to a
 * broader rule, so invoices for those clients are held.
 */
export const taxRules = pgTable(
  'tax_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    billingEntityId: uuid('billing_entity_id')
      .notNull()
      .references(() => billingEntities.id, { onDelete: 'restrict' }),

    clientScope: taxClientScopeEnum('client_scope').notNull(),

    taxIdCondition: taxIdConditionEnum('tax_id_condition').notNull(),

    /** "GST", "VAT". May be '' when the rate is 0 (CHECK). */
    taxLabel: text('tax_label').notNull(),

    /** Basis points, 0–10000. NULL = not set. */
    rateBps: integer('rate_bps'),

    /** Printed on the invoice, e.g. "GST-free: export of services". NULL = no note. */
    invoiceNote: text('invoice_note'),

    enabled: boolean('enabled').notNull().default(true),

    ...timestamps,
    ...softDelete,
  },
  (t) => [
    uniqueIndex('tax_rules_entity_scope_condition_live_uidx')
      .on(t.billingEntityId, t.clientScope, t.taxIdCondition)
      .where(sql`${t.deletedAt} IS NULL`),
    index('tax_rules_billing_entity_id_idx').on(t.billingEntityId),
    check(
      'tax_rules_rate_bps_range',
      sql`${t.rateBps} IS NULL OR ${t.rateBps} BETWEEN 0 AND 10000`
    ),
    check(
      'tax_rules_positive_rate_has_label',
      sql`${t.rateBps} IS NULL OR ${t.rateBps} = 0 OR btrim(${t.taxLabel}) <> ''`
    ),
  ]
);

// ── Relations ──────────────────────────────────────────────────────────

export const billingEntitiesRelations = relations(billingEntities, ({ one, many }) => ({
  activatedBy: one(users, {
    fields: [billingEntities.activatedByUserId],
    references: [users.id],
  }),
  routing: many(billingEntityRouting),
  taxRules: many(taxRules),
}));

export const billingEntityRoutingRelations = relations(billingEntityRouting, ({ one }) => ({
  billingEntity: one(billingEntities, {
    fields: [billingEntityRouting.billingEntityId],
    references: [billingEntities.id],
  }),
}));

export const taxRulesRelations = relations(taxRules, ({ one }) => ({
  billingEntity: one(billingEntities, {
    fields: [taxRules.billingEntityId],
    references: [billingEntities.id],
  }),
}));

// ── Enum unions ────────────────────────────────────────────────────────

export type BillingEntityCodeLabel = (typeof billingEntityCodeEnum.enumValues)[number];
export type BillingEntityStatusLabel = (typeof billingEntityStatusEnum.enumValues)[number];
export type BillingRegionLabel = (typeof billingRegionEnum.enumValues)[number];
export type TaxClientScopeLabel = (typeof taxClientScopeEnum.enumValues)[number];
export type TaxIdConditionLabel = (typeof taxIdConditionEnum.enumValues)[number];

// ── Type-agreement pins (BAL-711) ──────────────────────────────────────
//
// ⚠ TWO DEFINITIONS OF ONE VOCABULARY, PINNED TO EACH OTHER AT COMPILE TIME — the
// `ContactMessageTopicAgreement` pattern in `schema/contact-messages.ts`, for the same reason:
// `@balo/shared` must not import `@balo/db`, so the client-safe tuples in
// `packages/shared/src/tax/vocabulary.ts` cannot import these unions. A drift between the two is
// a TYPE ERROR. `never` is a build failure — the assignments below give `tsc` a reason to
// evaluate each alias at all.
type ExactBillingVocabulary<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

export type BillingEntityCodeAgreement = ExactBillingVocabulary<
  BillingEntityCodeLabel,
  SharedBillingEntityCode
>;
export type BillingEntityStatusAgreement = ExactBillingVocabulary<
  BillingEntityStatusLabel,
  SharedBillingEntityStatus
>;
export type BillingRegionAgreement = ExactBillingVocabulary<
  BillingRegionLabel,
  SharedBillingRegion
>;
export type TaxClientScopeAgreement = ExactBillingVocabulary<
  TaxClientScopeLabel,
  SharedTaxClientScope
>;
export type TaxIdConditionAgreement = ExactBillingVocabulary<
  TaxIdConditionLabel,
  SharedTaxIdCondition
>;

/** The currencies the `invoice_currency` CHECK admits; pinned to `INVOICE_CURRENCIES`. */
export type InvoiceCurrencyCheckValue = 'AUD' | 'EUR';
export type InvoiceCurrencyAgreement = ExactBillingVocabulary<
  InvoiceCurrencyCheckValue,
  SharedInvoiceCurrency
>;

export const invoiceCurrencyAgreement: InvoiceCurrencyAgreement = true;
export const billingEntityCodeAgreement: BillingEntityCodeAgreement = true;
export const billingEntityStatusAgreement: BillingEntityStatusAgreement = true;
export const billingRegionAgreement: BillingRegionAgreement = true;
export const taxClientScopeAgreement: TaxClientScopeAgreement = true;
export const taxIdConditionAgreement: TaxIdConditionAgreement = true;

// ── Type exports ───────────────────────────────────────────────────────

export type BillingEntity = typeof billingEntities.$inferSelect;
export type NewBillingEntity = typeof billingEntities.$inferInsert;
export type BillingEntityRoutingRecord = typeof billingEntityRouting.$inferSelect;
export type NewBillingEntityRoutingRecord = typeof billingEntityRouting.$inferInsert;
export type TaxRule = typeof taxRules.$inferSelect;
export type NewTaxRule = typeof taxRules.$inferInsert;
