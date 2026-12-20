import {
  pgTable,
  uuid,
  bigint,
  integer,
  text,
  numeric,
  timestamp,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { creditWallets } from './credit-wallets';
import { creditSessions } from './credit-sessions';
import { users } from './users';
import { billingEntities, taxRules } from './billing-config';
import { creditEntryTypeEnum, creditLedgerReasonEnum } from './enums';

/**
 * credit_ledger (BAL-376 / ADR-1040) — the APPEND-ONLY source of truth for every
 * money-affecting credit event. `credit_wallets.balance_minor` is a cache derived
 * from `SUM(amount_minor)` over this table (invariant #3).
 *
 * IMMUTABILITY: like `audit_events` (BAL-344) and per ADR-1030, this table is
 * genuinely append-only — a single `created_at`, NO `updated_at`, NO `deleted_at`.
 * Rows are only ever inserted; mutating or deleting a money row would defeat the
 * ledger. This is a deliberate, documented exception to the every-table
 * created_at/updated_at/deleted_at convention.
 *
 * `idempotency_key` is a plain (non-partial) `uniqueIndex` — correct BECAUSE
 * append-only rows are never soft-deleted/recreated, so the soft-delete +
 * non-partial-unique recreate footgun does not apply.
 *
 * TAX (BAL-714): `tax_minor`, `tax_rule_id` and `billing_entity_id` record the tax charged on
 * top of a cash-in row's credit. They are RECORD-ONLY and NEVER enter balance math: the card
 * was billed `amount_minor + tax_minor`, the wallet moved by `amount_minor` alone
 * (`balanceContribution` ignores them; its unit test pins that). All three are set together or
 * all null (CHECK) — null on every non-cash-in row, on a pre-BAL-714 charge, and on a charge
 * taken while no tax rule applied.
 */
export const creditLedger = pgTable(
  'credit_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // Monotonic append-order key — a Postgres IDENTITY sequence, NOT the random UUID PK.
    // This is the ledger's canonical total order: `listByWallet` orders by `seq`, so
    // same-instant entries (Postgres `now()` is transaction-scoped, so several appends in
    // one txn TIE on `created_at`) still read back in the exact order they were appended —
    // a random-UUID tiebreaker would scramble them. GENERATED ALWAYS ⇒ never writer-set.
    //
    // ⚠ BAL-426 — `audit_events.seq` IS THE SAME MECHANISM ORDERED DIFFERENTLY, ON PURPOSE. DO
    // NOT "ALIGN" THEM IN EITHER DIRECTION. That table orders `(created_at, seq)`; this one
    // orders by `seq` ALONE, and each is correct for its own table:
    //   • HERE, appends for one wallet are serialised by a per-wallet `pg_advisory_xact_lock`
    //     held to COMMIT (`_shared/wallet-lock.ts`), so for a wallet `seq` order IS commit
    //     order — and the running `balance_after_minor` is DEFINED against that append order.
    //     Widening `listByWallet` to `(created_at, seq)` would sort primarily by TRANSACTION
    //     START, silently reordering a money ledger against the balances it carries. Nothing in
    //     the repo would catch that; this comment is the guard.
    //   • THERE, every feature writes for every entity under whatever lock or none, so there is
    //     no serialisation point. `seq` alone would advertise a global chronology a sequence
    //     cannot deliver (it orders INSERTS, not COMMITS) and would let two concurrent
    //     transactions interleave; leading with `created_at` keeps one transaction's rows
    //     contiguous. See `schema/audit-events.ts`'s `seq` docblock.
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),

    // RESTRICT: never orphan a money row. The wallet has no soft-delete, so restrict
    // is honourable (a wallet only dies via its company CASCADE, which the app never
    // does while a ledger exists).
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => creditWallets.id, { onDelete: 'restrict' }),

    // Coarse bucket + granular sub-reason — BOTH stated by the writer (no default).
    entryType: creditEntryTypeEnum('entry_type').notNull(),
    reason: creditLedgerReasonEnum('reason').notNull(),

    // Signed AUD minor units (+credit / −debit). The ONLY balance-affecting figure
    // (invariant #8). A single event is bounded well under $21M ⇒ `integer`. CHECK
    // `<> 0` below (a zero-money ledger row is meaningless).
    amountMinor: integer('amount_minor').notNull(),

    // Running-balance snapshot for reconciliation. `bigint({mode:'number'})` — the
    // second accumulator column (plan Decision 1). `SUM(integer)` in Postgres returns
    // bigint, so reconciliation never overflows.
    balanceAfterMinor: bigint('balance_after_minor', { mode: 'number' }).notNull(),

    // The acting member for consume/settlement attribution (ADR-1030). NULL for system
    // entries (auto_topup / dormancy_expiry / promo). RESTRICT (attribution FKs never
    // orphan) — reconciled with `audit_events.actor_user_id` (also nullable + restrict).
    memberId: uuid('member_id').references(() => users.id, { onDelete: 'restrict' }),

    // Links a Case's entries. FK added in BAL-378 → `credit_sessions.id` ON DELETE
    // RESTRICT. Kept NULLABLE — non-session entries (manual_purchase / auto_topup /
    // dormancy_expiry / promo / adjustment) legitimately have no session. All existing
    // rows are NULL (BAL-378 is the first lane to write a session_id), so ADD CONSTRAINT
    // is safe against seeded data. Lazy `.references` thunk breaks the import cycle.
    sessionId: uuid('session_id').references(() => creditSessions.id, { onDelete: 'restrict' }),

    // Immutable record of what the CARD was billed (e.g. 'GBP', 52000, 0.52). DISPLAY /
    // record only — NEVER in balance math (only `amount_minor` moves the balance).
    chargedCurrency: text('charged_currency'),
    chargedAmountMinor: integer('charged_amount_minor'),
    fxRate: numeric('fx_rate', { precision: 18, scale: 8 }),

    stripePaymentIntentId: text('stripe_payment_intent_id'),

    // Reconciliation triplet (invariant #3 / BAL-382 Decision A). The PaymentIntent can
    // own multiple charges (retries); the charge id + balance_transaction id pin the exact
    // settled money movement this row reconciles to (balance_transaction is where the
    // settled AUD amount + fx rate come from). DISPLAY / record only — NEVER in balance
    // math (excluded from `balanceContribution`), NEVER compared in `assertIdempotentMatch`
    // (like the existing charged_* / stripe PI fields). Nullable — system / AUD-only
    // entries legitimately null. Append-only table ⇒ new rows only ⇒ no backfill.
    stripeChargeId: text('stripe_charge_id'),
    stripeBalanceTransactionId: text('stripe_balance_transaction_id'),

    // BAL-714 tax triplet — RECORD-ONLY (see the header). AUD minor units of tax charged on top
    // of `amount_minor`; 0 for a 0%-rated (overseas) charge. NEVER in `balanceContribution`,
    // NEVER compared in `assertIdempotentMatch`. RESTRICT: a ledger row never loses the rule or
    // the billing company it was taxed under (both tables soft-delete, so it never fires).
    taxMinor: integer('tax_minor'),
    taxRuleId: uuid('tax_rule_id').references(() => taxRules.id, { onDelete: 'restrict' }),
    billingEntityId: uuid('billing_entity_id').references(() => billingEntities.id, {
      onDelete: 'restrict',
    }),

    // State-derived (via `deriveIdempotencyKey`), NEVER a random UUID — Stripe replays
    // and BullMQ retries collapse to the same key. UNIQUE is the hard backstop behind
    // the advisory lock (invariant #4 / no double-credit).
    idempotencyKey: text('idempotency_key').notNull(),

    // The ONLY timestamp (append-only).
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('credit_ledger_idempotency_key_idx').on(t.idempotencyKey),
    // Per-wallet history in canonical append order (`listByWallet` orders by `seq`) +
    // the reconciliation SUM path (served by the `wallet_id` prefix).
    index('credit_ledger_wallet_idx').on(t.walletId, t.seq),
    // Session activity read.
    index('credit_ledger_session_idx').on(t.sessionId),
    check('credit_ledger_amount_nonzero', sql`${t.amountMinor} <> 0`),
    check(
      'credit_ledger_charged_amount_nonneg',
      sql`${t.chargedAmountMinor} IS NULL OR ${t.chargedAmountMinor} >= 0`
    ),
    // BAL-714 — FK indexes for the tax triplet, and the `charge.refunded` lookup of the cash-in
    // row a refunded charge credited (`findCashInByStripeChargeId`). Partial: most rows have no
    // charge id.
    index('credit_ledger_tax_rule_id_idx').on(t.taxRuleId),
    index('credit_ledger_billing_entity_id_idx').on(t.billingEntityId),
    index('credit_ledger_stripe_charge_idx')
      .on(t.stripeChargeId)
      .where(sql`${t.stripeChargeId} IS NOT NULL`),
    check(
      'credit_ledger_tax_triplet',
      sql`(${t.taxMinor} IS NULL) = (${t.taxRuleId} IS NULL) AND (${t.taxRuleId} IS NULL) = (${t.billingEntityId} IS NULL)`
    ),
    check('credit_ledger_tax_minor_nonneg', sql`${t.taxMinor} IS NULL OR ${t.taxMinor} >= 0`),
  ]
);

// ── Relations ──────────────────────────────────────────────────────────

export const creditLedgerRelations = relations(creditLedger, ({ one }) => ({
  wallet: one(creditWallets, {
    fields: [creditLedger.walletId],
    references: [creditWallets.id],
  }),
  member: one(users, {
    fields: [creditLedger.memberId],
    references: [users.id],
  }),
}));

// ── Type exports ───────────────────────────────────────────────────────

export type CreditLedgerEntry = typeof creditLedger.$inferSelect;
export type NewCreditLedgerEntry = typeof creditLedger.$inferInsert;

/** The coarse ledger bucket (schema-derived — single source of truth). */
export type CreditEntryType = (typeof creditEntryTypeEnum.enumValues)[number];
/** The granular ledger reason (schema-derived — single source of truth). */
export type CreditLedgerReason = (typeof creditLedgerReasonEnum.enumValues)[number];
