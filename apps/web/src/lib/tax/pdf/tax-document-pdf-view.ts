import type { TaxDocument } from '@balo/db';
import {
  BILLING_ENTITY_HOME,
  type BillingEntityCode,
  type TaxDocumentBuyerSnapshot,
  type TaxDocumentKind,
  type TaxDocumentSellerSnapshot,
} from '@balo/shared/tax';

/** Why an adjustment note exists: every note is issued for a refund of a charge. Copy pending MJ. */
export const ADJUSTMENT_NOTE_REASON = 'Adjustment: refund of Balo credit';

/**
 * Everything the tax document PDF prints, taken from an ISSUED `tax_documents` row. The seller
 * and buyer are the snapshots frozen at issue, so a later change to a billing company or a
 * client's details never alters a document that was already issued.
 */
export interface TaxDocumentPdfView {
  kind: TaxDocumentKind;
  number: string;
  issuedAt: Date;
  /** IANA zone the issue date is printed in: the billing company's home zone. */
  timeZone: string;
  seller: TaxDocumentSellerSnapshot;
  buyer: TaxDocumentBuyerSnapshot;
  description: string;
  currency: string;
  /** `-1` on an adjustment note, whose stored amounts are positives; `1` on an invoice. */
  sign: 1 | -1;
  amountExTaxMinor: number;
  taxMinor: number;
  totalMinor: number;
  taxLabel: string;
  taxRateBps: number;
  /** The invoice a note adjusts; null on an invoice. */
  originalNumber: string | null;
  /** Why the note was issued; null on an invoice. */
  adjustmentReason: string | null;
}

export interface BuildTaxDocumentPdfViewInput {
  document: TaxDocument;
  entityCode: BillingEntityCode;
  /** The adjusted invoice's number. Required for a note. */
  originalNumber: string | null;
}

/**
 * Build the PDF view from an issued document. Throws on a pending row or on a note with no
 * original number: both mean the caller skipped a gate, and a half-filled legal document must
 * never be rendered.
 */
export function buildTaxDocumentPdfView({
  document,
  entityCode,
  originalNumber,
}: Readonly<BuildTaxDocumentPdfViewInput>): TaxDocumentPdfView {
  const { number, issuedAt, sellerSnapshot, buyerSnapshot } = document;
  if (number === null || issuedAt === null || sellerSnapshot === null || buyerSnapshot === null) {
    throw new Error(`tax document ${document.id} is not issued and cannot be rendered`);
  }
  const isNote = document.kind === 'adjustment_note';
  if (isNote && originalNumber === null) {
    throw new Error(`adjustment note ${document.id} has no original invoice number`);
  }

  return {
    kind: document.kind,
    number,
    issuedAt,
    timeZone: BILLING_ENTITY_HOME[entityCode].timeZone,
    seller: sellerSnapshot,
    buyer: buyerSnapshot,
    description: document.description,
    currency: document.currency,
    sign: isNote ? -1 : 1,
    amountExTaxMinor: document.amountExTaxMinor,
    taxMinor: document.taxMinor,
    totalMinor: document.totalMinor,
    taxLabel: document.taxLabel,
    taxRateBps: document.taxRateBps,
    originalNumber: isNote ? originalNumber : null,
    adjustmentReason: isNote ? ADJUSTMENT_NOTE_REASON : null,
  };
}
