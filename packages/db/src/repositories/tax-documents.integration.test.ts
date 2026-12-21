import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import {
  TAX_DOCUMENT_DESCRIPTION,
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
} from '../schema';
import { pendingTaxInvoiceFactory, taxedCashInFactory } from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import { taxDocumentsRepository } from './tax-documents';

const SELLER: TaxDocumentSellerSnapshot = {
  displayName: 'Balo AU',
  legalName: 'Balo Technologies Pty Ltd',
  taxNumber: '12 345 678 901',
  address: '1 Example St, Sydney NSW 2000',
};
const BUYER: TaxDocumentBuyerSnapshot = { legalName: 'Northwind Pty Ltd', taxNumber: null };

async function issue(documentId: string, issuedAt = new Date()): Promise<TaxDocument | null> {
  return taxDocumentsRepository.issue({ documentId, seller: SELLER, buyer: BUYER, issuedAt });
}

async function issueOrThrow(documentId: string, issuedAt?: Date): Promise<TaxDocument> {
  const issued = await issue(documentId, issuedAt);
  if (issued === null) {
    throw new Error(`expected ${documentId} to issue`);
  }
  return issued;
}

/** A pending note on `invoice` for a fresh refund. */
async function pendingNote(
  invoice: TaxDocument,
  amounts: { amountExTaxMinor: number; taxMinor: number } = {
    amountExTaxMinor: 100_000,
    taxMinor: 10_000,
  }
): Promise<TaxDocument> {
  const id = await db.transaction((tx) =>
    taxDocumentsRepository.createPendingAdjustmentNote(tx, {
      original: invoice,
      stripeRefundId: `re_${randomUUID()}`,
      ...amounts,
    })
  );
  if (id === null) {
    throw new Error('expected a new adjustment note');
  }
  const note = await taxDocumentsRepository.findById(id);
  if (note === undefined) {
    throw new Error('note not found');
  }
  return note;
}

async function ieEntityId(): Promise<string> {
  const [row] = await db
    .select({ id: billingEntities.id })
    .from(billingEntities)
    .where(and(eq(billingEntities.code, 'IE'), isNull(billingEntities.deletedAt)));
  if (row === undefined) {
    throw new Error('seeded Balo IE missing');
  }
  return row.id;
}

describe('taxDocumentsRepository.createPendingInvoice', () => {
  it('writes a pending invoice: no number, no issue time, totals summed, AUD', async () => {
    const { invoice, entry, companyId, billingEntityId, rateBps, taxLabel } =
      await pendingTaxInvoiceFactory({ creditMinor: 200_000, taxMinor: 20_000 });

    expect(invoice).toMatchObject({
      kind: 'tax_invoice',
      number: null,
      issuedAt: null,
      sellerSnapshot: null,
      buyerSnapshot: null,
      billingEntityId,
      companyId,
      creditLedgerId: entry.id,
      originalTaxDocumentId: null,
      stripeRefundId: null,
      amountExTaxMinor: 200_000,
      taxMinor: 20_000,
      totalMinor: 220_000,
      currency: 'AUD',
      taxLabel,
      taxRateBps: rateBps,
      description: TAX_DOCUMENT_DESCRIPTION,
      pdfStorageKey: null,
    });
  });

  it('refuses a second invoice for the same ledger row', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    await expectConstraintViolation(
      '23505',
      (tx) =>
        taxDocumentsRepository.createPendingInvoice(tx, {
          billingEntityId: invoice.billingEntityId,
          companyId: invoice.companyId,
          creditLedgerId: invoice.creditLedgerId,
          amountExTaxMinor: 1_000,
          taxMinor: 100,
          taxLabel: invoice.taxLabel,
          taxRateBps: invoice.taxRateBps,
          description: invoice.description,
        }),
      'tax_documents_invoice_per_ledger_uidx'
    );
  });

  it('refuses an invoice with no tax (only taxed charges are invoiced)', async () => {
    const { entry, companyId, billingEntityId, taxLabel, rateBps } = await taxedCashInFactory();
    await expectConstraintViolation(
      '23514',
      (tx) =>
        taxDocumentsRepository.createPendingInvoice(tx, {
          billingEntityId,
          companyId,
          creditLedgerId: entry.id,
          amountExTaxMinor: entry.amountMinor,
          taxMinor: 0,
          taxLabel,
          taxRateBps: rateBps,
          description: TAX_DOCUMENT_DESCRIPTION,
        }),
      'tax_documents_invoice_is_taxed'
    );
  });
});

