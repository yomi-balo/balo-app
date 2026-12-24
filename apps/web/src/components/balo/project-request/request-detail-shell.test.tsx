import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@/test/utils';
import type { RequestDetailView } from '@/lib/project-request/request-detail-view';
import type {
  RequestViewerContext,
  ProjectRequestStatus,
} from '@/lib/project-request/resolve-request-lens';

vi.mock('server-only', () => ({}));

const mockPush = vi.hoisted(() => vi.fn());
const mockRefresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

// AdminHealthPanel + NudgeActions are client islands that import server actions —
// mock them so the shell renders in JSDOM without hitting the network.
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/remove-invited-expert', () => ({
  removeInvitedExpertAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/request-exploratory-meeting', () => ({
  requestExploratoryMeetingAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/book-exploratory', () => ({
  bookExploratoryMeetingAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/search-experts-for-invite', () => ({
  searchExpertsForInviteAction: vi.fn(() => Promise.resolve({ success: true, experts: [] })),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/invite-experts', () => ({
  inviteExpertsAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/submit-eoi', () => ({
  submitEoiAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/withdraw-eoi', () => ({
  withdrawEoiAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/pass-on-request', () => ({
  passOnRequestAction: vi.fn(),
}));

// Conversation-stage Server Actions (BAL-271) — mocked so the shell renders in
// JSDOM without touching @balo/db / auth / R2 modules at runtime.
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/post-conversation-message', () => ({
  postConversationMessageAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/mark-thread-read', () => ({
  markThreadReadAction: vi.fn(() => Promise.resolve({ success: true })),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/fetch-thread', () => ({
  fetchThreadAction: vi.fn(() =>
    Promise.resolve({ success: true, messages: [], hasEarlier: false })
  ),
}));
// BAL-283 — the two real booking actions. Mocked at the MODULE level (not just their exports
// exercised) so their `@balo/db` / auth transitive imports never load in this shell-composition
// test, mirroring every other action mock in this file.
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/share-availability', () => ({
  shareAvailabilityAction: vi.fn(),
}));
vi.mock('@/lib/booking/actions/book-intro-call', () => ({
  bookIntroCallAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/request-proposal', () => ({
  requestProposalAction: vi.fn(),
}));
// KickoffBoard (BAL-291) client island — mock its two actions so the shell
// renders the board in JSDOM without touching @balo/db / auth at runtime.
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/mark-upfront-invoice-raised', () => ({
  markUpfrontInvoiceRaisedAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/approve-kickoff', () => ({
  approveKickoffAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/submit-billing-details', () => ({
  submitBillingDetailsAction: vi.fn(),
}));
vi.mock(
  '@/app/(dashboard)/projects/[requestId]/_actions/create-conversation-realtime-token',
  () => ({ createConversationRealtimeTokenAction: vi.fn() })
);
// AdminFeeOverridePanel (BAL-358) client island imports its server action — mock it
// so the observer shell renders in JSDOM without touching @balo/db / auth.
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/override-balo-fee', () => ({
  overrideBaloFee: vi.fn(),
}));
// BAL-540 — the close/decline islands (CloseRequestSheet, DeclineTrackDialog, rendered by the
// header control / AdminHealthPanel / ConversationStage) import all four Server Actions
// statically — mock every one so the shell renders in JSDOM without touching @balo/db / auth.
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/close-request', () => ({
  closeRequestAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/close-request-as-admin', () => ({
  closeRequestAsAdminAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/decline-track', () => ({
  declineTrackAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/decline-track-as-admin', () => ({
  declineTrackAsAdminAction: vi.fn(),
}));
// BAL-541 — the BaloPanel client island (rendered whenever `baloPanel` is non-null) imports all
// three of its Server Actions statically — mock every one so the shell renders in JSDOM without
// touching @balo/db / auth.
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/assign-request-owner', () => ({
  assignRequestOwnerAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/create-internal-note', () => ({
  createInternalNoteAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/delete-internal-note', () => ({
  deleteInternalNoteAction: vi.fn(),
}));

// useIsMobile reads window.matchMedia (absent in jsdom) — default to desktop.
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/get-request-file-download', () => ({
  getRequestFileDownloadAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/revoke-request-file-grant', () => ({
  revokeRequestFileGrantAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/delete-request-file', () => ({
  deleteRequestFileAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/request-shared-file-upload', () => ({
  requestSharedFileUploadAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/confirm-request-file-upload', () => ({
  confirmRequestFileUploadAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/discard-request-file-upload', () => ({
  discardRequestFileUploadAction: vi.fn(),
}));

// EoiEntry mounts the code-split TipTap editor — mock the public module so the
// shell renders in JSDOM. A minimal contract is enough for shell-level assertions.
vi.mock('@/components/balo/rich-text-editor', () => ({
  RichTextEditor: () => <div data-testid="rt-editor" />,
  RichTextViewer: ({ value }: { value: string }) => <div data-testid="rt-viewer">{value}</div>,
  validateDescription: () => null,
}));

import userEvent from '@testing-library/user-event';
import { RequestDetailShell } from './request-detail-shell';

const VIEWER_USER_ID = 'u0000000-0000-4000-8000-000000000009';
import { NudgeBar } from './nudge-bar';
import { shareAvailabilityAction } from '@/app/(dashboard)/projects/[requestId]/_actions/share-availability';
import { track, BILLING_EVENTS } from '@/lib/analytics';
import { ConversationStage } from './conversation/conversation-stage';
import type { AcceptedWelcomeView } from './accepted-welcome-card';
import { EoiEntry } from './eoi-entry';
import { MobileRequestSheet } from './conversation/mobile-request-sheet';
import { PassOnRequestControl } from './pass-on-request-control';
import { BaloPanel } from './balo-panel';
import { thread as conversationThread } from '@/test/fixtures/conversation';
import type { RequestRelationshipView } from '@/lib/project-request/request-detail-view';
import type { ConversationView } from '@/lib/project-request/conversation-view-types';
import type { RequestFilesView } from '@/lib/request-files/load-request-files';

function conversation(overrides: Partial<ConversationView> = {}): ConversationView {
  return {
    viewerUserId: 'user-viewer',
    threads: [conversationThread()],
    defaultThreadId: 'rel-1',
    initialMessages: [],
    initialHasEarlier: false,
    initialFiles: [],
    realtimeEnabled: false,
    ...overrides,
  };
}

function relationship(overrides: Partial<RequestRelationshipView> = {}): RequestRelationshipView {
  return {
    id: 'rel-1',
    expertName: 'Priya Nair',
    status: 'eoi_submitted',
    state: 'eoi_in',
    isQuiet: false,
    quietDays: 0,
    removable: false,
    declinable: true,
    ...overrides,
  };
}

