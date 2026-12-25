import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import type { ProjectDraft } from './use-project-draft';

// Avoid mounting TipTap (the read-only viewer is code-split ProseMirror).
vi.mock('@/components/balo/rich-text-editor', () => ({
  RichTextViewer: ({ value }: { value: string }) => <div data-testid="rt-viewer">{value}</div>,
}));

import { ReviewSummary, privateFilesLine } from './review-summary';

const DRAFT: ProjectDraft = {
  routing: 'direct',
  title: 'Lead routing rebuild',
  descriptionHtml: '<p>Rebuild lead routing in Flow.</p>',
  tagIds: ['t1'],
  productIds: ['p1'],
  documents: [
    {
      r2Key: 'project-documents/c/u/k',
      fileName: 'spec.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
    },
  ],
  sharedDocumentKeys: [],
  manualDocumentKeys: [],
  budgetMinCents: 4500000,
  budgetMaxCents: 7000000,
  timeline: 'Target go-live: end of Q3',
  caseFileSelections: {},
  describeText: '',
  caseBriefSnapshot: null,
  source: 'manual',
  seededFrom: null,
  briefRefine: null,
};

const BASE = {
  expertName: 'Priya Sharma',
  expertInitials: 'PS',
  expertAvatarKey: null,
  tagNameMap: { t1: 'Data Migration' },
  productNameMap: { p1: 'Sales Cloud' },
};

