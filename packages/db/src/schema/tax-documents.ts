import {
  pgTable,
  uuid,
  text,
  char,
  integer,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
  check,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import type {
  TaxDocumentBuyerSnapshot,
  TaxDocumentKind as SharedTaxDocumentKind,
  TaxDocumentSellerSnapshot,
} from '@balo/shared/tax';
import { billingEntities } from './billing-config';
import { companies } from './companies';
import { creditLedger } from './credit-ledger';
import { taxDocumentKindEnum } from './enums';
import { timestamps } from './helpers';

/*
 * Tax invoices and adjustment notes on credit top-ups (BAL-714).
 *
 * A PENDING row (number and issued_at null) is written in the Stripe webhook transaction that
 * credits a taxed charge, or applies a refund of one. The api's issuance job then gives it the
 * next number in its (billing company, kind) sequence and freezes the seller and buyer onto it.
 * Issuance FAILS CLOSED: while the billing company has no legal name or tax number the row
 * stays pending. The PDF is rendered from the frozen row on first download and cached on R2
 * (`pdf_storage_key`), so it can never drift from what was issued.
 *
 * NO `deleted_at` on either table — a deliberate, documented exception to the soft-delete
 * convention, as on `credit_ledger`: an issued tax document is a legal record and is never
 * deleted, and a sequence counter that could be recreated would reissue numbers.
 *
 * NO RLS — the recorded deviation in `billing-config.ts`: every reader is the admin `db` client,
 * and the web route that serves a PDF checks MANAGE_BILLING on the document's company itself.
 */

/**
 * tax_documents — one row per tax invoice or adjustment note.
 *
 * `credit_ledger_id` is ALWAYS the cash-in row the charge credited, for both kinds: a note
 * points at the same row as the invoice it adjusts, plus `original_tax_document_id` and the
 * Stripe refund it records. At most one invoice per cash-in row and one note per refund.
 *
 * Amounts are AUD minor units, all non-negative: a note records the refunded amounts as
 * positives, and readers (the GST summary) negate them.
 */
export const taxDocuments = pgTable(
  'tax_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    /** The Balo company that issues it. Its code prefixes the number (`AU-INV-000001`). */
    billingEntityId: uuid('billing_entity_id')
      .notNull()
      .references(() => billingEntities.id, { onDelete: 'restrict' }),

    kind: taxDocumentKindEnum('kind').notNull(),

    /** Null until issued. Gapless per (billing company, kind) — `tax_document_sequences`. */
    number: text('number'),

    /** The client company billed. RESTRICT: a legal record never loses its buyer. */
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),

    /** The cash-in ledger row the charge credited (for a note, the original charge's row). */
    creditLedgerId: uuid('credit_ledger_id')
      .notNull()
      .references(() => creditLedger.id, { onDelete: 'restrict' }),

    /** The invoice a note adjusts. Set exactly when `kind = 'adjustment_note'` (CHECK). */
    originalTaxDocumentId: uuid('original_tax_document_id').references(
      (): AnyPgColumn => taxDocuments.id,
      { onDelete: 'restrict' }
    ),

    /** The Stripe refund a note records. Set exactly when `kind = 'adjustment_note'` (CHECK). */
    stripeRefundId: text('stripe_refund_id'),

    amountExTaxMinor: integer('amount_ex_tax_minor').notNull(),
    taxMinor: integer('tax_minor').notNull(),
    totalMinor: integer('total_minor').notNull(),

    /** ISO 4217. AUD only in v1; EUR admitted for Balo IE (as on `billing_entities`). */
    currency: char('currency', { length: 3 }).notNull().default('AUD'),

    /** Copied from the charge's tax rule ("GST"). */
    taxLabel: text('tax_label').notNull(),

    /** Copied from the charge's tax rule. Basis points. */
    taxRateBps: integer('tax_rate_bps').notNull(),

    /** The one line item (`TAX_DOCUMENT_DESCRIPTION`). */
    description: text('description').notNull(),

    /** Set with `number` and both snapshots, in one statement, when issued. */
    issuedAt: timestamp('issued_at', { withTimezone: true }),

    /** The seller as it stood when issued. */
    sellerSnapshot: jsonb('seller_snapshot').$type<TaxDocumentSellerSnapshot>(),

    /** The buyer as it stood when issued. */
    buyerSnapshot: jsonb('buyer_snapshot').$type<TaxDocumentBuyerSnapshot>(),

    /** R2 key of the cached PDF. Set once, on first download. */
    pdfStorageKey: text('pdf_storage_key'),

    ...timestamps,
  },
  (t) => [
    uniqueIndex('tax_documents_entity_number_uidx').on(t.billingEntityId, t.number),
    uniqueIndex('tax_documents_invoice_per_ledger_uidx')
      .on(t.creditLedgerId)
      .where(sql`${t.kind} = 'tax_invoice'`),
    uniqueIndex('tax_documents_stripe_refund_uidx')
      .on(t.stripeRefundId)
      .where(sql`${t.stripeRefundId} IS NOT NULL`),
    // Billing history (`listByLedgerEntryIds`) and the refund path's invoice lookup.
    index('tax_documents_credit_ledger_id_idx').on(t.creditLedgerId),
    index('tax_documents_company_created_idx').on(t.companyId, t.createdAt),
    // The GST summary: one company's documents issued in a month.
    index('tax_documents_entity_issued_idx').on(t.billingEntityId, t.issuedAt),
    index('tax_documents_original_idx').on(t.originalTaxDocumentId),
    // The issuance sweep's queue.
    index('tax_documents_pending_idx')
      .on(t.createdAt)
      .where(sql`${t.issuedAt} IS NULL`),
    check('tax_documents_number_iff_issued', sql`(${t.number} IS NULL) = (${t.issuedAt} IS NULL)`),
    check(
      'tax_documents_snapshots_iff_issued',
      sql`(${t.issuedAt} IS NULL) = (${t.sellerSnapshot} IS NULL) AND (${t.issuedAt} IS NULL) = (${t.buyerSnapshot} IS NULL)`
    ),
    check(
      'tax_documents_note_has_original',
      sql`(${t.kind} = 'adjustment_note') = (${t.originalTaxDocumentId} IS NOT NULL)`
    ),
    check(
      'tax_documents_note_has_refund',
      sql`(${t.kind} = 'adjustment_note') = (${t.stripeRefundId} IS NOT NULL)`
    ),
    check(
      'tax_documents_amounts_nonneg',
      sql`${t.amountExTaxMinor} >= 0 AND ${t.taxMinor} >= 0 AND ${t.totalMinor} > 0`
    ),
    check(
      'tax_documents_total_is_sum',
      sql`${t.totalMinor} = ${t.amountExTaxMinor} + ${t.taxMinor}`
    ),
    // An invoice exists only for a taxed charge; a small refund's note may round its tax to 0.
    check('tax_documents_invoice_is_taxed', sql`${t.kind} <> 'tax_invoice' OR ${t.taxMinor} > 0`),
    check('tax_documents_rate_bps_range', sql`${t.taxRateBps} BETWEEN 0 AND 10000`),
    check('tax_documents_currency_allowed', sql`${t.currency} IN ('AUD', 'EUR')`),
  ]
);