function view(overrides: Partial<RequestDetailView> = {}): RequestDetailView {
  return {
    id: 'req-1',
    title: 'CPQ implementation',
    descriptionHtml: '<p>Brief</p>',
    products: [{ name: 'Revenue Cloud (CPQ)' }],
    tags: [],
    documents: [],
    companyName: 'Northwind Industrial',
    contact: { name: 'Dana Whitfield' },
    postedRelative: '3 days ago',
    status: 'requested',
    budget: null,
    baloFeeBps: 2500,
    timeline: null,
    timelineAssumed: false,
    facts: [],
    relationships: [],
    viewerEoi: null,
    viewerRelationshipStatus: null,
    onDirectLeg: false,
    directExpertFirstName: null,
    hasLiveExpert: true,
    kickoff: null,
    liveTracksForClose: [],
    closed: null,
    closedTracks: [],
    ...overrides,
  };
}

function kickoff(
  overrides: Partial<NonNullable<RequestDetailView['kickoff']>> = {}
): NonNullable<RequestDetailView['kickoff']> {
  return {
    acceptedRelationshipId: 'rel-1',
    clientBillingConfirmed: false,
    upfrontInvoiceRaised: false,
    approved: false,
    expertName: 'Priya Nair',
    ...overrides,
  };
}

function ctx(overrides: Partial<RequestViewerContext> = {}): RequestViewerContext {
  return {
    lens: 'client',
    archetype: 'participant',
    isOwner: true,
    isInvitedExpert: false,
    relationshipId: null,
    canSeeContact: false,
    canSeeStaffOnly: false,
    canSeeBaloPanel: false,
    ...overrides,
  };
}

/** Collect every element of `type` in a (server-component) element tree. */
function findAllOfType(node: unknown, type: React.ElementType): React.ReactElement[] {
  if (node === null || node === undefined || typeof node !== 'object') return [];
  if (Array.isArray(node)) {
    return node.flatMap((child) => findAllOfType(child, type));
  }
  const el = node as React.ReactElement<{ children?: unknown }>;
  const here = el.type === type ? [el] : [];
  return [...here, ...findAllOfType(el.props?.children, type)];
}

/** Walk a server component's returned element tree for the `ConversationStage` element. */
function findStage(node: unknown): React.ReactElement<{ deliveryEngagementId?: string }> | null {
  if (node === null || node === undefined || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findStage(child);
      if (found !== null) return found;
    }
    return null;
  }
  const el = node as React.ReactElement<{ children?: unknown; deliveryEngagementId?: string }>;
  if (el.type === ConversationStage) return el;
  return findStage(el.props?.children);
}

describe('RequestDetailShell — files (BAL-617)', () => {
  const FILES_VIEW: RequestFilesView = {
    lens: 'client',
    files: [],
    liveTracks: [{ relationshipId: 'rel-1', trackName: 'Priya Nair' }],
    requestKind: 'matched',
  };

  it('has no bottom "Files on this request" panel for any lens', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx()}
        conversation={conversation()}
        requestFilesView={FILES_VIEW}
      />
    );
    expect(screen.queryByText('Files on this request')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Share a file with the experts on this request')
    ).not.toBeInTheDocument();
  });

  it('replaces "Request documents" with the Files card, which opens All files', async () => {
    const user = userEvent.setup();
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx()}
        conversation={conversation()}
        requestFilesView={FILES_VIEW}
      />
    );
    expect(screen.queryByText('Request documents')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'All files · 0' }));
    expect(await screen.findByText('All files on this request')).toBeInTheDocument();
  });

  it('keeps today’s documents card when the viewer has no file lens', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx()}
        conversation={conversation()}
        requestFilesView={null}
      />
    );
    expect(screen.getByText('Request documents')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /All files/ })).not.toBeInTheDocument();
  });

  it('puts the Files card in the hero before the conversation opens', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested' })}
        ctx={ctx()}
        requestFilesView={FILES_VIEW}
      />
    );
    expect(screen.getByRole('button', { name: 'All files · 0' })).toBeInTheDocument();
    expect(screen.queryByText('Attached documents')).not.toBeInTheDocument();
  });
});