describe('taxDocumentsRepository.issue — gapless numbering', () => {
  it('numbers invoices AU-INV-000001, AU-INV-000002 and freezes seller and buyer', async () => {
    const { invoice: first } = await pendingTaxInvoiceFactory();
    const { invoice: second } = await pendingTaxInvoiceFactory();
    const issuedAt = new Date('2026-12-01T02:00:00Z');

    const a = await issueOrThrow(first.id, issuedAt);
    const b = await issueOrThrow(second.id);

    expect(a).toMatchObject({
      number: 'AU-INV-000001',
      issuedAt,
      sellerSnapshot: SELLER,
      buyerSnapshot: BUYER,
    });
    expect(b.number).toBe('AU-INV-000002');
  });

  it('issuing twice returns null and does not consume a number', async () => {
    const { invoice: first } = await pendingTaxInvoiceFactory();
    const { invoice: second } = await pendingTaxInvoiceFactory();
    await issueOrThrow(first.id);

    expect(await issue(first.id)).toBeNull();
    expect((await taxDocumentsRepository.findById(first.id))?.number).toBe('AU-INV-000001');
    expect((await issueOrThrow(second.id)).number).toBe('AU-INV-000002');
  });

  it('a rolled-back issue returns its number to the sequence', async () => {
    const { invoice: first } = await pendingTaxInvoiceFactory();
    const { invoice: second } = await pendingTaxInvoiceFactory();

    await expect(
      db.transaction(async () => {
        await issueOrThrow(first.id);
        throw new Error('abort after issue');
      })
    ).rejects.toThrow('abort after issue');

    expect((await taxDocumentsRepository.findById(first.id))?.issuedAt).toBeNull();
    expect((await issueOrThrow(second.id)).number).toBe('AU-INV-000001');
    expect((await issueOrThrow(first.id)).number).toBe('AU-INV-000002');
  });

  it('returns null for an unknown document', async () => {
    expect(await issue(randomUUID())).toBeNull();
  });

  it('keeps one sequence per (billing company, kind): notes number from AU-ADJ-000001', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    const { invoice: other } = await pendingTaxInvoiceFactory();
    await issueOrThrow(invoice.id);
    await issueOrThrow(other.id);
    const note = await pendingNote(invoice);

    expect((await issueOrThrow(note.id)).number).toBe('AU-ADJ-000001');
    const sequences = await db.select().from(taxDocumentSequences);
    expect(
      sequences
        .map(({ kind, lastNumber }) => ({ kind, lastNumber }))
        .sort((x, y) => x.kind.localeCompare(y.kind))
    ).toEqual([
      { kind: 'adjustment_note', lastNumber: 1 },
      { kind: 'tax_invoice', lastNumber: 2 },
    ]);
  });

  it('does not number a note ahead of its invoice (null while the invoice is pending)', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    const note = await pendingNote(invoice);

    expect(await issue(note.id)).toBeNull();
    expect(await db.select().from(taxDocumentSequences)).toEqual([]);

    await issueOrThrow(invoice.id);
    expect((await issueOrThrow(note.id)).number).toBe('AU-ADJ-000001');
  });

  it("prefixes the number with the document's billing company, each with its own sequence", async () => {
    const { invoice: au } = await pendingTaxInvoiceFactory();
    const { entry, companyId } = await taxedCashInFactory();
    const ieBillingEntityId = await ieEntityId();
    const ieId = await db.transaction((tx) =>
      taxDocumentsRepository.createPendingInvoice(tx, {
        billingEntityId: ieBillingEntityId,
        companyId,
        creditLedgerId: entry.id,
        amountExTaxMinor: 10_000,
        taxMinor: 2_300,
        taxLabel: 'VAT',
        taxRateBps: 2_300,
        description: TAX_DOCUMENT_DESCRIPTION,
        currency: 'EUR',
      })
    );

    expect((await issueOrThrow(au.id)).number).toBe('AU-INV-000001');
    expect(await issueOrThrow(ieId)).toMatchObject({ number: 'IE-INV-000001', currency: 'EUR' });
  });
});

