import { describe, expect, it } from 'vitest';

import { TAX_DOCUMENT_DESCRIPTION, formatTaxDocumentNumber } from './tax-document';

describe('formatTaxDocumentNumber', () => {
  it('pads the sequence to six digits and picks the infix by kind', () => {
    expect(formatTaxDocumentNumber('AU', 'tax_invoice', 1)).toBe('AU-INV-000001');
    expect(formatTaxDocumentNumber('AU', 'adjustment_note', 42)).toBe('AU-ADJ-000042');
    expect(formatTaxDocumentNumber('IE', 'tax_invoice', 1234567)).toBe('IE-INV-1234567');
  });

  it('rejects a sequence that is not a positive integer', () => {
    expect(() => formatTaxDocumentNumber('AU', 'tax_invoice', 0)).toThrow(RangeError);
    expect(() => formatTaxDocumentNumber('AU', 'tax_invoice', 1.5)).toThrow(RangeError);
  });

  it('names the one line item', () => {
    expect(TAX_DOCUMENT_DESCRIPTION).toBe('Balo credit');
  });
});
