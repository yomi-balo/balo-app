import { describe, it, expect } from 'vitest';
import type { TaxDocument } from '@balo/db';
import { buildTaxDocumentPdfView } from './tax-document-pdf-view';

const SELLER = {
  displayName: 'Balo AU',
  legalName: 'Balo Pty Ltd',
  taxNumber: '51 824 753 556',
  address: '1 George St, Sydney NSW 2000',
};
const BUYER = { legalName: 'Northwind Pty Ltd', taxNumber: '12 345 678 901' };

function makeDocument(overrides: Partial<TaxDocument> = {}): TaxDocument {
  return {
    id: 'doc-1',
    billingEntityId: 'entity-au',
    kind: 'tax_invoice',
    number: 'AU-INV-000001',
    companyId: 'company-1',
    creditLedgerId: 'ledger-1',
    originalTaxDocumentId: null,
    stripeRefundId: null,
    amountExTaxMinor: 200_000,
    taxMinor: 20_000,
    totalMinor: 220_000,
    currency: 'AUD',
    taxLabel: 'GST',
    taxRateBps: 1000,
    description: 'Balo credit',
    issuedAt: new Date('2026-12-01T01:00:00.000Z'),
    sellerSnapshot: SELLER,
    buyerSnapshot: BUYER,
    pdfStorageKey: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('buildTaxDocumentPdfView', () => {
  it('builds an invoice view from the frozen snapshots in the entity home zone', () => {
    const view = buildTaxDocumentPdfView({
      document: makeDocument(),
      entityCode: 'AU',
      originalNumber: null,
    });

    expect(view).toEqual({
      kind: 'tax_invoice',
      number: 'AU-INV-000001',
      issuedAt: new Date('2026-12-01T01:00:00.000Z'),
      timeZone: 'Australia/Sydney',
      seller: SELLER,
      buyer: BUYER,
      description: 'Balo credit',
      currency: 'AUD',
      sign: 1,
      amountExTaxMinor: 200_000,
      taxMinor: 20_000,
      totalMinor: 220_000,
      taxLabel: 'GST',
      taxRateBps: 1000,
      originalNumber: null,
      adjustmentReason: null,
    });
  });

  it('marks an adjustment note negative and carries the original invoice number', () => {
    const view = buildTaxDocumentPdfView({
      document: makeDocument({
        kind: 'adjustment_note',
        number: 'AU-ADJ-000001',
        originalTaxDocumentId: 'doc-0',
        stripeRefundId: 're_1',
      }),
      entityCode: 'AU',
      originalNumber: 'AU-INV-000001',
    });

    expect(view.sign).toBe(-1);
    expect(view.originalNumber).toBe('AU-INV-000001');
    expect(view.adjustmentReason).toBe('Adjustment: refund of Balo credit');
  });

  it('throws on a pending document', () => {
    expect(() =>
      buildTaxDocumentPdfView({
        document: makeDocument({
          number: null,
          issuedAt: null,
          sellerSnapshot: null,
          buyerSnapshot: null,
        }),
        entityCode: 'AU',
        originalNumber: null,
      })
    ).toThrow('is not issued');
  });

  it('throws on a note whose original number is unknown', () => {
    expect(() =>
      buildTaxDocumentPdfView({
        document: makeDocument({
          kind: 'adjustment_note',
          number: 'AU-ADJ-000001',
          originalTaxDocumentId: 'doc-0',
          stripeRefundId: 're_1',
        }),
        entityCode: 'AU',
        originalNumber: null,
      })
    ).toThrow('no original invoice number');
  });
});
