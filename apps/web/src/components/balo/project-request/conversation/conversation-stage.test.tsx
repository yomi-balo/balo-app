import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within, act, fireEvent } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import {
  track,
  CONVERSATION_EVENTS,
  DASHBOARD_EVENTS,
  PROJECT_EVENTS,
  REQUEST_FILE_EVENTS,
} from '@/lib/analytics';
import {
  ExpertCallBridgeProvider,
  useClientBookCall,
  useExpertProposeTimes,
  useExpertProposeTimesPending,
} from '../expert-call-bridge';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const VIEWER_ID = 'user-viewer';

vi.mock('server-only', () => ({}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
// BAL-283 — the intro-call dialog's phase transitions use motion/react; mocked per the
// balo-ui-skill's "mock framer-motion in component tests" rule.
vi.mock('motion/react', async () => {
  const { createMotionStub } = await import('@/test/motion-stub');
  return createMotionStub();
});

const mockPush = vi.hoisted(() => vi.fn());
// ⚠ `refresh` IS PART OF THE STUB, and its absence was a real hazard (BAL-283 round 1): the
// BAL-283 call paths call `router.refresh()` after a successful share/booking, so a stub
// without it threw a `TypeError` that the surrounding `.catch()` swallowed into an error
// toast — silently turning any post-action assertion into a test of the FAILURE path.
const mockRefresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

// Tiptap-free viewer stand-in (EOI intro card only — bubbles never use it).
vi.mock('@/components/balo/rich-text-editor', () => ({
  RichTextViewer: ({ value }: { value: string }) => <div data-testid="rt-viewer">{value}</div>,
}));

const {
  mockPostMessage,
  mockMarkRead,
  mockFetchThread,
  mockShareAvailability,
  mockBookIntroCall,
  mockRequestProposal,
  mockPresign,
  mockConfirm,
  mockDiscard,
  mockPut,
  mockDownload,
} = vi.hoisted(() => ({
  mockPresign: vi.fn(),
  mockConfirm: vi.fn(),
  mockDiscard: vi.fn(),
  mockPut: vi.fn(),
  mockDownload: vi.fn(),
  mockPostMessage: vi.fn(),
  mockMarkRead: vi.fn(),
  mockFetchThread: vi.fn(),
  mockShareAvailability: vi.fn(),
  mockBookIntroCall: vi.fn(),
  mockRequestProposal: vi.fn(),
}));

vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/post-conversation-message', () => ({
  postConversationMessageAction: (...args: unknown[]) => mockPostMessage(...args),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/mark-thread-read', () => ({
  markThreadReadAction: (...args: unknown[]) => mockMarkRead(...args),
}));
const mockSendTyping = vi.fn();
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/send-conversation-typing', () => ({
  sendConversationTypingAction: (...args: unknown[]) => mockSendTyping(...args),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/fetch-thread', () => ({
  fetchThreadAction: (...args: unknown[]) => mockFetchThread(...args),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/share-availability', () => ({
  shareAvailabilityAction: (...args: unknown[]) => mockShareAvailability(...args),
}));
vi.mock('@/lib/booking/actions/book-intro-call', () => ({
  bookIntroCallAction: (...args: unknown[]) => mockBookIntroCall(...args),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/request-proposal', () => ({
  requestProposalAction: (...args: unknown[]) => mockRequestProposal(...args),
}));
// BAL-540 — `DeclineTrackDialog` (rendered by this stage) statically imports both arms; both
// must be mocked so their real ('use server' + 'server-only', @balo/db-importing) modules
// never load in this jsdom test.
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/decline-track', () => ({
  declineTrackAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/decline-track-as-admin', () => ({
  declineTrackAsAdminAction: vi.fn(),
}));

// BAL-283 — Step 1's calendar is embedded "as shipped" (D3, same posture as
// `booking-flow-dialog.test.tsx`) — stubbed here so opening the intro-call dialog never
// exercises the calendar's own (separately tested) fetch state machine.
//
// ⚠ IT EXPOSES `onSlotSelect` AS A REAL BUTTON, deliberately: the round-1 C1 test drives a
// booking END TO END through this stage (pick → confirm → booked) to prove the thread's own
// state flips WITHOUT a remount, which an inert stub could not reach.
vi.mock('@/components/availability', () => ({
  ExpertAvailabilityCalendar: (props: {
    onSlotSelect?: (s: { start: string; end: string; duration: 15 | 30 | 45 | 60 }) => void;
    emptyAction?: React.ReactNode;
  }) => (
    <div data-testid="intro-call-calendar-stub">
      <button
        type="button"
        onClick={() =>
          props.onSlotSelect?.({
            start: '2026-06-05T09:00:00.000Z',
            end: '2026-06-05T09:30:00.000Z',
            duration: 30,
          })
        }
      >
        Pick 9am slot
      </button>
      {props.emptyAction}
    </div>
  ),
}));

// BAL-617 — the share pipeline: presign → PUT (progress) → confirm, plus the cancel-side discard
// and the preview/download mint. All five actions are mocked at the module level so their
// `@balo/db` / auth / R2 transitive imports never load in this jsdom suite.
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/request-shared-file-upload', () => ({
  requestSharedFileUploadAction: (...args: unknown[]) => mockPresign(...args),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/confirm-request-file-upload', () => ({
  confirmRequestFileUploadAction: (...args: unknown[]) => mockConfirm(...args),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/discard-request-file-upload', () => ({
  discardRequestFileUploadAction: (...args: unknown[]) => mockDiscard(...args),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/get-request-file-download', () => ({
  getRequestFileDownloadAction: (...args: unknown[]) => mockDownload(...args),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/revoke-request-file-grant', () => ({
  revokeRequestFileGrantAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/delete-request-file', () => ({
  deleteRequestFileAction: vi.fn(),
}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/components/balo/document-uploader/upload-file', () => ({
  formatBytes: (bytes: number) => `${bytes} B`,
  putWithProgress: (...args: unknown[]) => mockPut(...args),
}));

// Capture the realtime wiring so tests can inject incoming events, status and a typing view.
interface RealtimeInput {
  enabled: boolean;
  requestId: string;
  conversationIds: string[];
  onMessage: (m: unknown) => void;
  onFile: (f: unknown) => void;
  onFileShared?: (p: unknown) => void;
  typingConversationId?: string | null;
  sendTyping?: (conversationId: string, signal: 'started' | 'stopped') => Promise<unknown>;
}
interface TypingViewStub {
  typingClientIds: readonly string[];
  onKeystroke: () => void;
  onStopped: () => void;
}
const realtimeCapture: {
  input: RealtimeInput | null;
  status: string;
  typing: TypingViewStub | null;
} = {
  input: null,
  status: 'connected',
  typing: null,
};
// BAL-421 moved the hook to the anchor-agnostic path; the mock must follow the
// component's import specifier or the real hook runs and the realtime cases hang.
vi.mock('@/components/balo/conversation/use-conversation-realtime', () => ({
  useConversationRealtime: (input: RealtimeInput) => {
    realtimeCapture.input = input;
    return { status: realtimeCapture.status, typing: realtimeCapture.typing };
  },
}));

import { ConversationStage } from './conversation-stage';
import { RequestFilesProvider } from '../files/request-files-provider';
import type { RequestFilesView } from '@/lib/request-files/load-request-files';
import { thread as baseThread } from '@/test/fixtures/conversation';
import type {
  ConversationThreadView,
  ConversationView,
  UpcomingCallView,
} from '@/lib/project-request/conversation-view-types';
import type { ProjectRequestStatus } from '@/lib/project-request/resolve-request-lens';

const mockTrack = vi.mocked(track);
const mockToast = vi.mocked(toast);

/** This suite's default thread carries a published profile slug. */
function thread(overrides: Partial<ConversationThreadView> = {}): ConversationThreadView {
  return baseThread({ expertUsername: 'priya-nair', ...overrides });
}

function view(overrides: Partial<ConversationView> = {}): ConversationView {
  return {
    viewerUserId: VIEWER_ID,
    threads: [thread()],
    defaultThreadId: 'rel-1',
    initialMessages: [],
    initialHasEarlier: false,
    initialFiles: [],
    realtimeEnabled: true,
    ...overrides,
  };
}

function message(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    // BAL-424: an Ably payload names the CONVERSATION, never the relationship.
    conversationId: 'conv-1',
    bodyHtml: `<p>msg ${id}</p>`,
    senderUserId: 'user-expert',
    senderName: 'Priya Nair',
    createdAtIso: '2026-06-09T10:00:00.000Z',
    ...overrides,
  };
}

function fileView(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    conversationId: 'conv-1',
    fileName: `${id}.pdf`,
    contentType: 'application/pdf',
    sizeBytes: 1234,
    uploadedByUserId: 'user-expert',
    uploadedByName: 'Priya Nair',
    createdAtIso: '2026-06-09T11:00:00.000Z',
    ...overrides,
  };
}

function renderStage(
  v: ConversationView,
  lens: 'client' | 'expert' = 'client',
  initialAction?: 'message' | 'call',
  requestStatus: ProjectRequestStatus = 'eoi_submitted'
): void {
  render(
    <ConversationStage
      requestId={REQUEST_ID}
      lens={lens}
      requestStatus={requestStatus}
      view={v}
      requestTitle="CPQ implementation"
      clientCompanyName="Northwind Industrial"
      viewerEmailDomain="northwind.example"
      initialAction={initialAction}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  realtimeCapture.input = null;
  realtimeCapture.status = 'connected';
  realtimeCapture.typing = null;
  mockMarkRead.mockResolvedValue({ success: true, lastReadAtIso: new Date().toISOString() });
  mockFetchThread.mockResolvedValue({ success: true, messages: [], hasEarlier: false });
  mockPostMessage.mockResolvedValue({
    success: true,
    message: message('m-new', { senderUserId: VIEWER_ID }),
  });
  mockShareAvailability.mockResolvedValue({
    ok: true,
    isReshare: false,
    calendarConnected: true,
    sharedAtIso: '2026-08-25T00:00:00.000Z',
  });
  mockBookIntroCall.mockResolvedValue({
    ok: true,
    meetingId: 'meeting-1',
    joinPath: '/meetings/meeting-1/call',
    provisioned: true,
    scheduledStartIso: '2026-06-05T09:00:00.000Z',
    scheduledEndIso: '2026-06-05T09:30:00.000Z',
    durationMinutes: 30,
    guestsInvited: 0,
    guestInviteFailed: false,
    contextType: 'request_interaction',
  });
  mockPresign.mockResolvedValue({ success: true, presignedUrl: 'https://r2/put', key: 'k1' });
  mockPut.mockResolvedValue(undefined);
  mockDiscard.mockResolvedValue({ success: true });
  mockDownload.mockResolvedValue({ success: true, url: 'https://r2/get', contentType: 'x' });
  mockRequestProposal.mockResolvedValue({
    success: true,
    transitioned: true,
    expertProfileId: 'exp-1',
    analytics: {
      proposalRequestCount: 1,
      timeFromFirstEoiMs: 5000,
      messageCount: 4,
      fileCount: 1,
    },
  });
});

