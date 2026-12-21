import type { BillingEntityCode } from './vocabulary';

/** The two legal documents a taxed top-up can carry (BAL-714). */
export const TAX_DOCUMENT_KINDS = ['tax_invoice', 'adjustment_note'] as const;
export type TaxDocumentKind = (typeof TAX_DOCUMENT_KINDS)[number];

/** The one line item on every top-up document. */
export const TAX_DOCUMENT_DESCRIPTION = 'Balo credit';

const NUMBER_INFIX: Record<TaxDocumentKind, string> = {
  tax_invoice: 'INV',
  adjustment_note: 'ADJ',
};

/** The document number as printed: `AU-INV-000001`, `AU-ADJ-000001`. Gapless per (entity, kind). */
export function formatTaxDocumentNumber(
  code: BillingEntityCode,
  kind: TaxDocumentKind,
  sequence: number
): string {
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new RangeError('sequence must be a positive integer');
  }
  return `${code}-${NUMBER_INFIX[kind]}-${String(sequence).padStart(6, '0')}`;
}

/** Who issued the document, frozen at issue time. Stored as jsonb on `tax_documents`. */
export interface TaxDocumentSellerSnapshot {
  displayName: string;
  legalName: string;
  taxNumber: string;
  address: string | null;
}

/** Who the document is addressed to, frozen at issue time. Stored as jsonb on `tax_documents`. */
export interface TaxDocumentBuyerSnapshot {
  legalName: string;
  taxNumber: string | null;
}