describe('ReviewSummary', () => {
  it('renders the Direct routing block + every summary field', () => {
    render(<ReviewSummary draft={DRAFT} onEdit={vi.fn()} {...BASE} />);
    expect(screen.getByText('Going to Priya Sharma')).toBeInTheDocument();
    expect(screen.getByText('Lead routing rebuild')).toBeInTheDocument();
    expect(screen.getByTestId('rt-viewer')).toHaveTextContent('Rebuild lead routing in Flow.');
    expect(screen.getByText('Data Migration')).toBeInTheDocument();
    expect(screen.getByText('Sales Cloud')).toBeInTheDocument();
    expect(screen.getByText('spec.pdf')).toBeInTheDocument();
  });

  it('renders the Match routing block', () => {
    render(<ReviewSummary draft={{ ...DRAFT, routing: 'match' }} onEdit={vi.fn()} {...BASE} />);
    expect(screen.getByText(/we'll match you with an expert/i)).toBeInTheDocument();
  });

  it('shows the expert initials in the Direct routing block when there is no avatar', () => {
    render(<ReviewSummary draft={DRAFT} onEdit={vi.fn()} {...BASE} />);
    expect(screen.getByText('PS')).toBeInTheDocument();
  });

  it('reads a Direct draft with no expert as a match (context-free)', () => {
    render(
      <ReviewSummary
        draft={DRAFT}
        onEdit={vi.fn()}
        tagNameMap={BASE.tagNameMap}
        productNameMap={BASE.productNameMap}
      />
    );
    expect(screen.getByText("We'll match you with an expert")).toBeInTheDocument();
    expect(screen.queryByText(/going to/i)).not.toBeInTheDocument();
  });

  it('shows "None" for empty optional fields', () => {
    render(
      <ReviewSummary
        draft={{ ...DRAFT, tagIds: [], productIds: [], documents: [] }}
        onEdit={vi.fn()}
        {...BASE}
      />
    );
    expect(screen.getAllByText('None').length).toBeGreaterThanOrEqual(3);
  });

  it('renders the formatted budget range and timeline', () => {
    render(<ReviewSummary draft={DRAFT} onEdit={vi.fn()} {...BASE} />);
    expect(screen.getByText('A$45,000 – A$70,000')).toBeInTheDocument();
    expect(screen.getByText('Target go-live: end of Q3')).toBeInTheDocument();
  });

  it('shows "Not specified" when budget + timeline are null', () => {
    render(
      <ReviewSummary
        draft={{ ...DRAFT, budgetMinCents: null, budgetMaxCents: null, timeline: null }}
        onEdit={vi.fn()}
        {...BASE}
      />
    );
    expect(screen.getAllByText('Not specified').length).toBe(2);
  });

  it('fires onEdit from the Edit links', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(<ReviewSummary draft={DRAFT} onEdit={onEdit} {...BASE} />);
    const editButtons = screen.getAllByRole('button', { name: /edit/i });
    await user.click(editButtons[0]!);
    expect(onEdit).toHaveBeenCalled();
  });

  // BAL-589 — the case-conversion provenance line.
  it('renders the case link when sourceCaseTitle is present', () => {
    render(
      <ReviewSummary
        draft={DRAFT}
        onEdit={vi.fn()}
        sourceCaseTitle="Skills-based routing rollout"
        {...BASE}
      />
    );
    expect(screen.getByText(/Linked to case: Skills-based routing rollout/)).toBeInTheDocument();
  });

  it('renders no case line when sourceCaseTitle is absent', () => {
    render(<ReviewSummary draft={DRAFT} onEdit={vi.fn()} {...BASE} />);
    expect(screen.queryByText(/Linked to case:/)).not.toBeInTheDocument();
  });

  // Case-file selections are listed alongside uploads, never dropped.
  it('lists case-file selections in the Documents block alongside uploads', () => {
    render(
      <ReviewSummary
        draft={{
          ...DRAFT,
          caseFileSelections: {
            'conversation:f1': {
              r2Key: 'project-documents/c/u/copied-1',
              fileName: 'case-brief.pdf',
              contentType: 'application/pdf',
              sizeBytes: 512,
            },
          },
        }}
        onEdit={vi.fn()}
        {...BASE}
      />
    );
    expect(screen.getByText('spec.pdf')).toBeInTheDocument();
    expect(screen.getByText('case-brief.pdf')).toBeInTheDocument();
  });

  // BAL-721 — raise-mode file sharing.
  describe('documentSharing (BAL-721)', () => {
    const SECOND = {
      r2Key: 'project-documents/c/u/call',
      fileName: 'call.vtt',
      contentType: 'text/vtt' as const,
      sizeBytes: 84000,
    };
    const TWO_DOCS = { ...DRAFT, documents: [...DRAFT.documents, SECOND] };
    const sharing = (shared: string[]) => ({
      isShared: (key: string) => shared.includes(key),
      setShared: vi.fn(),
      clientCompanyName: 'Harbourline',
    });

    it('tags each file Shared or Brief only and explains the private one', () => {
      render(
        <ReviewSummary
          draft={TWO_DOCS}
          onEdit={vi.fn()}
          documentSharing={sharing(['project-documents/c/u/k'])}
          {...BASE}
        />
      );
      expect(screen.getByText('Shared')).toBeInTheDocument();
      expect(screen.getByText('Brief only')).toBeInTheDocument();
      expect(
        screen.getByText(
          "1 file is used for the brief only. The expert and Harbourline won't be able to open it."
        )
      ).toBeInTheDocument();
    });

    it('pluralises when several files are private', () => {
      render(
        <ReviewSummary draft={TWO_DOCS} onEdit={vi.fn()} documentSharing={sharing([])} {...BASE} />
      );
      expect(screen.getAllByText('Brief only')).toHaveLength(2);
      expect(
        screen.getByText(
          "2 files are used for the brief only. The expert and Harbourline won't be able to open them."
        )
      ).toBeInTheDocument();
    });

    it('shows no private-files line when every file is shared', () => {
      render(
        <ReviewSummary
          draft={TWO_DOCS}
          onEdit={vi.fn()}
          documentSharing={sharing(['project-documents/c/u/k', SECOND.r2Key])}
          {...BASE}
        />
      );
      expect(screen.getAllByText('Shared')).toHaveLength(2);
      expect(screen.queryByText(/used for the brief only/)).not.toBeInTheDocument();
    });

    it('on the manual path tags an unshared file Private and says it is not attached', () => {
      render(
        <ReviewSummary
          draft={TWO_DOCS}
          onEdit={vi.fn()}
          documentSharing={{ ...sharing(['project-documents/c/u/k']), readByBrief: false }}
          {...BASE}
        />
      );
      expect(screen.getByText('Shared')).toBeInTheDocument();
      expect(screen.getByText('Private')).toBeInTheDocument();
      expect(screen.queryByText('Brief only')).not.toBeInTheDocument();
      expect(
        screen.getByText(
          "1 file is private: it won't be attached to the request, so the expert and Harbourline won't be able to open it."
        )
      ).toBeInTheDocument();
      expect(screen.queryByText(/used for the brief/)).not.toBeInTheDocument();
    });

    it('renders no tag and no line when documentSharing is absent (a client request)', () => {
      render(<ReviewSummary draft={TWO_DOCS} onEdit={vi.fn()} {...BASE} />);
      expect(screen.queryByText('Shared')).not.toBeInTheDocument();
      expect(screen.queryByText('Brief only')).not.toBeInTheDocument();
      expect(screen.queryByText(/used for the brief only/)).not.toBeInTheDocument();
    });
  });
});

describe('privateFilesLine', () => {
  it.each([
    [0, null],
    [-1, null],
    [1, "1 file is used for the brief only. The expert and Acme won't be able to open it."],
    [3, "3 files are used for the brief only. The expert and Acme won't be able to open them."],
  ])('for %i private files on the AI path', (count, expected) => {
    expect(privateFilesLine(count, 'Acme', true)).toBe(expected);
  });

  it.each([
    [0, null],
    [
      1,
      "1 file is private: it won't be attached to the request, so the expert and Acme won't be able to open it.",
    ],
    [
      3,
      "3 files are private: they won't be attached to the request, so the expert and Acme won't be able to open them.",
    ],
  ])('for %i private files on the manual path', (count, expected) => {
    expect(privateFilesLine(count, 'Acme', false)).toBe(expected);
  });

  it('never claims a private file was used for the brief on the manual path', () => {
    expect(privateFilesLine(2, 'Acme', false)).not.toMatch(/used for the brief/);
  });
});