/**
 * tax_document_sequences — the last number issued per (billing company, kind). Rows are created
 * lazily by the first issue. Incremented inside the issuing transaction, so a rollback returns
 * the number and the sequence stays gapless.
 */
export const taxDocumentSequences = pgTable(
  'tax_document_sequences',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    billingEntityId: uuid('billing_entity_id')
      .notNull()
      .references(() => billingEntities.id, { onDelete: 'restrict' }),

    kind: taxDocumentKindEnum('kind').notNull(),

    lastNumber: integer('last_number').notNull().default(0),

    ...timestamps,
  },
  (t) => [
    // Also serves the billing_entity_id FK (leading column).
    uniqueIndex('tax_document_sequences_entity_kind_uidx').on(t.billingEntityId, t.kind),
    check('tax_document_sequences_last_number_nonneg', sql`${t.lastNumber} >= 0`),
  ]
);

// ── Relations ──────────────────────────────────────────────────────────

export const taxDocumentsRelations = relations(taxDocuments, ({ one, many }) => ({
  billingEntity: one(billingEntities, {
    fields: [taxDocuments.billingEntityId],
    references: [billingEntities.id],
  }),
  company: one(companies, {
    fields: [taxDocuments.companyId],
    references: [companies.id],
  }),
  creditLedgerEntry: one(creditLedger, {
    fields: [taxDocuments.creditLedgerId],
    references: [creditLedger.id],
  }),
  originalTaxDocument: one(taxDocuments, {
    fields: [taxDocuments.originalTaxDocumentId],
    references: [taxDocuments.id],
    relationName: 'tax_document_adjustments',
  }),
  adjustmentNotes: many(taxDocuments, { relationName: 'tax_document_adjustments' }),
}));

export const taxDocumentSequencesRelations = relations(taxDocumentSequences, ({ one }) => ({
  billingEntity: one(billingEntities, {
    fields: [taxDocumentSequences.billingEntityId],
    references: [billingEntities.id],
  }),
}));

// ── Type-agreement pin ─────────────────────────────────────────────────
//
// `@balo/shared` must not import `@balo/db`, so `TAX_DOCUMENT_KINDS` restates this enum. A drift
// between the two is a TYPE ERROR (the `billing-config.ts` pattern).

export type TaxDocumentKindLabel = (typeof taxDocumentKindEnum.enumValues)[number];

type ExactTaxDocumentVocabulary<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

export type TaxDocumentKindAgreement = ExactTaxDocumentVocabulary<
  TaxDocumentKindLabel,
  SharedTaxDocumentKind
>;

export const taxDocumentKindAgreement: TaxDocumentKindAgreement = true;

// ── Type exports ───────────────────────────────────────────────────────

export type TaxDocument = typeof taxDocuments.$inferSelect;
export type NewTaxDocument = typeof taxDocuments.$inferInsert;
export type TaxDocumentSequence = typeof taxDocumentSequences.$inferSelect;
export type NewTaxDocumentSequence = typeof taxDocumentSequences.$inferInsert;
