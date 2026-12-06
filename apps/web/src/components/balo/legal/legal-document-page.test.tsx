import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/utils';
import { track, LEGAL_EVENTS, PROJECT_EVENTS } from '@/lib/analytics';

const mocks = vi.hoisted(() => ({
  versions: {
    'privacy-policy': [
      { version: '2025-01-01', sha256: 'o' },
      { version: '2026-12-06', sha256: 'n' },
    ],
    'project-terms': [{ version: '2025-07-23', sha256: 'a' }],
  } as Record<string, { version: string; sha256: string }[]>,
}));

vi.mock('@/lib/legal/legal-catalog', () => ({
  legalVersions: (key: string) => mocks.versions[key] ?? [],
  legalPdfHref: (key: string, version: string) =>
    (mocks.versions[key] ?? []).some((entry) => entry.version === version)
      ? `/legal/${key}-${version}.pdf`
      : null,
}));

vi.mock('@/lib/legal/legal-documents', () => {
  const documents = [
    {
      key: 'privacy-policy',
      title: 'Balo Privacy Policy',
      version: '2026-12-06',
      lastUpdatedLine: '*Last Updated: 6 December 2026*',
      preamble: ['Preamble paragraph.'],
      sections: [{ id: 'one', title: 'Scope', clauses: [{ text: 'Clause text.' }] }],
      pagePath: '/privacy',
      datedLabel: 'Policy',
    },
    {
      key: 'project-terms',
      title: 'Balo Projects MSA',
      version: '2025-07-23',
      lastUpdatedLine: '*Last Updated: 23rd July 2025*',
      sections: [{ id: 'one', title: 'Definitions', clauses: [{ text: 'Clause text.' }] }],
      pagePath: '/legal/project-terms',
      datedLabel: 'Agreement',
    },
  ];
  return {
    LEGAL_DOCUMENTS: documents,
    getLegalDocument: (key: string) => documents.find((entry) => entry.key === key),
  };
});

import { LegalDocumentPage } from './legal-document-page';

describe('LegalDocumentPage', () => {
  beforeEach(() => {
    vi.mocked(track).mockClear();
  });

  it('renders the title, the preamble and the first section heading', () => {
    render(<LegalDocumentPage documentKey="privacy-policy" />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Balo Privacy Policy' })
    ).toBeInTheDocument();
    expect(screen.getByText('Preamble paragraph.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: '1. Scope' })).toBeInTheDocument();
  });

  it('lists earlier versions with the document label, newest first', () => {
    render(<LegalDocumentPage documentKey="privacy-policy" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Earlier versions' })).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /^Policy dated 1 January 2025 \(PDF\)/ })
    ).toHaveAttribute('href', '/legal/privacy-policy-2025-01-01.pdf');
  });

  it('lists the other documents and not the current one', () => {
    render(<LegalDocumentPage documentKey="privacy-policy" />);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Other legal documents' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Balo Projects MSA' })).toHaveAttribute(
      'href',
      '/legal/project-terms'
    );
    expect(screen.queryByRole('link', { name: 'Balo Privacy Policy' })).not.toBeInTheDocument();
  });

  it('tracks a non-MSA download with the legal event', () => {
    render(<LegalDocumentPage documentKey="privacy-policy" />);
    fireEvent.click(screen.getByRole('link', { name: 'Download PDF' }));
    expect(track).toHaveBeenCalledWith(LEGAL_EVENTS.LEGAL_PDF_DOWNLOADED, {
      document: 'privacy-policy',
      version: '2026-12-06',
    });
  });

  it('tracks an MSA download with the project event', () => {
    render(<LegalDocumentPage documentKey="project-terms" />);
    fireEvent.click(screen.getByRole('link', { name: 'Download PDF' }));
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_TERMS_PDF_DOWNLOADED, {
      version: '2025-07-23',
      surface: 'page',
    });
    expect(screen.queryByRole('heading', { name: 'Earlier versions' })).not.toBeInTheDocument();
  });
});
