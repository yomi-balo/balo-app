import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@/test/utils';
import type { CaseCallNowView } from '@/lib/call-now/call-now-types';
import { buildReviewCaptureSeeds } from '@/test/fixtures/review-capture-seeds';
import userEvent from '@testing-library/user-event';
import type { ActionItemNodeView } from '@/lib/engagement/action-items-view';
import type {
  CaseConsultationRowView,
  CaseFileRowView,
  CaseSurfaceView,
} from '@/lib/cases/case-view-types';
import type { EndOfCallRatingView } from '@/lib/meetings/end-of-call-view-types';
import { track, RECAP_EVENTS, CALL_NOW_EVENTS } from '@/lib/analytics';
import { MISSED_CALL_COPY } from '@/lib/call-now/missed-call-copy';
import { PEOPLE_CARD_CLIENT_DISCLOSURE, PEOPLE_CARD_NARROW_DISCLOSURE } from './case-people-card';

const trackMock = vi.mocked(track);

// N8 — a shared, hoisted spy so tests can assert `router.refresh()` fired, which a fresh
// `vi.fn()` returned from inside the factory on every `useRouter()` call could not do.
const { mockRouterRefresh, mockRouterReplace } = vi.hoisted(() => ({
  mockRouterRefresh: vi.fn(),
  mockRouterReplace: vi.fn(),
}));

/**
 * BAL-421 — the desktop composition, tested for the ONE thing composition can get wrong: which
 * lens is offered which lifecycle action.
 *
 * ⚠⚠ "MARK RESOLVED" IS CLIENT-ONLY (BAL-417), AND THE EXPERT MAY ONLY *ASK*. The asymmetry is
 * enforced three times over — the `CaseSurfaceView` DISCRIMINANT (an expert-lens view has no
 * `canClose` field at all), `resolveCaseAction`'s lens assertion, and
 * `caseEngagementsRepository.close()`'s live-membership invariant. This file pins the FIRST of
 * those at the render layer: the assertions below scan the WHOLE tree for the affordance rather
 * than checking one branch, so a future refactor that reintroduced a lens-blind `&&` would fail
 * here even if it read the flag from somewhere else.
 */

const ENGAGEMENT_ID = 'e0000000-0000-4000-8000-000000000001';
const VIEWER_ID = 'u0000000-0000-4000-8000-000000000002';

vi.mock('server-only', () => ({}));

vi.mock('motion/react', () => ({
  motion: {
    div: (props: Record<string, unknown>) => (
      <div className={props.className as string}>{props.children as React.ReactNode}</div>
    ),
  },
  useReducedMotion: () => true,
  AnimatePresence: (props: Record<string, unknown>) => <>{props.children as React.ReactNode}</>,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRouterRefresh, push: vi.fn(), replace: mockRouterReplace }),
  useSearchParams: () => new URLSearchParams(globalThis.location.search),
}));

