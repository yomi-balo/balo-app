// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { TaxDocumentPdfView } from './tax-document-pdf-view';
import { TaxDocumentPdfDocument, renderTaxDocumentPdfToBuffer } from './tax-document-pdf-document';

const INVOICE: TaxDocumentPdfView = {
  kind: 'tax_invoice',
  number: 'AU-INV-000001',
  // 23:00 UTC on 30 Nov is already 1 Dec in Sydney: the date must follow the entity's zone.
  issuedAt: new Date('2026-11-30T23:00:00.000Z'),
  timeZone: 'Australia/Sydney',
  seller: {
    displayName: 'Balo AU',
    legalName: 'Balo Pty Ltd',
    taxNumber: '51 824 753 556',
    address: '1 George St, Sydney NSW 2000',
  },
  buyer: { legalName: 'Northwind Pty Ltd', taxNumber: '12 345 678 901' },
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
};

const NOTE: TaxDocumentPdfView = {
  ...INVOICE,
  kind: 'adjustment_note',
  number: 'AU-ADJ-000001',
  sign: -1,
  amountExTaxMinor: 100_000,
  taxMinor: 10_000,
  totalMinor: 110_000,
  originalNumber: 'AU-INV-000001',
  adjustmentReason: 'Adjustment: refund of Balo credit',
};

/** Recursively collect all rendered text. */
function collectText(node: React.ReactNode): string {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (typeof node === 'object' && node !== null && 'type' in node && 'props' in node) {
    const el = node as { type: unknown; props: { children?: React.ReactNode } };
    if (typeof el.type === 'function') {
      const renderComponent = el.type as (props: unknown) => React.ReactNode;
      return collectText(renderComponent(el.props));
    }
    return collectText(el.props.children);
  }
  return '';
}

describe('TaxDocumentPdfDocument', () => {
  it('prints an invoice: heading, number, entity-zone date, parties, amounts', () => {
    const text = collectText(TaxDocumentPdfDocument({ view: INVOICE }));

    expect(text).toContain('Tax invoice');
    expect(text).toContain('AU-INV-000001');
    expect(text).toContain('1 December 2026');
    expect(text).toContain('Balo Pty Ltd');
    expect(text).toContain('ABN 51 824 753 556');
    expect(text).toContain('1 George St, Sydney NSW 2000');
    expect(text).toContain('Northwind Pty Ltd');
    expect(text).toContain('ABN 12 345 678 901');
    expect(text).toContain('Balo credit');
    expect(text).toContain('A$2,000.00');
    expect(text).toContain('GST (10%)');
    expect(text).toContain('A$200.00');
    expect(text).toContain('A$2,200.00');
    expect(text).not.toContain('Adjusts tax invoice');
    expect(text).not.toContain('Adjustment:');
  });

  it('omits the seller address and buyer ABN when they are not held', () => {
    const text = collectText(
      TaxDocumentPdfDocument({
        view: {
          ...INVOICE,
          seller: { ...INVOICE.seller, address: null },
          buyer: { legalName: 'Northwind Pty Ltd', taxNumber: null },
        },
      })
    );

    expect(text).not.toContain('George St');
    expect(text).not.toContain('ABN 12 345');
  });

  it('prints an adjustment note with negative amounts and the invoice it adjusts', () => {
    const text = collectText(TaxDocumentPdfDocument({ view: NOTE }));

    expect(text).toContain('Adjustment note');
    expect(text).toContain('AU-ADJ-000001');
    expect(text).toContain('Adjusts tax invoice AU-INV-000001');
    expect(text).toContain('Adjustment: refund of Balo credit');
    expect(text).toContain('-A$1,000.00');
    expect(text).toContain('-A$100.00');
    expect(text).toContain('-A$1,100.00');
  });

  it.each([INVOICE, NOTE])('renders $kind to a real PDF buffer', async (view) => {
    const buffer = await renderTaxDocumentPdfToBuffer({ view });
    expect(buffer.byteLength).toBeGreaterThan(1000);
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});