describe('RequestDetailShell — Lens × Status matrix', () => {
  it('client before Phase 2 renders the full hero (no conversation)', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested' })}
        ctx={ctx()}
      />
    );
    expect(screen.getByRole('heading', { name: /CPQ implementation/i })).toBeInTheDocument();
    expect(screen.queryByText(/Your conversation lives here/i)).not.toBeInTheDocument();
  });

  it('client at Phase 2 without a payload renders the empty conversation stage + compact panel', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx()}
      />
    );
    expect(screen.getByText(/Your conversation lives here/i)).toBeInTheDocument();
    expect(screen.getByText('The request')).toBeInTheDocument();
  });

  it('client at Phase 2 with a payload renders the LIVE conversation stage', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx()}
        conversation={conversation()}
      />
    );
    // The live stage: the expert thread identity + composer, no placeholder copy.
    expect(screen.getByText('Priya Nair')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message Priya' })).toBeInTheDocument();
    expect(screen.queryByText(/Your conversation lives here/i)).not.toBeInTheDocument();
  });

  it('keys the conversation island by request id (remounts across /projects/A → /projects/B)', () => {
    // The shell is a sync server component — call it and walk the element tree
    // (RTL can't observe React keys in the DOM).
    const element = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: view({ status: 'eoi_submitted' }),
      ctx: ctx(),
      conversation: conversation(),
    });
    const stage = findStage(element);
    expect(stage).not.toBeNull();
    expect(stage?.key).toBe('req-1');
  });

  it('forwards deliveryEngagementId to the conversation stage', () => {
    const element = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: view({ status: 'kickoff_approved' }),
      ctx: ctx(),
      conversation: conversation(),
      deliveryEngagementId: 'eng-1',
    });
    expect(findStage(element)?.props.deliveryEngagementId).toBe('eng-1');
  });

  it('keys every EoiEntry card by request id (no EOI state bleed across /projects/A → /projects/B)', () => {
    // BAL-280: EoiEntry holds per-request draft state and must remount on request
    // change — same fix shape as ConversationStage above. Walk the element tree
    // (RTL can't observe React keys in the DOM) at both phases the card renders.

    // Phase-1 expert: the EOI card sits under the brief (one render site).
    const phase1 = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: view({
        status: 'experts_invited',
        viewerEoi: { hasLiveEoi: false, messageHtml: null },
      }),
      ctx: ctx({ lens: 'expert', isOwner: false }),
    });
    const phase1Entries = findAllOfType(phase1, EoiEntry);
    expect(phase1Entries.length).toBeGreaterThan(0);
    for (const entry of phase1Entries) {
      expect(entry.key).toBe('req-1');
    }

    // Phase-2 expert: the compact card renders at both the mobile sheet and the
    // desktop right column — every instance must be keyed.
    const phase2 = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: view({
        status: 'eoi_submitted',
        viewerEoi: { hasLiveEoi: false, messageHtml: null },
      }),
      ctx: ctx({ lens: 'expert', isOwner: false }),
      conversation: conversation(),
    });
    const phase2Entries = findAllOfType(phase2, EoiEntry);
    expect(phase2Entries.length).toBeGreaterThan(0);
    for (const entry of phase2Entries) {
      expect(entry.key).toBe('req-1');
    }
  });

  it('forwards the bookable steps and the company name to every EoiEntry card (BAL-706)', () => {
    const bookableSteps = {
      bookable: false,
      missing: ['calendar'] as const,
      blockedBeyondSteps: null,
      viewerIsExpert: true,
      unverifiedPhone: null,
      calendarState: 'not_connected' as const,
    };
    const expertCtx = ctx({ lens: 'expert', isOwner: false });
    const phase1 = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: view({
        status: 'experts_invited',
        viewerEoi: { hasLiveEoi: false, messageHtml: null },
      }),
      ctx: expertCtx,
      bookableSteps,
    });
    const phase2 = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: view({
        status: 'eoi_submitted',
        viewerEoi: { hasLiveEoi: false, messageHtml: null },
      }),
      ctx: expertCtx,
      conversation: conversation(),
      bookableSteps,
    });
    const entries = [...findAllOfType(phase1, EoiEntry), ...findAllOfType(phase2, EoiEntry)];
    expect(entries.length).toBeGreaterThan(1);
    for (const entry of entries) {
      expect(entry.props).toMatchObject({ bookableSteps, companyName: view().companyName });
    }
  });

  it.each([
    ['expert', true, true],
    ['expert', false, false],
    ['client', true, false],
  ] as const)(
    'Phase 2 (%s lens, calendar return %s) opens the mobile sheet on arrival: %s',
    (lens, calendarReturn, expected) => {
      const tree = RequestDetailShell({
        viewerUserId: VIEWER_USER_ID,
        view: view({
          status: 'eoi_submitted',
          viewerEoi: { hasLiveEoi: false, messageHtml: null },
        }),
        ctx: ctx({ lens, isOwner: lens === 'client' }),
        conversation: conversation(),
        calendarReturn,
      });
      const [sheet] = findAllOfType(tree, MobileRequestSheet);
      expect(sheet?.props).toMatchObject({ openOnArrival: expected });
    }
  );

  it('Phase 2 renders the mobile slim request bar that opens the details sheet', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx()}
        conversation={conversation()}
      />
    );
    expect(
      screen.getByRole('button', { name: 'Request, kickoff and files: CPQ implementation' })
    ).toBeInTheDocument();
  });

  it('uninvited expert before invite is gated with the lock card', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested' })}
        ctx={ctx({ lens: 'expert', isOwner: false, canSeeContact: true })}
      />
    );
    expect(screen.getByText(/isn't open to experts yet/i)).toBeInTheDocument();
    expect(screen.getByText('Not yet visible to you')).toBeInTheDocument();
  });

  it('invited expert at experts_invited sees Phase 1 hero (not gated)', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'experts_invited' })}
        ctx={ctx({
          lens: 'expert',
          isInvitedExpert: true,
          relationshipId: 'rel-1',
          canSeeContact: true,
        })}
      />
    );
    expect(screen.queryByText(/isn't open to experts yet/i)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /CPQ implementation/i })).toBeInTheDocument();
    expect(screen.getByText(/submit your expression of interest/i)).toBeInTheDocument();
  });

  it('expert Phase-1 renders the EoiEntry compose card below the brief', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'experts_invited',
          viewerEoi: { hasLiveEoi: false, messageHtml: null },
        })}
        ctx={ctx({
          lens: 'expert',
          isInvitedExpert: true,
          relationshipId: 'rel-1',
          canSeeContact: true,
        })}
      />
    );
    expect(screen.getByText('Express your interest')).toBeInTheDocument();
  });

  it('expert Phase-2 renders the gated ProposalSlot pill (and the EOI card stays reachable)', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'eoi_submitted',
          viewerEoi: { hasLiveEoi: true, messageHtml: '<p>My pitch</p>' },
          viewerRelationshipStatus: 'eoi_submitted',
        })}
        ctx={ctx({
          lens: 'expert',
          isInvitedExpert: true,
          relationshipId: 'rel-1',
          canSeeContact: true,
        })}
      />
    );
    expect(screen.getByText('Awaiting proposal request')).toBeInTheDocument();
    expect(screen.getByText('Interest sent')).toBeInTheDocument();
  });

  it('BAL-272 divergence: expert B at request proposal_requested still sees the AWAITING pill + meet nudge', () => {
    // Another expert's proposal advanced the REQUEST status; this viewer's own
    // relationship is still eoi_submitted — no false "Build proposal" prompt.
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'proposal_requested',
          viewerEoi: { hasLiveEoi: true, messageHtml: '<p>My pitch</p>' },
          viewerRelationshipStatus: 'eoi_submitted',
        })}
        ctx={ctx({
          lens: 'expert',
          isInvitedExpert: true,
          relationshipId: 'rel-1',
          canSeeContact: true,
        })}
      />
    );
    expect(screen.getByText('Awaiting proposal request')).toBeInTheDocument();
    expect(screen.getByText('Offer the client a time to talk')).toBeInTheDocument();
    expect(screen.queryByText(/Your proposal was requested/)).not.toBeInTheDocument();
  });

  it('BAL-272: the REQUESTED expert at proposal_requested gets the build nudge, no awaiting pill', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'proposal_requested',
          viewerEoi: { hasLiveEoi: true, messageHtml: '<p>My pitch</p>' },
          viewerRelationshipStatus: 'proposal_requested',
        })}
        ctx={ctx({
          lens: 'expert',
          isInvitedExpert: true,
          relationshipId: 'rel-1',
          canSeeContact: true,
        })}
      />
    );
    expect(screen.queryByText('Awaiting proposal request')).not.toBeInTheDocument();
    expect(screen.getByText('Your proposal was requested — build it')).toBeInTheDocument();
  });

  it('client Phase-1 does NOT render the EoiEntry card (no viewerEoi)', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'experts_invited' })}
        ctx={ctx()}
      />
    );
    expect(screen.queryByText('Express your interest')).not.toBeInTheDocument();
  });

  it('client Phase-2 does NOT render the ProposalSlot or EoiEntry', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx()}
      />
    );
    expect(screen.queryByText('Awaiting proposal request')).not.toBeInTheDocument();
    expect(screen.queryByText('Express your interest')).not.toBeInTheDocument();
  });

  it('admin observer renders the full request and (once invited) the health panel', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'eoi_submitted',
          relationships: [relationship()],
        })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', isOwner: false, canSeeContact: true })}
      />
    );
    expect(screen.getByText('Pipeline health')).toBeInTheDocument();
    expect(screen.getByText('Priya Nair')).toBeInTheDocument();
    // Admin observer never gets the conversation stage.
    expect(screen.queryByText(/Your conversation lives here/i)).not.toBeInTheDocument();
  });

  it('admin observer hides the health panel when there are no relationships', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested', relationships: [] })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', isOwner: false, canSeeContact: true })}
      />
    );
    expect(screen.queryByText('Pipeline health')).not.toBeInTheDocument();
  });

  it('BAL-720: threads awaitingClientClaim to the admin nudge and the health panel', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted', relationships: [relationship()] })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', isOwner: false, canSeeContact: true })}
        awaitingClientClaim
      />
    );
    expect(
      screen.getByRole('button', { name: 'Invite another expert to send a proposal' })
    ).toBeInTheDocument();
  });

  it('BAL-720: the admin triage nudge asks for a proposal when nobody at the client has joined', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested', relationships: [] })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', isOwner: false, canSeeContact: true })}
        awaitingClientClaim
      />
    );
    expect(screen.getByRole('button', { name: 'Invite to send a proposal' })).toBeInTheDocument();
  });

  it('renders the "Viewing as" lens line', () => {
    render(<RequestDetailShell viewerUserId={VIEWER_USER_ID} view={view()} ctx={ctx()} />);
    expect(screen.getByText('Viewing as')).toBeInTheDocument();
    expect(screen.getByText('Client')).toBeInTheDocument();
  });

  it('shows a phase pill for participants but not observers', () => {
    const { rerender } = render(
      <RequestDetailShell viewerUserId={VIEWER_USER_ID} view={view()} ctx={ctx()} />
    );
    expect(screen.getByText('Phase 1 — request')).toBeInTheDocument();
    rerender(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', canSeeContact: true })}
      />
    );
    expect(screen.queryByText(/Phase \d/)).not.toBeInTheDocument();
  });

  it('shows the client five plain steps, marking the current one', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx()}
      />
    );
    const list = screen.getByRole('list', { name: 'Project progress' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(screen.queryByRole('list', { name: /Request progress/i })).not.toBeInTheDocument();
    expect(screen.getByText('Meet your experts').closest('[aria-current="step"]')).not.toBeNull();
  });

  it('shows a direct request four steps naming the expert, with no mention of Balo', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested', onDirectLeg: true, directExpertFirstName: 'Priya' })}
        ctx={ctx()}
      />
    );
    const list = screen.getByRole('list', { name: 'Project progress' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(within(list).getByText('Priya is reviewing')).toBeInTheDocument();
    expect(list).not.toHaveTextContent(/Balo/);
  });

  it('shows a passed direct request as under review, on the five-step list', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted', hasLiveExpert: false })}
        ctx={ctx()}
      />
    );
    const list = screen.getByRole('list', { name: 'Project progress' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(within(list).getByText('Under review').closest('li')).toHaveAttribute(
      'aria-current',
      'step'
    );
  });

  it('mounts the eight-step stepper marking the current step for the admin and expert lenses', () => {
    const { rerender } = render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'proposal_submitted' })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', canSeeContact: true })}
      />
    );
    expect(screen.getByRole('list', { name: /Request progress/i })).toBeInTheDocument();
    expect(screen.getByText('Proposals in').closest('[aria-current="step"]')).not.toBeNull();

    // Gated expert — stepper still present (at-a-glance position even while locked).
    rerender(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested' })}
        ctx={ctx({ lens: 'expert', isOwner: false, canSeeContact: false })}
      />
    );
    expect(screen.getByRole('list', { name: /Request progress/i })).toBeInTheDocument();
    expect(screen.getByText('Requested').closest('[aria-current="step"]')).not.toBeNull();
  });
});

