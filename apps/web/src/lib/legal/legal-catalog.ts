import privacyPolicyVersions from './privacy-policy-versions.json';
import userTermsVersions from './user-terms-versions.json';
import websiteTermsVersions from './website-terms-versions.json';
import {
  PROJECT_TERMS_PAGE_PATH,
  PROJECT_TERMS_VERSIONS,
  projectTermsPdfHref,
} from './project-terms-versions';
import type { TermsSection } from './terms';

/**
 * The client-safe half of the legal registry: types, per-document metadata, published version
 * lists and PDF locations. It imports no legal text and no `node:*`, so client components and
 * `_home/copy.ts` can use it. The text-bearing registry is `legal-documents.ts` (server only).
 */
export type LegalDocumentKey = 'privacy-policy' | 'website-terms' | 'user-terms' | 'project-terms';

/** One published version of a document. `sha256` is `legalDocumentFingerprint()` at publish time. */
export interface LegalVersionEntry {
  version: string;
  sha256: string;
}

/** What a document says: the input to the fingerprint, the Markdown and the PDF. */
export interface LegalDocumentContent {
  title: string;
  /** ISO date of the published version. It names the PDF. */
  version: string;
  /** The document's own italic "Last Updated" line. */
  lastUpdatedLine: string;
  /** Unnumbered paragraphs between the Last Updated line and clause 1. */
  preamble?: readonly string[];
  sections: readonly TermsSection[];
  /** File under apps/web/src/lib/legal/, named in the generated Markdown header. */
  sourceModule: string;
}

/** Where a document lives and how it is published. */
export interface LegalDocumentMeta {
  pagePath: string;
  pdfFilePrefix: string;
  markdownPath: string;
  versionsFile: string;
  /** The noun in an earlier-version label: "Agreement dated 23 July 2025". */
  datedLabel: 'Agreement' | 'Terms' | 'Policy';
}

export interface LegalDocument extends LegalDocumentContent, LegalDocumentMeta {
  key: LegalDocumentKey;
}

export const LEGAL_DOCUMENT_META: Readonly<Record<LegalDocumentKey, LegalDocumentMeta>> = {
  'privacy-policy': {
    pagePath: '/privacy',
    pdfFilePrefix: 'balo-privacy-policy-',
    markdownPath: 'docs/legal/privacy-policy.md',
    versionsFile: 'privacy-policy-versions.json',
    datedLabel: 'Policy',
  },
  'website-terms': {
    pagePath: '/terms',
    pdfFilePrefix: 'balo-website-terms-',
    markdownPath: 'docs/legal/website-terms.md',
    versionsFile: 'website-terms-versions.json',
    datedLabel: 'Terms',
  },
  'user-terms': {
    pagePath: '/terms-client',
    pdfFilePrefix: 'balo-user-terms-',
    markdownPath: 'docs/legal/user-terms.md',
    versionsFile: 'user-terms-versions.json',
    datedLabel: 'Terms',
  },
  'project-terms': {
    pagePath: PROJECT_TERMS_PAGE_PATH,
    pdfFilePrefix: 'balo-projects-msa-',
    markdownPath: 'docs/legal/project-terms.md',
    versionsFile: 'project-terms-versions.json',
    datedLabel: 'Agreement',
  },
};

const LISTED_VERSIONS: Readonly<
  Record<Exclude<LegalDocumentKey, 'project-terms'>, readonly LegalVersionEntry[]>
> = {
  'privacy-policy': privacyPolicyVersions,
  'website-terms': websiteTermsVersions,
  'user-terms': userTermsVersions,
};

/**
 * Every published version of a document, oldest first. The MSA's list is read from
 * `PROJECT_TERMS_VERSIONS` at call time.
 */
export function legalVersions(key: LegalDocumentKey): readonly LegalVersionEntry[] {
  return key === 'project-terms' ? PROJECT_TERMS_VERSIONS : LISTED_VERSIONS[key];
}

/** File name of a version's frozen PDF under `public/legal/`. */
export function legalPdfFileName(key: LegalDocumentKey, version: string): string {
  return `${LEGAL_DOCUMENT_META[key].pdfFilePrefix}${version}.pdf`;
}

/** Public path of a version's PDF, or null when that version is not a listed one. */
export function legalPdfHref(key: LegalDocumentKey, version: string): string | null {
  if (key === 'project-terms') {
    return projectTermsPdfHref(version);
  }
  return legalVersions(key).some((entry) => entry.version === version)
    ? `/legal/${legalPdfFileName(key, version)}`
    : null;
}
