import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  msaVersions: [{ version: '2025-07-23', sha256: 'msa' }] as { version: string; sha256: string }[],
}));

vi.mock('./project-terms-versions', () => ({
  PROJECT_TERMS_PAGE_PATH: '/legal/project-terms',
  get PROJECT_TERMS_VERSIONS() {
    return mocks.msaVersions;
  },
  projectTermsPdfHref: (version: string) =>
    mocks.msaVersions.some((e) => e.version === version)
      ? `/legal/balo-projects-msa-${version}.pdf`
      : null,
}));

vi.mock('./user-terms-versions.json', () => ({
  default: [{ version: '2025-07-23', sha256: 'user' }],
}));
vi.mock('./website-terms-versions.json', () => ({ default: [] }));
vi.mock('./privacy-policy-versions.json', () => ({ default: [] }));

import {
  LEGAL_DOCUMENT_META,
  legalPdfFileName,
  legalPdfHref,
  legalVersions,
  type LegalDocumentKey,
} from './legal-catalog';

describe('LEGAL_DOCUMENT_META', () => {
  it.each([
    ['privacy-policy', '/privacy', 'balo-privacy-policy-', 'Policy'],
    ['website-terms', '/terms', 'balo-website-terms-', 'Terms'],
    ['user-terms', '/terms-client', 'balo-user-terms-', 'Terms'],
    ['project-terms', '/legal/project-terms', 'balo-projects-msa-', 'Agreement'],
  ] as const)('%s lives at %s', (key, pagePath, prefix, label) => {
    expect(LEGAL_DOCUMENT_META[key]).toMatchObject({
      pagePath,
      pdfFilePrefix: prefix,
      datedLabel: label,
    });
  });
});

describe('legalPdfFileName', () => {
  it.each<[LegalDocumentKey, string]>([
    ['privacy-policy', 'balo-privacy-policy-2026-12-06.pdf'],
    ['website-terms', 'balo-website-terms-2026-12-06.pdf'],
    ['user-terms', 'balo-user-terms-2026-12-06.pdf'],
    ['project-terms', 'balo-projects-msa-2026-12-06.pdf'],
  ])('names the %s PDF', (key, expected) => {
    expect(legalPdfFileName(key, '2026-12-06')).toBe(expected);
  });
});

describe('legalVersions and legalPdfHref', () => {
  it('reads the document JSON for the new documents', () => {
    expect(legalVersions('user-terms')).toEqual([{ version: '2025-07-23', sha256: 'user' }]);
    expect(legalVersions('website-terms')).toEqual([]);
  });

  it('returns a path for a listed version and null otherwise', () => {
    expect(legalPdfHref('user-terms', '2025-07-23')).toBe('/legal/balo-user-terms-2025-07-23.pdf');
    expect(legalPdfHref('user-terms', '2020-01-01')).toBeNull();
    expect(legalPdfHref('privacy-policy', '2026-12-06')).toBeNull();
  });

  it('delegates the MSA to its own version list at call time', () => {
    expect(legalPdfHref('project-terms', '2025-07-23')).toBe(
      '/legal/balo-projects-msa-2025-07-23.pdf'
    );
    mocks.msaVersions = [];
    expect(legalVersions('project-terms')).toEqual([]);
    expect(legalPdfHref('project-terms', '2025-07-23')).toBeNull();
  });
});