describe('RequestDetailShell — delivery-workspace deep-link (BAL-331)', () => {
  it('renders the "View delivery workspace" link at kickoff_approved when an engagement id is set', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'kickoff_approved', kickoff: kickoff({ approved: true }) })}
        ctx={ctx()}
        conversation={conversation()}
        deliveryEngagementId="eng-42"
      />
    );
    const link = screen.getByRole('link', { name: /View delivery workspace/i });
    expect(link).toHaveAttribute('href', '/engagements/eng-42?from=request_detail');
  });

  it('surfaces the link for the delivering expert lens too', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'kickoff_approved',
          viewerRelationshipStatus: 'accepted',
          kickoff: kickoff({ approved: true }),
        })}
        ctx={ctx({
          lens: 'expert',
          isInvitedExpert: true,
          relationshipId: 'rel-1',
          canSeeContact: true,
        })}
        conversation={conversation()}
        deliveryEngagementId="eng-42"
      />
    );
    expect(screen.getByRole('link', { name: /View delivery workspace/i })).toHaveAttribute(
      'href',
      '/engagements/eng-42?from=request_detail'
    );
  });

  it('omits the link when no delivery engagement id is provided', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'kickoff_approved', kickoff: kickoff({ approved: true }) })}
        ctx={ctx()}
        conversation={conversation()}
      />
    );
    expect(
      screen.queryByRole('link', { name: /View delivery workspace/i })
    ).not.toBeInTheDocument();
  });

  it('omits the link at earlier statuses (the page only resolves an id at kickoff_approved)', () => {
    // The page passes `deliveryEngagementId` ONLY at kickoff_approved, so a pre-
    // kickoff request never carries one → no link.
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx()}
      />
    );
    expect(
      screen.queryByRole('link', { name: /View delivery workspace/i })
    ).not.toBeInTheDocument();
  });
});

describe('RequestDetailShell — KickoffBoard mounting (BAL-291)', () => {
  it('renders the KickoffBoard in the admin observer right column when kickoff is populated', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'accepted',
          relationships: [relationship({ status: 'accepted', state: 'accepted' })],
          kickoff: kickoff(),
        })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', isOwner: false, canSeeContact: true })}
      />
    );
    expect(screen.getByText('Before kickoff')).toBeInTheDocument();
  });

  it('renders the KickoffBoard for the client participant (Phase-2 right column)', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'accepted', kickoff: kickoff() })}
        ctx={ctx({ lens: 'client' })}
        conversation={conversation()}
      />
    );
    // Desktop + mobile-sheet both mount the board → at least one heading is present.
    expect(screen.getAllByText('Before kickoff').length).toBeGreaterThanOrEqual(1);
  });

  it('renders the KickoffBoard for the winning expert participant (Phase-2 right column)', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'accepted',
          viewerRelationshipStatus: 'accepted',
          kickoff: kickoff(),
        })}
        ctx={ctx({
          lens: 'expert',
          isInvitedExpert: true,
          relationshipId: 'rel-1',
          canSeeContact: true,
        })}
        conversation={conversation()}
      />
    );
    expect(screen.getAllByText('Before kickoff').length).toBeGreaterThanOrEqual(1);
  });

  it('forwards kickoffNextCallStartIso to the board for the admin observer (no thread needed)', async () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'accepted',
          relationships: [relationship({ status: 'accepted', state: 'accepted' })],
          kickoff: kickoff(),
        })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', isOwner: false, canSeeContact: true })}
        kickoffNextCallStartIso="2030-01-15T03:00:00.000Z"
      />
    );
    expect(await screen.findByText(/Booked for .* at 3:00 am\./)).toBeInTheDocument();
  });

  it('forwards kickoffNextCallStartIso to every board mount for the client (desktop column + mobile sheet)', async () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'accepted', kickoff: kickoff() })}
        ctx={ctx({ lens: 'client' })}
        conversation={conversation()}
        kickoffNextCallStartIso="2030-01-15T03:00:00.000Z"
      />
    );
    expect(
      (await screen.findAllByText(/Booked for .* at 3:00 am\./)).length
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.queryByText("Book any time — it doesn't hold up kickoff.")
    ).not.toBeInTheDocument();
  });

  it('shows the no-call kickoff copy when no call is booked', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'accepted', kickoff: kickoff() })}
        ctx={ctx({ lens: 'client' })}
        conversation={conversation()}
      />
    );
    expect(
      screen.getAllByText("Book any time — it doesn't hold up kickoff.").length
    ).toBeGreaterThanOrEqual(1);
  });

  it('does NOT render the KickoffBoard when kickoff is null (default fixtures)', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'eoi_submitted' })}
        ctx={ctx()}
      />
    );
    expect(screen.queryByText('Before kickoff')).not.toBeInTheDocument();
  });
});