// BAL-651 — the real dialog reads `window.matchMedia` (absent in jsdom) and has its own suite
// (`call-now-dialog.test.tsx`). This stand-in proves only what the surface hands it.
vi.mock('@/lib/call-now/use-call-now-surface', () => ({ useCallNowSurface: () => 'desktop' }));
vi.mock('./call-now-dialog', () => ({
  CallNowDialog: (
    props: Readonly<{
      attemptId: string;
      calleeOnline: boolean;
      open: boolean;
      calleeLabel: string;
      onOpenChange: (open: boolean) => void;
      onBookTime: (() => void) | null;
    }>
  ) =>
    props.open ? (
      <div data-testid="call-now-dialog-stub">
        <span>callee: {props.calleeLabel}</span>
        <span>attempt: {props.attemptId}</span>
        <span>online: {String(props.calleeOnline)}</span>
        <span>book: {props.onBookTime === null ? 'none' : 'available'}</span>
        <button type="button" onClick={() => props.onOpenChange(false)}>
          stub close
        </button>
        <button type="button" onClick={() => props.onBookTime?.()}>
          stub book
        </button>
      </div>
    ) : null,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

// BAL-589 — a minimal stand-in. The real component mounts `ProjectRequestPanel`, which pulls
// in `useIsMobile` (reads `window.matchMedia`, absent in jsdom) and a long chain of `'use
// server'` action modules — all out of scope for this composition suite, whose own test file
// (`convert-to-project.test.tsx`) already proves what it's handed. This stand-in proves only
// that `CaseSurface` mounts it with a `view` carrying the right lens.
vi.mock('./convert-to-project', () => ({
  ConvertToProject: (props: { view: { lens: string } }) => (
    <button type="button" data-testid="convert-to-project-stub" data-lens={props.view.lens}>
      Convert to project
    </button>
  ),
}));

// N8/N14(c) — a minimal stand-in for the real dialog (which itself fetches availability and
// posts a Server Action — out of scope for a composition test). Exposes just enough surface to
// prove the CTA→dialog SEAM: it mounts only when `open`, and its three callback props are wired.
vi.mock('@/components/booking/reschedule-dialog', () => ({
  RescheduleDialog: (props: {
    open: boolean;
    onClose: () => void;
    onRescheduled: () => void;
    onTerminalFailure?: () => void;
    meetingId: string;
    ordinal: number | null;
    source: 'nudge' | 'row';
  }) =>
    props.open ? (
      <div data-testid="reschedule-dialog-stub">
        <span>meeting: {props.meetingId}</span>
        <span>ordinal: {String(props.ordinal)}</span>
        <span>source: {props.source}</span>
        <button type="button" onClick={props.onClose}>
          Stub close
        </button>
        <button type="button" onClick={props.onRescheduled}>
          Stub rescheduled
        </button>
        <button type="button" onClick={props.onTerminalFailure}>
          Stub terminal failure
        </button>
      </div>
    ) : null,
}));

// BAL-591 — the quick-pick strip fetches availability on its own; stubbed to expose the
// `openRequest` counter the surface bumps for an in-page follow-up booking.
vi.mock('./case-slot-quick-pick', () => ({
  CaseSlotQuickPick: (props: Readonly<{ openRequest?: { seq: number; source: string } }>) => (
    <div data-testid="quick-pick-stub">
      request: {String(props.openRequest?.seq)} source: {props.openRequest?.source}
    </div>
  ),
}));

// BAL-411 — a minimal stand-in for `ProposeTimesDialog`, the SAME reason `RescheduleDialog` is
// stubbed: the real component calls `useIsMobile` (→ `window.matchMedia`, unavailable in jsdom)
// and fetches availability — out of scope for a composition test.
vi.mock('@/components/booking/propose-times-dialog', () => ({
  ProposeTimesDialog: (props: {
    open: boolean;
    onClose: () => void;
    onProposed: () => void;
    onTerminalFailure?: () => void;
    meetingId: string;
    ordinal: number | null;
  }) =>
    props.open ? (
      <div data-testid="propose-times-dialog-stub">
        <span>meeting: {props.meetingId}</span>
        <span>ordinal: {String(props.ordinal)}</span>
        <button type="button" onClick={props.onClose}>
          Stub close
        </button>
        <button type="button" onClick={props.onProposed}>
          Stub proposed
        </button>
        <button type="button" onClick={props.onTerminalFailure}>
          Stub propose-terminal
        </button>
      </div>
    ) : null,
}));

// BAL-410 — a minimal stand-in for `CancelConsultationDialog`, the SAME reason the two above
// are stubbed: the real component posts a Server Action, out of scope for a composition test.
vi.mock('@/components/booking/cancel-consultation-dialog', () => ({
  CancelConsultationDialog: (props: {
    open: boolean;
    onClose: () => void;
    onCancelled: () => void;
    onTerminalFailure?: () => void;
    onMoveInstead: (verb: 'reschedule' | 'propose') => void;
    lens: string;
    meetingId: string;
    counterpartyLabel: string;
    counterpartyFirstName: string;
    ordinal: number | null;
    scheduledMinutes: number;
    source: 'nudge' | 'row';
    canReschedule: boolean;
    canProposeReschedule: boolean;
    isPendingReschedule: boolean;
  }) =>
    props.open ? (
      <div data-testid="cancel-dialog-stub">
        <span>meeting: {props.meetingId}</span>
        <span>lens: {props.lens}</span>
        {/* ⚠ SURFACED so the PARTY-vs-PERSON wiring is pinned here rather than assumed — see
            the test named "⚠ hands the dialog the PARTY label" below. */}
        <span data-testid="cancel-dialog-counterparty">{props.counterpartyLabel}</span>
        <span data-testid="cancel-dialog-counterparty-first-name">
          {props.counterpartyFirstName}
        </span>
        <span>ordinal: {String(props.ordinal)}</span>
        <span>scheduledMinutes: {props.scheduledMinutes}</span>
        <span>source: {props.source}</span>
        <span>canReschedule: {String(props.canReschedule)}</span>
        <span>canProposeReschedule: {String(props.canProposeReschedule)}</span>
        <span>isPendingReschedule: {String(props.isPendingReschedule)}</span>
        <button type="button" onClick={props.onClose}>
          Stub cancel-close
        </button>
        <button type="button" onClick={props.onCancelled}>
          Stub cancelled
        </button>
        <button type="button" onClick={props.onTerminalFailure}>
          Stub cancel-terminal
        </button>
        <button type="button" onClick={() => props.onMoveInstead('reschedule')}>
          Stub cancel-to-reschedule
        </button>
        <button type="button" onClick={() => props.onMoveInstead('propose')}>
          Stub cancel-to-propose
        </button>
      </div>
    ) : null,
}));

// BAL-573 — a minimal stand-in for `InviteColleagueDialog`, the SAME reason the three dialogs
// above are stubbed: the real component calls `useIsMobile` (→ `window.matchMedia`) and posts a
// Server Action, out of scope for a composition test.
vi.mock('@/components/booking/invite-colleague-dialog', () => ({
  InviteColleagueDialog: (props: {
    open: boolean;
    onClose: () => void;
    onInvited: () => void;
    meetingId: string;
    caseTitle: string;
    ordinal: number | null;
    existingGuestCount: number;
    clientCompanyName: string | null;
    caseScopeDomains: readonly string[];
    lens: string;
  }) =>
    props.open ? (
      <div data-testid="invite-dialog-stub">
        <span>meeting: {props.meetingId}</span>
        <span>ordinal: {String(props.ordinal)}</span>
        <span>existingGuestCount: {props.existingGuestCount}</span>
        <span>clientCompanyName: {String(props.clientCompanyName)}</span>
        <span>caseScopeDomains: {props.caseScopeDomains.join(',')}</span>
        <span>lens: {props.lens}</span>
        <button type="button" onClick={props.onClose}>
          Stub invite-close
        </button>
        <button type="button" onClick={props.onInvited}>
          Stub invited
        </button>
      </div>
    ) : null,
}));

// BAL-706 — the strip runs the steps hook and fires Server Actions of its own, and has its own
// suite; here it is a witness of what the surface hands it.
vi.mock('./case-bookable-strip', () => ({
  CaseBookableStrip: (props: { companyName: string; engagementId: string }) => (
    <div data-testid="case-bookable-strip-stub">
      {props.companyName} · {props.engagementId}
    </div>
  ),
}));

// BAL-411 — `RescheduleProposalCard` fires Server Actions of its own; a minimal stand-in keeps
// this file a pure composition test the same way the two dialog stubs above do.
vi.mock('./reschedule-proposal-card', () => ({
  RescheduleProposalCard: (props: { lens: string; onChanged: () => void }) => (
    <div data-testid="reschedule-proposal-card-stub">
      <span>lens: {props.lens}</span>
      <button type="button" onClick={props.onChanged}>
        Stub changed
      </button>
    </div>
  ),
}));

// The hook's real return shape with realtime off: the panel reads `typing` off it.
const realtimeCapture = vi.hoisted(() => ({
  onMessage: undefined as ((message: unknown) => void) | undefined,
}));
vi.mock('@/components/balo/conversation/use-conversation-realtime', () => ({
  useConversationRealtime: (args: { onMessage: (message: unknown) => void }) => {
    realtimeCapture.onMessage = args.onMessage;
    return { status: 'disabled', typing: null };
  },
}));

vi.mock('../_actions/resolve-case', () => ({ resolveCaseAction: vi.fn() }));
vi.mock('../_actions/request-resolution', () => ({ requestResolutionAction: vi.fn() }));
vi.mock('../_actions/dismiss-resolution-request', () => ({
  dismissResolutionRequestAction: vi.fn(),
}));
vi.mock('../_actions/create-case-realtime-token', () => ({
  createCaseRealtimeTokenAction: vi.fn(),
}));
vi.mock('../_actions/fetch-case-thread', () => ({ fetchCaseThreadAction: vi.fn() }));
vi.mock('../_actions/post-case-message', () => ({ postCaseMessageAction: vi.fn() }));
vi.mock('../_actions/mark-case-thread-read', () => ({
  markCaseThreadReadAction: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock('../_actions/request-case-file-upload', () => ({ requestCaseFileUploadAction: vi.fn() }));
vi.mock('../_actions/confirm-case-file-upload', () => ({ confirmCaseFileUploadAction: vi.fn() }));
vi.mock('../_actions/get-case-file-download', () => ({ getCaseFileDownloadAction: vi.fn() }));
vi.mock('../_actions/set-case-action-item-status', () => ({
  setCaseActionItemStatusAction: vi.fn(),
}));

// `RatingBlock` (mounted via `EngagementRatingCard`) imports this action directly;
// out of scope for this composition test, the same reason the four dialogs above are stubbed.
vi.mock('@/app/(dashboard)/engagements/[id]/_actions/submit-engagement-review', () => ({
  submitEngagementReviewAction: vi.fn(),
}));

import { CaseSurface } from './case-surface';
import { postCaseMessageAction } from '../_actions/post-case-message';

const BASE = {
  engagementId: ENGAGEMENT_ID,
  expertProfileId: 'expert-1',
  viewerUserId: VIEWER_ID,
  header: {
    title: 'Flow interview loop',
    descriptionHtml: '<p>We need to rebuild the intake flow.</p>',
    openedAtIso: '2026-06-12T09:00:00Z',
    heldConsultationCount: 2,
    consultationCount: 3,
    isOpen: true,
    closeReason: null,
    closedAtIso: null,
    counterpartyOrgLabel: 'CloudPeak',
    counterpartyOrgHref: null,
    closedNote: null,
  },
  nudge: null,
  consultations: [],
  rescheduleProposals: [],
  conversation: {
    conversationId: 'v-1',
    writable: true,
    counterpartyFirstName: 'Amara',
    counterpartyName: 'Amara Okafor',
    initialMessages: [],
    initialHasEarlier: false,
    initialFiles: [],
    realtimeEnabled: false,
  },
  actionItems: {
    yours: [],
    theirs: [],
    unassigned: [],
    counterpartyLabel: 'Amara',
    totalCount: 0,
    canToggle: false,
  },
  files: [],
  filesTruncated: false,
  party: {
    name: 'Amara Okafor',
    headline: 'Salesforce architect',
    orgLabel: 'CloudPeak',
    avatarUrl: null,
    initials: 'AO',
    profileHref: '/experts/amara-okafor',
    availableForWork: true,
    ratingAverage: 4.3,
    ratingCount: 2,
  },
  peopleGroups: [
    {
      side: 'client',
      label: 'Northwind Industrial',
      people: [{ key: 'p0', name: 'You', isViewer: true }],
      unnamedGuestCount: 0,
    },
    {
      side: 'expert',
      label: 'CloudPeak Consulting',
      people: [{ key: 'p1', name: 'Amara Okafor', isViewer: false }],
      unnamedGuestCount: 0,
    },
  ],
  counterpartyPartyLabel: 'CloudPeak Consulting',
  clientCompanyName: 'Northwind Industrial',
  expertBookable: true,
} satisfies Omit<CaseSurfaceView, 'lens' | 'canClose'>;

function clientView(over: Record<string, unknown> = {}): CaseSurfaceView {
  return {
    ...BASE,
    lens: 'client',
    canClose: true,
    caseScopeDomains: [],
    rating: null,
    projectConversion: { productIds: [], expertAvailableForWork: true },
    ...over,
  } as CaseSurfaceView;
}

function expertView(over: Record<string, unknown> = {}): CaseSurfaceView {
  return {
    ...BASE,
    lens: 'expert',
    earnings: { state: 'not_yet', earningsAudMinor: null, finalizedCount: 0, pendingCount: 0 },
    canRequestResolution: true,
    canManageReschedule: true,
    ...over,
  } as CaseSurfaceView;
}

const MARK_RESOLVED = /mark resolved/i;
const ASK_RESOLVED = /ask if it's resolved/i;

const LENSES = ['client', 'expert'] as const;

/** Both lens arms of the same fixture, so a section-set assertion runs over each. */
function viewForLens(
  lens: (typeof LENSES)[number],
  over: Record<string, unknown> = {}
): CaseSurfaceView {
  return lens === 'client' ? clientView(over) : expertView(over);
}

const HELD_CONSULTATION: CaseConsultationRowView = {
  meetingId: 'm-1',
  ordinal: 1,
  state: 'held',
  scheduledStartIso: '2026-06-20T10:00:00Z',
  startedAtIso: '2026-06-20T10:01:00Z',
  durationMinutes: 42,
  recapHref: '/meetings/m-1?from=case_surface',
  actionItemCount: 2,
  fileCount: 1,
  hasTranscript: true,
  hasRecording: false,
  canReschedule: false,
  canProposeReschedule: false,
  canCancel: false,
  canInvite: false,
  guestCount: 0,
  scheduledMinutes: 30,
  live: false,
  roomReady: false,
  callNowNote: null,
};

/**
 * `useUpcomingJoinClock` (`case-nudge.tsx`) derives liveness from a SERVER-ANCHORED clock —
 * `serverNowIso` plus elapsed real time — never from a `kind: 'upcoming'` nudge's `live` flag,
 * which is only the crossing baseline. A hardcoded past `scheduledStartIso` therefore silently
 * reads as live (and fires an unwanted `router.refresh()` on mount) the moment real time passes
 * it, so every upcoming fixture below is offset from `Date.now()` instead.
 */
function farFutureIso(): string {
  return new Date(Date.now() + 3 * 24 * 60 * 60_000).toISOString();
}

function withinJoinWindowIso(): string {
  return new Date(Date.now() + 5 * 60_000).toISOString();
}

/** BAL-574 — every `'upcoming'` nudge fixture needs `serverNowIso`; a missing one compiles
 *  silently (these fixtures are `as CaseSurfaceView`) and produces a permanently dead clock. */
function nowIso(): string {
  return new Date().toISOString();
}

/**
 * `CaseNudge`'s `canReschedule` prop is looked up from `view.consultations` by
 * `case-surface.tsx`, never re-derived from `nudge.live` — a matching row is required.
 */
function upcomingRow(over: Partial<CaseConsultationRowView> = {}): CaseConsultationRowView {
  return {
    meetingId: 'm-upcoming-1',
    ordinal: 1,
    state: 'scheduled',
    scheduledStartIso: farFutureIso(),
    startedAtIso: null,
    durationMinutes: null,
    recapHref: null,
    actionItemCount: 0,
    fileCount: 0,
    hasTranscript: false,
    hasRecording: false,
    canReschedule: false,
    canProposeReschedule: false,
    canCancel: false,
    canInvite: false,
    guestCount: 0,
    scheduledMinutes: 45,
    live: false,
    roomReady: false,
    callNowNote: null,
    ...over,
  };
}

const CASE_FILE: CaseFileRowView = {
  origin: 'meeting',
  id: 'mf-1',
  meetingId: 'm-1',
  fileName: 'intake-flow.pdf',
  contentType: 'application/pdf',
  sizeBytes: 12_800,
  createdAtIso: '2026-07-01T10:00:00Z',
  uploaderLabel: 'Amara',
  sourceLabel: 'Consultation 1',
};

const ACTION_ITEM: ActionItemNodeView = {
  id: 'ai-1',
  body: 'Send the sandbox credentials',
  status: 'open',
  assigneeParty: null,
  assigneeLabel: null,
  dueLabel: null,
  dueAtValue: null,
  isOverdue: false,
};

const CLOSED_HEADER = {
  ...BASE.header,
  isOpen: false,
  closeReason: 'resolved',
  closedAtIso: '2026-07-10T09:00:00Z',
  closedNote: 'This case was marked resolved on 10 Jul 2026.',
} as const;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('CaseSurface — the EXPERT lens NEVER renders "Mark resolved"', () => {
  it('offers the expert the ASK, and no close affordance anywhere in the tree', () => {
    const { container } = render(<CaseSurface view={expertView()} />);
    expect(screen.getByRole('button', { name: ASK_RESOLVED })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: MARK_RESOLVED })).not.toBeInTheDocument();
    // Belt and braces: the string does not appear at all, in any node or aria-label.
    expect(container.textContent ?? '').not.toMatch(MARK_RESOLVED);
  });

  it('renders NO close affordance for the expert even when the ask is unavailable', () => {
    // The one state where the expert's own rail action is absent — the close must not appear
    // to fill the gap.
    const { container } = render(
      <CaseSurface view={expertView({ canRequestResolution: false })} />
    );
    expect(screen.queryByRole('button', { name: ASK_RESOLVED })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: MARK_RESOLVED })).not.toBeInTheDocument();
    expect(container.textContent ?? '').not.toMatch(MARK_RESOLVED);
  });

  it('renders NO close affordance for the expert on a CLOSED case', () => {
    const view = expertView({
      header: { ...BASE.header, isOpen: false, closeReason: 'resolved' },
      canRequestResolution: false,
    });
    const { container } = render(<CaseSurface view={view} />);
    expect(container.textContent ?? '').not.toMatch(MARK_RESOLVED);
  });
});

describe('CaseSurface — the CLIENT lens gets the close, and never the ask', () => {
  it('renders "Mark resolved" and NO "Ask if it\'s resolved"', () => {
    render(<CaseSurface view={clientView()} />);
    expect(screen.getByRole('button', { name: MARK_RESOLVED })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ASK_RESOLVED })).not.toBeInTheDocument();
  });

  /**
   * ⚠ BOTH FLAGS ARE FALSE ON A CLOSED CASE, so a resolved case offers NEITHER — and neither
   * is ever rendered DISABLED. An absent action beats a dead one.
   */
  it('renders NEITHER lifecycle action on a closed case', () => {
    const view = clientView({
      canClose: false,
      header: { ...BASE.header, isOpen: false, closeReason: 'resolved' },
    });
    render(<CaseSurface view={view} />);
    expect(screen.queryByRole('button', { name: MARK_RESOLVED })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ASK_RESOLVED })).not.toBeInTheDocument();
  });

  it('never renders a DISABLED lifecycle button as a substitute for an absent one', () => {
    render(<CaseSurface view={clientView({ canClose: false })} />);
    const disabled = screen
      .queryAllByRole('button')
      .filter((button) => button.hasAttribute('disabled'));
    expect(disabled.map((button) => button.textContent ?? '').join(' ')).not.toMatch(MARK_RESOLVED);
  });
});

