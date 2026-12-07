/**
 * BAL-681 — the legal documents' CLIENT event family (`/privacy`, `/terms`, `/terms-client` and
 * the sign-in modal's consent line).
 *
 * The Projects MSA is deliberately absent: it keeps `PROJECT_TERMS_PDF_DOWNLOADED`, so a
 * historical project-terms download never changes meaning.
 *
 * Values all carry the `legal_` prefix.
 */
export const LEGAL_EVENTS = {
  LEGAL_PDF_DOWNLOADED: 'legal_pdf_downloaded',
  LEGAL_DOCUMENT_OPENED: 'legal_document_opened',
} as const;

/** The documents this family covers. */
export type LegalAnalyticsDocument = 'website-terms' | 'user-terms' | 'privacy-policy';

export interface LegalEventMap {
  [LEGAL_EVENTS.LEGAL_PDF_DOWNLOADED]: { document: LegalAnalyticsDocument; version: string };
  [LEGAL_EVENTS.LEGAL_DOCUMENT_OPENED]: { document: LegalAnalyticsDocument; surface: 'auth_modal' };
}