describe('RequestDetailShell — AdminFeeOverridePanel mounting (BAL-358)', () => {
  it('renders the Balo fee override panel for the observer lens (even before any expert is invited)', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested', relationships: [] })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', isOwner: false, canSeeContact: true })}
      />
    );
    expect(screen.getByRole('heading', { name: 'Balo fee' })).toBeInTheDocument();
  });

  it('does NOT render the fee panel for the client participant lens', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested' })}
        ctx={ctx()}
      />
    );
    expect(screen.queryByRole('heading', { name: 'Balo fee' })).not.toBeInTheDocument();
  });

  it('does NOT render the fee panel for the expert participant lens', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'experts_invited' })}
        ctx={ctx({
          lens: 'expert',
          isInvitedExpert: true,
          relationshipId: 'rel-1',
          canSeeContact: true,
        })}
      />
    );
    expect(screen.queryByRole('heading', { name: 'Balo fee' })).not.toBeInTheDocument();
  });
});

function baloPanelView(
  overrides: Partial<import('@/lib/project-request/load-balo-panel').BaloPanelView> = {}
) {
  return {
    owner: null,
    staff: [{ userId: 'staff-1', name: 'Adeeb Khan' }],
    notes: [],
    canAssignOwner: true,
    canWriteNotes: true,
    canDeleteAnyNote: false,
    emailReplies: null,
    ...overrides,
  };
}

describe('RequestDetailShell — BaloPanel mounting + shell restructure (BAL-541 / D5)', () => {
  it('does NOT render the Balo panel when baloPanel is null (default — no BAL-541 token)', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view()}
        ctx={ctx({
          lens: 'admin',
          archetype: 'observer',
          canSeeContact: true,
          canSeeBaloPanel: true,
        })}
      />
    );
    expect(screen.queryByText('Balo')).not.toBeInTheDocument();
  });

  it('renders the Balo panel in the LIVE observer right column, above the fee panel', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested' })}
        ctx={ctx({
          lens: 'admin',
          archetype: 'observer',
          canSeeContact: true,
          canSeeBaloPanel: true,
        })}
        baloPanel={baloPanelView()}
      />
    );
    expect(screen.getByText('Balo')).toBeInTheDocument();
    expect(screen.getByText('Staff only')).toBeInTheDocument();
    // Both mounted — the panel is first in DOM order (checked via compareDocumentPosition).
    const baloHeader = screen.getByText('Staff only');
    const feeHeading = screen.getByRole('heading', { name: 'Balo fee' });
    expect(
      baloHeader.compareDocumentPosition(feeHeading) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('D5: renders the Balo panel on a CLOSED request too, in a two-column layout beside the closed track list', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'closed',
          closed: {
            closedAtIso: '2026-09-05T00:00:00.000Z',
            reason: 'unfilled',
            closedByLabel: 'Adeeb @ Balo',
            closedByParty: 'balo',
            note: null,
            counts: { tracksEnded: 1, proposalsWithdrawn: 0, meetingsCancelled: 0 },
          },
        })}
        ctx={ctx({
          lens: 'admin',
          archetype: 'observer',
          canSeeContact: true,
          canSeeBaloPanel: true,
        })}
        baloPanel={baloPanelView()}
      />
    );
    // The ClosedBanner + track list still render (D5 doesn't touch them)...
    expect(screen.getByText(/Closed on 5 Sept 2026/)).toBeInTheDocument();
    // ...alongside the Balo panel, still interactive (not read-only).
    expect(screen.getByText('Balo')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Balo owner' })).not.toBeDisabled();
  });

  it('a closed request with NO Balo panel (baloPanel: null) renders the plain single-column closed layout', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'closed',
          closed: {
            closedAtIso: '2026-09-05T00:00:00.000Z',
            reason: 'unfilled',
            closedByLabel: 'Adeeb @ Balo',
            closedByParty: 'balo',
            note: null,
            counts: { tracksEnded: 1, proposalsWithdrawn: 0, meetingsCancelled: 0 },
          },
        })}
        ctx={ctx()}
      />
    );
    expect(screen.getByText(/Closed on 5 Sept 2026/)).toBeInTheDocument();
    expect(screen.queryByText('Balo')).not.toBeInTheDocument();
  });

  it("on a CLOSED request, the layout switch keys purely off baloPanelNode's null-ness, never off ctx.archetype/lens — the ACTUAL gate is page.tsx (ctx.canSeeBaloPanel, pinned in resolve-request-lens.test.ts)", () => {
    // A client lens with baloPanel populated still mounts the panel on the CLOSED branch: that
    // switch checks `baloPanelNode === null`, never `ctx.lens`/`ctx.archetype` (D5/§15: "no
    // lens/role/archetype gate in the shell's layout switch"). In the shipped app this
    // combination cannot arise (only admin/super_admin ever resolve `canSeeBaloPanel: true`),
    // but the shell itself must not be the thing enforcing that — `page.tsx` is.
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'closed' })}
        ctx={ctx()}
        baloPanel={baloPanelView()}
      />
    );
    expect(screen.getByText('Balo')).toBeInTheDocument();
  });

  it('keys the Balo panel island by request id (no owner/notes/draft state bleed across /projects/A → /projects/B)', () => {
    // BAL-541 fix round (X5): same shape as the ConversationStage/EoiEntry keying tests
    // above — the shell is a sync server component, so walk the element tree (RTL can't
    // observe React keys in the DOM).
    const element = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: view({ status: 'requested' }),
      ctx: ctx({
        lens: 'admin',
        archetype: 'observer',
        canSeeContact: true,
        canSeeBaloPanel: true,
      }),
      baloPanel: baloPanelView(),
    });
    const panels = findAllOfType(element, BaloPanel);
    expect(panels.length).toBeGreaterThan(0);
    for (const panel of panels) {
      expect(panel.key).toBe('req-1');
    }
  });
});