/**
 * The in-app rating card on the case rail. `canClose` and a non-null `rating` are
 * mutually exclusive by construction (`load-case.ts`: `rating` is only ever non-null on a
 * CLOSED case), so the card and "Mark resolved" never render together in practice; these tests
 * still exercise both flags independently, matching what the VIEW TYPE actually allows.
 */
describe('CaseSurface — the in-app rating card', () => {
  const RATING: EndOfCallRatingView = {
    engagementId: ENGAGEMENT_ID,
    state: { kind: 'none' },
    existingBody: null,
    capture: buildReviewCaptureSeeds(),
  };

  it('shows the rating card on a CLOSED client view with a rating, and no "Mark resolved"', () => {
    const view = clientView({
      canClose: false,
      header: { ...BASE.header, isOpen: false, closeReason: 'resolved' },
      rating: RATING,
    });
    render(<CaseSurface view={view} />);
    expect(screen.getByText('Your rating')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: MARK_RESOLVED })).not.toBeInTheDocument();
  });

  it('shows NO rating card on a CLOSED client view with `rating: null`', () => {
    const view = clientView({
      canClose: false,
      header: { ...BASE.header, isOpen: false, closeReason: 'resolved' },
      rating: null,
    });
    const { container } = render(<CaseSurface view={view} />);
    expect(screen.queryByText('Your rating')).not.toBeInTheDocument();
    expect(container.textContent ?? '').not.toMatch(/how was working with/i);
  });

  it('never shows the rating card on the EXPERT lens, closed or not', () => {
    const view = expertView({
      header: { ...BASE.header, isOpen: false, closeReason: 'resolved' },
      canRequestResolution: false,
    });
    const { container } = render(<CaseSurface view={view} />);
    expect(screen.queryByText('Your rating')).not.toBeInTheDocument();
    expect(container.textContent ?? '').not.toMatch(/how was working with/i);
  });
});

/**
 * ⚠⚠ FEE CONCEALMENT, AT THE RENDER LAYER. The earnings block is not conditionally HIDDEN on
 * the client arm — a client-lens view has no `earnings` FIELD to pass — so the invariant is
 * structural. This asserts the consequence: no money vocabulary reaches a client's DOM.
 */
describe('CaseSurface — the lens is a discriminant all the way down', () => {
  it('renders the earnings block ONLY on the expert arm', () => {
    const { unmount } = render(<CaseSurface view={expertView()} />);
    expect(screen.getByText('Earned on this case')).toBeInTheDocument();
    unmount();

    render(<CaseSurface view={clientView()} />);
    expect(screen.queryByText('Earned on this case')).not.toBeInTheDocument();
  });

  it('shows a CLIENT no earnings, no A$ figure and no margin vocabulary anywhere', () => {
    const { container } = render(<CaseSurface view={clientView()} />);
    const text = (container.textContent ?? '').toLowerCase();
    expect(container.textContent ?? '').not.toContain('A$');
    for (const word of ['earned', 'earnings', 'margin', 'markup', 'payout']) {
      expect(text).not.toContain(word);
    }
  });

  it('shows the EXPERT no A$ figure either while earnings are `not_yet`', () => {
    // Every case on `main` is in this state today — a figure here would be a money claim.
    const { container } = render(<CaseSurface view={expertView()} />);
    expect(container.textContent ?? '').not.toContain('A$');
  });

  it('renders the header and people for both lenses', () => {
    const { unmount } = render(<CaseSurface view={clientView()} />);
    expect(screen.getByRole('heading', { name: 'Flow interview loop' })).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('Northwind Industrial')).toBeInTheDocument();
    unmount();

    render(<CaseSurface view={expertView()} />);
    expect(screen.getByRole('heading', { name: 'Flow interview loop' })).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('Northwind Industrial')).toBeInTheDocument();
  });

  // BAL-589 — the "Convert to project" header action: client lens only, open or
  // closed. `ConvertToProject` itself proves the panel's props in its own test file.
  it('mounts "Convert to project" on the CLIENT lens, and never on the EXPERT lens', () => {
    const { unmount } = render(<CaseSurface view={clientView()} />);
    const stub = screen.getByTestId('convert-to-project-stub');
    expect(stub).toHaveAttribute('data-lens', 'client');
    unmount();

    render(<CaseSurface view={expertView()} />);
    expect(screen.queryByTestId('convert-to-project-stub')).not.toBeInTheDocument();
  });

  it('mounts "Convert to project" on a CLOSED client case too — the case is never mutated', () => {
    render(
      <CaseSurface
        view={clientView({
          canClose: false,
          header: { ...BASE.header, isOpen: false, closeReason: 'resolved' },
        })}
      />
    );
    expect(screen.getByTestId('convert-to-project-stub')).toBeInTheDocument();
  });
});

/**
 * ⚠ THE SECTION SET IS THE SAME ON BOTH ARMS. The mobile follow-up must be PURE COMPOSITION
 * over this SAME `CaseSurfaceView` (owner decision D1), which is only true while neither arm
 * gains or loses a region. A lens that quietly dropped the conversation or the files card would
 * pass every lens-specific test in this file and still break that contract.
 */
describe('CaseSurface — every section composes on both lens arms', () => {
  it.each(LENSES)('renders the whole section set on the %s lens', (lens) => {
    render(<CaseSurface view={viewForLens(lens, { consultations: [HELD_CONSULTATION] })} />);
    for (const section of ['Conversation', 'Consultations', 'Action items', 'Files', 'People']) {
      expect(screen.getByRole('heading', { name: section })).toBeInTheDocument();
    }
    // The rail's counterparty card, which carries the one forward action — in-page for the
    // client on an open case, a profile link otherwise.
    const role = lens === 'client' ? 'button' : 'link';
    expect(screen.getByRole(role, { name: 'Book with Amara again' })).toBeInTheDocument();
  });

  it.each(LENSES)('passes the counterparty FIRST name down as the shared label, %s', (lens) => {
    render(
      <CaseSurface
        view={viewForLens(lens, {
          actionItems: { ...BASE.actionItems, yours: [ACTION_ITEM], totalCount: 1 },
        })}
      />
    );
    // `counterpartyFirstName` reaches the party card's CTA and the action-items heading alike.
    const role = lens === 'client' ? 'button' : 'link';
    expect(screen.getByRole(role, { name: 'Book with Amara again' })).toBeInTheDocument();
    expect(screen.getByText('Yours')).toBeInTheDocument();
  });
});