describe('taxDocumentsRepository.createPendingAdjustmentNote', () => {
  it("copies the invoice's company, buyer, ledger row, label, rate and description", async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    const note = await pendingNote(invoice, { amountExTaxMinor: 50_000, taxMinor: 5_000 });

    expect(note).toMatchObject({
      kind: 'adjustment_note',
      number: null,
      billingEntityId: invoice.billingEntityId,
      companyId: invoice.companyId,
      creditLedgerId: invoice.creditLedgerId,
      originalTaxDocumentId: invoice.id,
      amountExTaxMinor: 50_000,
      taxMinor: 5_000,
      totalMinor: 55_000,
      currency: invoice.currency,
      taxLabel: invoice.taxLabel,
      taxRateBps: invoice.taxRateBps,
      description: invoice.description,
    });
    expect(note.stripeRefundId).toMatch(/^re_/);
  });

  it('a replay for the same refund returns null and writes nothing', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    const stripeRefundId = `re_${randomUUID()}`;
    const input = { original: invoice, stripeRefundId, amountExTaxMinor: 1_000, taxMinor: 100 };

    const first = await db.transaction((tx) =>
      taxDocumentsRepository.createPendingAdjustmentNote(tx, input)
    );
    const replay = await db.transaction((tx) =>
      taxDocumentsRepository.createPendingAdjustmentNote(tx, input)
    );

    expect(first).not.toBeNull();
    expect(replay).toBeNull();
    const notes = await db
      .select()
      .from(taxDocuments)
      .where(eq(taxDocuments.stripeRefundId, stripeRefundId));
    expect(notes).toHaveLength(1);
  });

  it('accepts a note whose tax rounds to 0 (a tiny refund)', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    const note = await pendingNote(invoice, { amountExTaxMinor: 1, taxMinor: 0 });
    expect(note).toMatchObject({ amountExTaxMinor: 1, taxMinor: 0, totalMinor: 1 });
  });

  it('refuses to adjust a document that is not a tax invoice', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    const note = await pendingNote(invoice);

    await expect(
      db.transaction((tx) =>
        taxDocumentsRepository.createPendingAdjustmentNote(tx, {
          original: note,
          stripeRefundId: `re_${randomUUID()}`,
          amountExTaxMinor: 1_000,
          taxMinor: 100,
        })
      )
    ).rejects.toThrow('is not a tax invoice');
  });
});

describe('taxDocumentsRepository reads', () => {
  it('findByIdForCompany returns the document only for its own company', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();

    expect(
      (await taxDocumentsRepository.findByIdForCompany(invoice.id, invoice.companyId))?.id
    ).toBe(invoice.id);
    expect(
      await taxDocumentsRepository.findByIdForCompany(invoice.id, randomUUID())
    ).toBeUndefined();
    expect(
      await taxDocumentsRepository.findByIdForCompany(randomUUID(), invoice.companyId)
    ).toBeUndefined();
  });

  it('findInvoiceForLedgerEntry returns the invoice, never a note on the same row', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    await pendingNote(invoice);

    expect(
      (await taxDocumentsRepository.findInvoiceForLedgerEntry(invoice.creditLedgerId))?.id
    ).toBe(invoice.id);
  });

  it('findInvoiceForLedgerEntry is undefined for an untaxed or unknown ledger row', async () => {
    const { entry } = await taxedCashInFactory();
    expect(await taxDocumentsRepository.findInvoiceForLedgerEntry(entry.id)).toBeUndefined();
    expect(await taxDocumentsRepository.findById(randomUUID())).toBeUndefined();
  });

  it('listPending lists invoices before notes, oldest first, skips issued rows and honours the limit', async () => {
    const { invoice: issued } = await pendingTaxInvoiceFactory();
    await issueOrThrow(issued.id);
    const note = await pendingNote(issued);
    const { invoice: older } = await pendingTaxInvoiceFactory();
    const { invoice: newer } = await pendingTaxInvoiceFactory();
    // `now()` is per transaction, so space the rows out explicitly.
    await db
      .update(taxDocuments)
      .set({ createdAt: new Date('2026-12-01T00:00:00Z') })
      .where(eq(taxDocuments.id, note.id));
    await db
      .update(taxDocuments)
      .set({ createdAt: new Date('2026-12-02T00:00:00Z') })
      .where(eq(taxDocuments.id, older.id));
    await db
      .update(taxDocuments)
      .set({ createdAt: new Date('2026-12-03T00:00:00Z') })
      .where(eq(taxDocuments.id, newer.id));

    expect((await taxDocumentsRepository.listPending(10)).map((d) => d.id)).toEqual([
      older.id,
      newer.id,
      note.id,
    ]);
    expect((await taxDocumentsRepository.listPending(1)).map((d) => d.id)).toEqual([older.id]);
  });

  it('listByLedgerEntryIds returns each charge’s invoice and notes, and nothing for an empty list', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    const note = await pendingNote(invoice);
    const { invoice: unrelated } = await pendingTaxInvoiceFactory();

    const rows = await taxDocumentsRepository.listByLedgerEntryIds([invoice.creditLedgerId]);

    expect(rows.map((r) => r.id).sort()).toEqual([invoice.id, note.id].sort());
    expect(rows.map((r) => r.id)).not.toContain(unrelated.id);
    const [first] = rows;
    expect(Object.keys(first ?? {}).sort()).toEqual(
      [
        'amountExTaxMinor',
        'creditLedgerId',
        'id',
        'issuedAt',
        'kind',
        'number',
        'taxMinor',
        'totalMinor',
      ].sort()
    );
    expect(await taxDocumentsRepository.listByLedgerEntryIds([])).toEqual([]);
  });
});