// Type guard: every status compiles into the shell (matrix completeness).
const ALL_STATUSES: ProjectRequestStatus[] = [
  'draft',
  'requested',
  'exploratory_meeting_requested',
  'experts_invited',
  'eoi_submitted',
  'proposal_requested',
  'proposal_submitted',
  'accepted',
  'kickoff_approved',
  'closed',
];

describe('RequestDetailShell — PassOnRequestControl mounting (BAL-604)', () => {
  const expertCtx = ctx({
    lens: 'expert',
    isOwner: false,
    isInvitedExpert: true,
    relationshipId: 'rel-1',
    canSeeContact: true,
  });
  const PASS_BUTTON = { name: 'Pass on this project' };

  it('Phase 1: renders for an invited expert, keyed by request id', () => {
    const tree = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: view({
        status: 'experts_invited',
        viewerEoi: { hasLiveEoi: false, messageHtml: null },
        viewerRelationshipStatus: 'invited',
      }),
      ctx: expertCtx,
    });
    const controls = findAllOfType(tree, PassOnRequestControl);
    expect(controls).toHaveLength(1);
    expect(controls[0]?.key).toBe('pass-req-1');
    expect(controls[0]?.props).toEqual({
      requestId: 'req-1',
      requestTitle: 'CPQ implementation',
      relationshipStatus: 'invited',
    });
  });

  it('Phase 1: renders in the DOM below the EOI card', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'experts_invited',
          viewerEoi: { hasLiveEoi: false, messageHtml: null },
          viewerRelationshipStatus: 'invited',
        })}
        ctx={expertCtx}
      />
    );
    expect(screen.getByRole('button', PASS_BUTTON)).toBeInTheDocument();
  });

  it.each(['eoi_submitted', 'proposal_requested'] as const)(
    'Phase 2 at %s: mounts at both the mobile sheet and the desktop column',
    (status) => {
      const tree = RequestDetailShell({
        viewerUserId: VIEWER_USER_ID,
        view: view({
          status,
          viewerEoi: { hasLiveEoi: true, messageHtml: '<p>My pitch</p>' },
          viewerRelationshipStatus: status,
        }),
        ctx: expertCtx,
        conversation: conversation(),
      });
      const controls = findAllOfType(tree, PassOnRequestControl);
      expect(controls).toHaveLength(2);
      for (const control of controls) expect(control.key).toBe('pass-req-1');
    }
  );

  describe('a covering agency owner/admin (lens expert, not the invited expert)', () => {
    const coveringCtx = ctx({
      lens: 'expert',
      isOwner: false,
      isInvitedExpert: false,
      relationshipId: 'rel-1',
      canSeeContact: true,
    });

    it('Phase 1: never mounts the Pass control, and tells the EOI card the viewer is covering', () => {
      const tree = RequestDetailShell({
        viewerUserId: VIEWER_USER_ID,
        view: view({
          status: 'experts_invited',
          viewerEoi: { hasLiveEoi: false, messageHtml: null },
          viewerRelationshipStatus: 'invited',
        }),
        ctx: coveringCtx,
      });
      expect(findAllOfType(tree, PassOnRequestControl)).toHaveLength(0);
      const entries = findAllOfType(tree, EoiEntry);
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) {
        expect((entry.props as { isInvitedExpert: boolean }).isInvitedExpert).toBe(false);
      }
    });

    it('Phase 2: neither the Pass control nor a nudge pass offer is mounted', () => {
      const tree = RequestDetailShell({
        viewerUserId: VIEWER_USER_ID,
        view: view({
          status: 'eoi_submitted',
          viewerEoi: { hasLiveEoi: true, messageHtml: '<p>My pitch</p>' },
          viewerRelationshipStatus: 'eoi_submitted',
          onDirectLeg: true,
        }),
        ctx: coveringCtx,
        conversation: conversation(),
      });
      expect(findAllOfType(tree, PassOnRequestControl)).toHaveLength(0);
      const [bar] = findAllOfType(tree, NudgeBar);
      expect((bar?.props as { passOn?: unknown } | undefined)?.passOn).toBeNull();
    });

    it('the invited expert still gets isInvitedExpert=true on the EOI card', () => {
      const tree = RequestDetailShell({
        viewerUserId: VIEWER_USER_ID,
        view: view({
          status: 'experts_invited',
          viewerEoi: { hasLiveEoi: false, messageHtml: null },
          viewerRelationshipStatus: 'invited',
        }),
        ctx: expertCtx,
      });
      for (const entry of findAllOfType(tree, EoiEntry)) {
        expect((entry.props as { isInvitedExpert: boolean }).isInvitedExpert).toBe(true);
      }
    });
  });

  it('is absent once the proposal is submitted', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'proposal_submitted',
          viewerEoi: { hasLiveEoi: true, messageHtml: '<p>My pitch</p>' },
          viewerRelationshipStatus: 'proposal_submitted',
        })}
        ctx={expertCtx}
        conversation={conversation()}
      />
    );
    expect(screen.queryByRole('button', PASS_BUTTON)).not.toBeInTheDocument();
  });

  it('is absent for the client lens', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'experts_invited', viewerRelationshipStatus: 'invited' })}
        ctx={ctx()}
      />
    );
    expect(screen.queryByRole('button', PASS_BUTTON)).not.toBeInTheDocument();
  });

  it('is absent for the admin lens', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'experts_invited', viewerRelationshipStatus: 'invited' })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', isOwner: false })}
      />
    );
    expect(screen.queryByRole('button', PASS_BUTTON)).not.toBeInTheDocument();
  });

  it('is absent when the request is still gated from the expert', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'requested', viewerRelationshipStatus: 'invited' })}
        ctx={expertCtx}
      />
    );
    expect(screen.queryByRole('button', PASS_BUTTON)).not.toBeInTheDocument();
  });
});

