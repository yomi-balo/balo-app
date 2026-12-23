import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { track, PROJECT_EVENTS } from '@/lib/analytics';
import { toast } from 'sonner';
import type { ProjectRequestTaxonomies } from '@/lib/project-request/load-project-taxonomy';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

// useIsMobile reads window.matchMedia (absent in jsdom) — default to desktop.
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

// Mock the Server Action modules the panel / sub-components import.
const { mockSubmit, mockRefetch } = vi.hoisted(() => ({
  mockSubmit: vi.fn(),
  mockRefetch: vi.fn(),
}));
vi.mock('@/lib/project-request/actions/submit-project-request', () => ({
  submitProjectRequestAction: mockSubmit,
}));
// BAL-693 — the staff raise mode's submit action.
const { mockSubmitRaised } = vi.hoisted(() => ({ mockSubmitRaised: vi.fn() }));
vi.mock('@/app/(dashboard)/admin/requests/_actions/submit-raised-request', () => ({
  submitRaisedProjectRequestAction: mockSubmitRaised,
}));
vi.mock('@/lib/project-request/actions/refetch-project-taxonomies', () => ({
  refetchProjectTaxonomiesAction: mockRefetch,
}));
// BAL-723 — the request-sent step loads the invite card's data on reaching `done`.
const { mockLoadInvites } = vi.hoisted(() => ({ mockLoadInvites: vi.fn() }));
vi.mock('@/lib/actions/team-members/load-company-invite-composer', () => ({
  loadCompanyInviteComposer: mockLoadInvites,
}));
vi.mock('@/lib/project-request/actions/request-project-document-upload', () => ({
  requestProjectDocumentUploadAction: vi.fn(),
}));
vi.mock('@/lib/project-request/actions/confirm-project-document-upload', () => ({
  confirmProjectDocumentUploadAction: vi.fn(),
}));
vi.mock('@/lib/project-request/actions/remove-project-document', () => ({
  removeProjectDocumentAction: vi.fn(),
}));

// BAL-254 — the AI brief-parse Server Actions the polling hook calls.
const { mockStartBrief, mockGetBrief } = vi.hoisted(() => ({
  mockStartBrief: vi.fn(),
  mockGetBrief: vi.fn(),
}));
vi.mock('@/lib/project-request/actions/start-project-brief-parse', () => ({
  startProjectBriefParseAction: mockStartBrief,
}));
vi.mock('@/lib/project-request/actions/get-project-brief-parse', () => ({
  getProjectBriefParseAction: mockGetBrief,
}));

// BAL-589 — the case-sourced start action + the case-file copy action.
const { mockStartCaseBrief, mockCopyCaseFile } = vi.hoisted(() => ({
  mockStartCaseBrief: vi.fn(),
  mockCopyCaseFile: vi.fn(),
}));
vi.mock('@/app/(dashboard)/cases/[engagementId]/_actions/start-case-brief-parse', () => ({
  startCaseBriefParseAction: mockStartCaseBrief,
}));
vi.mock('@/app/(dashboard)/cases/[engagementId]/_actions/copy-case-file-to-project', () => ({
  copyCaseFileToProjectAction: mockCopyCaseFile,
}));

// BAL-254 — the real DocumentUploader drives a presigned-upload + XHR flow that is out of
// scope for this panel-level suite (covered by `document-uploader.test.tsx`). A single button
// stand-in lets the AI-flow tests attach a document without re-exercising that machinery.
//
// ⚠ THE STAND-IN HONOURS `initialDocuments` (BAL-254 W1). The real component's seeding is tested
// in `document-uploader.test.tsx`; what THIS suite has to prove is the other half — that the
// panel actually hands it `draft.documents` on every mount, including the remount that
// "Change source documents" causes. So the mock renders what it was seeded with and APPENDS on
// attach, exactly as the real one now does.
interface MockDoc {
  r2Key: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}