describe('taxDocumentsRepository.recordPdfStorageKey', () => {
  it('records the key once; a second call changes nothing', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    const issued = await issueOrThrow(invoice.id);
    const key = `tax-documents/${issued.id}/${issued.number ?? ''}.pdf`;

    expect(await taxDocumentsRepository.recordPdfStorageKey(issued.id, key)).toBe(true);
    expect(await taxDocumentsRepository.recordPdfStorageKey(issued.id, 'other.pdf')).toBe(false);
    expect((await taxDocumentsRepository.findById(issued.id))?.pdfStorageKey).toBe(key);
  });
});

describe('taxDocumentsRepository.listIssuedForEntityBetween (GST summary)', () => {
  it("lists one company's documents issued in [from, to), with buyer name and adjusted number", async () => {
    const decStart = new Date('2026-11-30T13:00:00Z'); // 1 Dec 00:00 in Sydney (AEDT)
    const janStart = new Date('2026-12-31T13:00:00Z');
    const { invoice, companyId } = await pendingTaxInvoiceFactory();
    const issuedInvoice = await issueOrThrow(invoice.id, new Date('2026-12-05T00:00:00Z'));
    const note = await pendingNote(invoice, { amountExTaxMinor: 50_000, taxMinor: 5_000 });
    const issuedNote = await issueOrThrow(note.id, new Date('2026-12-20T00:00:00Z'));
    const { invoice: lastMonth } = await pendingTaxInvoiceFactory();
    await issueOrThrow(lastMonth.id, new Date('2026-11-30T12:59:59Z'));
    const { invoice: atBoundary } = await pendingTaxInvoiceFactory();
    await issueOrThrow(atBoundary.id, janStart);
    await pendingTaxInvoiceFactory(); // pending: never listed

    const rows = await taxDocumentsRepository.listIssuedForEntityBetween({
      billingEntityId: invoice.billingEntityId,
      from: decStart,
      to: janStart,
    });

    const [company] = await db
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, companyId));
    expect(rows).toEqual([
      {
        id: issuedInvoice.id,
        kind: 'tax_invoice',
        number: 'AU-INV-000001',
        issuedAt: new Date('2026-12-05T00:00:00Z'),
        companyName: company?.name,
        originalNumber: null,
        amountExTaxMinor: issuedInvoice.amountExTaxMinor,
        taxMinor: issuedInvoice.taxMinor,
        totalMinor: issuedInvoice.totalMinor,
        currency: 'AUD',
        taxLabel: issuedInvoice.taxLabel,
        taxRateBps: issuedInvoice.taxRateBps,
      },
      {
        id: issuedNote.id,
        kind: 'adjustment_note',
        number: 'AU-ADJ-000001',
        issuedAt: new Date('2026-12-20T00:00:00Z'),
        companyName: company?.name,
        originalNumber: 'AU-INV-000001',
        amountExTaxMinor: 50_000,
        taxMinor: 5_000,
        totalMinor: 55_000,
        currency: 'AUD',
        taxLabel: issuedInvoice.taxLabel,
        taxRateBps: issuedInvoice.taxRateBps,
      },
    ]);
  });

  it("does not list another billing company's documents", async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    await issueOrThrow(invoice.id, new Date('2026-12-05T00:00:00Z'));

    const rows = await taxDocumentsRepository.listIssuedForEntityBetween({
      billingEntityId: await ieEntityId(),
      from: new Date('2026-12-01T00:00:00Z'),
      to: new Date('2027-01-01T00:00:00Z'),
    });

    expect(rows).toEqual([]);
  });
});

describe('tax_documents CHECK backstops', () => {
  it('refuses a number without an issue time', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(taxDocuments)
          .set({ number: 'AU-INV-999999' })
          .where(eq(taxDocuments.id, invoice.id)),
      'tax_documents_number_iff_issued'
    );
  });

  it('refuses an issue without the snapshots', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(taxDocuments)
          .set({ number: 'AU-INV-999999', issuedAt: new Date() })
          .where(eq(taxDocuments.id, invoice.id)),
      'tax_documents_snapshots_iff_issued'
    );
  });

  it('refuses a total that is not the sum of its parts', async () => {
    const { invoice } = await pendingTaxInvoiceFactory();
    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(taxDocuments)
          .set({ totalMinor: invoice.totalMinor + 1 })
          .where(eq(taxDocuments.id, invoice.id)),
      'tax_documents_total_is_sum'
    );
  });
});