describe('RequestDetailShell — direct-request take-it-on-or-pass nudge (BAL-604)', () => {
  const expertCtx = ctx({
    lens: 'expert',
    isOwner: false,
    isInvitedExpert: true,
    relationshipId: 'rel-1',
    canSeeContact: true,
  });
  const CHOICE = 'Northwind Industrial asked for you directly. Take it on, or pass?';
  const NORMAL = 'Offer the client a time to talk';

  function directView(overrides: Partial<RequestDetailView> = {}): RequestDetailView {
    return view({
      status: 'eoi_submitted',
      viewerEoi: { hasLiveEoi: true, messageHtml: '<p>Invited by client</p>' },
      viewerRelationshipStatus: 'eoi_submitted',
      onDirectLeg: true,
      ...overrides,
    });
  }

  function nudgeProps(
    v: RequestDetailView,
    convo: ConversationView | null
  ): Record<string, unknown> | undefined {
    const tree = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: v,
      ctx: expertCtx,
      conversation: convo,
    });
    const [bar] = findAllOfType(tree, NudgeBar);
    return bar?.props as Record<string, unknown> | undefined;
  }

  it('leads the chosen expert who has not acted with the choice, wired to pass', () => {
    const props = nudgeProps(directView(), conversation());
    expect((props?.nudge as { headline: string }).headline).toBe(CHOICE);
    expect(props?.passOn).toEqual({
      requestTitle: 'CPQ implementation',
      relationshipStatus: 'eoi_submitted',
    });
  });

  it.each([
    ['shared availability', { availabilitySharedAtIso: '2026-06-02T00:00:00.000Z' }],
    ['sent a message', { viewerHasSentMessage: true }],
  ])('after the expert %s the normal nudge applies', (_label, threadOverrides) => {
    const props = nudgeProps(
      directView(),
      conversation({ threads: [conversationThread(threadOverrides)] })
    );
    expect((props?.nudge as { headline: string }).headline).toBe(NORMAL);
  });

  it('a non-direct request is unchanged', () => {
    const props = nudgeProps(directView({ onDirectLeg: false }), conversation());
    expect((props?.nudge as { headline: string }).headline).toBe(NORMAL);
  });

  it('without the viewer’s thread there is no evidence either way, so the normal nudge applies', () => {
    const props = nudgeProps(directView(), null);
    expect((props?.nudge as { headline: string }).headline).toBe(NORMAL);
  });

  it('the nudge’s "Propose times" runs the conversation stage’s share handler', async () => {
    vi.mocked(shareAvailabilityAction).mockResolvedValue({
      ok: true,
      isReshare: false,
      calendarConnected: true,
      sharedAtIso: '2026-06-02T00:00:00.000Z',
    });
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={directView()}
        ctx={expertCtx}
        conversation={conversation()}
      />
    );
    const bar = screen.getByText(CHOICE).parentElement;
    if (bar === null) throw new Error('nudge bar missing');
    const propose = within(bar).getByRole('button', { name: 'Propose times' });
    expect(propose).toBeEnabled();
    await userEvent.setup().click(propose);
    expect(shareAvailabilityAction).toHaveBeenCalledWith({
      requestId: 'req-1',
      relationshipId: 'rel-1',
      surface: 'page_nudge',
    });
  });

  it('after the expert has acted, the normal "Propose meeting times" primary runs the same handler', async () => {
    vi.mocked(shareAvailabilityAction).mockClear();
    vi.mocked(shareAvailabilityAction).mockResolvedValue({
      ok: true,
      isReshare: true,
      calendarConnected: true,
      sharedAtIso: '2026-06-02T00:00:00.000Z',
    });
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={directView()}
        ctx={expertCtx}
        conversation={conversation({
          threads: [conversationThread({ viewerHasSentMessage: true })],
        })}
      />
    );
    const bar = screen.getByText(NORMAL).parentElement;
    if (bar === null) throw new Error('nudge bar missing');
    const propose = within(bar).getByRole('button', { name: 'Propose meeting times' });
    expect(propose).toBeEnabled();
    await userEvent.setup().click(propose);
    expect(shareAvailabilityAction).toHaveBeenCalledWith({
      requestId: 'req-1',
      relationshipId: 'rel-1',
      surface: 'page_nudge',
    });
  });

  it('keys the nudge bar by request id so its pass confirm cannot outlive a navigation', () => {
    const tree = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: directView(),
      ctx: expertCtx,
      conversation: conversation(),
    });
    const [bar] = findAllOfType(tree, NudgeBar);
    expect(bar?.key).toBe('req-1');
  });

  it('offers exactly one Pass entry point: the nudge carries it, the quiet control is not mounted', () => {
    const tree = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: directView(),
      ctx: expertCtx,
      conversation: conversation(),
    });
    expect(findAllOfType(tree, PassOnRequestControl)).toHaveLength(0);
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={directView()}
        ctx={expertCtx}
        conversation={conversation()}
      />
    );
    expect(screen.getAllByRole('button', { name: 'Pass on this project' })).toHaveLength(1);
  });

  it('once the expert has acted, the quiet Pass control returns in place of the nudge’s', () => {
    const acted = conversation({ threads: [conversationThread({ viewerHasSentMessage: true })] });
    const tree = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: directView(),
      ctx: expertCtx,
      conversation: acted,
    });
    expect(findAllOfType(tree, PassOnRequestControl)).toHaveLength(2);
  });

  it('the nudge’s "Pass on this project" opens the pass confirm', async () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={directView()}
        ctx={expertCtx}
        conversation={conversation()}
      />
    );
    const bar = screen.getByText(CHOICE).parentElement;
    if (bar === null) throw new Error('nudge bar missing');
    await userEvent
      .setup()
      .click(within(bar).getByRole('button', { name: 'Pass on this project' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Pass on this project?');
  });
});

describe('RequestDetailShell — renders for every status', () => {
  it.each(ALL_STATUSES)('renders without throwing for status=%s (client)', (status) => {
    render(
      <RequestDetailShell viewerUserId={VIEWER_USER_ID} view={view({ status })} ctx={ctx()} />
    );
    expect(screen.getByText('Viewing as')).toBeInTheDocument();
  });
});