// Every `onDocumentsChange` the stand-in was rendered with, in order — so a test can play the part
// of an upload that finishes AFTER its uploader was replaced (it keeps its last-rendered props).
const { mockUploaderHandlers } = vi.hoisted(() => ({
  mockUploaderHandlers: [] as Array<(docs: MockDoc[]) => void>,
}));
vi.mock('@/components/balo/document-uploader', async () => {
  const { useState } = await import('react');
  const { DocumentShareToggle, DocumentShareTag } =
    await import('@/components/balo/document-uploader/document-share-controls');
  return {
    DocumentUploader: function MockDocumentUploader({
      initialDocuments,
      onDocumentsChange,
      onRequireAuth,
      maxDocuments,
      documentSharing,
    }: {
      documentSharing?: DocumentSharing;
      initialDocuments?: readonly MockDoc[];
      onDocumentsChange: (docs: MockDoc[]) => void;
      onRequireAuth?: () => void;
      /** BAL-589 — captured so a panel-level test can assert the WIRING (the value
       *  the panel computes and passes down); the cap it ENFORCES is `document-uploader.test.tsx`'s
       *  own job. */
      maxDocuments?: number;
    }) {
      // ⚠ LAZY, like the real uploader: `initialDocuments` is read ONCE, on mount. So a test only
      // sees a replaced draft's files here if the panel actually REMOUNTED the uploader.
      const [rows, setRows] = useState<MockDoc[]>(() => [...(initialDocuments ?? [])]);
      mockUploaderHandlers.push(onDocumentsChange);
      return (
        <div>
          <p>{`seeded: ${rows.length}`}</p>
          <p>{`maxDocuments: ${maxDocuments ?? 'default'}`}</p>
          {rows.map((doc) => (
            <div key={doc.r2Key}>
              <p>{doc.fileName}</p>
              {documentSharing && (
                <>
                  <DocumentShareToggle
                    r2Key={doc.r2Key}
                    fileName={doc.fileName}
                    sharing={documentSharing}
                  />
                  <DocumentShareTag
                    shared={documentSharing.isShared(doc.r2Key)}
                    readByBrief={
                      documentSharing.isReadByBrief?.(doc.r2Key) ?? documentSharing.readByBrief
                    }
                  />
                </>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => {
              // BAL-582 (D1) — the mock honours `onRequireAuth` exactly as the real uploader does:
              // signed out, an attach calls it instead of publishing a document.
              if (onRequireAuth) {
                onRequireAuth();
                return;
              }
              const next = [
                ...rows,
                {
                  r2Key: `project-documents/c/u/k${rows.length}`,
                  fileName: `rfp-${rows.length}.pdf`,
                  contentType: 'application/pdf',
                  sizeBytes: 1024,
                },
              ];
              setRows(next);
              onDocumentsChange(next);
            }}
          >
            Attach test file
          </button>
        </div>
      );
    },
  };
});

// The real RichTextEditor is a code-split TipTap (ProseMirror) component that
// can't mount in jsdom. Mock the public module with a controlled textarea that
// emits the same HTML contract, plus pass-through validation helpers.
vi.mock('@/components/balo/rich-text-editor', async () => ({
  // The REAL validator (pure, no DOM): the review step's submit gate and its blocker copy are
  // under test, so a stand-in that skipped the 4,000-character max would hide exactly that.
  validateDescription: (
    await vi.importActual<typeof import('@/components/balo/rich-text/plain-text')>(
      '@/components/balo/rich-text/plain-text'
    )
  ).validateDescription,
  RichTextEditor: ({
    value,
    onChange,
    placeholder,
    autoFocus,
  }: {
    value: string;
    onChange: (html: string) => void;
    placeholder?: string;
    autoFocus?: boolean;
  }) => {
    // Show the plain text (strip the <p> wrapper) so char-by-char typing doesn't
    // re-wrap cumulatively; emit a single <p>…</p> HTML on change.
    const plain = value.replace(/<[^<>]*>/g, '');
    return (
      <textarea
        aria-label="Project description"
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={plain}
        onChange={(e) => onChange(e.target.value ? `<p>${e.target.value}</p>` : '')}
      />
    );
  },
  RichTextViewer: ({ value }: { value: string }) => <div data-testid="rt-viewer">{value}</div>,
}));

import type { DocumentSharing } from '@/components/balo/document-uploader/document-share-controls';
import { ProjectRequestPanel } from './project-request-panel';
import type { ProjectRequestSeed } from './project-seed';
import { NEW_REQUEST_NOTICE_COPY } from './new-request-notice';

const mockTrack = vi.mocked(track);
const mockToast = vi.mocked(toast);

const TAXONOMIES: ProjectRequestTaxonomies = {
  tags: {
    groups: [
      {
        id: 'g1',
        name: 'Foundational',
        items: [
          { id: '11111111-1111-1111-1111-111111111111', name: 'New Salesforce Implementation' },
          { id: '22222222-2222-2222-2222-222222222222', name: 'Data Migration / Data Cleanup' },
        ],
      },
    ],
  },
  products: {
    groups: [
      {
        id: 'c1',
        name: 'Core Clouds',
        items: [{ id: '33333333-3333-3333-3333-333333333333', name: 'Sales Cloud' }],
      },
    ],
  },
};

const EXPERT_PROFILE_ID = '99999999-9999-9999-9999-999999999999';

const BASE_PROPS = {
  entryPoint: 'profile' as const,
  expertProfileId: EXPERT_PROFILE_ID,
  expert: {
    name: 'Priya Sharma',
    firstName: 'Priya',
    initials: 'PS',
    avatarKey: null,
    headline: 'Salesforce Solution Architect',
    availableForWork: true,
  },
  projectTaxonomies: TAXONOMIES,
} as const;

const UNAVAILABLE_EXPERT = { ...BASE_PROPS.expert, availableForWork: false };

function renderPanel(overrides: Partial<React.ComponentProps<typeof ProjectRequestPanel>> = {}) {
  return render(<ProjectRequestPanel open onClose={vi.fn()} {...BASE_PROPS} {...overrides} />);
}

// BAL-589 — a "Convert to project" mount's source case.
const CASE_SOURCE = {
  id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
  title: 'Skills-based routing rollout',
  productIds: ['33333333-3333-3333-3333-333333333333'],
  files: [
    {
      origin: 'conversation' as const,
      id: 'f1',
      meetingId: null,
      fileName: 'intake-notes.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
      createdAtIso: '2026-01-01T00:00:00.000Z',
      uploaderLabel: 'You',
      sourceLabel: 'Conversation',
    },
  ],
};

function renderCasePanel(
  overrides: Partial<React.ComponentProps<typeof ProjectRequestPanel>> = {}
) {
  return render(
    <ProjectRequestPanel
      open
      onClose={vi.fn()}
      {...BASE_PROPS}
      sourceCase={CASE_SOURCE}
      {...overrides}
    />
  );
}

/** Narrow by destructure + guard (never `!`) — the sole file on `CASE_SOURCE`. */
function requireFirstCaseFile(): (typeof CASE_SOURCE.files)[number] {
  const [firstFile] = CASE_SOURCE.files;
  if (firstFile === undefined) throw new Error('expected CASE_SOURCE to carry a file');
  return firstFile;
}

/** Narrow by destructure + guard (never `!`) — the Nth checkbox currently on screen. */
function nthCheckbox(index: number): HTMLElement {
  const checkboxes = screen.getAllByRole('checkbox');
  const checkbox = checkboxes[index];
  if (checkbox === undefined) throw new Error(`expected a checkbox at index ${index}`);
  return checkbox;
}

/** start → manual → fill required fields → review. */
async function advanceToReview(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  renderPanel();
  await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
  await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
  await user.type(
    screen.getByLabelText(/project description/i),
    'Rebuild our lead routing in Flow.'
  );
  await user.click(screen.getByRole('button', { name: /^review/i }));
  return user;
}

describe('ProjectRequestPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.localStorage.clear();
    mockSubmit.mockResolvedValue({ success: true, projectRequestId: 'pr-1' });
    mockRefetch.mockResolvedValue(TAXONOMIES);
    mockLoadInvites.mockResolvedValue(null);
  });

  it('opens to the start step with both path cards', () => {
    renderPanel();
    expect(
      screen.getByRole('heading', { name: /request a quote from priya sharma/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /describe it yourself/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /upload docs/i })).toBeInTheDocument();
  });

  it('the AI card is enabled and routes to the upload step, firing PROJECT_ENTRY_SELECTED', async () => {
    const user = userEvent.setup();
    renderPanel();
    const aiCard = screen.getByRole('button', { name: /upload docs/i });
    expect(aiCard).not.toBeDisabled();

    await user.click(aiCard);

    expect(screen.getByRole('heading', { name: /upload your project docs/i })).toBeInTheDocument();
    expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_ENTRY_SELECTED, {
      expert_id: EXPERT_PROFILE_ID,
      entry_point: 'profile',
      method: 'ai',
    });
  });

  it('advances to the form and fires PROJECT_ENTRY_SELECTED on selecting manual', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

    expect(screen.getByLabelText(/project title/i)).toBeInTheDocument();
    expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_ENTRY_SELECTED, {
      expert_id: EXPERT_PROFILE_ID,
      entry_point: 'profile',
      method: 'manual',
    });
  });

  it('defaults routing to Direct: pinned expert card, Direct helper, no radios', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

    expect(screen.getByText('Priya Sharma')).toBeInTheDocument();
    expect(screen.getByText('Salesforce Solution Architect')).toBeInTheDocument();
    expect(
      screen.getByText('Priya will review your brief and reply with a proposal.')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Get matched with someone else instead' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('switches all routing-aware copy when toggled to Match, and back to Direct', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

    // Direct (default) shows no routing-aware manual heading.
    expect(
      screen.queryByText(/tell us what you need and we'll match you with the right expert/i)
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Get matched with someone else instead' }));

    expect(
      screen.getByText(/our team reviews your brief and introduces a matched expert/i)
    ).toBeInTheDocument();
    // Match adds a routing-aware framing heading above the selector.
    expect(
      screen.getByText(/tell us what you need and we'll match you with the right expert/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send to Priya instead' }));
    expect(
      screen.getByText('Priya will review your brief and reply with a proposal.')
    ).toBeInTheDocument();
  });

  it('keeps every typed field when toggling to Match and back, while the budget hint flips', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
    await user.type(screen.getByLabelText(/project description/i), 'Rebuild lead routing.');
    await user.type(screen.getByLabelText(/min budget/i), '1500');
    await user.type(screen.getByLabelText(/^timeline/i), 'Q3');

    expect(screen.getByText('Helps Priya scope and price the work.')).toBeInTheDocument();
    expect(screen.queryByText(/optional —/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Get matched with someone else instead' }));
    expect(screen.getByText('Helps your expert scope and price the work.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send to Priya instead' }));

    expect(screen.getByText('Helps Priya scope and price the work.')).toBeInTheDocument();
    expect(screen.getByLabelText(/project title/i)).toHaveValue('Lead routing rebuild');
    expect(screen.getByLabelText(/project description/i)).toHaveValue('Rebuild lead routing.');
    expect(screen.getByLabelText(/min budget/i)).toHaveValue('1500');
    expect(screen.getByLabelText(/^timeline/i)).toHaveValue('Q3');
  });

  it('tracks PROJECT_ROUTING_SWITCHED when the toggle changes routing', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.click(screen.getByRole('button', { name: 'Get matched with someone else instead' }));

    expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_ROUTING_SWITCHED, {
      from: 'direct',
      to: 'match',
      entry_point: 'profile',
      expert_id: EXPERT_PROFILE_ID,
    });
  });

  it('describes the Timeline field with the example hint and leaves no clipping placeholder', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

    const timeline = screen.getByLabelText(/^timeline/i);
    expect(timeline).toHaveAccessibleDescription('e.g. Go-live by end of Q3');
    expect(timeline).toHaveAttribute('placeholder', ' ');
  });

  describe('expert not taking on new work', () => {
    it('shows the notice on the form with no toggle, and tracks it once', async () => {
      const user = userEvent.setup();
      renderPanel({ expert: UNAVAILABLE_EXPERT });
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

      expect(screen.getByText("Priya isn't taking on new work right now.")).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Get matched with someone else instead' })
      ).not.toBeInTheDocument();
      expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_EXPERT_UNAVAILABLE_SHOWN, {
        expert_id: EXPERT_PROFILE_ID,
        entry_point: 'profile',
        trigger: 'profile_data',
      });
    });

    it('drops the Direct helper line and uses the Match budget hint while blocked', async () => {
      const user = userEvent.setup();
      renderPanel({ expert: UNAVAILABLE_EXPERT });
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

      expect(screen.queryByText(/will review your brief and reply with a proposal/i)).toBeNull();
      expect(screen.queryByText('Helps Priya scope and price the work.')).toBeNull();
      expect(screen.getByText('Helps your expert scope and price the work.')).toBeInTheDocument();
    });

    it('moves focus to the "Send to Priya instead" toggle after "Get matched instead" on the form', async () => {
      const user = userEvent.setup();
      renderPanel({ expert: UNAVAILABLE_EXPERT });
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      await user.click(screen.getByRole('button', { name: 'Get matched instead' }));

      expect(screen.getByRole('button', { name: 'Send to Priya instead' })).toHaveFocus();
    });

    it('shows the notice again on review, disables the Direct submit, and "Get matched instead" unblocks it', async () => {
      const user = userEvent.setup();
      renderPanel({ expert: UNAVAILABLE_EXPERT });
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
      await user.type(
        screen.getByLabelText(/project description/i),
        'Rebuild our lead routing in Flow.'
      );
      await user.click(screen.getByRole('button', { name: /^review/i }));

      expect(screen.getByText("Priya isn't taking on new work right now.")).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Submit request' })).toBeDisabled();

      await user.click(screen.getByRole('button', { name: 'Get matched instead' }));

      expect(screen.queryByText(/isn't taking on new work/i)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Submit request' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Submit request' })).toHaveFocus();
      expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_ROUTING_SWITCHED, {
        from: 'direct',
        to: 'match',
        entry_point: 'profile',
        expert_id: EXPERT_PROFILE_ID,
      });
      expect(
        mockTrack.mock.calls.filter(
          ([event]) => event === PROJECT_EVENTS.PROJECT_EXPERT_UNAVAILABLE_SHOWN
        )
      ).toHaveLength(1);
    });

    it('shows no notice when an unavailable expert is toggled to Match, and offers the way back', async () => {
      const user = userEvent.setup();
      renderPanel({ expert: UNAVAILABLE_EXPERT });
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      await user.click(screen.getByRole('button', { name: 'Get matched instead' }));

      expect(screen.queryByText(/isn't taking on new work/i)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Send to Priya instead' }));
      expect(screen.getByText("Priya isn't taking on new work right now.")).toBeInTheDocument();
    });
  });

  it('blocks Review with an inline message until title + description are valid', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

    // Empty → clicking Review surfaces validation and stays on manual.
    await user.click(screen.getByRole('button', { name: /^review/i }));
    expect(screen.getByText(/give your project a title/i)).toBeInTheDocument();
    expect(screen.getByText(/add a few words about what you need/i)).toBeInTheDocument();
    // Still on manual (description editor visible).
    expect(screen.getByLabelText(/project description/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/project title/i), 'A real title');
    await user.type(screen.getByLabelText(/project description/i), 'Enough description here.');
    await user.click(screen.getByRole('button', { name: /^review/i }));
    // Advanced to review (read-only viewer present).
    expect(await screen.findByTestId('rt-viewer')).toBeInTheDocument();
  });

  it('submits a Direct request with the discriminated-union payload + analytics', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
    await user.type(
      screen.getByLabelText(/project description/i),
      'Rebuild our lead routing in Flow.'
    );
    // Tags + products live on the manual step; their browse lists are overlay
    // popups, so open each picker before toggling a chip.
    await user.click(screen.getByPlaceholderText('Filter project types…'));
    await user.click(screen.getByRole('button', { name: 'New Salesforce Implementation' }));
    await user.click(screen.getByPlaceholderText('Filter products…'));
    await user.click(screen.getByRole('button', { name: 'Sales Cloud' }));
    await user.click(screen.getByRole('button', { name: /^review/i }));

    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => {
      expect(mockSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          sendTo: 'direct',
          expertProfileId: EXPERT_PROFILE_ID,
          title: 'Lead routing rebuild',
          description: '<p>Rebuild our lead routing in Flow.</p>',
          tagIds: ['11111111-1111-1111-1111-111111111111'],
          productIds: ['33333333-3333-3333-3333-333333333333'],
          documents: [],
          source: 'manual',
        })
      );
    });

    expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED, {
      expert_id: EXPERT_PROFILE_ID,
      entry_point: 'profile',
      send_to: 'direct',
      tag_count: 1,
      product_count: 1,
      document_count: 0,
      method: 'manual',
      // BAL-589 — present (as `undefined`) on every non-case mount.
      source_case_id: undefined,
      brief_edited: false,
    });
    expect(await screen.findByText('Your brief is with Priya')).toBeInTheDocument();
    expect(mockToast.success).toHaveBeenCalledWith('Request sent', expect.objectContaining({}));
  });

  it('calls onSubmitted with the created request id after a successful submit', async () => {
    const onSubmitted = vi.fn();
    const user = userEvent.setup();
    render(
      <ProjectRequestPanel open onClose={vi.fn()} {...BASE_PROPS} onSubmitted={onSubmitted} />
    );
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
    await user.type(
      screen.getByLabelText(/project description/i),
      'Rebuild our lead routing in Flow.'
    );
    await user.click(screen.getByRole('button', { name: /^review/i }));
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith('pr-1'));
  });

  it('links the done step to the created request with one "Go to project", closing the drawer on click', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<ProjectRequestPanel open onClose={onClose} {...BASE_PROPS} />);
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
    await user.type(
      screen.getByLabelText(/project description/i),
      'Rebuild our lead routing in Flow.'
    );
    await user.click(screen.getByRole('button', { name: /^review/i }));
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    const goToProject = await screen.findByRole('link', { name: /go to project/i });
    expect(goToProject).toHaveAttribute('href', '/projects/pr-1');
    expect(screen.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /view request/i })).not.toBeInTheDocument();
    await user.click(goToProject);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('moves focus to the request-sent banner after submit', async () => {
    const user = userEvent.setup();
    renderPanel({ initialRouting: 'match' });
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
    await user.type(
      screen.getByLabelText(/project description/i),
      'Rebuild our lead routing in Flow.'
    );
    await user.click(screen.getByRole('button', { name: /^review/i }));
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    const banner = await screen.findByLabelText('Your brief is with Balo');
    expect(banner).toHaveFocus();
  });

  it('loads the invite card data once on reaching done and shows the card when it returns data', async () => {
    mockLoadInvites.mockResolvedValue({
      partyId: 'co-1',
      partyName: 'Northwind',
      joinMode: 'request',
      domains: ['northwind.example'],
      members: [],
      waitingEmails: [],
    });
    const user = await advanceToReview();
    expect(mockLoadInvites).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    expect(
      await screen.findByRole('heading', { name: 'Invite colleagues to follow this project' })
    ).toBeInTheDocument();
    expect(mockLoadInvites).toHaveBeenCalledTimes(1);
  });

  it('omits the invite card when the viewer cannot invite', async () => {
    const user = await advanceToReview();
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await screen.findByRole('link', { name: /go to project/i });
    await waitFor(() => expect(mockLoadInvites).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByRole('heading', { name: 'Invite colleagues to follow this project' })
    ).not.toBeInTheDocument();
  });

  it('shows only "Done" when the submit returns no request id', async () => {
    mockSubmit.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
    await user.type(
      screen.getByLabelText(/project description/i),
      'Rebuild our lead routing in Flow.'
    );
    await user.click(screen.getByRole('button', { name: /^review/i }));
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    expect(await screen.findByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /view request/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /go to project/i })).not.toBeInTheDocument();
  });

  it('captures budget (whole dollars → cents) and timeline into the submit payload', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Budgeted build');
    await user.type(
      screen.getByLabelText(/project description/i),
      'Rebuild our lead routing in Flow.'
    );

    await user.type(screen.getByLabelText(/min budget/i), '5000');
    await user.type(screen.getByLabelText(/max budget/i), '12000');
    await user.type(screen.getByLabelText(/timeline/i), 'Target go-live: end of Q3');

    await user.click(screen.getByRole('button', { name: /^review/i }));
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => {
      expect(mockSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          // Whole-dollar input persisted as integer cents.
          budgetMinCents: 500000,
          budgetMaxCents: 1200000,
          timeline: 'Target go-live: end of Q3',
        })
      );
    });
  });

  it('clears budget back to null when the input is emptied or invalid', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Budget edge cases');
    await user.type(
      screen.getByLabelText(/project description/i),
      'Rebuild our lead routing in Flow.'
    );

    const minBudget = screen.getByLabelText(/min budget/i);
    // Typed then fully cleared → null (empty-string branch).
    await user.type(minBudget, '5000');
    await user.clear(minBudget);
    // Non-numeric input → null (invalid branch).
    await user.type(screen.getByLabelText(/max budget/i), 'abc');

    await user.click(screen.getByRole('button', { name: /^review/i }));
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => {
      expect(mockSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ budgetMinCents: null, budgetMaxCents: null })
      );
    });
  });

  it('shows the budget-range alert when max is below min', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/min budget/i), '9000');
    await user.type(screen.getByLabelText(/max budget/i), '1000');

    expect(await screen.findByRole('alert')).toHaveTextContent(/at least the minimum/i);
  });

  it('coerces budget input to whole-dollar cents (tolerates commas, ignores decimals)', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Whole-dollar budget');
    await user.type(
      screen.getByLabelText(/project description/i),
      'Rebuild our lead routing in Flow.'
    );

    // Paste delivers the whole string in a single onChange (models a real paste /
    // autofill) so the handler's coercion — not intermediate controlled-input
    // states — is what's under test.
    // Comma thousands-separator tolerated → 150000 cents (not nulled).
    await user.click(screen.getByLabelText(/min budget/i));
    await user.paste('1,500');
    // A stray decimal collapses to its whole-dollar part → 4500000 cents
    // (no rounding-up surprise; stored cents stay a multiple of 100).
    await user.click(screen.getByLabelText(/max budget/i));
    await user.paste('45000.50');

    await user.click(screen.getByRole('button', { name: /^review/i }));
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => {
      expect(mockSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ budgetMinCents: 150000, budgetMaxCents: 4500000 })
      );
    });
  });

  it('omits expertProfileId and uses Match copy when routing is Match', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.click(screen.getByRole('button', { name: 'Get matched with someone else instead' }));
    await user.type(screen.getByLabelText(/project title/i), 'Match me up');
    await user.type(screen.getByLabelText(/project description/i), 'We need help scoping work.');
    await user.click(screen.getByRole('button', { name: /^review/i }));

    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => {
      expect(mockSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ sendTo: 'match', title: 'Match me up' })
      );
    });
    // No expertProfileId in the match payload.
    const payload = mockSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('expertProfileId');
    expect(mockTrack).toHaveBeenCalledWith(
      PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED,
      expect.objectContaining({
        send_to: 'match',
        entry_point: 'profile',
        expert_id: EXPERT_PROFILE_ID,
      })
    );
    expect(await screen.findByText('Your brief is with Balo')).toBeInTheDocument();
  });

  it('treats an expertProfileId without expert data as context-free: no toggle, submits match', async () => {
    const user = userEvent.setup();
    renderPanel({ expert: undefined });
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

    expect(screen.getByText('Find me an expert')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /instead/i })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/project title/i), 'Unbound brief');
    await user.type(screen.getByLabelText(/project description/i), 'We need help scoping work.');
    await user.click(screen.getByRole('button', { name: /^review/i }));
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => expect(mockSubmit).toHaveBeenCalled());
    expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ sendTo: 'match' }));
    const payload = mockSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('expertProfileId');
  });

  it('on submit failure shows an inline error + toast.error and stays on review', async () => {
    mockSubmit.mockResolvedValue({ success: false, error: 'Something went wrong.' });
    const user = await advanceToReview();

    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong.');
    expect(mockToast.error).toHaveBeenCalledWith('Something went wrong.');
    expect(screen.getByRole('button', { name: 'Submit request' })).toBeInTheDocument();
    expect(screen.queryByText('Your brief is with Priya')).not.toBeInTheDocument();
  });

  describe('a Direct submit refused because the expert became unavailable (BAL-591)', () => {
    const UNAVAILABLE_RESULT = {
      success: false,
      error: "This expert isn't taking on new work right now.",
      code: 'expert_unavailable',
    };

    it('shows the unavailable notice on review, no error banner or toast, and tracks submit_rejected', async () => {
      mockSubmit.mockResolvedValue(UNAVAILABLE_RESULT);
      const user = await advanceToReview();

      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      expect(
        await screen.findByText("Priya isn't taking on new work right now.")
      ).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(mockToast.error).not.toHaveBeenCalled();
      expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_EXPERT_UNAVAILABLE_SHOWN, {
        expert_id: EXPERT_PROFILE_ID,
        entry_point: 'profile',
        trigger: 'submit_rejected',
      });
      expect(screen.getByRole('button', { name: 'Submit request' })).toBeDisabled();
    });

    it('"Get matched instead" then submits as match and succeeds', async () => {
      mockSubmit.mockResolvedValueOnce(UNAVAILABLE_RESULT);
      const user = await advanceToReview();
      await user.click(screen.getByRole('button', { name: 'Submit request' }));
      await user.click(await screen.findByRole('button', { name: 'Get matched instead' }));
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => expect(mockSubmit).toHaveBeenCalledTimes(2));
      expect(mockSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ sendTo: 'match' }));
      expect(await screen.findByText('Your brief is with Balo')).toBeInTheDocument();
    });
  });

  describe('initialRouting (BAL-591)', () => {
    it('opens an expert-bound panel on Match without a routing-switched event', async () => {
      const user = userEvent.setup();
      renderPanel({ initialRouting: 'match' });
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

      expect(screen.getByText('Find me an expert')).toBeInTheDocument();
      expect(mockTrack).not.toHaveBeenCalledWith(
        PROJECT_EVENTS.PROJECT_ROUTING_SWITCHED,
        expect.anything()
      );
    });

    it('defaults to Direct when omitted', async () => {
      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      expect(screen.getByText('Priya Sharma')).toBeInTheDocument();
    });

    it('titles a Direct expert-bound panel "Request a quote", naming the expert', () => {
      renderPanel();
      expect(screen.getByRole('dialog', { name: 'Request a quote' })).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Request a quote from Priya Sharma' })
      ).toBeInTheDocument();
      expect(screen.getByText(/Priya replies with a scoped proposal/)).toBeInTheDocument();
    });

    it('titles an expert-bound panel opened on Match "Start a project": Balo picks the expert', () => {
      renderPanel({ initialRouting: 'match' });
      expect(screen.getByRole('dialog', { name: 'Start a project' })).toBeInTheDocument();
      expect(screen.getAllByRole('heading', { name: /^start a project$/i }).length).toBeGreaterThan(
        0
      );
      expect(screen.queryByRole('heading', { name: /request a quote/i })).not.toBeInTheDocument();
      expect(screen.getByText(/we'll match you with the right expert/)).toBeInTheDocument();
    });

    it('is ignored on a context-free mount', async () => {
      const user = userEvent.setup();
      renderPanel({ expert: undefined, expertProfileId: undefined, initialRouting: 'direct' });
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      expect(screen.getByText('Find me an expert')).toBeInTheDocument();
    });
  });

  it('fires PROJECT_DRAWER_OPENED exactly once on open', () => {
    renderPanel();
    const openCalls = mockTrack.mock.calls.filter(
      ([event]) => event === PROJECT_EVENTS.PROJECT_DRAWER_OPENED
    );
    expect(openCalls).toHaveLength(1);
    expect(openCalls[0]?.[1]).toEqual({ expert_id: EXPERT_PROFILE_ID, entry_point: 'profile' });
  });

  it('does not fire PROJECT_DRAWER_OPENED when closed', () => {
    render(<ProjectRequestPanel open={false} onClose={vi.fn()} {...BASE_PROPS} />);
    expect(mockTrack).not.toHaveBeenCalledWith(
      PROJECT_EVENTS.PROJECT_DRAWER_OPENED,
      expect.anything()
    );
  });

  // BAL-582 (R3) — a reopen fires exactly one STEP_VIEWED, for the OPENING step, never the step
  // the panel happened to be showing when it was closed.
  it('a panel closed on review and reopened fires one step:"start" STEP_VIEWED, never "review"', async () => {
    const user = userEvent.setup();
    const { rerender } = renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
    await user.type(
      screen.getByLabelText(/project description/i),
      'Rebuild our lead routing in Flow.'
    );
    await user.click(screen.getByRole('button', { name: /^review/i }));
    await screen.findByTestId('rt-viewer');

    rerender(<ProjectRequestPanel open={false} onClose={vi.fn()} {...BASE_PROPS} />);
    mockTrack.mockClear();
    rerender(<ProjectRequestPanel open onClose={vi.fn()} {...BASE_PROPS} />);

    const stepViewedCalls = mockTrack.mock.calls.filter(
      ([event]) => event === PROJECT_EVENTS.PROJECT_STEP_VIEWED
    );
    expect(stepViewedCalls).toHaveLength(1);
    expect(stepViewedCalls[0]?.[1]).toMatchObject({ step: 'start' });
    expect(
      stepViewedCalls.some(([, payload]) => (payload as { step: string }).step === 'review')
    ).toBe(false);
  });

  it('persists the draft to localStorage and hydrates it on remount', async () => {
    const user = userEvent.setup();
    const { unmount } = renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    await user.type(screen.getByLabelText(/project title/i), 'Persisted title');

    await waitFor(() => {
      const raw = globalThis.localStorage.getItem(`balo:project-draft:${EXPERT_PROFILE_ID}`);
      expect(raw).toContain('Persisted title');
    });

    unmount();
    renderPanel();
    await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
    expect(screen.getByLabelText(/project title/i)).toHaveValue('Persisted title');
  });

  it('clears the draft from localStorage on successful submit', async () => {
    const user = await advanceToReview();
    await waitFor(() => {
      expect(
        globalThis.localStorage.getItem(`balo:project-draft:${EXPERT_PROFILE_ID}`)
      ).not.toBeNull();
    });

    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => {
      expect(globalThis.localStorage.getItem(`balo:project-draft:${EXPERT_PROFILE_ID}`)).toBeNull();
    });
  });

  it('has no accessibility violations', async () => {
    const { baseElement } = renderPanel();
    expect(await axe(baseElement)).toHaveNoViolations();
  });

  // ── BAL-254: the AI brief path ──────────────────────────────────────────
  // Real timers throughout (the 2s poll interval is a real setInterval) — fake timers plus
  // userEvent's internal async waits proved unreliable together in this suite, so each test
  // waits on the real 2s tick via `waitFor`/`findBy*` with a generous per-test timeout instead.

  describe('AI brief path', () => {
    const AI_DRAFT = {
      title: 'AI-drafted title',
      descriptionHtml: '<p>AI-drafted description</p>',
      tagIds: ['11111111-1111-1111-1111-111111111111'],
      productIds: ['33333333-3333-3333-3333-333333333333'],
      unmatchedTagLabels: ['sandbox refresh'],
      unmatchedProductLabels: [],
      promptVersion: 'v2',
    };

    /**
     * start → the AI card → the `upload` step. Extracted so the BAL-254 W1/W2 tests below do not
     * add a fourth and fifth verbatim copy of this preamble (SonarCloud's new-code duplication
     * gate is <3%, and this block was already repeated across the existing AI tests).
     */
    async function openAiUploadStep(): Promise<ReturnType<typeof userEvent.setup>> {
      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      return user;
    }

    /** Attach the stand-in's file and click Generate (no waiting — the caller decides). */
    async function attachAndClickGenerate(user: ReturnType<typeof userEvent.setup>): Promise<void> {
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
    }

    /** …and wait for the `review` step's AI banner. */
    async function attachAndGenerate(user: ReturnType<typeof userEvent.setup>): Promise<void> {
      await attachAndClickGenerate(user);
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });
    }

    it('the Generate brief CTA is disabled with 0 files', async () => {
      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      expect(screen.getByRole('button', { name: /generate brief/i })).toBeDisabled();
      expect(screen.getByText(/add at least one file to generate a brief/i)).toBeInTheDocument();
    });

    it('a successful generate prefills all four fields and lands on review with the AI banner', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));

      expect(
        await screen.findByText(
          /ai-drafted from your documents — check over everything below/i,
          {},
          { timeout: 4000 }
        )
      ).toBeInTheDocument();
      expect(await screen.findByTestId('rt-viewer')).toHaveTextContent('AI-drafted description');
      expect(screen.getByText(/sandbox refresh/i)).toBeInTheDocument();
    }, 8000);

    it('a failed generate shows the failure banner with Try again / Write it myself instead', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'failed', failureReason: 'unreadable' });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));

      expect(
        await screen.findByText(
          /we couldn't draft a brief from these files/i,
          {},
          { timeout: 4000 }
        )
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
      const writeItMyself = screen.getByRole('button', { name: /write it myself instead/i });
      expect(writeItMyself).toBeInTheDocument();

      await user.click(writeItMyself);
      // Advances to the manual (fields) screen with documents untouched.
      expect(screen.getByLabelText(/project title/i)).toBeInTheDocument();
    }, 8000);

    it('Regenerate without edits runs immediately (no confirm dialog)', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

      mockStartBrief.mockClear();
      await user.click(screen.getByRole('button', { name: /regenerate/i }));

      expect(screen.queryByText(/regenerate the brief\?/i)).not.toBeInTheDocument();
      expect(mockStartBrief).toHaveBeenCalled();
    }, 8000);

    it('Regenerate with edits opens the confirm dialog, and confirming re-runs it', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

      // Edit the title via the shared fields screen, then come back to review.
      await user.click(screen.getAllByRole('button', { name: /^edit$/i })[0] as HTMLElement);
      await user.clear(screen.getByLabelText(/project title/i));
      await user.type(screen.getByLabelText(/project title/i), 'A human-edited title');
      await user.click(screen.getByRole('button', { name: /^review/i }));

      mockStartBrief.mockClear();
      await user.click(screen.getByRole('button', { name: /regenerate/i }));

      expect(screen.getByText(/regenerate the brief\?/i)).toBeInTheDocument();
      expect(mockStartBrief).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: /^regenerate$/i }));
      expect(mockStartBrief).toHaveBeenCalled();
    }, 8000);

    // Shared prefix for the "Change source documents" round-trip tests below: a generated brief,
    // then back on the upload step it came from.
    async function generateThenChangeSourceDocuments(
      user: ReturnType<typeof userEvent.setup>
    ): Promise<void> {
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });
      await user.click(screen.getByRole('button', { name: /change source documents/i }));
    }

    it('⚠ Generate on the upload step asks before replacing edits, naming the updated documents', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });
      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });
      await user.click(screen.getAllByRole('button', { name: /^edit$/i })[0] as HTMLElement);
      await user.clear(screen.getByLabelText(/project title/i));
      await user.type(screen.getByLabelText(/project title/i), 'A human-edited title');
      await user.click(screen.getByRole('button', { name: /^review/i }));
      await user.click(screen.getByRole('button', { name: /change source documents/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));

      mockStartBrief.mockClear();
      await user.click(screen.getByRole('button', { name: /generate brief/i }));

      expect(screen.getByText(/regenerate the brief\?/i)).toBeInTheDocument();
      expect(screen.getByText(/a new draft from your updated documents/i)).toBeInTheDocument();
      expect(mockStartBrief).not.toHaveBeenCalled();
      expect(mockTrack).not.toHaveBeenCalledWith(
        PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED,
        expect.objectContaining({ is_regenerate: false, document_count: 2 })
      );

      await user.click(screen.getByRole('button', { name: /^regenerate$/i }));
      expect(mockStartBrief).toHaveBeenCalledTimes(1);
      expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED, {
        document_count: 2,
        is_regenerate: true,
      });
    }, 12000);

    it('⚠ Back to review after a failed regenerate shows the brief, not the failure', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });
      const user = userEvent.setup();
      renderPanel();
      await generateThenChangeSourceDocuments(user);

      mockGetBrief.mockResolvedValue({ status: 'failed', failureReason: 'unreadable' });
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/we couldn't draft a brief from these files/i, {}, { timeout: 4000 });

      await user.click(screen.getByRole('button', { name: /back to review/i }));

      expect(screen.getByText(/ai-drafted from your documents/i)).toBeInTheDocument();
      expect(screen.queryByText(/couldn't regenerate/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/we couldn't draft a brief/i)).not.toBeInTheDocument();
    }, 12000);

    it('Back to review is disabled while a regenerate runs', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });
      const user = userEvent.setup();
      renderPanel();
      await generateThenChangeSourceDocuments(user);
      expect(screen.getByRole('button', { name: /back to review/i })).toBeEnabled();

      mockGetBrief.mockResolvedValue({ status: 'pending' });
      await user.click(screen.getByRole('button', { name: /generate brief/i }));

      expect(screen.getByRole('button', { name: /back to review/i })).toBeDisabled();
    }, 12000);

    it('the upload step goes back to plain Back once the documents change', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });
      const user = userEvent.setup();
      renderPanel();
      await generateThenChangeSourceDocuments(user);

      await user.click(screen.getByRole('button', { name: /attach test file/i }));

      expect(screen.queryByRole('button', { name: /back to review/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^back$/i })).toBeEnabled();
    }, 12000);

    it('submit sends source: "ai" for a request generated via the AI path', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => {
        expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ source: 'ai' }));
      });
    }, 8000);

    it('an AI-generated submit carries the AI product counts and the prompt version', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledWith(
          PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED,
          expect.objectContaining({
            method: 'ai',
            ai_products_suggested: 1,
            ai_products_kept: 1,
            products_added: 0,
            products_removed: 0,
            brief_prompt_version: 'v2',
          })
        );
      });
    }, 8000);

    // ── F14 — `source` must follow the path the user ACTUALLY took ────────────────────────
    it('⚠ trying the AI path and then writing it by hand submits source: "manual"', async () => {
      const user = userEvent.setup();
      renderPanel();

      // Into the AI path…
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      expect(
        screen.getByRole('heading', { name: /upload your project docs/i })
      ).toBeInTheDocument();

      // …then back out and write it by hand. `handleSelectManual` used to leave `source` at
      // 'ai', so this draft was recorded as AI-generated and rendered the AI provenance banner.
      await user.click(screen.getByRole('button', { name: /^back$/i }));
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
      await user.type(
        screen.getByLabelText(/project description/i),
        'Rebuild our lead routing in Flow.'
      );
      await user.click(screen.getByRole('button', { name: /^review/i }));

      expect(screen.queryByText(/ai-drafted from your documents/i)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Submit request' }));
      await waitFor(() => {
        expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ source: 'manual' }));
      });
    }, 8000);

    // ── F16 — the attached files stay on screen, so the failure copy stays true ────────────
    it('⚠ the uploader stays mounted while generating, and is still there after a failure', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'pending' });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));

      // The wait state is showing…
      expect(
        await screen.findByText(/reading your documents/i, {}, { timeout: 4000 })
      ).toBeInTheDocument();
      // …and the uploader is STILL MOUNTED behind it. Unmounting it dropped its internal row
      // state, so the post-failure screen showed an empty dropzone under a banner that says
      // "Your files are still attached."
      expect(screen.getByRole('button', { name: /attach test file/i })).toBeInTheDocument();

      mockGetBrief.mockResolvedValue({ status: 'failed', failureReason: 'timed_out' });
      expect(
        await screen.findByText(/this is taking longer than expected/i, {}, { timeout: 6000 })
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /attach test file/i })).toBeInTheDocument();
    }, 12000);

    // ── W1 — "Change source documents" must not land on an empty dropzone ─────────────────
    it('⚠ "Change source documents" re-seeds the uploader from the draft, and a new file APPENDS', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });

      const user = await openAiUploadStep();
      expect(screen.getByText('seeded: 0')).toBeInTheDocument();
      await attachAndGenerate(user);

      // Back to `upload` — which UNMOUNTS and remounts the uploader. It used to come back empty
      // while the draft still held the file, and the next attach REPLACED rather than appended,
      // silently dropping the original from the parse input and the request's attachments.
      await user.click(screen.getByRole('button', { name: /change source documents/i }));
      expect(await screen.findByText('seeded: 1')).toBeInTheDocument();
      expect(screen.getByText('rfp-0.pdf')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));

      await waitFor(() =>
        expect(mockStartBrief).toHaveBeenLastCalledWith({
          documents: [
            expect.objectContaining({ r2Key: 'project-documents/c/u/k0' }),
            expect.objectContaining({ r2Key: 'project-documents/c/u/k1' }),
          ],
        })
      );
    }, 12000);

    it("the manual step's uploader is seeded too (review → Edit keeps the attachments)", async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });

      const user = await openAiUploadStep();
      await attachAndGenerate(user);

      await user.click(screen.getAllByRole('button', { name: /^edit$/i })[0] as HTMLElement);

      expect(await screen.findByText('seeded: 1')).toBeInTheDocument();
    }, 12000);

    // ── W2 — leaving the AI path must abandon the generation ──────────────────────────────
    it('⚠ a LATE success cannot overwrite a hand-typed draft after the user switched to manual', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      // The first poll HANGS — it is still in flight when the user walks away, and only resolves
      // once the test releases it. That is the exact shape of the race: `isFlowActive` (F5) is
      // still true here, because the drawer is open and the step is not `done`.
      let releasePoll: ((value: unknown) => void) | undefined;
      const pending = new Promise((resolve) => {
        releasePoll = resolve;
      });
      mockGetBrief.mockReturnValueOnce(pending);
      mockGetBrief.mockResolvedValue({ status: 'pending' });

      const user = await openAiUploadStep();
      await attachAndClickGenerate(user);
      await screen.findByText(/reading your documents/i, {}, { timeout: 4000 });
      await waitFor(() => expect(mockGetBrief).toHaveBeenCalled(), { timeout: 4000 });

      // Leave the AI path: back to `start`, then "I'll write it myself".
      await user.click(screen.getByRole('button', { name: /change entry method/i }));
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      await user.type(screen.getByLabelText(/project title/i), 'My own title');

      // …and only NOW does the parse land.
      releasePoll?.({ status: 'succeeded', draft: AI_DRAFT });
      await new Promise((resolve) => setTimeout(resolve, 50));

      // Still on `manual`, still the hand-typed draft, no forced navigation to `review`.
      expect(screen.getByLabelText(/project title/i)).toHaveValue('My own title');
      expect(screen.queryByTestId('rt-viewer')).not.toBeInTheDocument();
      expect(screen.queryByText(/ai-drafted from your documents/i)).not.toBeInTheDocument();
    }, 12000);

    // ── F5 — submit is not live while a regenerate is rewriting the draft ─────────────────
    it('⚠ Submit is disabled during a regenerate', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

      expect(screen.getByRole('button', { name: 'Submit request' })).not.toBeDisabled();

      // Regenerate, and keep the second parse pending.
      mockGetBrief.mockResolvedValue({ status: 'pending' });
      await user.click(screen.getByRole('button', { name: /regenerate/i }));

      // Submitting here used to reach `done`, and the late success then repopulated the
      // just-cleared draft and dragged the user back to `review`.
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Submit request' })).toBeDisabled();
      });
      expect(mockSubmit).not.toHaveBeenCalled();
    }, 12000);

    // An AI draft lands on `review` directly, where there are no inline field errors — a
    // disabled Submit must say why and offer the way out.
    it('⚠ an over-limit AI draft disables Submit WITH the reason, and "Edit brief" opens the editor', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({
        status: 'succeeded',
        draft: { ...AI_DRAFT, descriptionHtml: `<p>${'x'.repeat(4001)}</p>` },
      });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

      expect(screen.getByRole('button', { name: 'Submit request' })).toBeDisabled();
      expect(screen.getByText(/Keep your brief under 4,000 characters\./)).toBeInTheDocument();
      expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_REVIEW_BLOCKED, {
        expert_id: EXPERT_PROFILE_ID,
        entry_point: 'profile',
        reason: 'description_too_long',
        method: 'ai',
      });

      await user.click(screen.getByRole('button', { name: 'Edit brief' }));

      // On `manual` with the inline error already showing, and the cursor in the description
      // that is over the limit — not the title.
      expect(screen.getByLabelText(/project title/i)).toHaveValue('AI-drafted title');
      expect(screen.getByText(/Keep your brief under 4,000 characters\./)).toBeInTheDocument();
      expect(screen.getByLabelText('Project description')).toHaveFocus();
    }, 12000);

    it('a submittable AI draft shows no blocker', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_DRAFT });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

      expect(screen.getByRole('button', { name: 'Submit request' })).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Edit brief' })).not.toBeInTheDocument();
      expect(mockTrack).not.toHaveBeenCalledWith(
        PROJECT_EVENTS.PROJECT_REVIEW_BLOCKED,
        expect.anything()
      );
    }, 12000);

    // Closing does not unmount the panel, so a reopen renders once with the pre-close `review`
    // step before the open effect redirects — the event must not fire for that stale render.
    it('⚠ a blocked review closed and reopened fires PROJECT_REVIEW_BLOCKED exactly once', async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({
        status: 'succeeded',
        draft: { ...AI_DRAFT, descriptionHtml: `<p>${'x'.repeat(4001)}</p>` },
      });

      const user = userEvent.setup();
      const { rerender } = renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

      rerender(<ProjectRequestPanel open={false} onClose={vi.fn()} {...BASE_PROPS} />);
      rerender(<ProjectRequestPanel open onClose={vi.fn()} {...BASE_PROPS} />);

      const blocked = mockTrack.mock.calls.filter(
        ([event]) => event === PROJECT_EVENTS.PROJECT_REVIEW_BLOCKED
      );
      expect(blocked).toHaveLength(1);
    }, 12000);

    it("the summary's own Edit link still opens the editor with focus on the title", async () => {
      mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
      mockGetBrief.mockResolvedValue({
        status: 'succeeded',
        draft: { ...AI_DRAFT, descriptionHtml: `<p>${'x'.repeat(4001)}</p>` },
      });

      const user = userEvent.setup();
      renderPanel();
      await user.click(screen.getByRole('button', { name: /upload docs/i }));
      await user.click(screen.getByRole('button', { name: /attach test file/i }));
      await user.click(screen.getByRole('button', { name: /generate brief/i }));
      await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

      // Fix via the blocker, return to review, then use the summary's Edit link: the
      // description-focus request must not leak into this second visit.
      await user.click(screen.getByRole('button', { name: 'Edit brief' }));
      expect(screen.getByLabelText('Project description')).toHaveFocus();
      await user.clear(screen.getByLabelText('Project description'));
      await user.type(screen.getByLabelText('Project description'), 'A short brief that fits.');
      await user.click(screen.getByRole('button', { name: /^review/i }));
      await user.click(screen.getAllByRole('button', { name: /^edit$/i })[0] as HTMLElement);

      expect(screen.getByLabelText(/project title/i)).toHaveFocus();
    }, 12000);
  });

  // ── AC#6: contract + mount-mode coverage ──────────────────────────────

  describe('context-free mode (no expertProfileId / expert)', () => {
    const CONTEXT_FREE_PROPS = {
      entryPoint: 'direct' as const,
      projectTaxonomies: TAXONOMIES,
    };

    function renderContextFree(
      overrides: Partial<React.ComponentProps<typeof ProjectRequestPanel>> = {}
    ) {
      return render(
        <ProjectRequestPanel open onClose={vi.fn()} {...CONTEXT_FREE_PROPS} {...overrides} />
      );
    }

    it('omits the expert name from the start heading', () => {
      renderContextFree();
      // The visible start-step <h2> reads "Start a project" with no expert name.
      // (The drawer also renders an sr-only SheetTitle with the same text, so
      // assert there is no expert-bound "…with {name}" variant instead.)
      expect(screen.getAllByRole('heading', { name: /^start a project$/i }).length).toBeGreaterThan(
        0
      );
      expect(
        screen.queryByRole('heading', { name: /start a project with/i })
      ).not.toBeInTheDocument();
    });

    it('shows a static "Find me an expert" block with nothing to choose', async () => {
      const user = userEvent.setup();
      renderContextFree();
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

      expect(screen.getByText('Find me an expert')).toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /get matched with someone else|send to .* instead/i })
      ).not.toBeInTheDocument();
      expect(screen.getByText('Helps your expert scope and price the work.')).toBeInTheDocument();
    });

    it('reads a stored context-free Direct draft as Match and submits sendTo:match with no expertProfileId', async () => {
      globalThis.localStorage.setItem(
        'balo:project-draft:entry:direct',
        JSON.stringify({ routing: 'direct' })
      );
      const user = userEvent.setup();
      renderContextFree();
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      await user.type(screen.getByLabelText(/project title/i), 'Need help scoping');
      await user.type(
        screen.getByLabelText(/project description/i),
        'We need help scoping a Salesforce build.'
      );
      await user.click(screen.getByRole('button', { name: /^review/i }));
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => {
        expect(mockSubmit).toHaveBeenCalledWith(
          expect.objectContaining({ sendTo: 'match', title: 'Need help scoping' })
        );
      });
      const payload = mockSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload).not.toHaveProperty('expertProfileId');
    });

    it('autosaves to the entry-scoped key (not an expert key)', async () => {
      const user = userEvent.setup();
      renderContextFree();
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      await user.type(screen.getByLabelText(/project title/i), 'Context-free draft');

      await waitFor(() => {
        const raw = globalThis.localStorage.getItem('balo:project-draft:entry:direct');
        expect(raw).toContain('Context-free draft');
      });
    });

    // A context-free mount fires the funnel events too, with exactly `entry_point` and no
    // `expert_id` key (there is none to carry).
    it('fires PROJECT_DRAWER_OPENED with exactly entry_point and no expert_id', () => {
      renderContextFree();
      expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_DRAWER_OPENED, {
        entry_point: 'direct',
      });
      const [, payload] = mockTrack.mock.calls.find(
        ([event]) => event === PROJECT_EVENTS.PROJECT_DRAWER_OPENED
      ) as [string, Record<string, unknown>];
      expect(payload).not.toHaveProperty('expert_id');
    });

    it('fires PROJECT_STEP_VIEWED and PROJECT_REQUEST_SUBMITTED without an expert_id key', async () => {
      const user = userEvent.setup();
      renderContextFree();
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));

      const stepCalls = mockTrack.mock.calls.filter(
        ([event]) => event === PROJECT_EVENTS.PROJECT_STEP_VIEWED
      ) as [string, Record<string, unknown>][];
      const manualStepCall = stepCalls.find(([, payload]) => payload.step === 'manual');
      expect(manualStepCall?.[1]).toEqual({ entry_point: 'direct', step: 'manual' });

      await user.type(screen.getByLabelText(/project title/i), 'Need help scoping');
      await user.type(
        screen.getByLabelText(/project description/i),
        'We need help scoping a Salesforce build.'
      );
      await user.click(screen.getByRole('button', { name: /^review/i }));
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => expect(mockSubmit).toHaveBeenCalled());
      const submittedCall = mockTrack.mock.calls.find(
        ([event]) => event === PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED
      ) as [string, Record<string, unknown>];
      expect(submittedCall[1]).not.toHaveProperty('expert_id');
      expect(submittedCall[1]).toMatchObject({ entry_point: 'direct', send_to: 'match' });
    });

    it('self-loads taxonomies on open when projectTaxonomies is omitted', async () => {
      const user = userEvent.setup();
      render(<ProjectRequestPanel open onClose={vi.fn()} entryPoint="direct" />);

      await waitFor(() => expect(mockRefetch).toHaveBeenCalledTimes(1));

      // The self-loaded options render in the picker on the manual step; the
      // browse list is an overlay popup, so open the picker first.
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      await user.click(await screen.findByPlaceholderText('Filter project types…'));
      expect(
        await screen.findByRole('button', { name: 'New Salesforce Implementation' })
      ).toBeInTheDocument();
    });
  });

  // ── BAL-582 (§3b/§3c, D1) — the home mount: hero seed application + the signed-out auth gate ──
  describe('home mount (BAL-582)', () => {
    const SALES_CLOUD_ID = '33333333-3333-3333-3333-333333333333';
    const SERVICE_CLOUD_ID = '44444444-4444-4444-4444-444444444444';
    const HOME_TAXONOMIES: ProjectRequestTaxonomies = {
      tags: TAXONOMIES.tags,
      products: {
        groups: [
          {
            id: 'c1',
            name: 'Core Clouds',
            items: [
              { id: SALES_CLOUD_ID, name: 'Sales Cloud' },
              { id: SERVICE_CLOUD_ID, name: 'Service Cloud' },
            ],
          },
        ],
      },
    };
    const HOME_KEY = 'balo:project-draft:entry:home';
    const AI_BRIEF_WITH_UNMATCHED = {
      title: 'AI-drafted title',
      descriptionHtml: '<p>AI-drafted description</p>',
      tagIds: [],
      productIds: [],
      unmatchedTagLabels: ['sandbox refresh'],
      unmatchedProductLabels: [],
    };

    function renderHome(overrides: Partial<React.ComponentProps<typeof ProjectRequestPanel>> = {}) {
      return render(
        <ProjectRequestPanel
          open
          onClose={vi.fn()}
          entryPoint="home"
          projectTaxonomies={HOME_TAXONOMIES}
          {...overrides}
        />
      );
    }

    it('fires DRAWER_OPENED once with entry_point home, and STEP_VIEWED once for manual (never start)', () => {
      renderHome({ seed: { title: 'x' } });

      const openCalls = mockTrack.mock.calls.filter(
        ([event]) => event === PROJECT_EVENTS.PROJECT_DRAWER_OPENED
      );
      expect(openCalls).toHaveLength(1);
      expect(openCalls[0]?.[1]).toEqual({ entry_point: 'home' });

      const stepCalls = mockTrack.mock.calls.filter(
        ([event]) => event === PROJECT_EVENTS.PROJECT_STEP_VIEWED
      ) as [string, Record<string, unknown>][];
      expect(stepCalls).toHaveLength(1);
      expect(stepCalls[0]?.[1]).toEqual({ entry_point: 'home', step: 'manual' });
      expect(stepCalls.some(([, payload]) => payload.step === 'start')).toBe(false);
    });

    it('a fresh stored home draft carrying routing "direct" offers no toggle and submits match', async () => {
      globalThis.localStorage.setItem(
        HOME_KEY,
        JSON.stringify({ routing: 'direct', title: 'Stored home brief', savedAt: Date.now() })
      );
      const user = userEvent.setup();
      renderHome({ resumeDraft: true });
      expect(screen.getByLabelText(/project title/i)).toHaveValue('Stored home brief');
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /instead/i })).not.toBeInTheDocument();

      await user.type(screen.getByLabelText(/project description/i), 'We need a rollout.');
      await waitFor(() =>
        expect(JSON.parse(globalThis.localStorage.getItem(HOME_KEY) ?? '{}')).toMatchObject({
          routing: 'match',
          title: 'Stored home brief',
        })
      );
      await user.click(screen.getByRole('button', { name: /^review/i }));
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => expect(mockSubmit).toHaveBeenCalled());
      expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ sendTo: 'match' }));
      const payload = mockSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload).not.toHaveProperty('expertProfileId');
      expect(mockTrack).toHaveBeenCalledWith(
        PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED,
        expect.objectContaining({ send_to: 'match', entry_point: 'home' })
      );
    });

    describe('seed application (§3b/§3c)', () => {
      it('a title seed opens at manual, filled, with Match copy', () => {
        renderHome({ seed: { title: 'Migrate us from HubSpot' } });
        expect(screen.getByLabelText(/project title/i)).toHaveValue('Migrate us from HubSpot');
        expect(screen.getByText('Find me an expert')).toBeInTheDocument();
        expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      });

      it('a description seed fills the editor', () => {
        renderHome({ seed: { descriptionText: 'We need a Data Cloud rollout.' } });
        expect(screen.getByLabelText(/project description/i)).toHaveValue(
          'We need a Data Cloud rollout.'
        );
      });

      it('a products-only seed opens at manual', () => {
        renderHome({ seed: { productIds: [SALES_CLOUD_ID] } });
        expect(screen.getByLabelText(/project title/i)).toBeInTheDocument();
      });

      it('no seed opens at start', () => {
        renderHome();
        expect(
          screen.getAllByRole('heading', { name: /^start a project$/i }).length
        ).toBeGreaterThan(0);
      });

      // ── A NEW search starts a fresh request; an in-drawer notice offers Undo ──────────────
      const STALE_HOME_DRAFT = {
        title: 'Old project title',
        descriptionHtml: '<p>An older, unrelated brief.</p>',
        productIds: [SALES_CLOUD_ID],
        documents: [
          {
            r2Key: 'project-documents/c/u/old',
            fileName: 'old-rfp.pdf',
            contentType: 'application/pdf',
            sizeBytes: 2048,
          },
        ],
        timeline: '6 weeks',
      };

      function storeDraft(draft: Record<string, unknown>): void {
        globalThis.localStorage.setItem(
          HOME_KEY,
          JSON.stringify({ ...draft, savedAt: Date.now() })
        );
      }

      /** The home mount, for a `rerender` close → reopen with a (possibly different) seed. */
      function homePanel(open: boolean, seed?: ProjectRequestSeed): React.JSX.Element {
        return (
          <ProjectRequestPanel
            open={open}
            onClose={vi.fn()}
            entryPoint="home"
            projectTaxonomies={HOME_TAXONOMIES}
            seed={seed}
          />
        );
      }

      const titleField = (): HTMLElement => screen.getByLabelText(/project title/i);
      const briefField = (): HTMLElement => screen.getByLabelText(/project description/i);
      const notice = (): HTMLElement | null => screen.queryByText(NEW_REQUEST_NOTICE_COPY.message);
      const undoButton = (): HTMLElement =>
        screen.getByRole('button', { name: NEW_REQUEST_NOTICE_COPY.undoLabel });

      it('a NEW search starts a fresh request — nothing from the earlier draft carries over', () => {
        storeDraft(STALE_HOME_DRAFT);
        renderHome({ seed: { title: 'Migrate from Tableau' } });

        expect(titleField()).toHaveValue('Migrate from Tableau');
        expect(briefField()).toHaveValue('');
        expect(screen.getByLabelText(/timeline/i)).toHaveValue('');
        expect(screen.getByText('seeded: 0')).toBeInTheDocument();
        expect(screen.queryByText('old-rfp.pdf')).not.toBeInTheDocument();
        expect(screen.queryByText('Sales Cloud')).not.toBeInTheDocument();
        expect(notice()).toBeInTheDocument();
        expect(toast).not.toHaveBeenCalled();
        // ⚠ `role="status"` — a screen-reader user gets no other cue this happened.
        expect(notice()?.closest('[role="status"]')).not.toBeNull();
        // Evidence for whether "a new search takes precedence" is the right call: fires once,
        // for THIS appearance, never on every render while shown.
        expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_NEW_REQUEST_NOTICE_SHOWN, {
          entry_point: 'home',
        });
        expect(
          mockTrack.mock.calls.filter(
            ([event]) => event === PROJECT_EVENTS.PROJECT_NEW_REQUEST_NOTICE_SHOWN
          )
        ).toHaveLength(1);
      });

      it('Undo in the drawer restores the earlier draft whole — its files in a remounted uploader too, refocuses the title, and fires UNDO_CLICKED', async () => {
        const user = userEvent.setup();
        storeDraft(STALE_HOME_DRAFT);
        renderHome({ seed: { title: 'Migrate from Tableau' } });
        mockTrack.mockClear();

        await user.click(undoButton());

        expect(titleField()).toHaveValue('Old project title');
        expect(briefField()).toHaveValue('An older, unrelated brief.');
        expect(screen.getByLabelText(/timeline/i)).toHaveValue('6 weeks');
        expect(screen.getByText('seeded: 1')).toBeInTheDocument();
        expect(screen.getByText('old-rfp.pdf')).toBeInTheDocument();
        expect(screen.getByText('Sales Cloud')).toBeInTheDocument();
        expect(notice()).not.toBeInTheDocument();
        // ⚠ `ProjectRequestDrawerBody` is `key={revision}`, so Undo remounts the WHOLE body —
        // unmounting the Undo button focus had just landed on. Without the title-focus effect
        // also keying on `revision`, focus fell to the drawer container and stayed there; it must
        // land back on the (now brand new) title field instead.
        expect(titleField()).toHaveFocus();
        expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_NEW_REQUEST_UNDO_CLICKED, {
          entry_point: 'home',
        });
      });

      it('after an Undo, reopening with the same search continues the restored draft', async () => {
        const user = userEvent.setup();
        storeDraft(STALE_HOME_DRAFT);
        const { rerender } = renderHome({ seed: { title: 'Migrate from Tableau' } });
        await user.click(undoButton());

        rerender(homePanel(false, { title: 'Migrate from Tableau' }));
        rerender(homePanel(true, { title: 'Migrate from Tableau' }));

        expect(titleField()).toHaveValue('Old project title');
        expect(notice()).not.toBeInTheDocument();
      });

      it('Dismiss hides the notice, keeps the fresh request, and fires DISMISSED', async () => {
        const user = userEvent.setup();
        storeDraft(STALE_HOME_DRAFT);
        renderHome({ seed: { title: 'Migrate from Tableau' } });
        mockTrack.mockClear();

        await user.click(
          screen.getByRole('button', { name: NEW_REQUEST_NOTICE_COPY.dismissLabel })
        );

        expect(notice()).not.toBeInTheDocument();
        expect(titleField()).toHaveValue('Migrate from Tableau');
        expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_NEW_REQUEST_DISMISSED, {
          entry_point: 'home',
        });
        expect(mockTrack).not.toHaveBeenCalledWith(
          PROJECT_EVENTS.PROJECT_NEW_REQUEST_UNDO_CLICKED,
          expect.anything()
        );
      });

      it('the Undo offer lapses once the visitor adds to the fresh request', async () => {
        const user = userEvent.setup();
        storeDraft(STALE_HOME_DRAFT);
        renderHome({ seed: { title: 'Migrate from Tableau' } });

        await user.type(briefField(), 'Dashboards first.');

        expect(notice()).not.toBeInTheDocument();
      });

      it('the Undo offer lapses when the drawer closes', () => {
        storeDraft(STALE_HOME_DRAFT);
        const { rerender } = renderHome({ seed: { title: 'Migrate from Tableau' } });
        expect(notice()).toBeInTheDocument();

        rerender(homePanel(false, { title: 'Migrate from Tableau' }));
        rerender(homePanel(true, { title: 'Migrate from Tableau' }));

        expect(notice()).not.toBeInTheDocument();
        expect(titleField()).toHaveValue('Migrate from Tableau');
      });

      it('a LONG new search (description seed) leaves no stale title behind', () => {
        storeDraft(STALE_HOME_DRAFT);
        const brief = `We need to move every Tableau dashboard to CRM Analytics ${'x'.repeat(80)}`;
        renderHome({ seed: { descriptionText: brief } });

        expect(titleField()).toHaveValue('');
        expect(briefField()).toHaveValue(brief);
      });

      it('the search that started a draft continues it on a later visit, even after its title was edited', () => {
        storeDraft({
          ...STALE_HOME_DRAFT,
          title: 'Edited in the panel',
          seededFrom: { text: 'Migrate CPQ', productIds: [] },
        });
        renderHome({ seed: { title: 'Migrate CPQ' } });

        expect(titleField()).toHaveValue('Edited in the panel');
        expect(briefField()).toHaveValue('An older, unrelated brief.');
        expect(screen.getByText('old-rfp.pdf')).toBeInTheDocument();
        expect(notice()).not.toBeInTheDocument();
      });

      it('a draft no search started, already titled with this search, continues', () => {
        storeDraft(STALE_HOME_DRAFT);
        renderHome({ seed: { title: 'Old project title' } });

        expect(briefField()).toHaveValue('An older, unrelated brief.');
        expect(notice()).not.toBeInTheDocument();
      });

      it('continuing a draft no search started ADOPTS the search — a later title edit then survives', async () => {
        const user = userEvent.setup();
        storeDraft(STALE_HOME_DRAFT);
        const { rerender } = renderHome({ seed: { title: 'Old project title' } });
        await user.clear(titleField());
        await user.type(titleField(), 'Renamed in the panel');

        rerender(homePanel(false, { title: 'Old project title' }));
        rerender(homePanel(true, { title: 'Old project title' }));

        expect(titleField()).toHaveValue('Renamed in the panel');
        expect(briefField()).toHaveValue('An older, unrelated brief.');
      });

      it('a new search over an EMPTY draft shows no notice — there is nothing to undo', () => {
        renderHome({ seed: { title: 'First ever search' } });
        expect(titleField()).toHaveValue('First ever search');
        expect(notice()).not.toBeInTheDocument();
      });

      it('refining a search whose draft the visitor never touched shows no notice', () => {
        storeDraft({ title: 'Migrate CPQ', seededFrom: { text: 'Migrate CPQ', productIds: [] } });
        renderHome({ seed: { title: 'Migrate CPQ to Revenue Cloud' } });

        expect(titleField()).toHaveValue('Migrate CPQ to Revenue Cloud');
        expect(notice()).not.toBeInTheDocument();
      });

      it("a new search's products are the chips' alone, never the earlier draft's", () => {
        storeDraft(STALE_HOME_DRAFT);
        renderHome({ seed: { title: 'New', productIds: [SERVICE_CLOUD_ID, 'stale-id'] } });

        expect(screen.getByText('Service Cloud')).toBeInTheDocument();
        expect(screen.queryByText('Sales Cloud')).not.toBeInTheDocument();
        expect(screen.getByText('1 selected')).toBeInTheDocument();
      });

      it('the same search with the SAME chips never re-adds a product removed in the panel', () => {
        storeDraft({
          title: 'Migrate CPQ',
          productIds: [],
          seededFrom: { text: 'Migrate CPQ', productIds: [SERVICE_CLOUD_ID] },
        });
        renderHome({ seed: { title: 'Migrate CPQ', productIds: [SERVICE_CLOUD_ID] } });

        expect(screen.queryByText('Service Cloud')).not.toBeInTheDocument();
      });

      it('the same search with CHANGED chips unions the new chips in', () => {
        storeDraft({
          title: 'Migrate CPQ',
          productIds: [SALES_CLOUD_ID],
          seededFrom: { text: 'Migrate CPQ', productIds: [SALES_CLOUD_ID] },
        });
        renderHome({
          seed: { title: 'Migrate CPQ', productIds: [SALES_CLOUD_ID, SERVICE_CLOUD_ID] },
        });

        expect(screen.getByText('Sales Cloud')).toBeInTheDocument();
        expect(screen.getByText('Service Cloud')).toBeInTheDocument();
        expect(screen.getByText('2 selected')).toBeInTheDocument();
      });

      it('chips with an EMPTY search continue the draft: union, filtered to live ids', () => {
        storeDraft({ title: 'Kept', productIds: [SALES_CLOUD_ID] });
        renderHome({ seed: { productIds: [SERVICE_CLOUD_ID, 'stale-id'] } });

        expect(titleField()).toHaveValue('Kept');
        expect(notice()).not.toBeInTheDocument();
        expect(screen.getByText('Sales Cloud')).toBeInTheDocument();
        expect(screen.getByText('Service Cloud')).toBeInTheDocument();
        expect(screen.getByText('2 selected')).toBeInTheDocument();
      });

      it('the self-load path applies seeded products after mockRefetch resolves', async () => {
        mockRefetch.mockResolvedValue(HOME_TAXONOMIES);
        render(
          <ProjectRequestPanel
            open
            onClose={vi.fn()}
            entryPoint="home"
            seed={{ productIds: [SERVICE_CLOUD_ID] }}
          />
        );

        await waitFor(() => expect(mockRefetch).toHaveBeenCalled());
        expect(await screen.findByText('Service Cloud')).toBeInTheDocument();
      });

      it('a reopen with the SAME search keeps panel edits; a CHANGED search starts fresh', async () => {
        const user = userEvent.setup();
        const { rerender } = renderHome({ seed: { title: 'First title' } });
        expect(titleField()).toHaveValue('First title');

        await user.clear(titleField());
        await user.type(titleField(), 'Edited in the panel');

        rerender(homePanel(false, { title: 'First title' }));
        rerender(homePanel(true, { title: 'First title' }));
        expect(titleField()).toHaveValue('Edited in the panel');
        expect(notice()).not.toBeInTheDocument();

        rerender(homePanel(false, { title: 'First title' }));
        rerender(homePanel(true, { title: 'Second title' }));
        expect(titleField()).toHaveValue('Second title');
        expect(notice()).toBeInTheDocument();
      });

      it('a same-search reopen refills a brief the visitor cleared (a cleared editor reads empty)', async () => {
        const user = userEvent.setup();
        const long = `Move every Tableau dashboard to CRM Analytics ${'y'.repeat(90)}`;
        const { rerender } = renderHome({ seed: { descriptionText: long } });
        await user.clear(briefField());
        expect(briefField()).toHaveValue('');

        rerender(homePanel(false, { descriptionText: long }));
        rerender(homePanel(true, { descriptionText: long }));

        expect(briefField()).toHaveValue(long);
      });

      it('picking chips with an EMPTY search is not a new search — the same search still continues', async () => {
        const user = userEvent.setup();
        const { rerender } = renderHome({ seed: { title: 'Same search' } });
        await user.clear(titleField());
        await user.type(titleField(), 'Edited in the panel');

        rerender(homePanel(false, { title: 'Same search' }));
        rerender(homePanel(true, { productIds: [SERVICE_CLOUD_ID] }));
        rerender(homePanel(false, { productIds: [SERVICE_CLOUD_ID] }));
        rerender(homePanel(true, { title: 'Same search' }));

        expect(titleField()).toHaveValue('Edited in the panel');
        expect(notice()).not.toBeInTheDocument();
      });

      it("an Undo before the taxonomy self-loads keeps the earlier draft's products", async () => {
        const user = userEvent.setup();
        storeDraft(STALE_HOME_DRAFT);
        let resolveTaxonomies: (value: ProjectRequestTaxonomies) => void = () => {};
        mockRefetch.mockReturnValue(
          new Promise<ProjectRequestTaxonomies>((resolve) => {
            resolveTaxonomies = resolve;
          })
        );
        render(
          <ProjectRequestPanel
            open
            onClose={vi.fn()}
            entryPoint="home"
            seed={{ title: 'New', productIds: [SERVICE_CLOUD_ID] }}
          />
        );

        await user.click(undoButton());
        await act(async () => {
          resolveTaxonomies(HOME_TAXONOMIES);
        });

        expect(await screen.findByText('Sales Cloud')).toBeInTheDocument();
        expect(screen.queryByText('Service Cloud')).not.toBeInTheDocument();
      });

      it("a late upload from the REPLACED draft's uploader never lands in the fresh request", async () => {
        const stored = (): { title?: string; documents?: MockDoc[] } =>
          JSON.parse(globalThis.localStorage.getItem(HOME_KEY) ?? '{}');
        const late = {
          r2Key: 'project-documents/c/u/late',
          fileName: 'late.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1,
        };
        // An upload starts on this open, and the drawer closes before it finishes: the unmounted
        // uploader keeps its last-rendered `onDocumentsChange`.
        const { rerender } = renderHome({ seed: { title: 'First search' } });
        const replaced = mockUploaderHandlers.at(-1);
        rerender(homePanel(false, { title: 'First search' }));

        // A new search starts a fresh request; then the orphaned upload finishes.
        rerender(homePanel(true, { title: 'Second search' }));
        const current = mockUploaderHandlers.at(-1);
        expect(current).not.toBe(replaced);
        act(() => replaced?.([late]));
        await waitFor(() => expect(stored().title).toBe('Second search'));
        expect(stored().documents).toEqual([]);

        // The fresh request's own uploader still publishes normally.
        act(() => current?.([late]));
        await waitFor(() => expect(stored().documents).toEqual([late]));
      });

      it("a fresh request never shows the earlier AI brief's unmatched-label hints or AI edit events", async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_BRIEF_WITH_UNMATCHED });
        const user = userEvent.setup();
        const { rerender } = renderHome();
        await user.click(screen.getByRole('button', { name: /upload docs/i }));
        await user.click(screen.getByRole('button', { name: /attach test file/i }));
        await user.click(screen.getByRole('button', { name: /generate brief/i }));
        expect(
          await screen.findByText(/sandbox refresh/i, {}, { timeout: 4000 })
        ).toBeInTheDocument();

        rerender(homePanel(false));
        rerender(homePanel(true, { title: 'Tableau migration' }));
        expect(mockTrack).not.toHaveBeenCalledWith(
          PROJECT_EVENTS.PROJECT_AI_FIELDS_EDITED,
          expect.anything()
        );
        await user.type(briefField(), 'Rebuild our lead routing in Flow.');
        await user.click(screen.getByRole('button', { name: /^review/i }));
        expect(await screen.findByText('Tableau migration')).toBeInTheDocument();
        expect(screen.queryByText(/sandbox refresh/i)).not.toBeInTheDocument();
      }, 12000);

      it('Undo brings back the earlier AI brief with its unmatched-label hints', async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_BRIEF_WITH_UNMATCHED });
        const user = userEvent.setup();
        const { rerender } = renderHome();
        await user.click(screen.getByRole('button', { name: /upload docs/i }));
        await user.click(screen.getByRole('button', { name: /attach test file/i }));
        await user.click(screen.getByRole('button', { name: /generate brief/i }));
        await screen.findByText(/sandbox refresh/i, {}, { timeout: 4000 });

        rerender(homePanel(false));
        rerender(homePanel(true, { title: 'Tableau migration' }));
        await user.click(undoButton());
        await user.click(screen.getByRole('button', { name: /^review/i }));

        expect(await screen.findByText(/sandbox refresh/i)).toBeInTheDocument();
      }, 12000);

      // ⚠⚠ `unmatchedLabelsFor` gates on `draft.source === 'ai'` at the READ site, which is enough
      // for a draft that STAYS manual after a fresh start — but re-selecting AI on that SAME fresh
      // draft (no Undo) walks `source` back to `'ai'` on top of whatever `useAiBriefFlow` still
      // had in memory. Before `clearAiState`, that resurrected the PREVIOUS generation's
      // unmatched-label hints and fired bogus `PROJECT_AI_FIELDS_EDITED` events for a draft
      // nothing had been generated for yet.
      it('re-selecting AI on a fresh draft (no Undo) shows no stale unmatched-label hints and fires no bogus PROJECT_AI_FIELDS_EDITED', async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_BRIEF_WITH_UNMATCHED });
        const user = userEvent.setup();
        const { rerender } = renderHome();
        await user.click(screen.getByRole('button', { name: /upload docs/i }));
        await user.click(screen.getByRole('button', { name: /attach test file/i }));
        await user.click(screen.getByRole('button', { name: /generate brief/i }));
        await screen.findByText(/sandbox refresh/i, {}, { timeout: 4000 });

        // A fresh search: lands on `manual` with the new seed, `source` reset to `'manual'`.
        rerender(homePanel(false));
        rerender(homePanel(true, { title: 'Tableau migration' }));
        expect(titleField()).toHaveValue('Tableau migration');
        mockTrack.mockClear();

        // "Change entry method" (manual step) → "Upload docs" (start step) — re-selects AI on the
        // SAME fresh draft, WITHOUT going through Undo.
        await user.click(screen.getByRole('button', { name: /change entry method/i }));
        await user.click(screen.getByRole('button', { name: /upload docs/i }));

        expect(
          screen.getByRole('heading', { name: /upload your project docs/i })
        ).toBeInTheDocument();
        expect(screen.queryByText(/sandbox refresh/i)).not.toBeInTheDocument();
        expect(mockTrack).not.toHaveBeenCalledWith(
          PROJECT_EVENTS.PROJECT_AI_FIELDS_EDITED,
          expect.anything()
        );
      }, 12000);

      it('choosing AI again from "Change entry method" returns to the generated brief', async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_BRIEF_WITH_UNMATCHED });
        const user = userEvent.setup();
        renderHome();
        await user.click(screen.getByRole('button', { name: /upload docs/i }));
        await user.click(screen.getByRole('button', { name: /attach test file/i }));
        await user.click(screen.getByRole('button', { name: /generate brief/i }));
        await screen.findByText(/sandbox refresh/i, {}, { timeout: 4000 });

        await user.click(screen.getByRole('button', { name: /^back$/i }));
        await user.click(screen.getByRole('button', { name: /change entry method/i }));
        await user.click(screen.getByRole('button', { name: /upload docs/i }));

        expect(await screen.findByText(/sandbox refresh/i)).toBeInTheDocument();
        expect(mockStartBrief).toHaveBeenCalledTimes(1);
      }, 12000);

      it('"Change source documents" offers Back to review, which keeps the brief', async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: AI_BRIEF_WITH_UNMATCHED });
        const user = userEvent.setup();
        renderHome();
        await user.click(screen.getByRole('button', { name: /upload docs/i }));
        expect(screen.queryByRole('button', { name: /back to review/i })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /attach test file/i }));
        await user.click(screen.getByRole('button', { name: /generate brief/i }));
        await screen.findByText(/sandbox refresh/i, {}, { timeout: 4000 });

        await user.click(screen.getByRole('button', { name: /change source documents/i }));
        await user.click(screen.getByRole('button', { name: /back to review/i }));

        expect(await screen.findByText(/sandbox refresh/i)).toBeInTheDocument();
        expect(mockStartBrief).toHaveBeenCalledTimes(1);
      }, 12000);

      it('resumeDraft opens at manual for a manual-source draft', () => {
        globalThis.localStorage.setItem(
          HOME_KEY,
          JSON.stringify({ title: 'Resumed', source: 'manual', savedAt: Date.now() })
        );
        renderHome({ resumeDraft: true });
        expect(screen.getByLabelText(/project title/i)).toHaveValue('Resumed');
      });

      it("resumeDraft opens at upload for an 'ai'-source draft (gated there)", () => {
        globalThis.localStorage.setItem(
          HOME_KEY,
          JSON.stringify({ title: 'Resumed AI', source: 'ai', savedAt: Date.now() })
        );
        renderHome({ resumeDraft: true });
        expect(
          screen.getByRole('heading', { name: /upload your project docs/i })
        ).toBeInTheDocument();
      });

      it('Back from a seeded manual step still reaches the AI card', async () => {
        const user = userEvent.setup();
        renderHome({ seed: { title: 'Seeded' } });
        await user.click(screen.getByRole('button', { name: /change entry method/i }));
        expect(screen.getByRole('button', { name: /upload docs/i })).toBeInTheDocument();
      });
    });

    describe('auth gate (D1)', () => {
      it('Submit calls onAuthRequired and never mockSubmit when signed out', async () => {
        const onAuthRequired = vi.fn();
        const user = userEvent.setup();
        renderHome({ onAuthRequired });
        await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
        await user.type(screen.getByLabelText(/project title/i), 'Need scoping');
        await user.type(
          screen.getByLabelText(/project description/i),
          'We need help scoping this work.'
        );
        await user.click(screen.getByRole('button', { name: /^review/i }));
        await user.click(screen.getByRole('button', { name: 'Submit request' }));

        expect(onAuthRequired).toHaveBeenCalledTimes(1);
        expect(mockSubmit).not.toHaveBeenCalled();
      });

      it('attaching a document (manual step) calls onAuthRequired instead of publishing one', async () => {
        const onAuthRequired = vi.fn();
        const user = userEvent.setup();
        renderHome({ onAuthRequired });
        await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
        await user.click(screen.getByRole('button', { name: /attach test file/i }));

        expect(onAuthRequired).toHaveBeenCalledTimes(1);
      });

      it('attaching a document (upload/AI step) calls onAuthRequired instead of publishing one', async () => {
        const onAuthRequired = vi.fn();
        const user = userEvent.setup();
        renderHome({ onAuthRequired });
        await user.click(screen.getByRole('button', { name: /upload docs/i }));
        await user.click(screen.getByRole('button', { name: /attach test file/i }));

        expect(onAuthRequired).toHaveBeenCalledTimes(1);
      });

      it('without onAuthRequired, Submit acts normally (unchanged behaviour)', async () => {
        const user = userEvent.setup();
        renderHome();
        await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
        await user.type(screen.getByLabelText(/project title/i), 'Need scoping');
        await user.type(
          screen.getByLabelText(/project description/i),
          'We need help scoping this work.'
        );
        await user.click(screen.getByRole('button', { name: /^review/i }));
        await user.click(screen.getByRole('button', { name: 'Submit request' }));

        await waitFor(() => expect(mockSubmit).toHaveBeenCalled());
      });

      it('prop flip (in-place sign-in): the draft + step survive, and Submit then acts', async () => {
        const onAuthRequired = vi.fn();
        const user = userEvent.setup();
        const { rerender } = renderHome({ onAuthRequired });
        await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
        await user.type(screen.getByLabelText(/project title/i), 'Need scoping');
        await user.type(
          screen.getByLabelText(/project description/i),
          'We need help scoping this work.'
        );
        await user.click(screen.getByRole('button', { name: /^review/i }));
        await screen.findByTestId('rt-viewer');

        rerender(
          <ProjectRequestPanel
            open
            onClose={vi.fn()}
            entryPoint="home"
            projectTaxonomies={HOME_TAXONOMIES}
            onAuthRequired={undefined}
          />
        );

        // Still on review, draft untouched by the prop flip.
        expect(screen.getByTestId('rt-viewer')).toBeInTheDocument();
        expect(onAuthRequired).not.toHaveBeenCalled();

        await user.click(screen.getByRole('button', { name: 'Submit request' }));

        await waitFor(() => expect(mockSubmit).toHaveBeenCalled());
      });
    });
  });

  // ── BAL-589: the case-conversion mount ──────────────────────────────────
  // Real timers throughout, same reason as the AI brief path above.
  describe('case mount (BAL-589)', () => {
    beforeEach(() => {
      mockStartCaseBrief.mockReset();
      mockCopyCaseFile.mockReset();
    });

    it('opens directly at manual with the case chip — no start/upload step', () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'pending' });
      renderCasePanel();

      expect(screen.getByText('Converting this case to a project')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /describe it yourself/i })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /change entry method/i })
      ).not.toBeInTheDocument();
    });

    it('auto-starts a case brief parse exactly once, with the case id', async () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'pending' });
      renderCasePanel();

      await waitFor(() =>
        expect(mockStartCaseBrief).toHaveBeenCalledWith({ caseId: CASE_SOURCE.id })
      );
      expect(mockStartCaseBrief).toHaveBeenCalledTimes(1);
    });

    it('prefills the title and products from the case', () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'pending' });
      renderCasePanel();

      expect(screen.getByLabelText(/project title/i)).toHaveValue(CASE_SOURCE.title);
    });

    // Case-file copies are no longer dropped when a file is also uploaded.
    it('selecting two case files, then uploading one, submits all three documents', async () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({
        status: 'succeeded',
        draft: {
          title: 'AI case title',
          descriptionHtml: '<p>Drafted from the case.</p>',
          tagIds: [],
          productIds: [],
          unmatchedTagLabels: [],
          unmatchedProductLabels: [],
        },
      });
      const firstFile = requireFirstCaseFile();
      const twoFiles = [firstFile, { ...firstFile, id: 'f2', fileName: 'scope.pdf' }];
      mockCopyCaseFile
        .mockResolvedValueOnce({
          success: true,
          document: {
            r2Key: 'project-documents/c/u/copied-1',
            fileName: 'intake-notes.pdf',
            contentType: 'application/pdf',
            sizeBytes: 1024,
          },
        })
        .mockResolvedValueOnce({
          success: true,
          document: {
            r2Key: 'project-documents/c/u/copied-2',
            fileName: 'scope.pdf',
            contentType: 'application/pdf',
            sizeBytes: 1024,
          },
        });
      const user = userEvent.setup();
      renderCasePanel({ sourceCase: { ...CASE_SOURCE, files: twoFiles } });

      await waitFor(
        () =>
          expect(screen.getByLabelText(/project description/i)).toHaveValue(
            'Drafted from the case.'
          ),
        { timeout: 4000 }
      );

      await user.click(nthCheckbox(0));
      await user.click(nthCheckbox(1));
      await waitFor(() => expect(mockCopyCaseFile).toHaveBeenCalledTimes(2));

      // One file uploaded through the DocumentUploader stand-in.
      await user.click(screen.getByRole('button', { name: /attach test file/i }));

      await user.click(screen.getByRole('button', { name: /^review/i }));
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => expect(mockSubmit).toHaveBeenCalled());
      const payload = mockSubmit.mock.calls.at(-1)?.[0] as { documents: Array<{ r2Key: string }> };
      expect(payload.documents).toHaveLength(3);
      expect(payload.documents.map((d) => d.r2Key)).toEqual(
        expect.arrayContaining([
          'project-documents/c/u/copied-1',
          'project-documents/c/u/copied-2',
          'project-documents/c/u/k0',
        ])
      );
    }, 8000);

    it('two case-file selections reserve two slots out of the shared cap for the uploader', async () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'pending' });
      const firstFile = requireFirstCaseFile();
      const twoFiles = [firstFile, { ...firstFile, id: 'f2', fileName: 'scope.pdf' }];
      mockCopyCaseFile
        .mockResolvedValueOnce({
          success: true,
          document: {
            r2Key: 'project-documents/c/u/copied-1',
            fileName: 'intake-notes.pdf',
            contentType: 'application/pdf',
            sizeBytes: 1024,
          },
        })
        .mockResolvedValueOnce({
          success: true,
          document: {
            r2Key: 'project-documents/c/u/copied-2',
            fileName: 'scope.pdf',
            contentType: 'application/pdf',
            sizeBytes: 1024,
          },
        });
      const user = userEvent.setup();
      renderCasePanel({ sourceCase: { ...CASE_SOURCE, files: twoFiles } });

      expect(screen.getByText('maxDocuments: 4')).toBeInTheDocument();

      await user.click(nthCheckbox(0));
      await waitFor(() => expect(screen.getByText('maxDocuments: 3')).toBeInTheDocument());

      await user.click(nthCheckbox(1));
      await waitFor(() => expect(screen.getByText('maxDocuments: 2')).toBeInTheDocument());
    });

    it('shows a skeleton while generating, never the description editor, and disables Review', async () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'pending' });
      renderCasePanel();

      expect(
        await screen.findByRole('status', { name: /drafting a brief from your case/i })
      ).toBeInTheDocument();
      expect(screen.queryByLabelText(/project description/i)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^review/i })).toBeDisabled();
    });

    it('reveals a successful brief into an editable, filled-in editor with the AI draft badge', async () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({
        status: 'succeeded',
        draft: {
          title: 'AI case title',
          descriptionHtml: '<p>Drafted from the case.</p>',
          tagIds: [],
          productIds: [],
          unmatchedTagLabels: [],
          unmatchedProductLabels: [],
        },
      });
      renderCasePanel();

      await waitFor(
        () =>
          expect(screen.getByLabelText(/project description/i)).toHaveValue(
            'Drafted from the case.'
          ),
        { timeout: 4000 }
      );
      expect(screen.getByText('AI draft')).toBeInTheDocument();
      // Title/products were already prefilled from the case — the patch's own title never
      // overwrites them.
      expect(screen.getByLabelText(/project title/i)).toHaveValue(CASE_SOURCE.title);
    }, 8000);

    // X4a — no_case_history gets its own copy and no "Try again" (nothing to retry).
    it('a no_case_history failure shows the no-history banner, with no Try again', async () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'failed', failureReason: 'no_case_history' });
      renderCasePanel();

      expect(
        await screen.findByText(
          "This case doesn't have any messages or call notes to draft from yet — write the brief yourself below.",
          {},
          { timeout: 4000 }
        )
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/project description/i)).toHaveValue('');
      expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /dismiss/i })).toBeInTheDocument();
    }, 8000);

    // Coordinator correction — the no-history flag is per-open, not persisted: a close then
    // reopen of the SAME case mount gets a fresh auto-start attempt (so a case that gained
    // messages in between can draft from them).
    it('a reopen of a no_case_history draft auto-starts the generation again', async () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'failed', failureReason: 'no_case_history' });
      const { rerender } = renderCasePanel();

      await screen.findByText(
        "This case doesn't have any messages or call notes to draft from yet — write the brief yourself below.",
        {},
        { timeout: 4000 }
      );
      mockStartCaseBrief.mockClear();

      // Close, then reopen the SAME case mount.
      rerender(
        <ProjectRequestPanel
          open={false}
          onClose={vi.fn()}
          {...BASE_PROPS}
          sourceCase={CASE_SOURCE}
        />
      );
      rerender(
        <ProjectRequestPanel open onClose={vi.fn()} {...BASE_PROPS} sourceCase={CASE_SOURCE} />
      );

      await waitFor(() => expect(mockStartCaseBrief).toHaveBeenCalledTimes(1));
      expect(mockStartCaseBrief).toHaveBeenCalledWith({ caseId: CASE_SOURCE.id });
    }, 8000);

    // Coordinator correction (point 2) — while the no-history banner is showing, the client
    // may have added messages to the case since; "Redraft from case" stays clickable despite
    // there being no AI draft yet, so they can retry without closing the panel.
    it('enables "Redraft from case" during a no_case_history failure, and clicking it starts a new run', async () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'failed', failureReason: 'no_case_history' });
      const user = userEvent.setup();
      renderCasePanel();

      await screen.findByText(
        "This case doesn't have any messages or call notes to draft from yet — write the brief yourself below.",
        {},
        { timeout: 4000 }
      );

      const redraftButton = screen.getByRole('button', { name: /redraft from case/i });
      expect(redraftButton).toBeEnabled();

      mockStartCaseBrief.mockClear();
      await user.click(redraftButton);

      expect(mockStartCaseBrief).toHaveBeenCalledWith({ caseId: CASE_SOURCE.id });
    }, 8000);

    // BAL-708 — a no_project_content failure enables "Redraft from case" the same way.
    it('enables "Redraft from case" during a no_project_content failure, and clicking it starts a new run', async () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'failed', failureReason: 'no_project_content' });
      const user = userEvent.setup();
      renderCasePanel();

      await screen.findByText(
        "We couldn't find a piece of work to scope in this case yet — write the brief yourself below.",
        {},
        { timeout: 4000 }
      );

      const redraftButton = screen.getByRole('button', { name: /redraft from case/i });
      expect(redraftButton).toBeEnabled();

      mockStartCaseBrief.mockClear();
      await user.click(redraftButton);

      expect(mockStartCaseBrief).toHaveBeenCalledWith({ caseId: CASE_SOURCE.id });
    }, 8000);

    // X4c — a start-action error (rate limit, wrong workspace) replaces the generic case copy.
    it('a start-action error (not no_case_history) shows startError as the banner copy', async () => {
      mockStartCaseBrief.mockResolvedValue({
        success: false,
        error: 'Switch to the workspace this case belongs to.',
      });
      renderCasePanel();

      expect(
        await screen.findByText(
          'Switch to the workspace this case belongs to.',
          {},
          { timeout: 4000 }
        )
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    }, 8000);

    it('a case mount with availableForWork=false shows "Get matched instead" on the manual step', () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({ status: 'pending' });
      renderCasePanel({ expert: UNAVAILABLE_EXPERT });

      expect(screen.getByText("Priya isn't taking on new work right now.")).toBeInTheDocument();
    });

    it('review and done both show the "Linked to case" line; submit carries sourceCaseId', async () => {
      mockStartCaseBrief.mockResolvedValue({ success: true, parseId: 'case-parse-1' });
      mockGetBrief.mockResolvedValue({
        status: 'succeeded',
        draft: {
          title: 'AI case title',
          descriptionHtml: '<p>Drafted from the case.</p>',
          tagIds: [],
          productIds: [],
          unmatchedTagLabels: [],
          unmatchedProductLabels: [],
        },
      });
      mockSubmit.mockResolvedValue({ success: true, projectRequestId: 'req-1' });
      const user = userEvent.setup();
      renderCasePanel();

      await waitFor(
        () =>
          expect(screen.getByLabelText(/project description/i)).toHaveValue(
            'Drafted from the case.'
          ),
        { timeout: 4000 }
      );
      await user.click(screen.getByRole('button', { name: /^review/i }));
      expect(screen.getByText(`Linked to case: ${CASE_SOURCE.title}`)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      expect(await screen.findByText(`Linked to case: ${CASE_SOURCE.title}`)).toBeInTheDocument();
      expect(mockSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ sourceCaseId: CASE_SOURCE.id, source: 'ai' })
      );
      expect(mockTrack).toHaveBeenCalledWith(
        PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED,
        expect.objectContaining({
          source_case_id: CASE_SOURCE.id,
          method: 'ai',
          brief_edited: false,
        })
      );
    }, 8000);
  });

  describe('staff raise mode (BAL-693)', () => {
    const RAISE_FOR = {
      setup: {
        companyName: 'Northwind',
        contactFirstName: 'Dana',
        contactLastName: 'Reyes',
        contactJobTitle: '',
        contactEmail: 'dana@northwind.com',
        baloOwnerUserId: null,
      },
      companyName: 'Northwind',
      contactName: 'Dana Reyes',
    };

    async function raiseToReview(
      overrides: Partial<React.ComponentProps<typeof ProjectRequestPanel>> = {}
    ): Promise<ReturnType<typeof userEvent.setup>> {
      const user = userEvent.setup();
      renderPanel({
        expertProfileId: undefined,
        expert: undefined,
        entryPoint: 'admin_raise',
        raiseFor: RAISE_FOR,
        ...overrides,
      });
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
      await user.type(
        screen.getByLabelText(/project description/i),
        'Rebuild our lead routing in Flow.'
      );
      await user.click(screen.getByRole('button', { name: /^review/i }));
      return user;
    }

    beforeEach(() => {
      mockSubmitRaised.mockResolvedValue({ success: true, projectRequestId: 'pr-raised' });
    });

    it('shows the "Raising this for" banner on every step before done', async () => {
      const user = userEvent.setup();
      renderPanel({ expertProfileId: undefined, expert: undefined, raiseFor: RAISE_FOR });
      expect(screen.getByText(/Raising this for/)).toHaveTextContent('Northwind');
      expect(screen.getByText(/Raising this for/)).toHaveTextContent('Dana Reyes');

      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      expect(screen.getByText(/Raising this for/)).toBeInTheDocument();
    });

    it('renders no banner for a normal client mount', () => {
      renderPanel();
      expect(screen.queryByText(/Raising this for/)).not.toBeInTheDocument();
    });

    it('submits through the raised action with { setup, request }, never the client action', async () => {
      const user = await raiseToReview();
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => expect(mockSubmitRaised).toHaveBeenCalledTimes(1));
      expect(mockSubmitRaised).toHaveBeenCalledWith({
        setup: RAISE_FOR.setup,
        request: expect.objectContaining({ sendTo: 'match', title: 'Lead routing rebuild' }),
        sharedDocumentKeys: [],
      });
      expect(mockSubmit).not.toHaveBeenCalled();
    });

    it('keeps "Done" + "View request" on a raise and never loads the invite card data', async () => {
      const user = await raiseToReview();
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      expect(await screen.findByRole('link', { name: /view request/i })).toHaveAttribute(
        'href',
        '/projects/pr-raised'
      );
      expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /go to project/i })).not.toBeInTheDocument();
      expect(mockLoadInvites).not.toHaveBeenCalled();
    });

    it('toasts "Request created" without claiming anything was sent, then hands back the id', async () => {
      const onSubmitted = vi.fn();
      const user = await raiseToReview({ onSubmitted });
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith('pr-raised'));
      expect(mockToast.success).toHaveBeenCalledWith('Request created', {
        description: 'For Northwind. Nothing has been sent to them.',
      });
      expect(mockToast.success).not.toHaveBeenCalledWith('Request sent', expect.anything());
      expect(screen.queryByText(/Raising this for/)).not.toBeInTheDocument();
    });

    it('shows a refusal from the raised action inline and stays on review', async () => {
      mockSubmitRaised.mockResolvedValue({
        success: false,
        error: "That email's domain is already on Balo. Go back and check it again.",
      });
      const user = await raiseToReview();
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(/already on Balo/);
      expect(mockToast.error).toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Submit request' })).toBeInTheDocument();
    });

    it('shows neutral done copy that never promises an email to the client', async () => {
      const user = await raiseToReview();
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      expect(
        await screen.findByRole('heading', { name: 'Request raised for Northwind' })
      ).toBeInTheDocument();
      expect(screen.getByText(/Nothing has been sent to Dana Reyes/)).toBeInTheDocument();
      expect(screen.getByText(/Taking you to the request/)).toBeInTheDocument();
      expect(screen.queryByText(/we'll email you/i)).not.toBeInTheDocument();
      expect(screen.queryByText('Request sent')).not.toBeInTheDocument();
    });

    it('tells the form when a refusal asks for a re-check', async () => {
      mockSubmitRaised.mockResolvedValue({
        success: false,
        error: "That email's domain is already on Balo. Go back and check it again.",
        recheck: true,
      });
      const onRaiseRefused = vi.fn();
      const user = await raiseToReview({ onRaiseRefused });
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => expect(onRaiseRefused).toHaveBeenCalledWith(true));
    });

    it('reports a refusal without a re-check flag as recheck=false', async () => {
      mockSubmitRaised.mockResolvedValue({ success: false, error: 'Check the details.' });
      const onRaiseRefused = vi.fn();
      const user = await raiseToReview({ onRaiseRefused });
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      await waitFor(() => expect(onRaiseRefused).toHaveBeenCalledWith(false));
    });

    describe('private brief files (BAL-721)', () => {
      const DRAFTED = {
        title: 'AI-drafted title',
        descriptionHtml: '<p>AI-drafted description</p>',
        tagIds: ['11111111-1111-1111-1111-111111111111'],
        productIds: ['33333333-3333-3333-3333-333333333333'],
        unmatchedTagLabels: [],
        unmatchedProductLabels: [],
        promptVersion: 'v6',
      };
      const UPLOAD_ARGS = {
        expertProfileId: undefined,
        expert: undefined,
        entryPoint: 'admin_raise' as const,
        raiseFor: RAISE_FOR,
      };

      async function raiseToUploadStep(): Promise<ReturnType<typeof userEvent.setup>> {
        const user = userEvent.setup();
        renderPanel(UPLOAD_ARGS);
        await user.click(screen.getByRole('button', { name: /upload docs/i }));
        return user;
      }

      /** Attaches `count` files (rfp-0.pdf, rfp-1.pdf, …) through the stand-in. */
      async function attach(
        user: ReturnType<typeof userEvent.setup>,
        count: number
      ): Promise<void> {
        for (let i = 0; i < count; i += 1) {
          await user.click(screen.getByRole('button', { name: /attach test file/i }));
        }
      }

      it('shows the raise intro and footer and an unticked "Brief only" row for each file', async () => {
        const user = await raiseToUploadStep();
        expect(screen.getByText(/call transcripts, screenshots or notes/i)).toBeInTheDocument();
        expect(
          screen.getByText(
            'Every file helps draft the brief. Only shared files are attached to the request.'
          )
        ).toBeInTheDocument();

        await attach(user, 1);
        expect(
          screen.getByRole('checkbox', { name: 'Share rfp-0.pdf with the expert and client' })
        ).not.toBeChecked();
        expect(screen.getByText('Share with the expert and client')).toBeInTheDocument();
        expect(screen.getByText('Brief only')).toBeInTheDocument();
      });

      it('a client mount renders no tick, no tag and the client copy', async () => {
        const user = userEvent.setup();
        renderPanel();
        await user.click(screen.getByRole('button', { name: /upload docs/i }));
        await user.click(screen.getByRole('button', { name: /attach test file/i }));

        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
        expect(screen.queryByText('Brief only')).not.toBeInTheDocument();
        expect(screen.queryByText(/call transcripts/i)).not.toBeInTheDocument();
        expect(screen.getByText(/nothing else to upload later/i)).toBeInTheDocument();
      });

      it('ticking a file flips its tag to Shared', async () => {
        const user = await raiseToUploadStep();
        await attach(user, 1);
        await user.click(screen.getByRole('checkbox', { name: /share rfp-0\.pdf/i }));

        expect(screen.getByRole('checkbox', { name: /share rfp-0\.pdf/i })).toBeChecked();
        expect(screen.getByText('Shared')).toBeInTheDocument();
        expect(screen.queryByText('Brief only')).not.toBeInTheDocument();
      });

      it('Generate sends every file, shared or private, to the brief parse', async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: DRAFTED });
        const user = await raiseToUploadStep();
        await attach(user, 2);
        await user.click(screen.getByRole('checkbox', { name: /share rfp-0\.pdf/i }));
        await user.click(screen.getByRole('button', { name: /generate brief/i }));

        await waitFor(() => expect(mockStartBrief).toHaveBeenCalled());
        expect(mockStartBrief).toHaveBeenCalledWith({
          documents: [
            expect.objectContaining({ r2Key: 'project-documents/c/u/k0' }),
            expect.objectContaining({ r2Key: 'project-documents/c/u/k1' }),
          ],
        });
      }, 8000);

      it('submits only the ticked keys; the review tags each file and explains the private one', async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: DRAFTED });
        const user = await raiseToUploadStep();
        await attach(user, 2);
        await user.click(screen.getByRole('checkbox', { name: /share rfp-1\.pdf/i }));
        await user.click(screen.getByRole('button', { name: /generate brief/i }));
        await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

        expect(screen.getByText('Shared')).toBeInTheDocument();
        expect(screen.getByText('Brief only')).toBeInTheDocument();
        expect(
          screen.getByText(
            "1 file is used for the brief only. The expert and Northwind won't be able to open it."
          )
        ).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Submit request' }));
        await waitFor(() => expect(mockSubmitRaised).toHaveBeenCalledTimes(1));
        expect(mockSubmitRaised).toHaveBeenCalledWith({
          setup: RAISE_FOR.setup,
          request: expect.objectContaining({
            documents: [
              expect.objectContaining({ r2Key: 'project-documents/c/u/k0' }),
              expect.objectContaining({ r2Key: 'project-documents/c/u/k1' }),
            ],
          }),
          sharedDocumentKeys: ['project-documents/c/u/k1'],
        });
      }, 10000);

      it('drops a ticked key whose file was removed, so only live shared keys are sent', async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: DRAFTED });
        const user = await raiseToUploadStep();
        await attach(user, 1);
        await user.click(screen.getByRole('checkbox', { name: /share rfp-0\.pdf/i }));
        // The stand-in's own row state ignores removal, so play the uploader publishing an empty
        // list, as the real one does after Remove, then a replacement file.
        act(() => mockUploaderHandlers.at(-1)?.([]));
        act(() =>
          mockUploaderHandlers.at(-1)?.([
            {
              r2Key: 'project-documents/c/u/other',
              fileName: 'other.pdf',
              contentType: 'application/pdf',
              sizeBytes: 10,
            },
          ])
        );
        await user.click(screen.getByRole('button', { name: /generate brief/i }));
        await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });
        await user.click(screen.getByRole('button', { name: 'Submit request' }));

        await waitFor(() => expect(mockSubmitRaised).toHaveBeenCalledTimes(1));
        expect(mockSubmitRaised).toHaveBeenCalledWith(
          expect.objectContaining({ sharedDocumentKeys: [] })
        );
      }, 10000);

      describe('write-it-yourself path (files default to shared)', () => {
        async function raiseToManualStep(): Promise<ReturnType<typeof userEvent.setup>> {
          const user = userEvent.setup();
          renderPanel(UPLOAD_ARGS);
          await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
          await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
          await user.type(
            screen.getByLabelText(/project description/i),
            'Rebuild our lead routing in Flow.'
          );
          return user;
        }

        it('a file added on the manual step is ticked Shared by default', async () => {
          const user = await raiseToManualStep();
          await attach(user, 1);

          expect(screen.getByRole('checkbox', { name: /share rfp-0\.pdf/i })).toBeChecked();
          expect(screen.getByText('Shared')).toBeInTheDocument();
          expect(screen.queryByText('Brief only')).not.toBeInTheDocument();
        });

        it('submits every file shared, and counts them all in document_count', async () => {
          const user = await raiseToManualStep();
          await attach(user, 2);
          await user.click(screen.getByRole('button', { name: /^review/i }));
          await user.click(screen.getByRole('button', { name: 'Submit request' }));

          await waitFor(() => expect(mockSubmitRaised).toHaveBeenCalledTimes(1));
          expect(mockSubmitRaised).toHaveBeenCalledWith(
            expect.objectContaining({
              sharedDocumentKeys: ['project-documents/c/u/k0', 'project-documents/c/u/k1'],
            })
          );
          expect(mockTrack).toHaveBeenCalledWith(
            PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED,
            expect.objectContaining({ document_count: 2 })
          );
        });

        it('an unticked file stays private: review explains it was never read, and it is not counted', async () => {
          const user = await raiseToManualStep();
          await attach(user, 2);
          await user.click(screen.getByRole('checkbox', { name: /share rfp-0\.pdf/i }));
          await user.click(screen.getByRole('button', { name: /^review/i }));

          expect(screen.getByText('Private')).toBeInTheDocument();
          expect(
            screen.getByText(
              "1 file is private: it won't be attached to the request, so the expert and Northwind won't be able to open it."
            )
          ).toBeInTheDocument();
          expect(screen.queryByText(/used for the brief/)).not.toBeInTheDocument();

          await user.click(screen.getByRole('button', { name: 'Submit request' }));
          await waitFor(() => expect(mockSubmitRaised).toHaveBeenCalledTimes(1));
          expect(mockSubmitRaised).toHaveBeenCalledWith(
            expect.objectContaining({ sharedDocumentKeys: ['project-documents/c/u/k1'] })
          );
          expect(mockTrack).toHaveBeenCalledWith(
            PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED,
            expect.objectContaining({ document_count: 1 })
          );
        });

        it('a file unticked once is not re-shared when a later file is added', async () => {
          const user = await raiseToManualStep();
          await attach(user, 1);
          await user.click(screen.getByRole('checkbox', { name: /share rfp-0\.pdf/i }));
          await attach(user, 1);

          expect(screen.getByRole('checkbox', { name: /share rfp-0\.pdf/i })).not.toBeChecked();
          expect(screen.getByRole('checkbox', { name: /share rfp-1\.pdf/i })).toBeChecked();
        });
      });

      it('a file added on the manual step after an AI draft is ticked by default and reads as private, not brief-only', async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: DRAFTED });
        const user = await raiseToUploadStep();
        await attach(user, 1);
        await user.click(screen.getByRole('button', { name: /generate brief/i }));
        await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });

        // Review → Edit: the manual step reopens over the AI draft, still `source: 'ai'`.
        await user.click(screen.getAllByRole('button', { name: /edit/i })[0] as HTMLElement);
        await attach(user, 1);

        // The file the AI read stays unticked; the one added here was never read, so it is shared.
        expect(screen.getByRole('checkbox', { name: /share rfp-0\.pdf/i })).not.toBeChecked();
        expect(screen.getByRole('checkbox', { name: /share rfp-1\.pdf/i })).toBeChecked();

        await user.click(screen.getByRole('checkbox', { name: /share rfp-1\.pdf/i }));
        expect(screen.getByText('Brief only')).toBeInTheDocument();
        expect(screen.getByText('Private')).toBeInTheDocument();
        await user.click(screen.getByRole('checkbox', { name: /share rfp-1\.pdf/i }));
        await user.click(screen.getByRole('button', { name: /^review/i }));
        await user.click(screen.getByRole('button', { name: 'Submit request' }));

        await waitFor(() => expect(mockSubmitRaised).toHaveBeenCalledTimes(1));
        expect(mockSubmitRaised).toHaveBeenCalledWith(
          expect.objectContaining({ sharedDocumentKeys: ['project-documents/c/u/k1'] })
        );
      }, 12000);

      it('a private file added on the manual step after an AI draft is explained as not attached', async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: DRAFTED });
        const user = await raiseToUploadStep();
        await attach(user, 1);
        await user.click(screen.getByRole('button', { name: /generate brief/i }));
        await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });
        await user.click(screen.getAllByRole('button', { name: /edit/i })[0] as HTMLElement);
        await attach(user, 1);
        await user.click(screen.getByRole('checkbox', { name: /share rfp-1\.pdf/i }));
        await user.click(screen.getByRole('button', { name: /^review/i }));

        expect(
          screen.getByText(
            "1 file is used for the brief only. The expert and Northwind won't be able to open it. 1 file is private: it won't be attached to the request, so the expert and Northwind won't be able to open it."
          )
        ).toBeInTheDocument();
      }, 12000);

      it('files uploaded on the AI step keep their private default when the user then edits the brief', async () => {
        mockStartBrief.mockResolvedValue({ success: true, parseId: 'parse-1' });
        mockGetBrief.mockResolvedValue({ status: 'succeeded', draft: DRAFTED });
        const user = await raiseToUploadStep();
        await attach(user, 1);
        await user.click(screen.getByRole('button', { name: /generate brief/i }));
        await screen.findByText(/ai-drafted from your documents/i, {}, { timeout: 4000 });
        await user.click(screen.getByRole('button', { name: 'Submit request' }));

        await waitFor(() => expect(mockSubmitRaised).toHaveBeenCalledTimes(1));
        expect(mockSubmitRaised).toHaveBeenCalledWith(
          expect.objectContaining({ sharedDocumentKeys: [] })
        );
        expect(mockTrack).toHaveBeenCalledWith(
          PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED,
          expect.objectContaining({ document_count: 0 })
        );
      }, 10000);

      it('a client submit carries no sharedDocumentKeys', async () => {
        mockSubmit.mockResolvedValue({ success: true, projectRequestId: 'pr-1' });
        const user = userEvent.setup();
        renderPanel();
        await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
        await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
        await user.type(screen.getByLabelText(/project description/i), 'Rebuild our lead routing.');
        await user.click(screen.getByRole('button', { name: /^review/i }));
        await user.click(screen.getByRole('button', { name: 'Submit request' }));

        await waitFor(() => expect(mockSubmit).toHaveBeenCalledTimes(1));
        expect(mockSubmit.mock.calls[0]).toHaveLength(1);
        expect(mockSubmitRaised).not.toHaveBeenCalled();
      });
    });

    it('closing the panel calls neither submit action', async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      renderPanel({ expertProfileId: undefined, expert: undefined, raiseFor: RAISE_FOR, onClose });
      await user.click(screen.getByRole('button', { name: /close/i }));

      expect(onClose).toHaveBeenCalled();
      expect(mockSubmitRaised).not.toHaveBeenCalled();
      expect(mockSubmit).not.toHaveBeenCalled();
    });
  });

  describe('onClose contract', () => {
    it('invokes onClose from the header close button', async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      render(<ProjectRequestPanel open onClose={onClose} {...BASE_PROPS} />);

      await user.click(screen.getByRole('button', { name: /close/i }));
      expect(onClose).toHaveBeenCalled();
    });

    it('invokes onClose from the done "Done" button when there is no request to open', async () => {
      mockSubmit.mockResolvedValue({ success: true });
      const onClose = vi.fn();
      const user = userEvent.setup();
      render(<ProjectRequestPanel open onClose={onClose} {...BASE_PROPS} />);
      await user.click(screen.getByRole('button', { name: /describe it yourself/i }));
      await user.type(screen.getByLabelText(/project title/i), 'Lead routing rebuild');
      await user.type(
        screen.getByLabelText(/project description/i),
        'Rebuild our lead routing in Flow.'
      );
      await user.click(screen.getByRole('button', { name: /^review/i }));
      await user.click(screen.getByRole('button', { name: 'Submit request' }));

      const doneButton = await screen.findByRole('button', { name: /^done$/i });
      await user.click(doneButton);
      expect(onClose).toHaveBeenCalled();
    });
  });
});