describe('CaseSurface — the conditional regions', () => {
  it('renders NO nudge when the view carries none', () => {
    render(<CaseSurface view={clientView({ nudge: null })} />);
    expect(screen.queryByText(/Nothing booked/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Next consultation/i)).not.toBeInTheDocument();
  });

  it('renders the ONE nudge the view chose, with its client-lens CTA', () => {
    render(<CaseSurface view={clientView({ nudge: { kind: 'nothing_booked' } })} />);
    expect(screen.getByText('Nothing booked yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Book a consultation' })).toBeInTheDocument();
  });

  it('renders the resolution ask with both of the surface-owned actions wired', () => {
    render(<CaseSurface view={clientView({ nudge: { kind: 'resolution_ask' } })} />);
    expect(screen.getByRole('button', { name: 'Yes, mark it resolved' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });

  // N8 — the reschedule CTA → dialog seam previously had ZERO coverage: `rescheduleOpen`,
  // `handleOpenReschedule`, `handleRescheduled` and the dialog's conditional mount never ran.
  describe('BAL-409 — reschedule CTA → dialog seam', () => {
    const UPCOMING_NUDGE = {
      kind: 'upcoming' as const,
      meetingId: 'm-upcoming-1',
      scheduledStartIso: farFutureIso(),
      live: false,
      serverNowIso: nowIso(),
      durationMinutes: 45,
      roomReady: true,
    };

    it('the dialog is NOT mounted while closed, even with an upcoming nudge', () => {
      render(<CaseSurface view={clientView({ nudge: UPCOMING_NUDGE })} />);
      expect(screen.queryByTestId('reschedule-dialog-stub')).not.toBeInTheDocument();
    });

    it('is never mounted at all for a non-"upcoming" nudge (or none)', () => {
      render(<CaseSurface view={clientView({ nudge: { kind: 'nothing_booked' } })} />);
      expect(screen.queryByTestId('reschedule-dialog-stub')).not.toBeInTheDocument();
    });

    const RESCHEDULABLE_ROW = upcomingRow({ canReschedule: true });

    it('clicking "Reschedule" opens the dialog, mounted with the nudge’s meetingId', async () => {
      const user = userEvent.setup();
      render(
        <CaseSurface
          view={clientView({ nudge: UPCOMING_NUDGE, consultations: [RESCHEDULABLE_ROW] })}
        />
      );

      await user.click(screen.getByRole('button', { name: 'Reschedule' }));

      const stub = screen.getByTestId('reschedule-dialog-stub');
      expect(stub).toBeInTheDocument();
      expect(stub).toHaveTextContent('meeting: m-upcoming-1');
    });

    it('onClose closes the dialog WITHOUT refreshing the page', async () => {
      const user = userEvent.setup();
      render(
        <CaseSurface
          view={clientView({ nudge: UPCOMING_NUDGE, consultations: [RESCHEDULABLE_ROW] })}
        />
      );
      await user.click(screen.getByRole('button', { name: 'Reschedule' }));
      expect(screen.getByTestId('reschedule-dialog-stub')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Stub close' }));

      expect(screen.queryByTestId('reschedule-dialog-stub')).not.toBeInTheDocument();
      expect(mockRouterRefresh).not.toHaveBeenCalled();
    });

    it('onRescheduled closes the dialog AND refreshes the page', async () => {
      const user = userEvent.setup();
      render(
        <CaseSurface
          view={clientView({ nudge: UPCOMING_NUDGE, consultations: [RESCHEDULABLE_ROW] })}
        />
      );
      await user.click(screen.getByRole('button', { name: 'Reschedule' }));

      await user.click(screen.getByRole('button', { name: 'Stub rescheduled' }));

      expect(screen.queryByTestId('reschedule-dialog-stub')).not.toBeInTheDocument();
      expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
    });

    // N14(c) — a TERMINAL dialog failure (meeting_not_reschedulable / meeting_not_found) must
    // ALSO close AND refresh, exactly like a successful reschedule — the CTA is stale either way.
    it('onTerminalFailure closes the dialog AND refreshes the page', async () => {
      const user = userEvent.setup();
      render(
        <CaseSurface
          view={clientView({ nudge: UPCOMING_NUDGE, consultations: [RESCHEDULABLE_ROW] })}
        />
      );
      await user.click(screen.getByRole('button', { name: 'Reschedule' }));

      await user.click(screen.getByRole('button', { name: 'Stub terminal failure' }));

      expect(screen.queryByTestId('reschedule-dialog-stub')).not.toBeInTheDocument();
      expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
    });

    it('offers no client "Reschedule" CTA on the EXPERT lens — it gets its OWN CTA (BAL-411)', () => {
      // The CLIENT axis is structurally false on a real expert-lens row (`mapCaseConsultations`);
      // `RESCHEDULABLE_ROW` is shaped for the client-lens tests above, so this one builds its own.
      const row = upcomingRow({ canReschedule: false });
      render(<CaseSurface view={expertView({ nudge: UPCOMING_NUDGE, consultations: [row] })} />);
      expect(screen.queryByRole('button', { name: 'Reschedule' })).not.toBeInTheDocument();
    });

    it('offers NO "Reschedule" button when no row backs the nudge’s canReschedule', () => {
      render(<CaseSurface view={clientView({ nudge: UPCOMING_NUDGE })} />);
      expect(screen.queryByRole('button', { name: 'Reschedule' })).not.toBeInTheDocument();
    });

    // The prior test (no rows at all) would still pass with a `consultations[0]` lookup instead
    // of a by-`meetingId` one; only a non-matching-but-present row can tell the two apart.
    it('offers NO "Reschedule" button when the only row does not match the nudge’s meetingId, even though IT can reschedule', () => {
      const nonMatchingRow = upcomingRow({ meetingId: 'm-somewhere-else', canReschedule: true });
      render(
        <CaseSurface
          view={clientView({ nudge: UPCOMING_NUDGE, consultations: [nonMatchingRow] })}
        />
      );
      expect(screen.queryByRole('button', { name: 'Reschedule' })).not.toBeInTheDocument();
    });
  });

  /** BAL-411 — the EXPERT's symmetrical propose-times dialog, same seam shape as BAL-409's. */
  describe('CaseSurface — the conditional regions › BAL-411 — propose-times CTA → dialog seam', () => {
    const UPCOMING_NUDGE = {
      kind: 'upcoming' as const,
      meetingId: 'm-upcoming-1',
      scheduledStartIso: farFutureIso(),
      live: false,
      serverNowIso: nowIso(),
      durationMinutes: 45,
      roomReady: true,
    };
    // The nudge's `canProposeReschedule` reads the ROW for the nudge's own meeting
    // (`nudgeRow?.canProposeReschedule`), mirroring `canReschedule` on the client side.
    const PROPOSABLE_ROW = upcomingRow({ canProposeReschedule: true });

    it('mounts the dialog only when the EXPERT has an upcoming meeting and canProposeReschedule', async () => {
      const user = userEvent.setup();
      render(
        <CaseSurface
          view={expertView({
            nudge: UPCOMING_NUDGE,
            consultations: [PROPOSABLE_ROW],
          })}
        />
      );
      expect(screen.queryByTestId('propose-times-dialog-stub')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Propose a new time' }));

      const stub = screen.getByTestId('propose-times-dialog-stub');
      expect(stub).toBeInTheDocument();
      expect(stub).toHaveTextContent('meeting: m-upcoming-1');
    });

    it('offers no propose CTA on the CLIENT lens, even with an upcoming meeting', () => {
      render(<CaseSurface view={clientView({ nudge: UPCOMING_NUDGE })} />);
      expect(screen.queryByRole('button', { name: 'Propose a new time' })).not.toBeInTheDocument();
    });

    it('offers no propose CTA when the nudge row itself does not carry canProposeReschedule', () => {
      render(
        <CaseSurface
          view={expertView({
            nudge: UPCOMING_NUDGE,
            consultations: [upcomingRow({ canProposeReschedule: false })],
          })}
        />
      );
      expect(screen.queryByRole('button', { name: 'Propose a new time' })).not.toBeInTheDocument();
    });

    it('onProposed closes the dialog AND refreshes the page', async () => {
      const user = userEvent.setup();
      render(
        <CaseSurface
          view={expertView({
            nudge: UPCOMING_NUDGE,
            consultations: [PROPOSABLE_ROW],
          })}
        />
      );
      await user.click(screen.getByRole('button', { name: 'Propose a new time' }));
      await user.click(screen.getByRole('button', { name: 'Stub proposed' }));
      expect(screen.queryByTestId('propose-times-dialog-stub')).not.toBeInTheDocument();
      expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
    });

    it('onTerminalFailure closes the dialog AND refreshes the page — parity with cancel/reschedule (F12)', async () => {
      const user = userEvent.setup();
      render(
        <CaseSurface
          view={expertView({
            nudge: UPCOMING_NUDGE,
            consultations: [PROPOSABLE_ROW],
          })}
        />
      );
      await user.click(screen.getByRole('button', { name: 'Propose a new time' }));
      await user.click(screen.getByRole('button', { name: 'Stub propose-terminal' }));
      expect(screen.queryByTestId('propose-times-dialog-stub')).not.toBeInTheDocument();
      expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
    });
  });

  describe('CaseSurface — the conditional regions › BAL-421 (D4) — the reschedule-proposal cards', () => {
    const PROPOSAL_VIEW = {
      proposalId: 'proposal-1',
      meetingId: 'm-upcoming-1',
      optionCount: 2,
      originalScheduledStartIso: '2026-09-01T10:00:00Z',
      expiresAtIso: '2026-08-31T10:00:00Z',
      proposedAtIso: '2026-08-25T10:00:00Z',
      options: [{ optionId: 'opt-1', scheduledStartIso: '2026-09-02T10:00:00Z' }],
      actorLabel: 'Amara',
    };

    it('mounts one card per entry in view.rescheduleProposals, on the CLIENT lens', () => {
      render(<CaseSurface view={clientView({ rescheduleProposals: [PROPOSAL_VIEW] })} />);
      const stub = screen.getByTestId('reschedule-proposal-card-stub');
      expect(stub).toHaveTextContent('lens: client');
    });

    it('mounts on the EXPERT lens too — the SAME list, no lens filtering', () => {
      render(<CaseSurface view={expertView({ rescheduleProposals: [PROPOSAL_VIEW] })} />);
      const stub = screen.getByTestId('reschedule-proposal-card-stub');
      expect(stub).toHaveTextContent('lens: expert');
    });

    it('does NOT mount when the list is empty, regardless of the nudge', () => {
      render(
        <CaseSurface
          view={clientView({ nudge: { kind: 'nothing_booked' }, rescheduleProposals: [] })}
        />
      );
      expect(screen.queryByTestId('reschedule-proposal-card-stub')).not.toBeInTheDocument();
    });

    it('mounts even when the nudge names a COMPLETELY DIFFERENT meeting', () => {
      render(
        <CaseSurface
          view={clientView({
            nudge: {
              kind: 'upcoming',
              meetingId: 'm-other',
              scheduledStartIso: farFutureIso(),
              live: false,
              serverNowIso: nowIso(),
              durationMinutes: 30,
              roomReady: true,
            },
            rescheduleProposals: [PROPOSAL_VIEW],
          })}
        />
      );
      expect(screen.getByTestId('reschedule-proposal-card-stub')).toBeInTheDocument();
    });

    it('mounts N cards for N live proposals', () => {
      render(
        <CaseSurface
          view={clientView({
            rescheduleProposals: [
              PROPOSAL_VIEW,
              { ...PROPOSAL_VIEW, proposalId: 'proposal-2', meetingId: 'm-2' },
            ],
          })}
        />
      );
      expect(screen.getAllByTestId('reschedule-proposal-card-stub')).toHaveLength(2);
    });

    it('router.refresh() fires when a card reports a change', async () => {
      const user = userEvent.setup();
      render(<CaseSurface view={clientView({ rescheduleProposals: [PROPOSAL_VIEW] })} />);
      await user.click(screen.getByRole('button', { name: 'Stub changed' }));
      expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
    });
  });

  /** ⚠ A CLOSED CASE IS READ-ONLY BUT FULLY READABLE, and every card says so in its own way. */
  it('turns the whole surface retrospective on a CLOSED case', () => {
    // ⚠ `writable` is composed AT THE GATE from the engagement status, not re-derived from
    // `header.isOpen` — a closed case therefore arrives with BOTH set, and the fixture says so.
    render(
      <CaseSurface
        view={clientView({
          canClose: false,
          header: CLOSED_HEADER,
          conversation: { ...BASE.conversation, writable: false },
        })}
      />
    );
    expect(screen.getByText(CLOSED_HEADER.closedNote)).toBeInTheDocument();
    expect(
      screen.getByText('This case is closed, so the conversation is read-only.')
    ).toBeInTheDocument();
    expect(screen.getByText('No files were shared on this case.')).toBeInTheDocument();
    expect(screen.getByText('Starts a new case — this one stays as it is.')).toBeInTheDocument();
  });

  it('keeps the open case forward-looking instead', () => {
    render(<CaseSurface view={clientView()} />);
    expect(screen.queryByText('No files were shared on this case.')).not.toBeInTheDocument();
    expect(screen.getByText(/Share a file with Amara in the conversation/)).toBeInTheDocument();
    expect(
      screen.queryByText('Starts a new case — this one stays as it is.')
    ).not.toBeInTheDocument();
  });

  it('invites a booking, rather than counting zero rows, on a client case with no calls', () => {
    render(<CaseSurface view={clientView({ consultations: [] })} />);
    expect(screen.queryByText('0 · newest last')).not.toBeInTheDocument();
    expect(screen.getByText(/Book a call with Amara when you're ready/)).toBeInTheDocument();
  });

  it('renders a held consultation with its recap link and duration', () => {
    render(<CaseSurface view={clientView({ consultations: [HELD_CONSULTATION] })} />);
    expect(screen.getByText('1 · newest last')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View recap/ })).toHaveAttribute(
      'href',
      '/meetings/m-1?from=case_surface'
    );
    expect(screen.getByText('42 min')).toBeInTheDocument();
  });

  it('invites on an EMPTY action-items card and lists items once there are any', () => {
    const { unmount } = render(<CaseSurface view={clientView()} />);
    expect(screen.getByText(/Anything you agree to do on a call lands here/)).toBeInTheDocument();
    unmount();

    render(
      <CaseSurface
        view={clientView({
          actionItems: {
            ...BASE.actionItems,
            unassigned: [ACTION_ITEM],
            totalCount: 1,
          },
        })}
      />
    );
    expect(screen.getByText('0/1')).toBeInTheDocument();
    expect(screen.getByText('Unassigned')).toBeInTheDocument();
  });

  it('lists files and states truncation out loud', () => {
    render(<CaseSurface view={clientView({ files: [CASE_FILE], filesTruncated: true })} />);
    expect(screen.getByRole('button', { name: 'Download intake-flow.pdf' })).toBeInTheDocument();
    expect(screen.getByText('Showing the most recent files.')).toBeInTheDocument();
  });
});

/**
 * ⚠⚠ THE SECRET-LEAK BOUNDARY (P3). `listMeetingsForContext` returns FULL `Meeting` rows
 * including `daily_room_name` and `join_url` — LIVE CALL-JOIN CREDENTIALS — and the projection
 * that strips them happens SERVER-SIDE. `CaseConsultationRowView` makes both fields
 * STRUCTURALLY UNREPRESENTABLE, so the only way to construct a row carrying them is the
 * assertion below; that is deliberate, and it is what makes this a real render-layer witness
 * rather than a restatement of the type. If any component ever spread a row into the DOM, these
 * values would appear and this test would fail.
 */
describe('CaseSurface — no meeting join secret crosses the projection boundary', () => {
  const LEAK_URL = 'https://balo.daily.co/leaked-room?t=secret-token';
  const LEAK_ROOM = 'leaked-room-9f3a';

  function rowWithSecrets(row: CaseConsultationRowView): CaseConsultationRowView {
    return { ...row, joinUrl: LEAK_URL, dailyRoomName: LEAK_ROOM } as CaseConsultationRowView;
  }

  it.each(LENSES)('renders neither joinUrl nor dailyRoomName, %s lens', (lens) => {
    const { container } = render(
      <CaseSurface
        view={viewForLens(lens, { consultations: [rowWithSecrets(HELD_CONSULTATION)] })}
      />
    );
    const html = container.innerHTML;
    expect(html).not.toContain(LEAK_URL);
    expect(html).not.toContain(LEAK_ROOM);
    expect(html).not.toContain('daily.co');
  });

  it('renders the meetingId only inside the recap href, never as a room address', () => {
    const { container } = render(
      <CaseSurface view={clientView({ consultations: [rowWithSecrets(HELD_CONSULTATION)] })} />
    );
    expect(screen.getByRole('link', { name: /View recap/ })).toHaveAttribute(
      'href',
      '/meetings/m-1?from=case_surface'
    );
    // No absolute URL of any kind belongs in a consultation row.
    expect(container.innerHTML).not.toContain('https://');
  });
});

// ── the cancel dialog — mounted only from a row's kebab ───────────────────────

/**
 * The nudge offers no Cancel of its own (it was removed — Cancel lives only on the row's
 * kebab), so every seam below opens the dialog through `ROW_TRIGGER_NAME` +
 * "Cancel consultation", including for a row that shares the nudge's OWN meetingId — proving
 * the nudge's meeting is still cancellable even though the nudge itself offers no button.
 */
describe('the cancel dialog — mount/close/refresh, opened from a row', () => {
  const ROW_TRIGGER_NAME = /Actions for consultation on/;
  const UPCOMING_NUDGE = {
    kind: 'upcoming' as const,
    meetingId: 'm-upcoming-1',
    scheduledStartIso: farFutureIso(),
    live: false,
    serverNowIso: nowIso(),
    durationMinutes: 45,
    roomReady: true,
  };
  const CANCELLABLE_ROW = upcomingRow({ meetingId: 'm-upcoming-1', canCancel: true });

  async function openCancelDialog(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.click(screen.getByRole('button', { name: ROW_TRIGGER_NAME }));
    await user.click(screen.getByRole('menuitem', { name: 'Cancel consultation' }));
  }

  it('renders NO Cancel button anywhere on the nudge, even for its own live meeting', () => {
    render(
      <CaseSurface
        view={clientView({
          nudge: { ...UPCOMING_NUDGE, scheduledStartIso: withinJoinWindowIso(), live: true },
          consultations: [{ ...CANCELLABLE_ROW, live: true }],
        })}
      />
    );
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('the ROW for the nudge’s own meeting still offers "Cancel consultation" in its menu', async () => {
    const user = userEvent.setup();
    render(
      <CaseSurface view={clientView({ nudge: UPCOMING_NUDGE, consultations: [CANCELLABLE_ROW] })} />
    );

    await user.click(screen.getByRole('button', { name: ROW_TRIGGER_NAME }));

    expect(screen.getByRole('menuitem', { name: 'Cancel consultation' })).toBeInTheDocument();
  });

  it('the dialog is NOT mounted while closed', () => {
    render(
      <CaseSurface view={clientView({ nudge: UPCOMING_NUDGE, consultations: [CANCELLABLE_ROW] })} />
    );

    expect(screen.queryByTestId('cancel-dialog-stub')).not.toBeInTheDocument();
  });

  it('opens the dialog, mounted with the row’s meetingId and the lens', async () => {
    const user = userEvent.setup();
    render(
      <CaseSurface view={clientView({ nudge: UPCOMING_NUDGE, consultations: [CANCELLABLE_ROW] })} />
    );

    await openCancelDialog(user);

    const stub = screen.getByTestId('cancel-dialog-stub');
    expect(stub).toHaveTextContent('meeting: m-upcoming-1');
    expect(stub).toHaveTextContent('lens: client');
  });

  /**
   * ⚠⚠ THE PARTY, NOT THE PERSON. The dialog body is entirely PROSPECTIVE copy ("… will see the
   * slot open up again"), which CLAUDE.md's attribution-by-tense rule requires to name the PARTY
   * — the agency for an agency-delivered case, the person's own name only for an independent.
   * The fixture deliberately sets the two to DIFFERENT strings ('CloudPeak Consulting' vs
   * 'Amara') so passing the wrong one cannot pass this test. `counterpartyFirstName` still
   * reaches the nudge and the conversation, which address a person on purpose.
   */
  it('⚠ hands the dialog the PARTY label, never the counterparty’s first name', async () => {
    const user = userEvent.setup();
    render(
      <CaseSurface view={clientView({ nudge: UPCOMING_NUDGE, consultations: [CANCELLABLE_ROW] })} />
    );

    await openCancelDialog(user);

    const label = screen.getByTestId('cancel-dialog-counterparty');
    expect(label).toHaveTextContent('CloudPeak Consulting');
    expect(label).not.toHaveTextContent('Amara');
    // The person-addressed register still reaches the dialog, under its own prop.
    expect(screen.getByTestId('cancel-dialog-counterparty-first-name')).toHaveTextContent('Amara');
  });

  it('onClose closes the dialog WITHOUT refreshing the page', async () => {
    const user = userEvent.setup();
    render(
      <CaseSurface view={clientView({ nudge: UPCOMING_NUDGE, consultations: [CANCELLABLE_ROW] })} />
    );
    await openCancelDialog(user);

    await user.click(screen.getByRole('button', { name: 'Stub cancel-close' }));

    expect(screen.queryByTestId('cancel-dialog-stub')).not.toBeInTheDocument();
    expect(mockRouterRefresh).not.toHaveBeenCalled();
  });

  it('onCancelled closes the dialog AND refreshes — the row itself is about to disappear', async () => {
    const user = userEvent.setup();
    render(
      <CaseSurface view={clientView({ nudge: UPCOMING_NUDGE, consultations: [CANCELLABLE_ROW] })} />
    );
    await openCancelDialog(user);

    await user.click(screen.getByRole('button', { name: 'Stub cancelled' }));

    expect(screen.queryByTestId('cancel-dialog-stub')).not.toBeInTheDocument();
    expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
  });

  it('onTerminalFailure closes the dialog AND refreshes, exactly like a success', async () => {
    const user = userEvent.setup();
    render(
      <CaseSurface view={clientView({ nudge: UPCOMING_NUDGE, consultations: [CANCELLABLE_ROW] })} />
    );
    await openCancelDialog(user);

    await user.click(screen.getByRole('button', { name: 'Stub cancel-terminal' }));

    expect(screen.queryByTestId('cancel-dialog-stub')).not.toBeInTheDocument();
    expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
  });

  /**
   * The hop: `onMoveInstead('reschedule')` re-keys the SAME selection to `verb: 'reschedule'`
   * while `dialogOpen` stays `true`, so this is a straight component swap — the cancel stub
   * unmounts and the reschedule stub mounts, same meetingId, in one commit.
   */
  it('"Reschedule instead" swaps to the reschedule dialog for the SAME meetingId', async () => {
    const user = userEvent.setup();
    render(
      <CaseSurface view={clientView({ nudge: UPCOMING_NUDGE, consultations: [CANCELLABLE_ROW] })} />
    );
    await openCancelDialog(user);

    await user.click(screen.getByRole('button', { name: 'Stub cancel-to-reschedule' }));

    expect(screen.queryByTestId('cancel-dialog-stub')).not.toBeInTheDocument();
    const stub = screen.getByTestId('reschedule-dialog-stub');
    expect(stub).toHaveTextContent('meeting: m-upcoming-1');
    expect(stub).toHaveTextContent('source: row');
    expect(mockRouterRefresh).not.toHaveBeenCalled();
  });

  /** Same hop, the expert's move: `onMoveInstead('propose')` re-keys to `verb: 'propose'`. */
  it('"Propose a new time" swaps to the propose dialog for the SAME meetingId', async () => {
    const user = userEvent.setup();
    render(
      <CaseSurface view={expertView({ nudge: UPCOMING_NUDGE, consultations: [CANCELLABLE_ROW] })} />
    );
    await openCancelDialog(user);

    await user.click(screen.getByRole('button', { name: 'Stub cancel-to-propose' }));

    expect(screen.queryByTestId('cancel-dialog-stub')).not.toBeInTheDocument();
    const stub = screen.getByTestId('propose-times-dialog-stub');
    expect(stub).toHaveTextContent('meeting: m-upcoming-1');
    expect(mockRouterRefresh).not.toHaveBeenCalled();
  });
});

describe('CaseSurface — BAL-421 row-sourced actions', () => {
  const ROW_TRIGGER_NAME = /Actions for consultation on/;

  it('opens the cancel dialog from a ROW kebab, with the ROW’s own meetingId and source "row"', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', ordinal: 2, canCancel: true });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: ROW_TRIGGER_NAME }));
    await user.click(screen.getByRole('menuitem', { name: 'Cancel consultation' }));

    const stub = screen.getByTestId('cancel-dialog-stub');
    expect(stub).toHaveTextContent('meeting: m-row-1');
    // No nudge in this fixture, so a regression reading `view.nudge` instead of the row would
    // have nothing to fall back to and would fail loudly here.
    expect(stub).toHaveTextContent('ordinal: 2');
    expect(stub).toHaveTextContent('scheduledMinutes: 45');
    expect(stub).toHaveTextContent('source: row');
    expect(stub).toHaveTextContent('canReschedule: false');
    expect(stub).toHaveTextContent('canProposeReschedule: false');
    expect(stub).toHaveTextContent('isPendingReschedule: false');
  });

  it('opens the reschedule dialog from a ROW kebab', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canReschedule: true });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: ROW_TRIGGER_NAME }));
    await user.click(screen.getByRole('menuitem', { name: 'Reschedule' }));

    const stub = screen.getByTestId('reschedule-dialog-stub');
    expect(stub).toHaveTextContent('meeting: m-row-1');
    expect(stub).toHaveTextContent('ordinal: 1');
    expect(stub).toHaveTextContent('source: row');
  });

  it('opens the propose dialog from an EXPERT-lens ROW kebab', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canProposeReschedule: true });
    render(<CaseSurface view={expertView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: ROW_TRIGGER_NAME }));
    await user.click(screen.getByRole('menuitem', { name: 'Propose a new time' }));

    const stub = screen.getByTestId('propose-times-dialog-stub');
    expect(stub).toHaveTextContent('meeting: m-row-1');
    expect(stub).toHaveTextContent('ordinal: 1');
  });

  // The selection is keyed per-row, so a row untouched by a live proposal on another meeting
  // opens its own dialog regardless of what the nudge is doing.
  it('a row can be cancelled even while the nudge is showing a live proposal on ANOTHER meeting', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canCancel: true });
    render(
      <CaseSurface
        view={clientView({
          nudge: {
            kind: 'reschedule_proposal',
            proposalId: 'proposal-1',
            meetingId: 'm-nudge',
            optionCount: 1,
            originalScheduledStartIso: '2026-09-01T10:00:00Z',
            expiresAtIso: '2026-08-31T10:00:00Z',
            proposedAtIso: '2026-08-25T10:00:00Z',
            options: [{ optionId: 'opt-1', scheduledStartIso: '2026-09-02T10:00:00Z' }],
            actorLabel: 'Amara',
          },
          consultations: [row],
        })}
      />
    );

    await user.click(screen.getByRole('button', { name: ROW_TRIGGER_NAME }));
    await user.click(screen.getByRole('menuitem', { name: 'Cancel consultation' }));

    expect(screen.getByTestId('cancel-dialog-stub')).toHaveTextContent('meeting: m-row-1');
  });

  it('a pending_reschedule row offers Cancel ONLY — Ruling 2', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({
      meetingId: 'm-row-1',
      state: 'pending_reschedule',
      canCancel: true,
      canReschedule: false,
    });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: ROW_TRIGGER_NAME }));

    expect(screen.getAllByRole('menuitem')).toHaveLength(1);
    expect(screen.getByRole('menuitem', { name: 'Cancel consultation' })).toBeInTheDocument();
  });
});