describe('ConversationStage — delivery workspace link', () => {
  it('threads deliveryEngagementId into the kickoff_approved nudge link', () => {
    render(
      <ConversationStage
        requestId={REQUEST_ID}
        lens="client"
        requestStatus="kickoff_approved"
        view={view({ threads: [thread({ stage: 'won' })] })}
        requestTitle="CPQ implementation"
        clientCompanyName="Northwind Industrial"
        viewerEmailDomain="northwind.example"
        deliveryEngagementId="eng-1"
      />
    );
    const link = screen.getByRole('link', { name: 'Open project workspace' });
    expect(link).toHaveAttribute('href', '/engagements/eng-1?from=request_detail');
  });
});

describe('ConversationStage — default tab + mount behaviour', () => {
  it('honors the server-picked default tab and marks it read on mount', async () => {
    const v = view({
      threads: [
        thread(),
        thread({
          relationshipId: 'rel-2',
          expertFirstName: 'Marcus',
          expertInitials: 'MC',
          expertName: 'Marcus Chen',
        }),
      ],
      defaultThreadId: 'rel-2',
    });
    renderStage(v);
    // Exact name — the nudge's "Book a call with Marcus" also mentions him.
    expect(screen.getByRole('button', { name: 'Marcus' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() =>
      expect(mockMarkRead).toHaveBeenCalledWith({ requestId: REQUEST_ID, relationshipId: 'rel-2' })
    );
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_THREAD_SELECTED,
      expect.objectContaining({ method: 'auto', relationship_id: 'rel-2', thread_count: 2 })
    );
  });

  it('shows the unread dot on non-active unread threads', () => {
    renderStage(
      view({
        threads: [
          thread(),
          thread({ relationshipId: 'rel-2', expertFirstName: 'Marcus', unread: true }),
        ],
        defaultThreadId: 'rel-1',
      })
    );
    expect(screen.getByText('Unread activity')).toBeInTheDocument();
  });

  it('subscribes realtime across ALL open threads, not just the active one', () => {
    renderStage(
      view({
        threads: [
          thread(),
          thread({
            relationshipId: 'rel-2',
            conversationId: 'conv-2',
            expertFirstName: 'Marcus',
          }),
        ],
      })
    );
    expect(realtimeCapture.input?.enabled).toBe(true);
    // BAL-424: channels key on the CONVERSATION, so this is what the hook subscribes.
    expect(realtimeCapture.input?.conversationIds).toEqual(['conv-1', 'conv-2']);
  });

  it('disables realtime when the server said so', () => {
    renderStage(view({ realtimeEnabled: false }));
    expect(realtimeCapture.input?.enabled).toBe(false);
  });
});

describe('ConversationStage — zero open threads', () => {
  it('client lens renders the invitation empty state with a disabled composer', () => {
    renderStage(view({ threads: [], defaultThreadId: null }));
    expect(screen.getByText('Your conversation lives here')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
  });

  it('expert lens explains the conversation opens after the EOI', () => {
    renderStage(view({ threads: [], defaultThreadId: null }), 'expert');
    expect(
      screen.getByText('Your conversation opens once you express interest')
    ).toBeInTheDocument();
    // Lens-aware disabled composer copy — never the client framing.
    expect(screen.getByRole('textbox', { name: 'Message them' })).toHaveAttribute(
      'placeholder',
      'Messaging opens once you express interest…'
    );
  });

  it('client lens disabled composer keeps the expert-framing copy', () => {
    renderStage(view({ threads: [], defaultThreadId: null }));
    expect(screen.getByRole('textbox', { name: 'Message them' })).toHaveAttribute(
      'placeholder',
      'Messaging opens once an expert expresses interest…'
    );
  });
});

describe('ConversationStage — tab switching (four states)', () => {
  it('fetches an unloaded thread, tracks the manual selection, and clears its dot', async () => {
    const user = userEvent.setup();
    mockFetchThread.mockResolvedValue({
      success: true,
      messages: [message('m-9', { relationshipId: 'rel-2' })],
      hasEarlier: false,
    });
    renderStage(
      view({
        threads: [
          thread(),
          thread({ relationshipId: 'rel-2', expertFirstName: 'Marcus', unread: true }),
        ],
      })
    );

    await user.click(screen.getByRole('button', { name: /Marcus/ }));
    // `false` since BAL-431 (OSD-2): the stage renders no in-thread files, so it must not
    // pay for a `listFiles` round trip on every tab switch.
    expect(mockFetchThread).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      relationshipId: 'rel-2',
      includeFiles: false,
    });
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_THREAD_SELECTED,
      expect.objectContaining({ method: 'manual', relationship_id: 'rel-2', was_unread: true })
    );
    expect(await screen.findByText('msg m-9')).toBeInTheDocument();
    expect(screen.queryByText('Unread activity')).not.toBeInTheDocument();
  });

  it('shows the per-thread error state with a working Retry', async () => {
    const user = userEvent.setup();
    mockFetchThread.mockResolvedValueOnce({ success: false, error: 'nope' });
    mockFetchThread.mockResolvedValueOnce({
      success: true,
      messages: [message('m-2', { relationshipId: 'rel-2' })],
      hasEarlier: false,
    });
    renderStage(
      view({ threads: [thread(), thread({ relationshipId: 'rel-2', expertFirstName: 'Marcus' })] })
    );

    await user.click(screen.getByRole('button', { name: /Marcus/ }));
    expect(await screen.findByText(/Couldn't load this conversation/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Retry/ }));
    expect(await screen.findByText('msg m-2')).toBeInTheDocument();
  });

  it('renders the empty-thread invitation for a loaded-but-empty thread', () => {
    renderStage(view());
    expect(screen.getByText('Start the conversation with Priya')).toBeInTheDocument();
  });
});

describe('ConversationStage — composer send', () => {
  it('posts, appends, clears the draft, toasts, and tracks', async () => {
    const user = userEvent.setup();
    renderStage(view());
    const textarea = screen.getByRole('textbox', { name: 'Message Priya' });
    await user.type(textarea, 'Hello there{Enter}');

    await waitFor(() =>
      expect(mockPostMessage).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        relationshipId: 'rel-1',
        body: 'Hello there',
      })
    );
    expect(await screen.findByText('msg m-new')).toBeInTheDocument();
    expect(textarea).toHaveValue('');
    expect(mockToast.success).toHaveBeenCalledWith('Message sent');
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_MESSAGE_SENT,
      expect.objectContaining({
        request_id: REQUEST_ID,
        relationship_id: 'rel-1',
        lens: 'client',
        is_first_message_in_thread: true,
      })
    );
  });

  it("refreshes the page once, on the expert's first message in the thread", async () => {
    const user = userEvent.setup();
    renderStage(view(), 'expert');
    const textarea = screen.getByRole('textbox', { name: 'Message the client' });
    await user.type(textarea, 'First{Enter}');
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Message sent'));
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    mockRefresh.mockClear();
    await user.type(textarea, 'Second{Enter}');
    await waitFor(() => expect(mockPostMessage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledTimes(2));
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("does not refresh on a client's first message in the thread", async () => {
    const user = userEvent.setup();
    renderStage(view());
    await user.type(screen.getByRole('textbox', { name: 'Message Priya' }), 'First{Enter}');
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Message sent'));
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('does not refresh when the expert had already written in the thread', async () => {
    const user = userEvent.setup();
    renderStage(view({ threads: [thread({ viewerHasSentMessage: true })] }), 'expert');
    await user.type(screen.getByRole('textbox', { name: 'Message the client' }), 'Again{Enter}');
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Message sent'));
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('keeps the draft and toasts on failure', async () => {
    const user = userEvent.setup();
    mockPostMessage.mockResolvedValue({ success: false, error: 'Could not send your message.' });
    renderStage(view());
    const textarea = screen.getByRole('textbox', { name: 'Message Priya' });
    await user.type(textarea, 'Important draft{Enter}');

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith('Could not send your message.')
    );
    expect(textarea).toHaveValue('Important draft');
  });
});

describe('ConversationStage — realtime ingestion', () => {
  it('appends an incoming message to the active thread and dedupes the echo', async () => {
    renderStage(view());
    act(() => realtimeCapture.input?.onMessage(message('m-77')));
    // The text shows in the bubble (and may echo in the nudge preview) —
    // dedupe means a SECOND identical event adds nothing.
    const occurrences = (await screen.findAllByText('msg m-77')).length;
    expect(occurrences).toBeGreaterThanOrEqual(1);
    act(() => realtimeCapture.input?.onMessage(message('m-77')));
    expect(screen.getAllByText('msg m-77')).toHaveLength(occurrences);
  });

  it('flags a NON-active thread unread on incoming activity', async () => {
    renderStage(
      view({
        threads: [
          thread(),
          thread({
            relationshipId: 'rel-2',
            conversationId: 'conv-2',
            expertFirstName: 'Marcus',
          }),
        ],
      })
    );
    expect(screen.queryByText('Unread activity')).not.toBeInTheDocument();
    act(() => realtimeCapture.input?.onMessage(message('m-88', { conversationId: 'conv-2' })));
    expect(await screen.findByText('Unread activity')).toBeInTheDocument();
  });

  it("a realtime message from the expert prompts a reply; a client teammate's does not", async () => {
    renderStage(view({ threads: [thread({ latestMessagePreview: null })] }));
    act(() => realtimeCapture.input?.onMessage(message('m-t', { senderUserId: 'user-teammate' })));
    expect(await screen.findByText("Meet Priya — they're keen to help")).toBeInTheDocument();
    act(() => realtimeCapture.input?.onMessage(message('m-e')));
    expect(
      await screen.findByText('Priya sent a message — reply to keep momentum')
    ).toBeInTheDocument();
  });

  it('never flags own multi-device messages unread', () => {
    renderStage(
      view({
        threads: [
          thread(),
          thread({
            relationshipId: 'rel-2',
            conversationId: 'conv-2',
            expertFirstName: 'Marcus',
          }),
        ],
      })
    );
    act(() =>
      realtimeCapture.input?.onMessage(
        message('m-99', { conversationId: 'conv-2', senderUserId: VIEWER_ID })
      )
    );
    expect(screen.queryByText('Unread activity')).not.toBeInTheDocument();
  });
});

describe('ConversationStage — deep-link initial action', () => {
  beforeEach(() => {
    globalThis.history.replaceState(null, '', '/projects/req-1?thread=rel-1&open=message&x=2');
  });

  it('message: focuses the composer and drops ?thread and ?open from the URL', async () => {
    renderStage(view(), 'client', 'message');
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveFocus());
    expect(globalThis.location.search).toBe('?x=2');
  });

  it('call (client): opens the booking dialog with no server call', async () => {
    renderStage(view(), 'client', 'call');
    expect(
      await screen.findByText('Pick a time — this is a free intro call, no commitment.')
    ).toBeInTheDocument();
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED,
      expect.objectContaining({ surface: 'header', lens: 'client' })
    );
    expect(mockBookIntroCall).not.toHaveBeenCalled();
    expect(globalThis.location.search).toBe('?x=2');
  });

  it('call never shares the expert’s availability from a deep link', () => {
    renderStage(view(), 'expert', 'call');
    expect(mockShareAvailability).not.toHaveBeenCalled();
    expect(screen.queryByText(/free intro call/)).not.toBeInTheDocument();
  });

  it('tells the visitor a closed request is closed, runs nothing and drops the params', () => {
    renderStage(view(), 'client', 'message', 'closed');
    expect(screen.getByRole('textbox')).not.toHaveFocus();
    expect(vi.mocked(toast).info).toHaveBeenCalledWith('This request is closed');
    expect(globalThis.location.search).toBe('?x=2');
  });

  it('does nothing when there is no thread to act on', () => {
    renderStage(view({ threads: [], defaultThreadId: null }), 'client', 'call');
    expect(mockTrack).not.toHaveBeenCalled();
  });
});

describe('ConversationStage — call + EOI intro', () => {
  it('CLIENT lens: fires the call analytics, then opens the booking dialog with NO server call', async () => {
    const user = userEvent.setup();
    renderStage(view());
    // Desktop header call button (also reachable via nudge/rail).
    const [callButton] = screen.getAllByRole('button', { name: 'Book a call' });
    expect(callButton).toBeDefined();
    await user.click(callButton as HTMLElement);
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED,
      expect.objectContaining({ surface: 'header', lens: 'client' })
    );
    // The dialog opens locally — no booking action fires on click alone (plan §12.5 step 2).
    expect(
      await screen.findByText('Pick a time — this is a free intro call, no commitment.')
    ).toBeInTheDocument();
    expect(mockBookIntroCall).not.toHaveBeenCalled();
    expect(mockShareAvailability).not.toHaveBeenCalled();
  });

  it('EXPERT lens: fires the call analytics BEFORE shareAvailabilityAction and toasts the result', async () => {
    const user = userEvent.setup();
    renderStage(view(), 'expert');
    const [callButton] = screen.getAllByRole('button', { name: 'Propose times' });
    expect(callButton).toBeDefined();
    await user.click(callButton as HTMLElement);
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED,
      expect.objectContaining({ surface: 'header', lens: 'expert' })
    );
    await waitFor(() =>
      expect(mockShareAvailability).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        relationshipId: 'rel-1',
        surface: 'header',
      })
    );
    /**
     * ⚠ THE REAL STRING, NOT `expect.anything()` (round-1 CRITICAL). This branch runs ONLY for
     * `lens === 'expert'`, and the description used to interpolate `expertFirstName` — WHICH IS
     * THE VIEWER — so Priya was told "Priya can now pick a time from your calendar." The
     * previous `expect.anything()` could never have caught it, and would not catch the
     * regression either.
     */
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith('Availability shared', {
        description: 'Northwind Industrial can now pick a time from your calendar.',
      })
    );
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_AVAILABILITY_SHARED,
      expect.objectContaining({ surface: 'header', is_reshare: false })
    );
    // The call-CTA click never opens a dialog for the expert lens (Ruling 3 — no picker).
    expect(
      screen.queryByText('Pick a time — this is a free intro call, no commitment.')
    ).not.toBeInTheDocument();
  });

  it('EXPERT lens: the page nudge bridge shares availability on the page_nudge surface, reporting pending', async () => {
    const user = userEvent.setup();
    let resolveShare: (value: unknown) => void = () => undefined;
    mockShareAvailability.mockReturnValue(
      new Promise((resolve) => {
        resolveShare = resolve;
      })
    );
    function PageNudgeStandIn(): React.JSX.Element {
      const proposeTimes = useExpertProposeTimes();
      const pending = useExpertProposeTimesPending();
      return (
        <button type="button" disabled={proposeTimes === null} onClick={() => proposeTimes?.()}>
          {pending ? 'Page nudge sharing' : 'Page nudge propose'}
        </button>
      );
    }
    render(
      <ExpertCallBridgeProvider>
        <PageNudgeStandIn />
        <ConversationStage
          requestId={REQUEST_ID}
          lens="expert"
          requestStatus="eoi_submitted"
          view={view()}
          requestTitle="CPQ implementation"
          clientCompanyName="Northwind Industrial"
          viewerEmailDomain="northwind.example"
        />
      </ExpertCallBridgeProvider>
    );
    await user.click(await screen.findByRole('button', { name: 'Page nudge propose' }));
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED,
      expect.objectContaining({ surface: 'page_nudge', lens: 'expert' })
    );
    await waitFor(() =>
      expect(mockShareAvailability).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        relationshipId: 'rel-1',
        surface: 'page_nudge',
      })
    );
    expect(screen.getByRole('button', { name: 'Page nudge sharing' })).toBeInTheDocument();
    await act(async () => {
      resolveShare({
        ok: true,
        isReshare: false,
        calendarConnected: true,
        sharedAtIso: '2026-10-21T00:00:00.000Z',
      });
    });
    expect(await screen.findByRole('button', { name: 'Page nudge propose' })).toBeInTheDocument();
  });

  it('EXPERT lens: the toast NEVER names the viewer themselves, even without a company name', async () => {
    const user = userEvent.setup();
    render(
      <ConversationStage
        requestId={REQUEST_ID}
        lens="expert"
        requestStatus="eoi_submitted"
        view={view()}
        requestTitle="CPQ implementation"
        clientCompanyName={null as unknown as string}
        viewerEmailDomain="northwind.example"
      />
    );
    const [callButton] = screen.getAllByRole('button', { name: 'Propose times' });
    await user.click(callButton as HTMLElement);

    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith('Availability shared', {
        description: 'The client can now pick a time from your calendar.',
      })
    );
    // `Priya` is the EXPERT — the viewer. It must never appear in their own success toast.
    const [, options] = vi.mocked(mockToast.success).mock.calls[0] as [
      string,
      { description: string },
    ];
    expect(options.description).not.toContain('Priya');
  });

  /**
   * ⚠⚠ C1 — THE POST-ACTION HALF OF BAL-283, WITHOUT A REMOUNT. `router.refresh()` PRESERVES
   * client component state by design and `<ConversationStage key={view.id}>` keys on the
   * REQUEST id, which does not change on a refresh — so nothing re-seeds `threads` from the
   * prop. These two tests assert the OPTIMISTIC flip: they never re-render with a new `view`.
   */
  it('EXPERT lens: after a successful share the CTA becomes the pill and the nudge flips to waiting — NO remount', async () => {
    const user = userEvent.setup();
    renderStage(view(), 'expert');

    expect(screen.getAllByRole('button', { name: 'Propose times' }).length).toBeGreaterThan(0);

    await user.click(screen.getAllByRole('button', { name: 'Propose times' })[0] as HTMLElement);

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Propose times' })).not.toBeInTheDocument()
    );
    expect(
      screen.getByText('Availability shared — waiting on Northwind Industrial')
    ).toBeInTheDocument();
    // The de-emphasised re-share affordance replaces the primary CTA.
    expect(screen.getByRole('button', { name: /Share again/ })).toBeInTheDocument();
  });

  it('CLIENT lens: after a successful booking the CTA disappears and the nudge becomes the done cell — NO remount', async () => {
    const user = userEvent.setup();
    renderStage(view());

    await user.click(screen.getAllByRole('button', { name: 'Book a call' })[0] as HTMLElement);
    await user.click(await screen.findByRole('button', { name: 'Pick 9am slot' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm & book call' }));

    expect(await screen.findByText("You're booked!")).toBeInTheDocument();
    // Close the dialog so the underlying stage is the only thing on screen.
    await user.click(screen.getByRole('button', { name: 'Back to conversation' }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Book a call' })).not.toBeInTheDocument()
    );
    expect(screen.getByText('Call booked with Priya')).toBeInTheDocument();
  });

  it('pins the client-lens EOI intro card at the top of the fully-loaded thread', () => {
    renderStage(view({ threads: [thread({ eoiHtml: '<p>My pitch</p>' })] }));
    expect(screen.getByText('Expression of interest')).toBeInTheDocument();
    expect(screen.getByTestId('rt-viewer')).toHaveTextContent('My pitch');
  });

  it('shows the mobile overflow trigger only when it has content', () => {
    renderStage(view({ threads: [thread({ expertUsername: null })] }));
    expect(screen.queryByRole('button', { name: 'More thread options' })).not.toBeInTheDocument();
  });

  it('links the desktop header name to the public profile on the client lens', () => {
    renderStage(view());
    expect(screen.getByRole('link', { name: 'Priya Nair' })).toHaveAttribute(
      'href',
      '/experts/priya-nair'
    );
  });

  it('never links the header name on the expert lens, even with a username', () => {
    renderStage(view(), 'expert');
    expect(screen.queryByRole('link', { name: 'Priya Nair' })).not.toBeInTheDocument();
  });

  it('renders the header name plain when the profile is not public', () => {
    renderStage(view({ threads: [thread({ expertUsername: null })] }));
    expect(screen.queryByRole('link', { name: 'Priya Nair' })).not.toBeInTheDocument();
  });

  it('opens the overflow sheet with the profile link when a username exists', async () => {
    const user = userEvent.setup();
    renderStage(view());
    await user.click(screen.getByRole('button', { name: 'More thread options' }));
    const profileLink = await screen.findByRole('link', { name: /View Priya's profile/ });
    expect(profileLink).toHaveAttribute('href', '/experts/priya-nair');
  });
});

describe('ConversationStage — load earlier', () => {
  it('loads earlier messages with the strict keyset cursor and prepends them', async () => {
    const user = userEvent.setup();
    mockFetchThread.mockResolvedValue({
      success: true,
      messages: [message('m-0', { createdAtIso: '2026-06-08T10:00:00.000Z' })],
      hasEarlier: false,
    });
    renderStage(view({ initialMessages: [message('m-1') as never], initialHasEarlier: true }));
    await user.click(screen.getByRole('button', { name: /Load earlier/ }));
    expect(mockFetchThread).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      relationshipId: 'rel-1',
      before: { createdAtIso: '2026-06-09T10:00:00.000Z', id: 'm-1' },
      includeFiles: false,
    });
    expect(await screen.findByText('msg m-0')).toBeInTheDocument();
    // Fully loaded now — the button collapses.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Load earlier/ })).not.toBeInTheDocument()
    );
  });
});

/**
 * ⚠⚠ CONVERSATION FILES ARE STILL RETIRED ON THIS SURFACE (BAL-431 / OSD-2). Sharing a file is a
 * REQUEST-level act (BAL-617): the paperclip opens the share dialog and the file is stored on the
 * request, never as a `conversation_files` row. Without a file lens (no provider) there is
 * nothing to share into, so these cases assert the ABSENCE of the old affordances, and that a
 * legacy conversation-file event or row is never rendered.
 */
describe('ConversationStage — no conversation files on the request surface', () => {
  it('renders no composer attach control and no file input without a file lens', () => {
    renderStage(view());
    expect(screen.queryByRole('button', { name: 'Attach a file' })).not.toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it('renders no Files pill, paperclip or drawer — on either lens', () => {
    renderStage(view({ threads: [thread({ fileCount: 4 })] }), 'expert');
    expect(screen.queryByRole('button', { name: /Files/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /shared files/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Shared in this conversation')).not.toBeInTheDocument();
  });

  it('never renders a file bubble, even when the server view still carries files', () => {
    // `view.initialFiles` is still BUILT by the shared conversation view-model (the case
    // surface consumes it); this stage deliberately does not read it.
    renderStage(view({ initialFiles: [fileView('f-legacy') as never] }));
    expect(screen.queryByText('f-legacy.pdf')).not.toBeInTheDocument();
  });

  it('ignores a realtime FILE event instead of appending or flagging unread', () => {
    renderStage(
      view({
        threads: [
          thread(),
          thread({ relationshipId: 'rel-2', conversationId: 'conv-2', expertFirstName: 'Marcus' }),
        ],
      })
    );
    act(() => realtimeCapture.input?.onFile(fileView('f-rt', { conversationId: 'conv-2' })));
    expect(screen.queryByText('f-rt.pdf')).not.toBeInTheDocument();
    expect(screen.queryByText('Unread activity')).not.toBeInTheDocument();
  });
});

describe('ConversationStage — mobile action rail', () => {
  it('hides the rail while the composer is focused', async () => {
    const user = userEvent.setup();
    renderStage(view());
    // "Request proposal" stub renders twice: desktop header + mobile rail
    // (jsdom does not apply the responsive CSS that splits them).
    expect(screen.getAllByRole('button', { name: 'Request proposal' })).toHaveLength(2);
    await user.click(screen.getByRole('textbox', { name: 'Message Priya' }));
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Request proposal' })).toHaveLength(1)
    );
  });
});

describe('ConversationStage — per-thread composer drafts', () => {
  const TWO_THREADS = (): ConversationView =>
    view({
      threads: [thread(), thread({ relationshipId: 'rel-2', expertFirstName: 'Marcus' })],
    });

  it('preserves each thread’s draft across tab switches (Slack behaviour)', async () => {
    const user = userEvent.setup();
    renderStage(TWO_THREADS());

    await user.type(screen.getByRole('textbox', { name: 'Message Priya' }), 'Draft for Priya');
    await user.click(screen.getByRole('button', { name: 'Marcus' }));

    // Marcus's composer starts EMPTY — Priya's draft never leaks across.
    const marcusBox = screen.getByRole('textbox', { name: 'Message Marcus' });
    expect(marcusBox).toHaveValue('');

    await user.type(marcusBox, 'Draft for Marcus');
    await user.click(screen.getByRole('button', { name: 'Priya' }));
    expect(screen.getByRole('textbox', { name: 'Message Priya' })).toHaveValue('Draft for Priya');

    await user.click(screen.getByRole('button', { name: 'Marcus' }));
    expect(screen.getByRole('textbox', { name: 'Message Marcus' })).toHaveValue('Draft for Marcus');
  });

  it('never cross-sends: Enter posts the ACTIVE thread’s own draft only', async () => {
    const user = userEvent.setup();
    renderStage(TWO_THREADS());

    await user.type(screen.getByRole('textbox', { name: 'Message Priya' }), 'For Priya only');
    await user.click(screen.getByRole('button', { name: 'Marcus' }));
    await user.type(screen.getByRole('textbox', { name: 'Message Marcus' }), 'For Marcus{Enter}');

    await waitFor(() => expect(mockPostMessage).toHaveBeenCalledTimes(1));
    expect(mockPostMessage).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      relationshipId: 'rel-2',
      body: 'For Marcus',
    });
    // Sending cleared ONLY Marcus's draft — Priya's stays intact.
    await user.click(screen.getByRole('button', { name: 'Priya' }));
    expect(screen.getByRole('textbox', { name: 'Message Priya' })).toHaveValue('For Priya only');
    await user.click(screen.getByRole('button', { name: 'Marcus' }));
    expect(screen.getByRole('textbox', { name: 'Message Marcus' })).toHaveValue('');
  });

  it('keeps the failed thread’s draft after a rejected send', async () => {
    const user = userEvent.setup();
    mockPostMessage.mockResolvedValue({ success: false, error: 'nope' });
    renderStage(TWO_THREADS());

    await user.type(screen.getByRole('textbox', { name: 'Message Priya' }), 'Keep me{Enter}');
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('nope'));
    expect(screen.getByRole('textbox', { name: 'Message Priya' })).toHaveValue('Keep me');
  });
});

describe('ConversationStage — request proposal (BAL-272 / A5)', () => {
  /** Click the desktop-header CTA, then confirm inside the AlertDialog. */
  async function openAndConfirm(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    const [headerCta] = screen.getAllByRole('button', { name: 'Request proposal' });
    expect(headerCta).toBeDefined();
    await user.click(headerCta as HTMLElement);
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Request proposal' }));
  }

  it('CTA click fires the funnel event and opens the confirm beat (no action yet)', async () => {
    const user = userEvent.setup();
    renderStage(view());
    const [headerCta] = screen.getAllByRole('button', { name: 'Request proposal' });
    await user.click(headerCta as HTMLElement);

    expect(mockTrack).toHaveBeenCalledWith(CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED, {
      request_id: REQUEST_ID,
      relationship_id: 'rel-1',
      surface: 'header',
      cta: 'request',
    });
    expect(await screen.findByText('Request a proposal from Priya?')).toBeInTheDocument();
    expect(mockRequestProposal).not.toHaveBeenCalled();
  });

  it('confirm runs the action, flips the thread to the requested pill, toasts, and fires both events', async () => {
    const user = userEvent.setup();
    renderStage(view());
    await openAndConfirm(user);

    await waitFor(() =>
      expect(mockRequestProposal).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        relationshipId: 'rel-1',
      })
    );
    // Local flip: warning pill in, primary CTA out — no refetch needed.
    expect(await screen.findByText('Proposal requested')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request proposal' })).not.toBeInTheDocument();
    // The re-keyed thread nudge flips to the waiting cell.
    expect(screen.getByText('Priya is preparing the proposal')).toBeInTheDocument();

    expect(mockToast.success).toHaveBeenCalledWith('Proposal requested — Priya has been notified.');
    expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_PROPOSAL_REQUESTED, {
      request_id: REQUEST_ID,
      relationship_id: 'rel-1',
      expert_id: 'exp-1',
      actor: 'client',
      surface: 'header',
      proposal_request_count: 1,
      time_from_first_eoi_ms: 5000,
      message_count: 4,
      file_count: 1,
      thread_count: 1,
    });
    expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_REQUEST_STATUS_TRANSITIONED, {
      request_id: REQUEST_ID,
      from: 'eoi_submitted',
      to: 'proposal_requested',
      actor: 'client',
    });
  });

  it('omits the transition event (and the eoi timing when null) for a non-first request', async () => {
    const user = userEvent.setup();
    mockRequestProposal.mockResolvedValue({
      success: true,
      transitioned: false,
      expertProfileId: 'exp-1',
      analytics: {
        proposalRequestCount: 2,
        timeFromFirstEoiMs: null,
        messageCount: 0,
        fileCount: 0,
      },
    });
    renderStage(view());
    await openAndConfirm(user);

    await waitFor(() =>
      expect(mockTrack).toHaveBeenCalledWith(
        PROJECT_EVENTS.PROJECT_PROPOSAL_REQUESTED,
        expect.not.objectContaining({ time_from_first_eoi_ms: expect.anything() })
      )
    );
    expect(mockTrack).not.toHaveBeenCalledWith(
      PROJECT_EVENTS.PROJECT_REQUEST_STATUS_TRANSITIONED,
      expect.anything()
    );
  });

  it('already_requested (stale tab): reconciles the pill, toast.info, no commit events', async () => {
    const user = userEvent.setup();
    mockRequestProposal.mockResolvedValue({
      success: false,
      error: "You've already requested a proposal from this expert.",
      code: 'already_requested',
    });
    renderStage(view());
    await openAndConfirm(user);

    expect(await screen.findByText('Proposal requested')).toBeInTheDocument();
    expect(mockToast.info).toHaveBeenCalledWith(
      "You've already requested a proposal from this expert."
    );
    expect(mockTrack).not.toHaveBeenCalledWith(
      PROJECT_EVENTS.PROJECT_PROPOSAL_REQUESTED,
      expect.anything()
    );
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it('rail surface is tracked as rail', async () => {
    const user = userEvent.setup();
    renderStage(view());
    const [, railCta] = screen.getAllByRole('button', { name: 'Request proposal' });
    await user.click(railCta as HTMLElement);
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED,
      expect.objectContaining({ surface: 'rail' })
    );
  });

  it('expert lens: the "Build proposal" CTA navigates to the composer + fires the funnel event (A6.2)', async () => {
    const user = userEvent.setup();
    renderStage(
      view({ threads: [thread({ relationshipStatus: 'proposal_requested' })] }),
      'expert'
    );
    const [headerCta] = screen.getAllByRole('button', { name: 'Build proposal' });
    expect(headerCta).toBeDefined();
    expect(headerCta).toBeEnabled();
    await user.click(headerCta as HTMLElement);

    expect(mockTrack).toHaveBeenCalledWith(CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED, {
      request_id: REQUEST_ID,
      relationship_id: 'rel-1',
      surface: 'header',
      cta: 'build',
    });
    expect(mockPush).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/rel-1`);
    // It opens the composer, never the client's request-proposal confirm beat.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(mockRequestProposal).not.toHaveBeenCalled();
  });

  it('expert lens: the rail "Build proposal" CTA tracks the rail surface', async () => {
    const user = userEvent.setup();
    renderStage(
      view({ threads: [thread({ relationshipStatus: 'proposal_requested' })] }),
      'expert'
    );
    // DOM order is header → thread-nudge → mobile rail; the rail CTA is last.
    const ctas = screen.getAllByRole('button', { name: 'Build proposal' });
    const railCta = ctas.at(-1);
    expect(railCta).toBeDefined();
    await user.click(railCta as HTMLElement);
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED,
      expect.objectContaining({ surface: 'rail' })
    );
  });

  it('expert lens: every "Build proposal" CTA (header, rail, thread-nudge) is live and opens the composer', async () => {
    const user = userEvent.setup();
    renderStage(
      view({ threads: [thread({ relationshipStatus: 'proposal_requested' })] }),
      'expert'
    );
    // The thread nudge also surfaces its own live "Build proposal" primary.
    expect(screen.getByText('The client requested your proposal — build it')).toBeInTheDocument();

    const ctas = screen.getAllByRole('button', { name: 'Build proposal' });
    // Header + rail + thread-nudge primary = at least three live entry points.
    expect(ctas.length).toBeGreaterThanOrEqual(3);
    for (const cta of ctas) {
      mockPush.mockClear();
      expect(cta).toBeEnabled();
      await user.click(cta);
      expect(mockPush).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/rel-1`);
    }
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED,
      expect.objectContaining({ surface: 'nudge', cta: 'build' })
    );
  });

  it("client + proposal_submitted: 'View proposal' is LIVE — pushes the review route + fires the funnel (A6.3)", async () => {
    const user = userEvent.setup();
    render(
      <ConversationStage
        requestId={REQUEST_ID}
        lens="client"
        requestStatus="proposal_submitted"
        view={view({ threads: [thread({ relationshipStatus: 'proposal_submitted' })] })}
        requestTitle="CPQ implementation"
        clientCompanyName="Northwind Industrial"
        viewerEmailDomain="northwind.example"
      />
    );
    // Desktop header + mobile rail — both enabled now.
    const ctas = screen.getAllByRole('button', { name: 'View proposal' });
    expect(ctas.length).toBeGreaterThanOrEqual(2);
    for (const cta of ctas) {
      expect(cta).toBeEnabled();
      expect(cta).not.toHaveAttribute('aria-disabled');
    }

    const [headerCta] = ctas;
    await user.click(headerCta as HTMLElement);
    expect(mockTrack).toHaveBeenCalledWith(CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED, {
      request_id: REQUEST_ID,
      relationship_id: 'rel-1',
      surface: 'header',
      cta: 'view',
    });
    expect(mockPush).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/rel-1`);
    // It opens the review surface, never the client's request-proposal confirm beat.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(mockRequestProposal).not.toHaveBeenCalled();

    // The rail surface is tracked as 'rail'.
    const railCta = ctas.at(-1);
    await user.click(railCta as HTMLElement);
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED,
      expect.objectContaining({ surface: 'rail' })
    );
  });

  it("client + proposal_submitted: the nudge's Accept opens the review with the confirmation up, View opens it plain", async () => {
    const user = userEvent.setup();
    render(
      <ConversationStage
        requestId={REQUEST_ID}
        lens="client"
        requestStatus="proposal_submitted"
        view={view({ threads: [thread({ relationshipStatus: 'proposal_submitted' })] })}
        requestTitle="CPQ implementation"
        clientCompanyName="Northwind Industrial"
        viewerEmailDomain="northwind.example"
      />
    );
    await user.click(screen.getByRole('button', { name: "Accept Priya's proposal" }));
    expect(mockPush).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/rel-1?accept=1`);

    expect(mockTrack).toHaveBeenCalledWith(CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED, {
      request_id: REQUEST_ID,
      relationship_id: 'rel-1',
      surface: 'nudge',
      cta: 'accept',
    });

    mockPush.mockClear();
    await user.click(screen.getByRole('button', { name: 'View full proposal' }));
    expect(mockPush).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/rel-1`);
    expect(mockTrack).toHaveBeenCalledWith(CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED, {
      request_id: REQUEST_ID,
      relationship_id: 'rel-1',
      surface: 'nudge',
      cta: 'view',
    });
  });

  it("expert + proposal_submitted: 'View submitted proposal' is LIVE — pushes the submitted route (A6.3)", async () => {
    const user = userEvent.setup();
    renderStage(
      view({ threads: [thread({ relationshipStatus: 'proposal_submitted' })] }),
      'expert'
    );
    const [headerCta] = screen.getAllByRole('button', { name: 'View submitted proposal' });
    expect(headerCta).toBeDefined();
    expect(headerCta).toBeEnabled();
    await user.click(headerCta as HTMLElement);
    expect(mockPush).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/rel-1`);
  });

  it('expert + open change request: header and nudge Revise CTAs push the revise composer', async () => {
    const user = userEvent.setup();
    renderStage(
      view({
        threads: [
          thread({
            relationshipStatus: 'proposal_submitted',
            changeRequest: {
              requestedBy: 'Dana @ Northwind',
              notePreview: 'Add more deliverables',
              nextVersion: 2,
            },
          }),
        ],
      }),
      'expert'
    );
    expect(screen.queryByRole('button', { name: 'View submitted proposal' })).toBeNull();
    expect(
      screen.getAllByText('Dana @ Northwind requested changes to your proposal').length
    ).toBeGreaterThan(0);
    const ctas = screen.getAllByRole('button', { name: /Revise proposal/ });
    expect(ctas.length).toBeGreaterThan(1);
    for (const cta of ctas) {
      mockPush.mockClear();
      await user.click(cta);
      expect(mockPush).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/rel-1`);
    } // Revise is its own funnel step, never folded into Build.
    expect(mockTrack).toHaveBeenCalledWith(CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED, {
      request_id: REQUEST_ID,
      relationship_id: 'rel-1',
      surface: 'header',
      cta: 'revise',
    });
  });
});

describe('ConversationStage — realtime status chip', () => {
  it("shows the quiet 'Live updates paused' chip only when the connection failed", () => {
    realtimeCapture.status = 'failed';
    renderStage(view());
    expect(screen.getByText(/Live updates paused — refresh to catch up\./)).toBeInTheDocument();
  });

  it('renders no chip while connected', () => {
    renderStage(view());
    expect(screen.queryByText(/Live updates paused/)).not.toBeInTheDocument();
  });
});

/**
 * ⚠ The "typing…" line. Typing follows the ACTIVE thread only (AC6 — Ably caps attached channels
 * per connection, and a project request fans out to one thread per expert), exactly while that
 * thread's composer is live. The hook is mocked, so each test states the typing view it reports.
 */
describe('ConversationStage — typing indicator', () => {
  function typingView(typingClientIds: readonly string[]): TypingViewStub {
    return { typingClientIds, onKeystroke: vi.fn(), onStopped: vi.fn() };
  }

  const TWO_THREADS = (): ConversationView =>
    view({
      threads: [
        thread(),
        thread({ relationshipId: 'rel-2', conversationId: 'conv-2', expertFirstName: 'Marcus' }),
      ],
    });

  it('asks for typing on the ACTIVE thread only — messages still fan out to every thread', () => {
    renderStage(view({ ...TWO_THREADS(), defaultThreadId: 'rel-2' }));
    expect(realtimeCapture.input?.typingConversationId).toBe('conv-2');
    expect(realtimeCapture.input?.conversationIds).toEqual(['conv-1', 'conv-2']);
  });

  it('moves typing to the newly active thread on a tab switch', async () => {
    const user = userEvent.setup();
    renderStage(TWO_THREADS());
    expect(realtimeCapture.input?.typingConversationId).toBe('conv-1');

    await user.click(screen.getByRole('button', { name: 'Marcus' }));

    expect(realtimeCapture.input?.typingConversationId).toBe('conv-2');
  });

  it('asks for NO typing when the composer is disabled (zero open threads)', () => {
    realtimeCapture.typing = typingView(['user-expert']);
    renderStage(view({ threads: [], defaultThreadId: null }));
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
    expect(realtimeCapture.input?.typingConversationId).toBeNull();
    // …and the disabled stage renders no typing line, whatever the hook reports.
    expect(screen.queryByText(/typing…/)).not.toBeInTheDocument();
  });

  it('⚠ sends typing through the server under the RELATIONSHIP id the conversation maps to', async () => {
    mockSendTyping.mockResolvedValue({ success: true });
    renderStage(view({ ...TWO_THREADS(), defaultThreadId: 'rel-2' }));

    await realtimeCapture.input?.sendTyping?.('conv-2', 'started');

    // The action's gate speaks relationship ids; the hook speaks conversation ids.
    expect(mockSendTyping).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      relationshipId: 'rel-2',
      signal: 'started',
    });
  });

  it('sends nothing for a conversation that is not one of this request’s threads', async () => {
    renderStage(TWO_THREADS());

    await realtimeCapture.input?.sendTyping?.('conv-unknown', 'started');

    expect(mockSendTyping).not.toHaveBeenCalled();
  });

  it('asks for NO typing when no thread is active', () => {
    renderStage(view({ defaultThreadId: null }));
    expect(realtimeCapture.input?.typingConversationId).toBeNull();
  });

  it('shows the typist’s FIRST name, resolved from the active thread’s loaded messages', () => {
    realtimeCapture.typing = typingView(['user-expert']);
    renderStage(view({ initialMessages: [message('m-1') as never] }));
    expect(screen.getByRole('status')).toHaveTextContent('Priya is typing…');
  });

  it('says "Someone is typing…" for an id the thread’s messages do not name', () => {
    realtimeCapture.typing = typingView(['user-stranger']);
    renderStage(view({ initialMessages: [message('m-1') as never] }));
    expect(screen.getByRole('status')).toHaveTextContent('Someone is typing…');
  });

  it('renders no typing UI at all when the hook reports no typing view (realtime off)', () => {
    renderStage(view({ initialMessages: [message('m-1') as never] }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText(/typing…/)).not.toBeInTheDocument();
  });

  it('wires the composer: a keystroke reports typing, and blur reports the stop', async () => {
    const user = userEvent.setup();
    const typing = typingView([]);
    realtimeCapture.typing = typing;
    renderStage(view());

    await user.type(screen.getByRole('textbox', { name: 'Message Priya' }), 'Hi');
    expect(typing.onKeystroke).toHaveBeenCalledTimes(2);
    await user.tab();

    expect(typing.onStopped).toHaveBeenCalledTimes(1);
  });
});

// ── BAL-616 — always-bookable calls ──────────────────────────────────────────────────────────

function callAt(meetingId: string, iso: string, contextType: UpcomingCallView['contextType']) {
  return { meetingId, scheduledStartIso: iso, contextType } satisfies UpcomingCallView;
}

function renderStageAt(
  v: ConversationView,
  requestStatus: ProjectRequestStatus,
  lens: 'client' | 'expert' = 'client',
  children: React.ReactNode = null
): void {
  render(
    <ExpertCallBridgeProvider>
      {children}
      <ConversationStage
        requestId={REQUEST_ID}
        lens={lens}
        requestStatus={requestStatus}
        view={v}
        requestTitle="CPQ implementation"
        clientCompanyName="Northwind Industrial"
        viewerEmailDomain="northwind.example"
        deliveryEngagementId={requestStatus === 'kickoff_approved' ? 'eng-1' : null}
      />
    </ExpertCallBridgeProvider>
  );
}

describe('ConversationStage — call CTA analytics (BAL-616)', () => {
  it('client, nothing booked: tracks request_status, upcoming_count 0 and the in_place route', async () => {
    const user = userEvent.setup();
    renderStageAt(view(), 'eoi_submitted');
    await user.click(screen.getAllByRole('button', { name: 'Book a call' })[0] as HTMLElement);
    expect(mockTrack).toHaveBeenCalledWith(CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED, {
      request_id: REQUEST_ID,
      relationship_id: 'rel-1',
      lens: 'client',
      surface: 'header',
      request_status: 'eoi_submitted',
      upcoming_count: 0,
      route: 'in_place',
    });
  });

  it('client with a call booked: Book another call tracks upcoming_count 1 and opens the dialog', async () => {
    const user = userEvent.setup();
    renderStageAt(
      view({
        threads: [
          thread({
            upcomingCalls: [callAt('m-1', '2099-12-01T10:00:00.000Z', 'request_interaction')],
          }),
        ],
      }),
      'eoi_submitted'
    );
    await user.click(
      screen.getAllByRole('button', { name: 'Book another call' })[0] as HTMLElement
    );
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED,
      expect.objectContaining({ upcoming_count: 1, route: 'in_place', surface: 'header' })
    );
    expect(await screen.findByText(/Pick a time/)).toBeInTheDocument();
  });

  it('expert: the route is null', async () => {
    const user = userEvent.setup();
    renderStageAt(view(), 'eoi_submitted', 'expert');
    await user.click(screen.getAllByRole('button', { name: 'Propose times' })[0] as HTMLElement);
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED,
      expect.objectContaining({ lens: 'expert', route: null, request_status: 'eoi_submitted' })
    );
  });
});

describe('ConversationStage — the profile route (BAL-616)', () => {
  it('a thread the request moved on from links to the profile, tracks route profile, opens no dialog', async () => {
    const user = userEvent.setup();
    renderStageAt(
      view({ threads: [thread({ stage: 'not_selected', relationshipStatus: 'declined' })] }),
      'accepted'
    );
    // jsdom cannot navigate; swallow the default action after React has handled the click.
    document.addEventListener('click', (event) => event.preventDefault(), { once: true });
    const [link] = screen.getAllByRole('link', { name: 'Book a call' });
    expect(link).toHaveAttribute('href', '/experts/priya-nair?book=1&src=request_thread');
    await user.click(link as HTMLElement);

    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED,
      expect.objectContaining({ route: 'profile', request_status: 'accepted' })
    );
    expect(screen.queryByText(/Pick a time/)).not.toBeInTheDocument();
    expect(mockToast.info).not.toHaveBeenCalled();
  });
});

describe('ConversationStage — the three-call cap (BAL-616)', () => {
  const THREE = [
    callAt('m-1', '2099-12-01T10:00:00.000Z', 'request_interaction'),
    callAt('m-2', '2099-12-02T10:00:00.000Z', 'request_interaction'),
    callAt('m-3', '2099-12-03T10:00:00.000Z', 'request_interaction'),
  ];

  it('at the cap, Book another call toasts the cap copy and does not open the dialog', async () => {
    const user = userEvent.setup();
    renderStageAt(view({ threads: [thread({ upcomingCalls: THREE })] }), 'eoi_submitted');
    await user.click(
      screen.getAllByRole('button', { name: 'Book another call' })[0] as HTMLElement
    );

    expect(mockToast.info).toHaveBeenCalledWith('You have 3 calls booked with Priya.', {
      description: 'Once one has happened you can book another.',
    });
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED,
      expect.objectContaining({ upcoming_count: 3 })
    );
    expect(screen.queryByText(/Pick a time/)).not.toBeInTheDocument();
  });

  it('below the cap it opens the dialog and shows no toast', async () => {
    const user = userEvent.setup();
    renderStageAt(
      view({ threads: [thread({ upcomingCalls: THREE.slice(0, 2) })] }),
      'eoi_submitted'
    );
    await user.click(
      screen.getAllByRole('button', { name: 'Book another call' })[0] as HTMLElement
    );
    expect(await screen.findByText(/Pick a time/)).toBeInTheDocument();
    expect(mockToast.info).not.toHaveBeenCalled();
  });
});

describe('ConversationStage — optimistic booking insert (BAL-616)', () => {
  it('keeps the list soonest-first: an earlier booking becomes the next call, the old one drops to "+1 more"', async () => {
    // Pinned well before both calls, so neither renders as "today" / "tomorrow".
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-01T00:00:00.000Z'));
    try {
      const user = userEvent.setup();
      const later = callAt('m-later', '2026-12-01T10:00:00.000Z', 'request_interaction');
      renderStageAt(view({ threads: [thread({ upcomingCalls: [later] })] }), 'eoi_submitted');

      await user.click(
        screen.getAllByRole('button', { name: 'Book another call' })[0] as HTMLElement
      );
      await user.click(await screen.findByRole('button', { name: 'Pick 9am slot' }));
      await user.click(await screen.findByRole('button', { name: 'Confirm & book call' }));
      await user.click(await screen.findByRole('button', { name: 'Back to conversation' }));

      const [more] = await screen.findAllByRole('button', { name: 'Show 1 more upcoming call' });
      await user.click(more as HTMLElement);
      const items = within(await screen.findByRole('dialog')).getAllByRole('listitem');
      expect(items[0]).toHaveTextContent('Fri 5 Jun at 9:00 am');
      expect(items[1]).toHaveTextContent('Tue 1 Dec at 10:00 am');
    } finally {
      vi.useRealTimers();
    }
  });

  it('passes the booked call context type through to the thread', async () => {
    const user = userEvent.setup();
    mockBookIntroCall.mockResolvedValue({
      ok: true,
      meetingId: 'meeting-9',
      joinPath: '/meetings/meeting-9/call',
      provisioned: true,
      scheduledStartIso: '2026-06-05T09:00:00.000Z',
      scheduledEndIso: '2026-06-05T09:30:00.000Z',
      durationMinutes: 30,
      guestsInvited: 0,
      guestInviteFailed: false,
      contextType: 'project_call',
    });
    renderStageAt(
      view({ threads: [thread({ stage: 'won', relationshipStatus: 'accepted' })] }),
      'kickoff_approved'
    );
    await user.click(screen.getAllByRole('button', { name: 'Book a call' })[0] as HTMLElement);
    await user.click(await screen.findByRole('button', { name: 'Pick 9am slot' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm & book call' }));
    await user.click(await screen.findByRole('button', { name: 'Back to conversation' }));

    // A booked project call links to the delivery workspace (the engagement exists at kickoff).
    expect(
      (await screen.findAllByRole('link', { name: 'Fri 5 Jun at 9:00 am' }))[0]
    ).toHaveAttribute('href', '/engagements/eng-1?from=request_detail');
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_INTRO_CALL_BOOKED,
      expect.objectContaining({ context_type: 'project_call', request_status: 'kickoff_approved' })
    );
  });
});

describe('ConversationStage — dialog call kind (BAL-616)', () => {
  it('an active thread books an intro call; the won thread books a call', async () => {
    const user = userEvent.setup();
    renderStageAt(view(), 'eoi_submitted');
    await user.click(screen.getAllByRole('button', { name: 'Book a call' })[0] as HTMLElement);
    expect(await screen.findByText('Book an intro call with Priya Nair')).toBeInTheDocument();
  });

  it('won thread: "Book a call with …" and no "intro" anywhere in the dialog', async () => {
    const user = userEvent.setup();
    renderStageAt(
      view({ threads: [thread({ stage: 'won', relationshipStatus: 'accepted' })] }),
      'accepted'
    );
    await user.click(screen.getAllByRole('button', { name: 'Book a call' })[0] as HTMLElement);
    expect(await screen.findByText('Book a call with Priya Nair')).toBeInTheDocument();
    expect(screen.getByText('Pick a time — calls with Priya are free.')).toBeInTheDocument();
  });
});

describe('ConversationStage — Join analytics (BAL-616)', () => {
  it('Join reports UP_NEXT_CLICKED on the request_thread surface', async () => {
    const assign = vi.fn();
    const realLocation = globalThis.location;
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: { href: realLocation.href, origin: realLocation.origin, assign },
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T09:59:00.000Z'));
    try {
      const user = userEvent.setup();
      renderStageAt(
        view({
          threads: [
            thread({
              upcomingCalls: [callAt('m-1', '2026-12-01T10:00:00.000Z', 'request_interaction')],
            }),
          ],
        }),
        'eoi_submitted'
      );
      const [join] = await screen.findAllByRole('button', { name: /Join Priya Nair's meeting/ });
      await user.click(join as HTMLElement);

      expect(mockTrack).toHaveBeenCalledWith(DASHBOARD_EVENTS.UP_NEXT_CLICKED, {
        target: 'join',
        meeting_type: 'request_interaction',
        row_state: 'starting_soon',
        surface: 'request_thread',
      });
      expect(assign).toHaveBeenCalledWith('/meetings/m-1/call');
    } finally {
      vi.useRealTimers();
      Object.defineProperty(globalThis, 'location', { configurable: true, value: realLocation });
    }
  });
});

describe('ConversationStage — the kickoff board bridge (BAL-616)', () => {
  function BoardStandIn(): React.JSX.Element {
    const bookCall = useClientBookCall();
    return (
      <button type="button" disabled={bookCall === null} onClick={() => bookCall?.()}>
        Pick a time (board)
      </button>
    );
  }

  const WON = thread({
    relationshipId: 'rel-2',
    conversationId: 'conv-2',
    expertFirstName: 'Marcus',
    expertName: 'Marcus Chen',
    expertInitials: 'MC',
    stage: 'won',
    relationshipStatus: 'accepted',
  });

  it('selects the won thread, tracks the kickoff_board surface and opens the dialog', async () => {
    const user = userEvent.setup();
    renderStageAt(
      view({
        threads: [thread({ stage: 'not_selected', relationshipStatus: 'declined' }), WON],
        defaultThreadId: 'rel-1',
      }),
      'accepted',
      'client',
      <BoardStandIn />
    );
    await user.click(screen.getByRole('button', { name: 'Pick a time (board)' }));

    // The modal dialog hides the tab strip from the accessibility tree.
    expect(screen.getByRole('button', { name: 'Marcus', hidden: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED,
      expect.objectContaining({
        surface: 'kickoff_board',
        relationship_id: 'rel-2',
        upcoming_count: 0,
        route: 'in_place',
        request_status: 'accepted',
      })
    );
    expect(await screen.findByText('Book a call with Marcus Chen')).toBeInTheDocument();
  });

  it('does not re-select when the won thread is already on screen', async () => {
    const user = userEvent.setup();
    renderStageAt(
      view({ threads: [thread({ stage: 'won', relationshipStatus: 'accepted' })] }),
      'accepted',
      'client',
      <BoardStandIn />
    );
    mockTrack.mockClear();
    await user.click(screen.getByRole('button', { name: 'Pick a time (board)' }));
    expect(mockTrack).not.toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_THREAD_SELECTED,
      expect.anything()
    );
    expect(await screen.findByText('Book a call with Priya Nair')).toBeInTheDocument();
  });

  it('registers no handler once the won thread has an upcoming call, or off the won stage', () => {
    renderStageAt(
      view({
        threads: [
          thread({
            stage: 'won',
            relationshipStatus: 'accepted',
            upcomingCalls: [callAt('m-1', '2099-12-01T10:00:00.000Z', 'request_interaction')],
          }),
        ],
      }),
      'accepted',
      'client',
      <BoardStandIn />
    );
    expect(screen.getByRole('button', { name: 'Pick a time (board)' })).toBeDisabled();
  });

  it('registers no handler for the expert lens', () => {
    renderStageAt(
      view({ threads: [thread({ stage: 'won', relationshipStatus: 'accepted' })] }),
      'accepted',
      'expert',
      <BoardStandIn />
    );
    expect(screen.getByRole('button', { name: 'Pick a time (board)' })).toBeDisabled();
  });
});

describe('ConversationStage — a closed request reads as a record (BAL-616)', () => {
  const SURVIVING_CALL = callAt('m-1', '2099-12-01T10:00:00.000Z', 'request_interaction');
  const closedView = (): ConversationView =>
    view({
      threads: [
        thread({
          stage: 'request_closed',
          relationshipStatus: 'declined',
          expertUsername: 'priya',
          upcomingCalls: [SURVIVING_CALL],
        }),
      ],
    });

  it('disables the composer with the closed copy and never posts', async () => {
    const user = userEvent.setup();
    renderStageAt(closedView(), 'closed');
    const box = screen.getByPlaceholderText('This request is closed — messaging is off.');
    expect(box).toBeDisabled();
    await user.type(box, 'hello');
    expect(mockPostMessage).not.toHaveBeenCalled();
  });

  it('offers exactly one control, Book a call to the profile, and no join, proposal or decline', () => {
    renderStageAt(closedView(), 'closed');
    for (const link of screen.getAllByRole('link', { name: 'Book a call' })) {
      expect(link).toHaveAttribute('href', '/experts/priya?book=1&src=request_thread');
    }
    expect(
      screen.queryAllByRole('button', { name: /proposal|decline|join|book another/i })
    ).toHaveLength(0);
  });

  it('shows the closed nudge', () => {
    renderStageAt(closedView(), 'closed');
    expect(screen.getByText('This request was closed.')).toBeInTheDocument();
  });

  it('attaches no typing signal, but still marks the thread read', async () => {
    renderStageAt(closedView(), 'closed');
    expect(realtimeCapture.input?.typingConversationId).toBeNull();
    await waitFor(() =>
      expect(mockMarkRead).toHaveBeenCalledWith({ requestId: REQUEST_ID, relationshipId: 'rel-1' })
    );
  });

  it('tracks the Book a call click as a profile route with no upcoming calls', async () => {
    const user = userEvent.setup();
    renderStageAt(closedView(), 'closed');
    document.addEventListener('click', (event) => event.preventDefault(), { once: true });
    const [link] = screen.getAllByRole('link', { name: 'Book a call' });
    await user.click(link as HTMLElement);
    expect(mockTrack).toHaveBeenCalledWith(CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED, {
      request_id: REQUEST_ID,
      relationship_id: 'rel-1',
      lens: 'client',
      surface: 'header',
      request_status: 'closed',
      upcoming_count: 0,
      route: 'profile',
    });
  });

  it('a not-selected thread that still holds a call reports upcoming_count 0 with the profile route', async () => {
    const user = userEvent.setup();
    renderStageAt(
      view({
        threads: [
          thread({
            stage: 'not_selected',
            relationshipStatus: 'declined',
            upcomingCalls: [SURVIVING_CALL],
          }),
        ],
      }),
      'accepted'
    );
    document.addEventListener('click', (event) => event.preventDefault(), { once: true });
    const [link] = screen.getAllByRole('link', { name: 'Book a call' });
    await user.click(link as HTMLElement);
    expect(mockTrack).toHaveBeenCalledWith(
      CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED,
      expect.objectContaining({ upcoming_count: 0, route: 'profile', request_status: 'accepted' })
    );
  });
});

/**
 * BAL-617 — sharing a file from the conversation. The paperclip and a drop open the share dialog
 * at once (nothing is staged in the composer); the audience is written on Share; the cards the
 * share posted appear in the open thread.
 */
describe('ConversationStage — sharing a file from the conversation (BAL-617)', () => {
  const PRIYA_REL = 'rel-1';
  const MARCUS_REL = 'rel-2';

  const CLIENT_FILES: RequestFilesView = {
    lens: 'client',
    files: [],
    liveTracks: [
      { relationshipId: PRIYA_REL, trackName: 'Priya Nair' },
      { relationshipId: MARCUS_REL, trackName: 'Marcus Chen' },
    ],
    requestKind: 'matched',
  };
  const EXPERT_FILES: RequestFilesView = {
    lens: 'expert',
    files: [],
    requestKind: 'matched',
    clientPartyName: 'Acme Corp',
    closedReason: null,
  };

  const CLIENT_FILE_VIEW = {
    id: 'file-1',
    fileName: 'nda.pdf',
    contentType: 'application/pdf',
    sizeBytes: 5,
    source: 'client' as const,
    uploadedByName: 'Sarah @ Northwind',
    createdAtIso: '2026-06-09T12:00:00.000Z',
    audience: {
      type: 'grants' as const,
      grants: [{ relationshipId: PRIYA_REL, trackName: 'Priya Nair' }],
    },
    visibleToLiveTrackIds: [PRIYA_REL],
    canDelete: true,
  };

  function cardMessage(
    id: string,
    overrides: Record<string, unknown> = {}
  ): Record<string, unknown> {
    return {
      id,
      conversationId: 'conv-1',
      bodyHtml: '<p>Here is the NDA</p>',
      senderUserId: VIEWER_ID,
      senderName: 'Sarah Chen',
      createdAtIso: '2026-06-09T12:00:00.000Z',
      requestSharedFile: { kind: 'client', file: CLIENT_FILE_VIEW },
      ...overrides,
    };
  }

  function twoThreads(): ConversationView {
    return view({
      threads: [
        thread(),
        thread({
          relationshipId: MARCUS_REL,
          conversationId: 'conv-2',
          expertFirstName: 'Marcus',
          expertName: 'Marcus Chen',
          expertInitials: 'MC',
        }),
      ],
    });
  }

  function renderWithFiles(
    v: ConversationView,
    filesView: RequestFilesView | null,
    options: { lens?: 'client' | 'expert'; status?: ProjectRequestStatus } = {}
  ): void {
    render(
      <RequestFilesProvider requestId={REQUEST_ID} initialView={filesView} brief={null}>
        <ConversationStage
          requestId={REQUEST_ID}
          lens={options.lens ?? 'client'}
          requestStatus={options.status ?? 'eoi_submitted'}
          view={v}
          requestTitle="CPQ implementation"
          clientCompanyName="Northwind Industrial"
          viewerEmailDomain="northwind.example"
        />
      </RequestFilesProvider>
    );
  }

  const nda = (): File => new File(['hello'], 'nda.pdf', { type: 'application/pdf' });

  async function pickViaPaperclip(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    const input = document.querySelector('input[type="file"]');
    if (input === null) throw new Error('no file input');
    await user.upload(input as HTMLInputElement, nda());
  }

  // `hidden`: Radix marks the page behind an open dialog aria-hidden.
  const composerBox = (): HTMLElement =>
    screen.getByRole('textbox', { name: 'Message Priya', hidden: true });
  const shareButton = (): HTMLElement =>
    within(screen.getByRole('dialog')).getByRole('button', { name: /^Share with|^Sharing/ });

  beforeEach(() => {
    mockConfirm.mockResolvedValue({
      success: true,
      view: CLIENT_FILE_VIEW,
      threadMessages: [{ relationshipId: PRIYA_REL, message: cardMessage('m-card') }],
    });
  });

  describe('the entry points', () => {
    /** AC1 — the paperclip opens the dialog straight away, "{name} only" first and preselected. */
    it('opens the share dialog with "{name} only" preselected on a paperclip pick, staging nothing', async () => {
      const user = userEvent.setup();
      renderWithFiles(twoThreads(), CLIENT_FILES);
      expect(screen.getByRole('button', { name: 'Share a file' })).toBeInTheDocument();
      await pickViaPaperclip(user);

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('heading', { name: 'Share a file' })).toBeInTheDocument();
      expect(within(dialog).getByText('nda.pdf')).toBeInTheDocument();
      const radios = within(dialog).getAllByRole('radio');
      expect(radios[0]).toHaveTextContent('Priya only');
      expect(radios[0]).toHaveAttribute('aria-checked', 'true');
      expect(shareButton()).toHaveTextContent('Share with Priya');
      // Nothing staged in the composer: no upload strip, draft untouched.
      expect(screen.queryByText(/^Sharing nda\.pdf/)).not.toBeInTheDocument();
      expect(composerBox()).toHaveValue('');
      expect(mockTrack).toHaveBeenCalledWith(REQUEST_FILE_EVENTS.SHARE_DIALOG_OPENED, {
        entry_point: 'composer',
      });
      expect(mockPresign).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: REQUEST_ID, fileName: 'nda.pdf' })
      );
    });

    /** AC8 — the drop overlay, then the same dialog. */
    it('shows the drop overlay on dragover and opens the dialog on drop', async () => {
      renderWithFiles(twoThreads(), CLIENT_FILES);
      expect(screen.queryByText('Drop to share a file')).not.toBeInTheDocument();
      fireEvent.dragOver(composerBox(), { dataTransfer: { types: ['Files'], files: [] } });
      expect(screen.getByText('Drop to share a file')).toBeInTheDocument();

      fireEvent.drop(composerBox(), { dataTransfer: { types: ['Files'], files: [nda()] } });
      expect(screen.queryByText('Drop to share a file')).not.toBeInTheDocument();
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('nda.pdf')).toBeInTheDocument();
      expect(mockTrack).toHaveBeenCalledWith(REQUEST_FILE_EVENTS.SHARE_DIALOG_OPENED, {
        entry_point: 'drop',
      });
    });

    it('ignores a drag and a drop while the share dialog is open, so the upload is not restarted', async () => {
      renderWithFiles(twoThreads(), CLIENT_FILES);
      fireEvent.drop(composerBox(), { dataTransfer: { types: ['Files'], files: [nda()] } });
      await screen.findByRole('dialog');
      expect(mockPresign).toHaveBeenCalledTimes(1);

      fireEvent.dragOver(composerBox(), { dataTransfer: { types: ['Files'], files: [] } });
      expect(screen.queryByText('Drop to share a file')).not.toBeInTheDocument();
      fireEvent.drop(composerBox(), {
        dataTransfer: {
          types: ['Files'],
          files: [new File(['y'], 'other.pdf', { type: 'application/pdf' })],
        },
      });
      expect(mockPresign).toHaveBeenCalledTimes(1);
      expect(within(screen.getByRole('dialog')).getByText('nda.pdf')).toBeInTheDocument();
    });

    it('hides the overlay when the drag leaves', () => {
      renderWithFiles(twoThreads(), CLIENT_FILES);
      fireEvent.dragOver(composerBox(), { dataTransfer: { types: ['Files'], files: [] } });
      fireEvent.dragLeave(composerBox());
      expect(screen.queryByText('Drop to share a file')).not.toBeInTheDocument();
    });

    it('ignores a drag that carries no files', () => {
      renderWithFiles(twoThreads(), CLIENT_FILES);
      fireEvent.dragOver(composerBox(), { dataTransfer: { types: ['text/plain'], files: [] } });
      expect(screen.queryByText('Drop to share a file')).not.toBeInTheDocument();
    });

    it('carries the composer draft into the note', async () => {
      const user = userEvent.setup();
      renderWithFiles(twoThreads(), CLIENT_FILES);
      await user.type(composerBox(), 'Here is the NDA');
      await pickViaPaperclip(user);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('textbox', { name: 'Note (optional)' })).toHaveValue(
        'Here is the NDA'
      );
    });
  });

  describe('where sharing is not offered', () => {
    it('offers no paperclip and no drop zone without a file lens', () => {
      renderWithFiles(twoThreads(), null);
      expect(screen.queryByRole('button', { name: 'Share a file' })).not.toBeInTheDocument();
      fireEvent.dragOver(composerBox(), { dataTransfer: { types: ['Files'], files: [] } });
      expect(screen.queryByText('Drop to share a file')).not.toBeInTheDocument();
    });

    it('offers none on a thread whose track is no longer live', () => {
      renderWithFiles(view(), {
        ...CLIENT_FILES,
        liveTracks: [{ relationshipId: MARCUS_REL, trackName: 'Marcus Chen' }],
      } as RequestFilesView);
      expect(screen.queryByRole('button', { name: 'Share a file' })).not.toBeInTheDocument();
    });

    it('offers none to an expert whose track has closed', () => {
      renderWithFiles(
        view(),
        { ...EXPERT_FILES, closedReason: 'not_selected' } as RequestFilesView,
        {
          lens: 'expert',
        }
      );
      expect(screen.queryByRole('button', { name: 'Share a file' })).not.toBeInTheDocument();
    });

    it('offers none on a closed request, and a drop does nothing', async () => {
      renderWithFiles(view(), CLIENT_FILES, { status: 'closed' });
      expect(screen.queryByRole('button', { name: 'Share a file' })).not.toBeInTheDocument();
      fireEvent.drop(screen.getByRole('textbox'), {
        dataTransfer: { types: ['Files'], files: [nda()] },
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    /** AC12 — the header and tab strip carry no Files control. */
    it('renders no Files control in the header or the tab strip', () => {
      renderWithFiles(twoThreads(), CLIENT_FILES);
      expect(screen.queryByRole('button', { name: /files/i })).not.toBeInTheDocument();
    });
  });

  describe('the dialog by audience', () => {
    /** AC4 — one recipient on a direct request, and for the expert. */
    it('offers no options on a direct request, and shares to that one expert', async () => {
      const user = userEvent.setup();
      renderWithFiles(view(), { ...CLIENT_FILES, requestKind: 'direct' } as RequestFilesView);
      await pickViaPaperclip(user);
      await screen.findByRole('dialog');
      expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
      await user.click(shareButton());
      await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
      expect(mockConfirm).toHaveBeenCalledWith(
        expect.objectContaining({
          share: { mode: 'grants', relationshipIds: [PRIYA_REL] },
          origin: { entryPoint: 'composer', audienceChoice: 'this_thread' },
        })
      );
    });

    it('offers the expert no options and names the client party', async () => {
      const user = userEvent.setup();
      renderWithFiles(view(), EXPERT_FILES, { lens: 'expert' });
      await pickViaPaperclip(user);
      await screen.findByRole('dialog');
      expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
      expect(shareButton()).toHaveTextContent('Share with Acme Corp');
    });
  });

  describe('sharing', () => {
    /** AC1 — Share writes one grants share and the card appears in this thread. */
    it('shares to just this expert, shows the card, clears the draft and toasts', async () => {
      const user = userEvent.setup();
      renderWithFiles(twoThreads(), CLIENT_FILES);
      await user.type(composerBox(), 'Here is the NDA');
      await pickViaPaperclip(user);
      await screen.findByRole('dialog');
      await user.click(shareButton());

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mockConfirm).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: REQUEST_ID,
          key: 'k1',
          share: { mode: 'grants', relationshipIds: [PRIYA_REL] },
          note: 'Here is the NDA',
          origin: { entryPoint: 'composer', audienceChoice: 'this_thread' },
        })
      );
      expect(screen.getByRole('button', { name: 'Open nda.pdf' })).toBeInTheDocument();
      expect(screen.getByText('Priya Nair only')).toBeInTheDocument();
      expect(composerBox()).toHaveValue('');
      expect(mockToast.success).toHaveBeenCalledWith('Shared with Priya Nair.');
    });

    it('puts a card posted to ANOTHER thread into that thread, not this one', async () => {
      const user = userEvent.setup();
      mockConfirm.mockResolvedValue({
        success: true,
        view: CLIENT_FILE_VIEW,
        threadMessages: [
          {
            relationshipId: MARCUS_REL,
            message: cardMessage('m-other', { conversationId: 'conv-2' }),
          },
        ],
      });
      mockFetchThread.mockResolvedValue({
        success: true,
        messages: [cardMessage('m-other', { conversationId: 'conv-2' })],
        hasEarlier: false,
      });
      renderWithFiles(twoThreads(), CLIENT_FILES);
      await pickViaPaperclip(user);
      await screen.findByRole('dialog');
      await user.click(
        within(screen.getByRole('dialog')).getByRole('radio', { name: /All interested/ })
      );
      await user.click(shareButton());
      await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.queryByRole('button', { name: 'Open nda.pdf' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Marcus' }));
      expect(await screen.findByRole('button', { name: 'Open nda.pdf' })).toBeInTheDocument();
    });

    /** AC3 — Share pressed mid-upload completes on its own. */
    it('completes a Share pressed mid-upload once the upload lands', async () => {
      const user = userEvent.setup();
      let finish: () => void = () => {};
      mockPut.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve;
        })
      );
      renderWithFiles(twoThreads(), CLIENT_FILES);
      await pickViaPaperclip(user);
      await screen.findByRole('dialog');
      await user.click(shareButton());
      expect(shareButton()).toHaveTextContent('Sharing…');
      expect(mockConfirm).not.toHaveBeenCalled();
      await act(async () => finish());
      await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    /** AC3 — Cancel discards the upload and keeps the draft. */
    it('discards the upload and keeps the draft on Cancel', async () => {
      const user = userEvent.setup();
      renderWithFiles(twoThreads(), CLIENT_FILES);
      await user.type(composerBox(), 'Keep me');
      await pickViaPaperclip(user);
      const dialog = await screen.findByRole('dialog');
      await waitFor(() => expect(mockPut).toHaveBeenCalled());
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mockDiscard).toHaveBeenCalledWith({ requestId: REQUEST_ID, key: 'k1' });
      expect(mockConfirm).not.toHaveBeenCalled();
      expect(composerBox()).toHaveValue('Keep me');
      expect(mockTrack).toHaveBeenCalledWith(REQUEST_FILE_EVENTS.SHARE_DIALOG_CANCELLED, {
        entry_point: 'composer',
        upload_complete: true,
      });
    });

    it('keeps the dialog open and toasts when the share is refused', async () => {
      const user = userEvent.setup();
      mockConfirm.mockResolvedValueOnce({ success: false, error: 'This file was already shared.' });
      renderWithFiles(twoThreads(), CLIENT_FILES);
      await pickViaPaperclip(user);
      await screen.findByRole('dialog');
      await user.click(shareButton());
      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith('This file was already shared.')
      );
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent(
        'This file was already shared.'
      );
    });
  });

  describe('file cards in the thread', () => {
    it('renders a share message as a card, with the client’s audience badge', () => {
      renderWithFiles(view({ initialMessages: [cardMessage('m-card') as never] }), CLIENT_FILES);
      expect(screen.getByRole('button', { name: 'Open nda.pdf' })).toBeInTheDocument();
      expect(screen.getByText('Priya Nair only')).toBeInTheDocument();
      expect(screen.getByText('Here is the NDA')).toBeInTheDocument();
    });

    /** AC4 — the expert's card carries no audience. */
    it('renders the expert’s card without any audience wording', () => {
      const expertCard = cardMessage('m-card', {
        senderUserId: 'user-client',
        requestSharedFile: {
          kind: 'expert',
          file: {
            id: 'file-1',
            fileName: 'nda.pdf',
            contentType: 'application/pdf',
            sizeBytes: 5,
            source: 'client',
            uploadedByName: 'Northwind Industrial',
            createdAtIso: '2026-06-09T12:00:00.000Z',
            sharedBeforeYouJoined: false,
            canDelete: false,
          },
        },
      });
      renderWithFiles(view({ initialMessages: [expertCard as never] }), EXPERT_FILES, {
        lens: 'expert',
      });
      expect(screen.getByRole('button', { name: 'Open nda.pdf' })).toBeInTheDocument();
      expect(screen.queryByText(/only$/)).not.toBeInTheDocument();
    });

    it('previews the file when its card is clicked', async () => {
      const user = userEvent.setup();
      renderWithFiles(view({ initialMessages: [cardMessage('m-card') as never] }), CLIENT_FILES);
      await user.click(screen.getByRole('button', { name: 'Open nda.pdf' }));
      expect(mockDownload).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        fileId: 'file-1',
        purpose: 'preview',
      });
    });
  });

  describe('a card landing in a thread (the file_shared ping)', () => {
    const ping = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
      conversationId: 'conv-1',
      messageId: 'm-ping',
      senderUserId: 'user-expert',
      createdAtIso: '2026-06-09T13:00:00.000Z',
      ...overrides,
    });

    it('refetches the newest page and shows the card, naming the share in the tab preview', async () => {
      mockFetchThread.mockResolvedValue({
        success: true,
        messages: [cardMessage('m-ping', { senderUserId: 'user-expert' })],
        hasEarlier: false,
      });
      renderWithFiles(twoThreads(), CLIENT_FILES);
      mockFetchThread.mockClear();
      act(() => realtimeCapture.input?.onFileShared?.(ping()));
      await waitFor(() =>
        expect(mockFetchThread).toHaveBeenCalledWith({
          requestId: REQUEST_ID,
          relationshipId: PRIYA_REL,
          includeFiles: false,
        })
      );
      expect(await screen.findByRole('button', { name: 'Open nda.pdf' })).toBeInTheDocument();
    });

    it('flags another thread unread without opening it', () => {
      renderWithFiles(twoThreads(), CLIENT_FILES);
      act(() => realtimeCapture.input?.onFileShared?.(ping({ conversationId: 'conv-2' })));
      expect(screen.getByText('Unread activity')).toBeInTheDocument();
      expect(mockFetchThread).not.toHaveBeenCalled();
    });

    it('does not refetch for the viewer’s own share — the confirm result already added it', () => {
      renderWithFiles(twoThreads(), CLIENT_FILES);
      mockFetchThread.mockClear();
      act(() => realtimeCapture.input?.onFileShared?.(ping({ senderUserId: VIEWER_ID })));
      expect(mockFetchThread).not.toHaveBeenCalled();
    });

    it('ignores a ping for a conversation this page does not show', () => {
      renderWithFiles(twoThreads(), CLIENT_FILES);
      mockFetchThread.mockClear();
      act(() => realtimeCapture.input?.onFileShared?.(ping({ conversationId: 'conv-elsewhere' })));
      expect(mockFetchThread).not.toHaveBeenCalled();
      expect(screen.queryByText('Unread activity')).not.toBeInTheDocument();
    });
  });
});

describe('ConversationStage — the client’s earlier thread with a handed-over expert (BAL-702)', () => {
  const handedOverView = (): ConversationView =>
    view({
      threads: [
        thread({ relationshipId: 'rel-1', conversationId: 'conv-1' }),
        thread({
          relationshipId: 'rel-old',
          conversationId: 'conv-old',
          stage: 'handed_over',
          relationshipStatus: 'proposal_submitted',
          expertFirstName: 'Sam',
          expertName: 'Sam Okafor',
          expertUsername: null,
        }),
      ],
      defaultThreadId: 'rel-old',
    });

  it('subscribes to the live threads’ channels only', () => {
    renderStageAt(handedOverView(), 'proposal_submitted');
    expect(realtimeCapture.input?.conversationIds).toEqual(['conv-1']);
  });

  it('disables the composer with the moved-on copy and never posts', async () => {
    const user = userEvent.setup();
    renderStageAt(handedOverView(), 'proposal_submitted');
    const box = screen.getByPlaceholderText('This conversation has moved on — messaging is off.');
    expect(box).toBeDisabled();
    await user.type(box, 'hello');
    expect(mockPostMessage).not.toHaveBeenCalled();
  });

  it('shows the records nudge and attaches no typing signal', () => {
    renderStageAt(handedOverView(), 'proposal_submitted');
    expect(screen.getByText('Sam is no longer on this request')).toBeInTheDocument();
    expect(realtimeCapture.input?.typingConversationId).toBeNull();
  });

  it('offers no Book a call control for the former expert', () => {
    renderStageAt(handedOverView(), 'proposal_submitted');
    expect(screen.queryAllByRole('link', { name: 'Book a call' })).toHaveLength(0);
    expect(screen.queryAllByRole('button', { name: /book a call|proposal|decline/i })).toHaveLength(
      0
    );
  });
});
