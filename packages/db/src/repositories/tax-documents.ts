import { and, asc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  formatTaxDocumentNumber,
  type TaxDocumentBuyerSnapshot,
  type TaxDocumentSellerSnapshot,
} from '@balo/shared/tax';
import { db } from '../client';
import {
  billingEntities,
  companies,
  taxDocuments,
  taxDocumentSequences,
  type TaxDocument,
  type TaxDocumentKindLabel,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';

/** Active transaction handle (matches `credit-ledger.ts`). */
type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface CreatePendingInvoiceInput {
  billingEntityId: string;
  companyId: string;
  /** The cash-in ledger row the charge credited. One invoice per row (partial UNIQUE). */
  creditLedgerId: string;
  /** The credit (ex tax), AUD minor units. */
  amountExTaxMinor: number;
  /** Must be > 0: only a taxed charge gets an invoice (CHECK). */
  taxMinor: number;
  taxLabel: string;
  taxRateBps: number;
  description: string;
  /** ISO 4217; defaults to AUD. */
  currency?: string;
}

/** The fields of an invoice that its adjustment note copies. */
export type AdjustableTaxInvoice = Pick<
  TaxDocument,
  | 'id'
  | 'kind'
  | 'billingEntityId'
  | 'companyId'
  | 'creditLedgerId'
  | 'currency'
  | 'taxLabel'
  | 'taxRateBps'
  | 'description'
>;

export interface CreatePendingAdjustmentNoteInput {
  /** The tax invoice the refund adjusts. */
  original: AdjustableTaxInvoice;
  /** One note per refund (partial UNIQUE); a replay is a no-op. */
  stripeRefundId: string;
  /** The refunded credit portion, AUD minor units, as a positive. */
  amountExTaxMinor: number;
  /** The refunded tax portion, as a positive (may be 0 for a tiny refund). */
  taxMinor: number;
}

export interface IssueTaxDocumentInput {
  documentId: string;
  seller: TaxDocumentSellerSnapshot;
  buyer: TaxDocumentBuyerSnapshot;
  issuedAt: Date;
}

/** One document as the billing history lists it. No Stripe ids. */
export interface TaxDocumentSummary {
  id: string;
  kind: TaxDocumentKindLabel;
  /** Null while pending. */
  number: string | null;
  creditLedgerId: string;
  issuedAt: Date | null;
  amountExTaxMinor: number;
  taxMinor: number;
  totalMinor: number;
}

/** One issued document as the GST summary lists it. */
export interface IssuedTaxDocumentReportRow {
  id: string;
  kind: TaxDocumentKindLabel;
  number: string;
  issuedAt: Date;
  companyName: string;
  /** The adjusted invoice's number, on a note; null on an invoice. */
  originalNumber: string | null;
  amountExTaxMinor: number;
  taxMinor: number;
  totalMinor: number;
  currency: string;
  taxLabel: string;
  taxRateBps: number;
}

const SUMMARY_COLUMNS = {
  id: taxDocuments.id,
  kind: taxDocuments.kind,
  number: taxDocuments.number,
  creditLedgerId: taxDocuments.creditLedgerId,
  issuedAt: taxDocuments.issuedAt,
  amountExTaxMinor: taxDocuments.amountExTaxMinor,
  taxMinor: taxDocuments.taxMinor,
  totalMinor: taxDocuments.totalMinor,
} as const;

/**
 * tax_documents / tax_document_sequences (BAL-714) — the ONLY access path.
 *
 * Pending rows are written by the Stripe webhook in its own transaction (`createPending*`).
 * `issue` numbers a row and freezes its parties; nothing else ever changes an issued row except
 * the one-time `pdf_storage_key`. Rows are never deleted.
 */
export const taxDocumentsRepository = {
  /**
   * Write a pending tax invoice in the caller's transaction (the webhook's, beside the ledger
   * credit). Throws on a second invoice for the same ledger row — the webhook only calls this
   * for a freshly written credit, so that would be a bug. Returns the new id.
   */
  async createPendingInvoice(tx: DbTx, input: CreatePendingInvoiceInput): Promise<string> {
    const [row] = await tx
      .insert(taxDocuments)
      .values({
        billingEntityId: input.billingEntityId,
        kind: 'tax_invoice',
        companyId: input.companyId,
        creditLedgerId: input.creditLedgerId,
        amountExTaxMinor: input.amountExTaxMinor,
        taxMinor: input.taxMinor,
        totalMinor: input.amountExTaxMinor + input.taxMinor,
        ...(input.currency === undefined ? {} : { currency: input.currency }),
        taxLabel: input.taxLabel,
        taxRateBps: input.taxRateBps,
        description: input.description,
      })
      .returning({ id: taxDocuments.id });
    if (row === undefined) {
      throw new Error('tax_documents invoice insert returned no row');
    }
    return row.id;
  },

  /**
   * Write a pending adjustment note for one Stripe refund, in the caller's transaction. The
   * billing company, buyer, ledger row, currency, tax label, rate and description are copied
   * from the invoice it adjusts. Returns the new id, or `null` when this refund already has a
   * note (a webhook replay).
   */
  async createPendingAdjustmentNote(
    tx: DbTx,
    input: CreatePendingAdjustmentNoteInput
  ): Promise<string | null> {
    const { original } = input;
    if (original.kind !== 'tax_invoice') {
      throw new Error(`tax document ${original.id} is not a tax invoice and cannot be adjusted`);
    }
    const [row] = await tx
      .insert(taxDocuments)
      .values({
        billingEntityId: original.billingEntityId,
        kind: 'adjustment_note',
        companyId: original.companyId,
        creditLedgerId: original.creditLedgerId,
        originalTaxDocumentId: original.id,
        stripeRefundId: input.stripeRefundId,
        amountExTaxMinor: input.amountExTaxMinor,
        taxMinor: input.taxMinor,
        totalMinor: input.amountExTaxMinor + input.taxMinor,
        currency: original.currency,
        taxLabel: original.taxLabel,
        taxRateBps: original.taxRateBps,
        description: original.description,
      })
      .onConflictDoNothing({
        target: taxDocuments.stripeRefundId,
        // The arbiter: must match `tax_documents_stripe_refund_uidx`'s predicate exactly (42P10).
        where: sql`${taxDocuments.stripeRefundId} IS NOT NULL`,
      })
      .returning({ id: taxDocuments.id });
    return row?.id ?? null;
  },

  /**
   * A document by id, issued or pending, with NO ownership check. Internal only (the issue job
   * and tests); anything reachable by a user goes through {@link findByIdForCompany}.
   */
  async findById(id: string, exec: DbExecutor = db): Promise<TaxDocument | undefined> {
    const [row] = await exec.select().from(taxDocuments).where(eq(taxDocuments.id, id)).limit(1);
    return row;
  },

  /** A document by id, only when it belongs to `companyId`; `undefined` otherwise. */
  async findByIdForCompany(
    id: string,
    companyId: string,
    exec: DbExecutor = db
  ): Promise<TaxDocument | undefined> {
    const [row] = await exec
      .select()
      .from(taxDocuments)
      .where(and(eq(taxDocuments.id, id), eq(taxDocuments.companyId, companyId)))
      .limit(1);
    return row;
  },

  /** The tax invoice for a cash-in ledger row, if one was written. Tx-composable. */
  async findInvoiceForLedgerEntry(
    creditLedgerId: string,
    exec: DbExecutor = db
  ): Promise<TaxDocument | undefined> {
    const [row] = await exec
      .select()
      .from(taxDocuments)
      .where(
        and(eq(taxDocuments.creditLedgerId, creditLedgerId), eq(taxDocuments.kind, 'tax_invoice'))
      )
      .limit(1);
    return row;
  },

  /**
   * Up to `limit` pending documents for the issuance sweep: invoices before notes (the enum's
   * order), oldest first within each, so a note's invoice is always reached first.
   */
  async listPending(limit: number): Promise<TaxDocument[]> {
    return db
      .select()
      .from(taxDocuments)
      .where(isNull(taxDocuments.issuedAt))
      .orderBy(asc(taxDocuments.kind), asc(taxDocuments.createdAt), asc(taxDocuments.id))
      .limit(limit);
  },

  /**
   * Issue a pending document: take the next number in its (billing company, kind) sequence and
   * set the number, issue time and both snapshots — all in one transaction.
   *
   * GAPLESS: the document row is locked first, so a concurrent issuer of the same document
   * waits and then finds it issued without touching the sequence; the sequence row is
   * created-or-incremented in one statement, so a rollback anywhere returns the number.
   *
   * Returns the issued row, or `null` when there is nothing to issue: the document does not
   * exist, is already issued, or is a note whose invoice is not issued yet (a note never takes
   * a number ahead of the invoice it adjusts). The caller checks seller details first; this
   * method stores what it is given.
   */
  async issue(input: IssueTaxDocumentInput): Promise<TaxDocument | null> {
    return db.transaction(async (tx) => {
      const [doc] = await tx
        .select()
        .from(taxDocuments)
        .where(eq(taxDocuments.id, input.documentId))
        .limit(1)
        .for('update');
      // Unknown, or already issued: nothing to do.
      if (doc?.issuedAt !== null) {
        return null;
      }

      if (doc.originalTaxDocumentId !== null) {
        const [original] = await tx
          .select({ issuedAt: taxDocuments.issuedAt })
          .from(taxDocuments)
          .where(eq(taxDocuments.id, doc.originalTaxDocumentId))
          .limit(1);
        if ((original?.issuedAt ?? null) === null) {
          return null;
        }
      }

      const [entity] = await tx
        .select({ code: billingEntities.code })
        .from(billingEntities)
        .where(eq(billingEntities.id, doc.billingEntityId))
        .limit(1);
      if (entity === undefined) {
        throw new Error(`tax document ${doc.id}: billing entity ${doc.billingEntityId} not found`);
      }

      const [sequence] = await tx
        .insert(taxDocumentSequences)
        .values({ billingEntityId: doc.billingEntityId, kind: doc.kind, lastNumber: 1 })
        .onConflictDoUpdate({
          target: [taxDocumentSequences.billingEntityId, taxDocumentSequences.kind],
          set: {
            lastNumber: sql`${taxDocumentSequences.lastNumber} + 1`,
            updatedAt: sql`now()`,
          },
        })
        .returning({ lastNumber: taxDocumentSequences.lastNumber });
      if (sequence === undefined) {
        throw new Error(`tax document ${doc.id}: the sequence upsert returned no row`);
      }

      const [issued] = await tx
        .update(taxDocuments)
        .set({
          number: formatTaxDocumentNumber(entity.code, doc.kind, sequence.lastNumber),
          issuedAt: input.issuedAt,
          sellerSnapshot: input.seller,
          buyerSnapshot: input.buyer,
        })
        .where(and(eq(taxDocuments.id, doc.id), isNull(taxDocuments.issuedAt)))
        .returning();
      if (issued === undefined) {
        // Unreachable under the row lock. Throw so the transaction returns the number.
        throw new Error(`tax document ${doc.id} changed under its row lock`);
      }
      return issued;
    });
  },

  /**
   * Record where the PDF is cached. Set once: returns `false` (and changes nothing) when a key
   * is already recorded.
   */
  async recordPdfStorageKey(id: string, storageKey: string): Promise<boolean> {
    const rows = await db
      .update(taxDocuments)
      .set({ pdfStorageKey: storageKey })
      .where(and(eq(taxDocuments.id, id), isNull(taxDocuments.pdfStorageKey)))
      .returning({ id: taxDocuments.id });
    return rows.length > 0;
  },

  /**
   * The documents for a set of cash-in ledger rows (the billing history): each charge's invoice
   * and any adjustment notes, oldest first.
   */
  async listByLedgerEntryIds(creditLedgerIds: readonly string[]): Promise<TaxDocumentSummary[]> {
    if (creditLedgerIds.length === 0) {
      return [];
    }
    return db
      .select(SUMMARY_COLUMNS)
      .from(taxDocuments)
      .where(inArray(taxDocuments.creditLedgerId, [...creditLedgerIds]))
      .orderBy(asc(taxDocuments.createdAt), asc(taxDocuments.kind), asc(taxDocuments.id));
  },

  /**
   * One billing company's documents issued in `[from, to)` (the GST summary), in issue order,
   * with the buyer company's name and, on a note, the number of the invoice it adjusts. Pending
   * documents are not included.
   */
  async listIssuedForEntityBetween(input: {
    billingEntityId: string;
    from: Date;
    to: Date;
  }): Promise<IssuedTaxDocumentReportRow[]> {
    const original = alias(taxDocuments, 'original_tax_document');
    const rows = await db
      .select({
        id: taxDocuments.id,
        kind: taxDocuments.kind,
        number: taxDocuments.number,
        issuedAt: taxDocuments.issuedAt,
        companyName: companies.name,
        originalNumber: original.number,
        amountExTaxMinor: taxDocuments.amountExTaxMinor,
        taxMinor: taxDocuments.taxMinor,
        totalMinor: taxDocuments.totalMinor,
        currency: taxDocuments.currency,
        taxLabel: taxDocuments.taxLabel,
        taxRateBps: taxDocuments.taxRateBps,
      })
      .from(taxDocuments)
      .innerJoin(companies, eq(companies.id, taxDocuments.companyId))
      .leftJoin(original, eq(original.id, taxDocuments.originalTaxDocumentId))
      .where(
        and(
          eq(taxDocuments.billingEntityId, input.billingEntityId),
          gte(taxDocuments.issuedAt, input.from),
          lt(taxDocuments.issuedAt, input.to)
        )
      )
      .orderBy(asc(taxDocuments.issuedAt), asc(taxDocuments.number));

    // The range predicate already excludes pending rows; this narrows the types to match.
    return rows.flatMap(({ number, issuedAt, ...rest }) =>
      number === null || issuedAt === null ? [] : [{ ...rest, number, issuedAt }]
    );
  },
};