describe('CaseSurface — BAL-421 focus contract', () => {
  const ROW_TRIGGER_NAME = /Actions for consultation on/;

  it('sends focus to the Consultations heading after a row-sourced cancel succeeds', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canCancel: true });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: ROW_TRIGGER_NAME }));
    await user.click(screen.getByRole('menuitem', { name: 'Cancel consultation' }));
    await user.click(screen.getByRole('button', { name: 'Stub cancelled' }));

    expect(screen.getByRole('heading', { name: 'Consultations' })).toHaveFocus();
  });

  it('sends focus to the Consultations heading after a TERMINAL cancel failure too', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canCancel: true });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: ROW_TRIGGER_NAME }));
    await user.click(screen.getByRole('menuitem', { name: 'Cancel consultation' }));
    await user.click(screen.getByRole('button', { name: 'Stub cancel-terminal' }));

    expect(screen.getByRole('heading', { name: 'Consultations' })).toHaveFocus();
  });

  it('returns focus to the ROW’S OWN trigger after its dialog closes WITHOUT success', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canCancel: true });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    const trigger = screen.getByRole('button', { name: ROW_TRIGGER_NAME });
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Cancel consultation' }));
    await user.click(screen.getByRole('button', { name: 'Stub cancel-close' }));

    // `focusTrigger` runs on a `requestAnimationFrame` — real timers, so `waitFor` lets it land.
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('returns focus to the trigger after a successful reschedule too — the row stays mounted', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canReschedule: true });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    const trigger = screen.getByRole('button', { name: ROW_TRIGGER_NAME });
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Reschedule' }));
    await user.click(screen.getByRole('button', { name: 'Stub rescheduled' }));

    await waitFor(() => expect(trigger).toHaveFocus());
  });

  // Every test above uses exactly one actionable row, so a regression from the `Map` to a
  // single `useRef` would still pass them all; only two rows can tell them apart.
  it('returns focus to the SECOND row’s own trigger when two rows are actionable — the map is keyed, not a single ref', async () => {
    const user = userEvent.setup();
    const row1 = upcomingRow({ meetingId: 'm-row-1', canCancel: true });
    const row2 = upcomingRow({
      meetingId: 'm-row-2',
      canCancel: true,
      scheduledStartIso: '2026-09-02T10:00:00Z',
    });
    render(<CaseSurface view={clientView({ consultations: [row1, row2] })} />);

    const triggers = screen.getAllByRole('button', { name: ROW_TRIGGER_NAME });
    expect(triggers).toHaveLength(2);
    const [firstTrigger, secondTrigger] = triggers;
    if (firstTrigger === undefined || secondTrigger === undefined) {
      throw new Error('expected two row triggers');
    }

    await user.click(secondTrigger);
    await user.click(screen.getByRole('menuitem', { name: 'Cancel consultation' }));
    expect(screen.getByTestId('cancel-dialog-stub')).toHaveTextContent('meeting: m-row-2');
    await user.click(screen.getByRole('button', { name: 'Stub cancel-close' }));

    await waitFor(() => expect(secondTrigger).toHaveFocus());
    expect(firstTrigger).not.toHaveFocus();
  });
});

