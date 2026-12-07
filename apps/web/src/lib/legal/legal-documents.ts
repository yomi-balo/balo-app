import 'server-only';
import { LEGAL_DOCUMENT_META, type LegalDocument, type LegalDocumentKey } from './legal-catalog';
import { PRIVACY_POLICY_DOCUMENT } from './privacy-policy';
import {
  PROJECT_TERMS,
  PROJECT_TERMS_LAST_UPDATED_LINE,
  PROJECT_TERMS_TITLE,
  PROJECT_TERMS_VERSION,
} from './project-terms';
import { USER_TERMS_DOCUMENT } from './user-terms';
import { WEBSITE_TERMS_DOCUMENT } from './website-terms';

/**
 * Every legal document, with its text. Server code and tests only: client components import
 * `legal-catalog.ts`, which holds no text. Ordered as the "Other legal documents" list shows them.
 */
export const LEGAL_DOCUMENTS: readonly LegalDocument[] = [
  { key: 'privacy-policy', ...LEGAL_DOCUMENT_META['privacy-policy'], ...PRIVACY_POLICY_DOCUMENT },
  { key: 'website-terms', ...LEGAL_DOCUMENT_META['website-terms'], ...WEBSITE_TERMS_DOCUMENT },
  { key: 'user-terms', ...LEGAL_DOCUMENT_META['user-terms'], ...USER_TERMS_DOCUMENT },
  {
    key: 'project-terms',
    ...LEGAL_DOCUMENT_META['project-terms'],
    title: PROJECT_TERMS_TITLE,
    version: PROJECT_TERMS_VERSION,
    lastUpdatedLine: PROJECT_TERMS_LAST_UPDATED_LINE,
    sections: PROJECT_TERMS,
    sourceModule: 'project-terms.ts',
  },
];

export function getLegalDocument(key: LegalDocumentKey): LegalDocument {
  const doc = LEGAL_DOCUMENTS.find((entry) => entry.key === key);
  if (!doc) {
    throw new Error(`No legal document is registered for ${key}`);
  }
  return doc;
}