describe('RequestDetailShell — BAL-540 close control + closed state', () => {
  it('shows "Close request" for a client who holds canClose', () => {
    render(<RequestDetailShell viewerUserId={VIEWER_USER_ID} view={view()} ctx={ctx()} canClose />);
    expect(screen.getByRole('button', { name: /close request/i })).toBeInTheDocument();
  });

  it('hides "Close request" for a client without canClose', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view()}
        ctx={ctx()}
        canClose={false}
      />
    );
    expect(screen.queryByRole('button', { name: /close request/i })).not.toBeInTheDocument();
  });

  it('shows "Close request" for an admin who holds canCloseAsAdmin', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view()}
        ctx={ctx({ lens: 'admin', archetype: 'observer', canSeeContact: true })}
        canCloseAsAdmin
      />
    );
    expect(screen.getByRole('button', { name: /close request/i })).toBeInTheDocument();
  });

  it('never shows "Close request" once the request is already closed', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'closed' })}
        ctx={ctx()}
        canClose
        canCloseAsAdmin
      />
    );
    expect(screen.queryByRole('button', { name: /close request/i })).not.toBeInTheDocument();
  });

  it('renders the ClosedBanner and no status stepper / nudge once closed', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'closed',
          closed: {
            closedAtIso: '2026-09-05T00:00:00.000Z',
            reason: 'unfilled',
            closedByLabel: 'Adeeb @ Balo',
            closedByParty: 'balo',
            note: null,
            counts: { tracksEnded: 1, proposalsWithdrawn: 0, meetingsCancelled: 0 },
          },
        })}
        ctx={ctx()}
      />
    );
    expect(screen.getByText(/Closed on 5 Sept 2026/)).toBeInTheDocument();
  });

  it('renders the frozen ClosedTrackList when closedTracks is populated', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'closed',
          closedTracks: [
            {
              relationshipId: 'rel-1',
              expertName: 'Priya Nair',
              expertInitials: 'PN',
              partyLabel: 'Priya Nair',
              finalChip: 'ended_request_closed',
              endedLabel: 'Ended when the request closed · files as they were',
            },
          ],
        })}
        ctx={ctx()}
      />
    );
    expect(screen.getByText('Priya Nair')).toBeInTheDocument();
    expect(screen.getByText('Ended — request closed')).toBeInTheDocument();
  });

  describe('BAL-616 — the closed request shows its conversation read-only', () => {
    const closedView = (): RequestDetailView =>
      view({
        status: 'closed',
        closed: {
          closedAtIso: '2026-09-05T00:00:00.000Z',
          reason: 'unfilled',
          closedByLabel: 'Adeeb @ Balo',
          closedByParty: 'balo',
          note: null,
          counts: { tracksEnded: 1, proposalsWithdrawn: 0, meetingsCancelled: 0 },
        },
        closedTracks: [
          {
            relationshipId: 'rel-9',
            expertName: 'Morgan Lee',
            expertInitials: 'ML',
            partyLabel: 'Morgan Lee',
            finalChip: 'declined',
            endedLabel: 'Declined before the request closed',
          },
        ],
      });
    const closedThread = (): ConversationView =>
      conversation({
        threads: [conversationThread({ relationshipStatus: 'declined', stage: 'request_closed' })],
      });

    it('mounts the stage beside the banner and the track list when a thread survives', () => {
      render(
        <RequestDetailShell
          viewerUserId={VIEWER_USER_ID}
          view={closedView()}
          ctx={ctx()}
          conversation={closedThread()}
        />
      );
      expect(screen.getByText(/Closed on 5 Sept 2026/)).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/This request is closed/i)).toBeDisabled();
      expect(screen.getByText('Morgan Lee')).toBeInTheDocument();
    });

    it('keeps the Balo panel beside the conversation', () => {
      render(
        <RequestDetailShell
          viewerUserId={VIEWER_USER_ID}
          view={closedView()}
          ctx={ctx()}
          conversation={closedThread()}
          baloPanel={baloPanelView()}
        />
      );
      expect(screen.getByText('Balo')).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/This request is closed/i)).toBeDisabled();
    });

    it.each([
      ['an empty thread list', conversation({ threads: [] })],
      ['no conversation at all', null],
    ])('mounts no stage and no empty copy for %s', (_label, conv) => {
      render(
        <RequestDetailShell
          viewerUserId={VIEWER_USER_ID}
          view={closedView()}
          ctx={ctx()}
          conversation={conv}
        />
      );
      expect(screen.getByText(/Closed on 5 Sept 2026/)).toBeInTheDocument();
      expect(screen.getByText('Morgan Lee')).toBeInTheDocument();
      expect(screen.queryByPlaceholderText(/This request is closed/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Once experts express interest/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Your conversation lives here/i)).not.toBeInTheDocument();
    });

    it('still mounts the Balo panel when there is no conversation', () => {
      render(
        <RequestDetailShell
          viewerUserId={VIEWER_USER_ID}
          view={closedView()}
          ctx={ctx({ lens: 'admin', archetype: 'observer', canSeeBaloPanel: true })}
          baloPanel={baloPanelView()}
        />
      );
      expect(screen.getByText('Balo')).toBeInTheDocument();
    });
  });
});

describe('RequestDetailShell — billing blocked-view analytics (BAL-323)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const blockedView = view({ status: 'accepted', kickoff: kickoff() });

  it('fires billing_details_blocked_view exactly once for a blocked client member', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={blockedView}
        ctx={ctx()}
        billingCapture={{ companyId: 'company-1', canManage: false, details: null }}
      />
    );
    expect(track).toHaveBeenCalledWith(BILLING_EVENTS.DETAILS_BLOCKED_VIEW, {
      company_id: 'company-1',
      request_id: 'req-1',
    });
    // Once — not per KickoffBoard mount (desktop column + mobile sheet).
    const blockedCalls = vi
      .mocked(track)
      .mock.calls.filter(([event]) => event === BILLING_EVENTS.DETAILS_BLOCKED_VIEW);
    expect(blockedCalls).toHaveLength(1);
  });

  it('does not fire for an owner/admin who can manage billing', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={blockedView}
        ctx={ctx()}
        billingCapture={{ companyId: 'company-1', canManage: true, details: null }}
      />
    );
    expect(track).not.toHaveBeenCalledWith(BILLING_EVENTS.DETAILS_BLOCKED_VIEW, expect.anything());
  });

  it('tells the admin billing panel the kickoff is approved', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({
          status: 'kickoff_approved',
          kickoff: kickoff({ clientBillingConfirmed: true, approved: true }),
        })}
        ctx={ctx({ lens: 'admin', archetype: 'observer', canSeeContact: true })}
      />
    );
    expect(screen.getByText(/kickoff approved — no company billing record/i)).toBeInTheDocument();
    expect(screen.queryByText(/send them a reminder/i)).not.toBeInTheDocument();
  });

  it('does not fire once billing is already confirmed', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'accepted', kickoff: kickoff({ clientBillingConfirmed: true }) })}
        ctx={ctx()}
        billingCapture={{ companyId: 'company-1', canManage: false, details: null }}
      />
    );
    expect(track).not.toHaveBeenCalledWith(BILLING_EVENTS.DETAILS_BLOCKED_VIEW, expect.anything());
  });
});

describe('RequestDetailShell — accepted welcome card', () => {
  const WELCOME: AcceptedWelcomeView = {
    expertName: 'Priya Nair',
    expertFirstName: 'Priya',
    projectTitle: 'CPQ implementation',
    companyName: 'Northwind Industrial',
    invoiceAmount: null,
    signInMethod: null,
  };

  it('renders the welcome card above the conversation for a client who just accepted', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'accepted', kickoff: kickoff() })}
        ctx={ctx()}
        conversation={conversation()}
        acceptedWelcome={WELCOME}
      />
    );
    expect(
      screen.getByRole('heading', { name: /You've accepted Priya's proposal/ })
    ).toBeInTheDocument();
  });

  it('renders no welcome card by default', () => {
    render(
      <RequestDetailShell
        viewerUserId={VIEWER_USER_ID}
        view={view({ status: 'accepted', kickoff: kickoff() })}
        ctx={ctx()}
        conversation={conversation()}
      />
    );
    expect(screen.queryByText(/You've accepted/)).not.toBeInTheDocument();
  });

  it('hands the deep-link action to the conversation stage', () => {
    const node = RequestDetailShell({
      viewerUserId: VIEWER_USER_ID,
      view: view({ status: 'accepted', kickoff: kickoff() }),
      ctx: ctx(),
      conversation: conversation(),
      initialAction: 'call',
    });
    const stage = findStage(node) as React.ReactElement<{ initialAction?: string }> | null;
    expect(stage?.props.initialAction).toBe('call');
  });
});