// ── BAL-573 — the invite dialog seam ───────────────────────────────────────────────────────

describe('CaseSurface — BAL-573 the invite dialog seam', () => {
  it('opening from the KEBAB mounts the dialog with that row’s meetingId', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', ordinal: 2, canInvite: true, guestCount: 0 });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: /Actions for consultation on/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Invite a colleague' }));

    const stub = screen.getByTestId('invite-dialog-stub');
    expect(stub).toHaveTextContent('meeting: m-row-1');
    expect(stub).toHaveTextContent('ordinal: 2');
  });

  it('opening from the GUEST-COUNT control does the same', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', ordinal: 3, canInvite: true, guestCount: 2 });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: /2 guests .* — manage/ }));

    const stub = screen.getByTestId('invite-dialog-stub');
    expect(stub).toHaveTextContent('meeting: m-row-1');
    expect(stub).toHaveTextContent('existingGuestCount: 2');
  });

  it('threads clientCompanyName and caseScopeDomains from the view on the CLIENT lens', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canInvite: true, guestCount: 0 });
    render(
      <CaseSurface
        view={clientView({
          consultations: [row],
          clientCompanyName: 'Northwind Industrial',
          caseScopeDomains: ['northwind.test'],
        })}
      />
    );

    await user.click(screen.getByRole('button', { name: /Actions for consultation on/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Invite a colleague' }));

    const stub = screen.getByTestId('invite-dialog-stub');
    expect(stub).toHaveTextContent('clientCompanyName: Northwind Industrial');
    expect(stub).toHaveTextContent('caseScopeDomains: northwind.test');
  });

  it('passes EMPTY caseScopeDomains on the EXPERT lens — nothing an expert types can widen a grant', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canInvite: true, guestCount: 0 });
    render(<CaseSurface view={expertView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: /Actions for consultation on/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Invite a colleague' }));

    const stub = screen.getByTestId('invite-dialog-stub');
    expect(stub).toHaveTextContent('caseScopeDomains:');
    expect(stub.textContent ?? '').not.toContain('caseScopeDomains: northwind');
  });

  it('threads lens from the view into the dialog (F1 — gates copy only, never authorization)', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canInvite: true, guestCount: 0 });
    render(<CaseSurface view={expertView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: /Actions for consultation on/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Invite a colleague' }));

    expect(screen.getByTestId('invite-dialog-stub')).toHaveTextContent('lens: expert');
  });

  it('track(CASE_ACTION_CLICKED, {action: "invite", lens}) fires exactly once per open', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canInvite: true, guestCount: 0 });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    await user.click(screen.getByRole('button', { name: /Actions for consultation on/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Invite a colleague' }));

    const inviteCalls = trackMock.mock.calls.filter(
      ([event]) => event === RECAP_EVENTS.CASE_ACTION_CLICKED
    );
    expect(inviteCalls).toEqual([
      [RECAP_EVENTS.CASE_ACTION_CLICKED, { action: 'invite', lens: 'client' }],
    ]);
  });

  it('dismissing returns focus to the GUEST-COUNT control, not the kebab, when the row has guests', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canInvite: true, guestCount: 2 });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    const guestTrigger = screen.getByRole('button', { name: /2 guests .* — manage/ });
    await user.click(guestTrigger);
    await user.click(screen.getByRole('button', { name: 'Stub invite-close' }));

    await waitFor(() => expect(guestTrigger).toHaveFocus());
  });

  it('dismissing returns focus to the KEBAB when the row has no guests', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canInvite: true, guestCount: 0 });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    const kebab = screen.getByRole('button', { name: /Actions for consultation on/ });
    await user.click(kebab);
    await user.click(screen.getByRole('menuitem', { name: 'Invite a colleague' }));
    await user.click(screen.getByRole('button', { name: 'Stub invite-close' }));

    await waitFor(() => expect(kebab).toHaveFocus());
  });

  /**
   * F5 — the trigger slot is tagged by whichever control fired, not derived from `row.guestCount`.
   * A row WITH guests still has two triggers, and opening from the KEBAB must return focus there,
   * never to the (unrelated) guest-count chip the user never touched.
   */
  it('dismissing returns focus to the KEBAB — not the guest-count chip — when the KEBAB opened it on a row WITH guests', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canInvite: true, guestCount: 2 });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    const kebab = screen.getByRole('button', { name: /Actions for consultation on/ });
    const guestChip = screen.getByRole('button', { name: /2 guests .* — manage/ });
    await user.click(kebab);
    await user.click(screen.getByRole('menuitem', { name: 'Invite a colleague' }));
    await user.click(screen.getByRole('button', { name: 'Stub invite-close' }));

    await waitFor(() => expect(kebab).toHaveFocus());
    expect(guestChip).not.toHaveFocus();
  });

  it('a successful invite refreshes the page and returns focus the same way a dismiss does', async () => {
    const user = userEvent.setup();
    const row = upcomingRow({ meetingId: 'm-row-1', canInvite: true, guestCount: 2 });
    render(<CaseSurface view={clientView({ consultations: [row] })} />);

    const guestTrigger = screen.getByRole('button', { name: /2 guests .* — manage/ });
    await user.click(guestTrigger);
    await user.click(screen.getByRole('button', { name: 'Stub invited' }));

    expect(mockRouterRefresh).toHaveBeenCalled();
    await waitFor(() => expect(guestTrigger).toHaveFocus());
  });
});

describe('CaseSurface — the People card disclosure is lens-accurate (BAL-573)', () => {
  it('the CLIENT-lens sentence names the company and the past consultations, verbatim', () => {
    // ⚠ A LITERAL PIN, NOT A CALL TO THE FUNCTION UNDER TEST — asserting
    // `PEOPLE_CARD_CLIENT_DISCLOSURE('Northwind Industrial')` against itself would stay green
    // even if the copy were gutted (e.g. dropping the company name or "past consultations").
    expect(PEOPLE_CARD_CLIENT_DISCLOSURE('Northwind Industrial')).toBe(
      "Guests on Northwind Industrial's email domain see this whole case, including past consultations. Anyone else sees only the consultation they're invited to."
    );

    render(
      <CaseSurface
        view={clientView({
          clientCompanyName: 'Northwind Industrial',
          caseScopeDomains: ['northwind.test'],
        })}
      />
    );
    expect(
      screen.getByText(PEOPLE_CARD_CLIENT_DISCLOSURE('Northwind Industrial'))
    ).toBeInTheDocument();
  });

  /**
   * F4 — a company with ZERO live `party_domains` rows (e.g. a freemail-founded individual
   * company, ADR-1038) grants case scope to nobody, so the aggregate line must not name a
   * widening that can never fire.
   */
  it('the CLIENT lens falls back to the narrow sentence when the company has NO live registered domains', () => {
    render(
      <CaseSurface
        view={clientView({ clientCompanyName: 'Northwind Industrial', caseScopeDomains: [] })}
      />
    );
    expect(screen.getByText(PEOPLE_CARD_NARROW_DISCLOSURE)).toBeInTheDocument();
    expect(screen.queryByText(/past consultations/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/whole case/i)).not.toBeInTheDocument();
  });

  it('the EXPERT-lens sentence names NEITHER the company NOR past consultations, verbatim', () => {
    // ⚠ A LITERAL PIN, for the same reason as the client arm above: `getByText` alone compares
    // the constant against itself, so an over-promise ("…see this whole case.") would render,
    // be found, and stay green. The negative checks cover both phrasings of that over-promise.
    expect(PEOPLE_CARD_NARROW_DISCLOSURE).toBe(
      "Guests you invite see only the consultation they're invited to."
    );

    render(<CaseSurface view={expertView()} />);
    expect(screen.getByText(PEOPLE_CARD_NARROW_DISCLOSURE)).toBeInTheDocument();
    expect(screen.queryByText(/past consultations/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/whole case/i)).not.toBeInTheDocument();
  });
});

