import type { TaxDocumentKind } from '@balo/shared/tax';

// BAL-714 — tax document SERVER events. Its own feature file (not `credit.ts`): the
// ticket-specified value `tax_document_issued` is not `credit_`-prefixed, and every
// CREDIT_SERVER_EVENTS value must be.

export const TAX_SERVER_EVENTS = {
  /** A tax invoice or adjustment note was given its number (once per document). */
  TAX_DOCUMENT_ISSUED: 'tax_document_issued',
} as const;

export interface TaxServerEventMap {
  [TAX_SERVER_EVENTS.TAX_DOCUMENT_ISSUED]: {
    kind: TaxDocumentKind;
    billing_entity: string;
    company_id: string;
    /** = company_id. */
    distinct_id: string;
  };
}
