import {
  pgTable,
  uuid,
  integer,
  text,
  timestamp,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import type { NoRuleReason } from '@balo/shared/tax';
import { creditWallets } from './credit-wallets';
import { billingEntities, taxRules } from './billing-config';
import { billingEntityCodeEnum } from './enums';

/**
 * topup_tax_pins (BAL-714) — the tax resolved for ONE cash-in charge, keyed by that charge's
 * Stripe idempotency key (`purchase:{walletId}:{source}:{clientRequestId}`,
 * `auto_topup:{walletId}:{entryId}`, `overdraft_settlement:{sessionId}`).
 *
 * Written once (insert-on-conflict-do-nothing) and read back, so every retry or replay of a
 * charge sends Stripe the identical amount and metadata: Stripe refuses a replayed key with
 * different parameters, and a tax rule edited between two attempts must not change the second.
 *
 * Its own table rather than columns on `credit_wallets` / `credit_sessions`: both are read in
 * full on every dashboard request, and a new column there fails those reads with 42703 while a
 * new web build is live ahead of the migration.
 *
 * Two shapes, told apart by `tax_rule_id`:
 *   • rule    — a rule applied (possibly at 0%, overseas). Rule, entity, code, rate and label
 *               are all set; `no_rule_reason` is null.
 *   • no_rule — no rule applied (an off-session charge goes through without tax). Rule, entity,
 *               rate and label are null; `no_rule_reason` is set; `tax_minor` is 0.
 * The CHECKs below make every other combination unrepresentable.
 *
 * IMMUTABILITY: append-only like `credit_ledger` — a single `created_at`, NO `updated_at`, NO
 * `deleted_at`. A pin is never edited or removed (that would let a retry charge a different
 * amount under the same Stripe key). A deliberate, documented exception to the
 * every-table timestamps/soft-delete convention.
 *
 * NO RLS — the recorded deviation in `billing-config.ts`: every reader is the admin `db` client.
 */
export const topupTaxPins = pgTable(
  'topup_tax_pins',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    /** The charge's Stripe idempotency key, verbatim. UNIQUE: one pin per charge. */
    idempotencyKey: text('idempotency_key').notNull(),

    /** RESTRICT: never orphan the record of what a wallet's charge was taxed at. */
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => creditWallets.id, { onDelete: 'restrict' }),

    /** AUD minor units credited to the wallet (ex tax). */
    creditMinor: integer('credit_minor').notNull(),

    /** AUD minor units of tax charged on top. 0 for a 0% rule and for every `no_rule` pin. */
    taxMinor: integer('tax_minor').notNull(),

    /** Basis points of the applied rule. Null on a `no_rule` pin. */
    taxRateBps: integer('tax_rate_bps'),

    /** "GST". May be '' for a 0% rule (as on `tax_rules`). Null on a `no_rule` pin. */
    taxLabel: text('tax_label'),

    taxRuleId: uuid('tax_rule_id').references(() => taxRules.id, { onDelete: 'restrict' }),

    billingEntityId: uuid('billing_entity_id').references(() => billingEntities.id, {
      onDelete: 'restrict',
    }),

    /** Set on a `rule` pin; on a `no_rule` pin only when routing reached a company. */
    billingEntityCode: billingEntityCodeEnum('billing_entity_code'),

    /** Why no rule applied (`NoRuleReason`). Set exactly when `tax_rule_id` is null. */
    noRuleReason: text('no_rule_reason').$type<NoRuleReason>(),

    // The ONLY timestamp (append-only).
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('topup_tax_pins_idempotency_key_uidx').on(t.idempotencyKey),
    index('topup_tax_pins_wallet_id_idx').on(t.walletId),
    index('topup_tax_pins_tax_rule_id_idx').on(t.taxRuleId),
    index('topup_tax_pins_billing_entity_id_idx').on(t.billingEntityId),
    check('topup_tax_pins_credit_positive', sql`${t.creditMinor} > 0`),
    check('topup_tax_pins_tax_nonneg', sql`${t.taxMinor} >= 0`),
    check(
      'topup_tax_pins_rate_bps_range',
      sql`${t.taxRateBps} IS NULL OR ${t.taxRateBps} BETWEEN 0 AND 10000`
    ),
    // Exactly one of "a rule applied" / "why no rule applied".
    check(
      'topup_tax_pins_rule_xor_reason',
      sql`(${t.taxRuleId} IS NULL) = (${t.noRuleReason} IS NOT NULL)`
    ),
    // A rule pin carries everything a charge's metadata and ledger row need; a no_rule pin none.
    check(
      'topup_tax_pins_rule_fields_together',
      sql`(${t.taxRuleId} IS NULL) = (${t.billingEntityId} IS NULL) AND (${t.taxRuleId} IS NULL) = (${t.taxRateBps} IS NULL) AND (${t.taxRuleId} IS NULL) = (${t.taxLabel} IS NULL)`
    ),
    check(
      'topup_tax_pins_rule_has_entity_code',
      sql`${t.taxRuleId} IS NULL OR ${t.billingEntityCode} IS NOT NULL`
    ),
    // No rule, no tax.
    check('topup_tax_pins_no_rule_untaxed', sql`${t.taxRuleId} IS NOT NULL OR ${t.taxMinor} = 0`),
  ]
);

// ── Relations ──────────────────────────────────────────────────────────

export const topupTaxPinsRelations = relations(topupTaxPins, ({ one }) => ({
  wallet: one(creditWallets, {
    fields: [topupTaxPins.walletId],
    references: [creditWallets.id],
  }),
  taxRule: one(taxRules, {
    fields: [topupTaxPins.taxRuleId],
    references: [taxRules.id],
  }),
  billingEntity: one(billingEntities, {
    fields: [topupTaxPins.billingEntityId],
    references: [billingEntities.id],
  }),
}));

// ── Type exports ───────────────────────────────────────────────────────
//
// `TopupTaxPin` (the domain union) lives in `@balo/shared/tax`; these name the ROW.

export type TopupTaxPinRecord = typeof topupTaxPins.$inferSelect;
export type NewTopupTaxPinRecord = typeof topupTaxPins.$inferInsert;