describe('CaseSurface — follow-ups book in-page on an open case', () => {
  const PAUSED_PARTY = { ...BASE.party, availableForWork: false };

  it.each([
    ['available', BASE.party],
    ['paused (BAL-591)', PAUSED_PARTY],
  ])('OPEN + %s: both CTAs ask the quick-pick, never linking out', async (_label, party) => {
    const user = userEvent.setup();
    render(<CaseSurface view={clientView({ party, nudge: { kind: 'nothing_booked' } })} />);
    expect(screen.queryByRole('link', { name: 'Book with Amara again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Book a consultation' })).not.toBeInTheDocument();
    expect(screen.getByTestId('quick-pick-stub')).toHaveTextContent('request: 0');

    await user.click(screen.getByRole('button', { name: 'Book with Amara again' }));
    expect(screen.getByTestId('quick-pick-stub')).toHaveTextContent(
      'request: 1 source: book_again'
    );
    await user.click(screen.getByRole('button', { name: 'Book a consultation' }));
    expect(screen.getByTestId('quick-pick-stub')).toHaveTextContent(
      'request: 2 source: case_nudge'
    );
  });

  it('OPEN + no longer publicly listed: no in-page booking, and the nudge stops inviting one', () => {
    render(
      <CaseSurface
        view={clientView({
          party: { ...BASE.party, profileHref: null },
          nudge: { kind: 'nothing_booked' },
        })}
      />
    );
    expect(screen.queryByRole('button', { name: 'Book with Amara again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Book a consultation' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /book/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('quick-pick-stub')).not.toBeInTheDocument();
    expect(screen.getByText(/isn't available to book on Balo right now/)).toBeInTheDocument();
  });

  it('CLOSED + paused keeps the profile links (a new case lands on the paused card)', () => {
    render(
      <CaseSurface
        view={clientView({
          party: PAUSED_PARTY,
          nudge: { kind: 'nothing_booked' },
          header: { ...BASE.header, isOpen: false },
        })}
      />
    );
    expect(screen.getByRole('link', { name: 'Book with Amara again' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Book a consultation' })).toBeInTheDocument();
  });
});

describe('CaseSurface — Call now (BAL-651)', () => {
  const CALL_NOW: CaseCallNowView = {
    entry: 'button',
    calleeLabel: 'Amara',
    onlineBadge: true,
    calleeOnline: true,
    calleeTimeZone: null,
    confirm: {
      kind: 'client_terms',
      engagementId: ENGAGEMENT_ID,
      expertProfileId: 'expert-1',
      calleeOnline: true,
      rateLine: null,
      inPlaceCandidate: null,
      bookInPage: true,
    },
  };

  const originalUrl = globalThis.location.href;

  beforeEach(() => {
    mockRouterReplace.mockClear();
  });

  afterEach(() => {
    globalThis.history.replaceState({}, '', originalUrl);
  });

  it('renders no entry and no dialog without a call-now view', () => {
    render(<CaseSurface view={clientView()} />);
    expect(screen.queryByRole('button', { name: 'Call Amara now' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('call-now-dialog-stub')).not.toBeInTheDocument();
  });

  it('opens the confirm from the entry and closes it again', async () => {
    const user = userEvent.setup();
    render(<CaseSurface view={clientView()} callNowView={Promise.resolve(CALL_NOW)} />);
    expect(screen.queryByTestId('call-now-dialog-stub')).not.toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Call Amara now' }));
    expect(screen.getByTestId('call-now-dialog-stub')).toHaveTextContent('callee: Amara');
    expect(screen.getByTestId('call-now-dialog-stub')).toHaveTextContent('online: true');

    await user.click(screen.getByRole('button', { name: 'stub close' }));
    expect(screen.queryByTestId('call-now-dialog-stub')).not.toBeInTheDocument();
  });

  it('hands the dialog the attempt id the entry tap minted, and a new one on the next tap', async () => {
    const user = userEvent.setup();
    render(<CaseSurface view={clientView()} callNowView={Promise.resolve(CALL_NOW)} />);
    const entry = await screen.findByRole('button', { name: 'Call Amara now' });

    await user.click(entry);
    const first = screen.getByTestId('call-now-dialog-stub').textContent;
    expect(first).toMatch(/attempt: [0-9a-f-]{36}/);

    await user.click(screen.getByRole('button', { name: 'stub close' }));
    await user.click(entry);
    expect(screen.getByTestId('call-now-dialog-stub').textContent).not.toBe(first);
  });

  it('the confirm’s Book a time asks the quick-pick for the call_now follow-up', async () => {
    const user = userEvent.setup();
    render(<CaseSurface view={clientView()} callNowView={Promise.resolve(CALL_NOW)} />);
    await user.click(await screen.findByRole('button', { name: 'Call Amara now' }));
    await user.click(screen.getByRole('button', { name: 'stub book' }));
    expect(screen.getByTestId('quick-pick-stub')).toHaveTextContent('request: 1 source: call_now');
  });

  it('offers the confirm no booking when the expert is not publicly listed', async () => {
    const user = userEvent.setup();
    render(
      <CaseSurface
        view={clientView({ party: { ...BASE.party, profileHref: null } })}
        callNowView={Promise.resolve(CALL_NOW)}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Call Amara now' }));
    expect(screen.getByTestId('call-now-dialog-stub')).toHaveTextContent('book: none');
  });

  it('shows the page before the Call now read lands, and the entry once it does', async () => {
    let land: (view: CaseCallNowView) => void = () => undefined;
    const read = new Promise<CaseCallNowView>((resolve) => {
      land = resolve;
    });
    render(<CaseSurface view={clientView()} callNowView={read} />);

    expect(screen.getByTestId('quick-pick-stub')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Call Amara now' })).not.toBeInTheDocument();

    act(() => land(CALL_NOW));
    expect(await screen.findByRole('button', { name: 'Call Amara now' })).toBeInTheDocument();
  });

  it('renders no entry when the read resolves to nothing', async () => {
    render(<CaseSurface view={clientView()} callNowView={Promise.resolve(null)} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('button', { name: 'Call Amara now' })).not.toBeInTheDocument();
  });

  it('?call=1 waits for the Call now read before it opens the confirm or drops the param', async () => {
    globalThis.history.replaceState({}, '', `/cases/${ENGAGEMENT_ID}?call=1`);
    let land: (view: CaseCallNowView) => void = () => undefined;
    const read = new Promise<CaseCallNowView>((resolve) => {
      land = resolve;
    });
    render(<CaseSurface view={clientView()} callNowView={read} />);

    expect(globalThis.location.search).toBe('?call=1');
    expect(screen.queryByTestId('call-now-dialog-stub')).not.toBeInTheDocument();

    act(() => land(CALL_NOW));
    expect(await screen.findByTestId('call-now-dialog-stub')).toHaveTextContent('callee: Amara');
    expect(globalThis.location.search).toBe('');
  });

  it('?call=1 pushed while a refreshed read is in flight waits for that read, not the stale view', async () => {
    const stale = Promise.resolve<CaseCallNowView | null>(null);
    const { rerender } = render(<CaseSurface view={clientView()} callNowView={stale} />);
    await act(async () => {
      await stale;
    });

    globalThis.history.replaceState({}, '', `/cases/${ENGAGEMENT_ID}?call=1`);
    let land: (view: CaseCallNowView) => void = () => undefined;
    const fresh = new Promise<CaseCallNowView>((resolve) => {
      land = resolve;
    });
    rerender(<CaseSurface view={clientView()} callNowView={fresh} />);

    expect(globalThis.location.search).toBe('?call=1');
    expect(screen.queryByTestId('call-now-dialog-stub')).not.toBeInTheDocument();

    act(() => land(CALL_NOW));
    expect(await screen.findByTestId('call-now-dialog-stub')).toHaveTextContent('callee: Amara');
    expect(globalThis.location.search).toBe('');
  });

  it('?call=1 opens the confirm, strips the param and tracks the missed-call entry', async () => {
    globalThis.history.replaceState({}, '', `/cases/${ENGAGEMENT_ID}?call=1&x=1`);
    render(<CaseSurface view={clientView()} callNowView={Promise.resolve(CALL_NOW)} />);

    expect(await screen.findByTestId('call-now-dialog-stub')).toHaveTextContent('callee: Amara');
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      `/cases/${ENGAGEMENT_ID}?x=1`
    );
    expect(trackMock).toHaveBeenCalledWith(
      CALL_NOW_EVENTS.CLICKED,
      expect.objectContaining({ entry: 'missed_call_back', lens: 'client', surface: 'desktop' })
    );
  });

  it('?call=1 opens nothing when Call now is not offered, and still strips the param', async () => {
    globalThis.history.replaceState({}, '', `/cases/${ENGAGEMENT_ID}?call=1`);
    render(
      <CaseSurface
        view={clientView()}
        callNowView={Promise.resolve({ ...CALL_NOW, entry: 'busy', confirm: null })}
      />
    );

    await waitFor(() => expect(globalThis.location.search).toBe(''));
    expect(screen.queryByTestId('call-now-dialog-stub')).not.toBeInTheDocument();
    expect(trackMock).not.toHaveBeenCalledWith(CALL_NOW_EVENTS.CLICKED, expect.anything());
  });

  it('opens the follow-up once for ?book=1 and drops the param', () => {
    globalThis.history.replaceState({}, '', `/cases/${ENGAGEMENT_ID}?book=1&x=1`);
    render(<CaseSurface view={clientView()} />);

    expect(screen.getByTestId('quick-pick-stub')).toHaveTextContent('request: 1 source: call_now');
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      `/cases/${ENGAGEMENT_ID}?x=1`
    );
    expect(mockRouterReplace).not.toHaveBeenCalled();
  });

  it('drops ?book=1 but opens nothing when in-page booking is not on offer', () => {
    globalThis.history.replaceState({}, '', `/cases/${ENGAGEMENT_ID}?book=1`);
    render(<CaseSurface view={clientView({ party: { ...BASE.party, profileHref: null } })} />);

    expect(screen.queryByTestId('quick-pick-stub')).not.toBeInTheDocument();
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      `/cases/${ENGAGEMENT_ID}`
    );
    expect(mockRouterReplace).not.toHaveBeenCalled();
  });

  it('?book=1&src=bookable_notice opens the follow-up with the notice source and drops both', () => {
    globalThis.history.replaceState({}, '', `/cases/${ENGAGEMENT_ID}?book=1&src=bookable_notice`);
    render(<CaseSurface view={clientView()} />);

    expect(screen.getByTestId('quick-pick-stub')).toHaveTextContent(
      'request: 1 source: bookable_notice'
    );
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      `/cases/${ENGAGEMENT_ID}`
    );
  });

  it('does nothing without the param', () => {
    const replaceState = vi.spyOn(globalThis.history, 'replaceState');
    render(<CaseSurface view={clientView()} />);
    expect(replaceState).not.toHaveBeenCalled();
    replaceState.mockRestore();
    expect(screen.getByTestId('quick-pick-stub')).toHaveTextContent('request: 0');
  });
});

describe('CaseSurface — BAL-706 the bookable strip', () => {
  const SETUP = {
    bookable: false,
    missing: ['phone', 'calendar'],
    blockedBeyondSteps: null,
    viewerIsExpert: true,
    unverifiedPhone: null,
    calendarState: 'not_connected',
  } as const;

  it('mounts the strip with the counterparty party label and the engagement id', () => {
    render(<CaseSurface view={expertView()} bookableSetup={SETUP} />);

    expect(screen.getByTestId('case-bookable-strip-stub')).toHaveTextContent(
      `CloudPeak Consulting · ${ENGAGEMENT_ID}`
    );
  });

  it('renders no strip without a setup view', () => {
    render(<CaseSurface view={expertView()} />);

    expect(screen.queryByTestId('case-bookable-strip-stub')).not.toBeInTheDocument();
  });

  it('renders no strip when the setup view is null', () => {
    render(<CaseSurface view={expertView()} bookableSetup={null} />);

    expect(screen.queryByTestId('case-bookable-strip-stub')).not.toBeInTheDocument();
  });
});

describe('CaseSurface — a case with no calls yet (BAL-705)', () => {
  it.each([
    ['an expert nobody can book', { expertBookable: false }],
    [
      'a closed case',
      { header: { ...BASE.header, isOpen: false, closedAtIso: '2026-06-30T00:00:00Z' } },
    ],
  ])('unmounts the Consultations card with zero rows for %s', (_label, over) => {
    render(<CaseSurface view={clientView({ consultations: [], ...over })} />);
    expect(screen.queryByRole('heading', { name: 'Consultations' })).not.toBeInTheDocument();
  });

  it('unmounts the Consultations card with zero rows on the expert lens', () => {
    render(<CaseSurface view={expertView({ consultations: [] })} />);
    expect(screen.queryByRole('heading', { name: 'Consultations' })).not.toBeInTheDocument();
  });

  it('keeps the card when rows exist even if the expert is not bookable', () => {
    render(
      <CaseSurface
        view={clientView({ consultations: [HELD_CONSULTATION], expertBookable: false })}
      />
    );
    expect(screen.getByRole('heading', { name: 'Consultations' })).toBeInTheDocument();
  });

  it('shows the awaiting-reply nudge to the client, with no action', () => {
    render(<CaseSurface view={clientView({ nudge: { kind: 'awaiting_reply' } })} />);
    expect(screen.getByText('Message sent to Amara')).toBeInTheDocument();
    expect(screen.getByText(/Amara usually replies within 2 hours/)).toBeInTheDocument();
  });

  it('refreshes the page when someone other than the viewer posts while the awaiting-reply nudge shows', () => {
    render(<CaseSurface view={clientView({ nudge: { kind: 'awaiting_reply' } })} />);
    mockRouterRefresh.mockClear();
    act(() => {
      realtimeCapture.onMessage?.({
        id: 'msg-expert',
        conversationId: 'v-1',
        bodyHtml: '<p>Happy to help</p>',
        senderUserId: 'u0000000-0000-4000-8000-0000000000aa',
        senderName: 'Amara',
        createdAtIso: '2026-06-12T10:00:00Z',
      });
    });
    expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
  });

  it('does not refresh for the viewer’s own message while the awaiting-reply nudge shows', () => {
    render(<CaseSurface view={clientView({ nudge: { kind: 'awaiting_reply' } })} />);
    mockRouterRefresh.mockClear();
    act(() => {
      realtimeCapture.onMessage?.({
        id: 'msg-own',
        conversationId: 'v-1',
        bodyHtml: '<p>One more thing</p>',
        senderUserId: VIEWER_ID,
        senderName: 'Me',
        createdAtIso: '2026-06-12T10:00:00Z',
      });
    });
    expect(mockRouterRefresh).not.toHaveBeenCalled();
    expect(screen.getByText('Message sent to Amara')).toBeInTheDocument();
  });

  it('does not refresh on an incoming message when no awaiting-reply nudge shows', () => {
    render(<CaseSurface view={clientView({ nudge: null })} />);
    mockRouterRefresh.mockClear();
    act(() => {
      realtimeCapture.onMessage?.({
        id: 'msg-other',
        conversationId: 'v-1',
        bodyHtml: '<p>Hi</p>',
        senderUserId: 'u0000000-0000-4000-8000-0000000000aa',
        senderName: 'Amara',
        createdAtIso: '2026-06-12T10:00:00Z',
      });
    });
    expect(mockRouterRefresh).not.toHaveBeenCalled();
  });

  it('hides the in-page Book CTA on the party card when the expert is not bookable', () => {
    render(<CaseSurface view={clientView({ expertBookable: false })} />);
    expect(screen.queryByRole('button', { name: /Book with Amara again/ })).not.toBeInTheDocument();
    expect(screen.getByText('Arrange a time with Amara in the conversation.')).toBeInTheDocument();
  });

  it('clears reply_needed locally once the expert sends their own reply', async () => {
    const user = userEvent.setup();
    vi.mocked(postCaseMessageAction).mockResolvedValue({
      success: true,
      message: {
        id: 'msg-new',
        conversationId: 'v-1',
        bodyHtml: '<p>On it</p>',
        senderUserId: VIEWER_ID,
        senderName: 'Amara Okafor',
        createdAtIso: '2026-06-12T10:00:00Z',
      },
    });
    render(
      <CaseSurface
        view={expertView({
          nudge: { kind: 'reply_needed', clientLabel: 'Jordan Lee @ Northwind' },
        })}
      />
    );
    expect(screen.getByText('Jordan Lee @ Northwind messaged you')).toBeInTheDocument();

    await user.type(screen.getByRole('textbox'), 'On it');
    await user.click(screen.getByRole('button', { name: /send/i }));

    await waitFor(() =>
      expect(screen.queryByText('Jordan Lee @ Northwind messaged you')).not.toBeInTheDocument()
    );
  });

  describe('the missed_call nudge (BAL-707)', () => {
    const MISSED = {
      kind: 'missed_call',
      clientLabel: 'Jordan Lee @ Northwind',
      companyLabel: 'Northwind',
    } as const;
    const SETUP = {
      bookable: false,
      missing: ['phone'],
      blockedBeyondSteps: null,
      viewerIsExpert: true,
      unverifiedPhone: null,
      calendarState: 'not_connected',
    } as const;

    it('Reply focuses the composer and tracks the nudge click', async () => {
      const user = userEvent.setup();
      render(<CaseSurface view={expertView({ nudge: { ...MISSED, expertBookable: true } })} />);
      await user.click(screen.getByRole('button', { name: 'Reply' }));
      expect(screen.getByRole('textbox')).toHaveFocus();
      expect(trackMock).toHaveBeenCalledWith(CALL_NOW_EVENTS.MISSED_CALL_NEXT_STEP_CLICKED, {
        surface: 'nudge',
        action: 'reply',
      });
    });

    it('Ask to book prefills the composer with the line, caret at the end', async () => {
      const user = userEvent.setup();
      render(<CaseSurface view={expertView({ nudge: { ...MISSED, expertBookable: true } })} />);
      await user.click(screen.getByRole('button', { name: 'Ask to book' }));
      const box = screen.getByRole('textbox');
      await waitFor(() => expect(box).toHaveFocus());
      expect(box).toHaveValue(MISSED_CALL_COPY.askToBook);
      expect((box as HTMLTextAreaElement).selectionStart).toBe(MISSED_CALL_COPY.askToBook.length);
      expect(trackMock).toHaveBeenCalledWith(CALL_NOW_EVENTS.MISSED_CALL_NEXT_STEP_CLICKED, {
        surface: 'nudge',
        action: 'ask_to_book',
      });
    });

    it('Set up bookings scrolls to the strip and tracks it', async () => {
      const user = userEvent.setup();
      const strip = document.createElement('div');
      strip.id = 'case-bookable-strip';
      const scrollIntoView = vi.fn();
      strip.scrollIntoView = scrollIntoView;
      document.body.append(strip);
      render(
        <CaseSurface
          view={expertView({ nudge: { ...MISSED, expertBookable: false } })}
          bookableSetup={SETUP}
        />
      );
      await user.click(screen.getByRole('button', { name: 'Set up bookings' }));
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
      expect(trackMock).toHaveBeenCalledWith(CALL_NOW_EVENTS.MISSED_CALL_NEXT_STEP_CLICKED, {
        surface: 'nudge',
        action: 'set_up_bookings',
      });
      strip.remove();
    });

    it('Set up bookings scrolls instantly under reduced motion', async () => {
      const user = userEvent.setup();
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
      const strip = document.createElement('div');
      strip.id = 'case-bookable-strip';
      const scrollIntoView = vi.fn();
      strip.scrollIntoView = scrollIntoView;
      document.body.append(strip);
      render(
        <CaseSurface
          view={expertView({ nudge: { ...MISSED, expertBookable: false } })}
          bookableSetup={SETUP}
        />
      );
      await user.click(screen.getByRole('button', { name: 'Set up bookings' }));
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'center' });
      strip.remove();
      vi.unstubAllGlobals();
    });

    it('offers no Set up bookings when the viewer has no setup view', () => {
      render(<CaseSurface view={expertView({ nudge: { ...MISSED, expertBookable: false } })} />);
      expect(screen.queryByRole('button', { name: 'Set up bookings' })).not.toBeInTheDocument();
    });

    it('the expert own send clears the nudge', async () => {
      const user = userEvent.setup();
      vi.mocked(postCaseMessageAction).mockResolvedValue({
        success: true,
        message: {
          id: 'msg-new',
          conversationId: 'v-1',
          bodyHtml: '<p>On it</p>',
          senderUserId: VIEWER_ID,
          senderName: 'Amara Okafor',
          createdAtIso: '2026-06-12T10:00:00Z',
        },
      });
      render(<CaseSurface view={expertView({ nudge: { ...MISSED, expertBookable: true } })} />);
      await user.type(screen.getByRole('textbox'), 'On it');
      await user.click(screen.getByRole('button', { name: /send/i }));
      await waitFor(() =>
        expect(screen.queryByText(/You missed a call from/)).not.toBeInTheDocument()
      );
    });

    it('?reply=1 focuses the composer once and drops the param', async () => {
      globalThis.history.replaceState({}, '', `/cases/${ENGAGEMENT_ID}?reply=1&x=1`);
      render(<CaseSurface view={expertView({ nudge: { ...MISSED, expertBookable: true } })} />);
      await waitFor(() => expect(screen.getByRole('textbox')).toHaveFocus());
      expect(globalThis.location.pathname + globalThis.location.search).toBe(
        `/cases/${ENGAGEMENT_ID}?x=1`
      );
    });
  });

  it('moves focus into the composer when the expert taps Reply', async () => {
    const user = userEvent.setup();
    render(
      <CaseSurface
        view={expertView({
          nudge: { kind: 'reply_needed', clientLabel: 'Jordan Lee @ Northwind' },
        })}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Reply' }));
    expect(screen.getByRole('textbox')).toHaveFocus();
  });
});
