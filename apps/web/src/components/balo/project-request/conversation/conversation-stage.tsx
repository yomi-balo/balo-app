'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Ellipsis, MessageSquare, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import * as Sentry from '@sentry/nextjs';
import { cn } from '@/lib/utils';
import {
  track,
  CONVERSATION_EVENTS,
  DASHBOARD_EVENTS,
  PROJECT_EVENTS,
  REQUEST_FILE_EVENTS,
  type ConversationCallRoute,
  type ConversationCallSurface,
  type ConversationProposalCta,
  type ConversationProposalSurface,
} from '@/lib/analytics';
import type { ProjectRequestStatus } from '@/lib/project-request/resolve-request-lens';
import {
  insertUpcomingCall,
  isConversationReadOnly,
  previewOfHtml,
  SHARED_FILE_PREVIEW,
  upcomingCallCapCopy,
  UPCOMING_CALL_CAP,
  type ConversationFileView,
  type ConversationMessageView,
  type ConversationThreadView,
  type ConversationView,
  type UpcomingCallView,
} from '@/lib/project-request/conversation-view-types';
import { signedMinutesUntilCalendarStart } from '@/lib/calendar/join-window';
import { threadNudgeFor } from '@/lib/project-request/thread-nudge-content';
import { RequestCard } from '../request-card';
import { postConversationMessageAction } from '@/app/(dashboard)/projects/[requestId]/_actions/post-conversation-message';
import { markThreadReadAction } from '@/app/(dashboard)/projects/[requestId]/_actions/mark-thread-read';
import { fetchThreadAction } from '@/app/(dashboard)/projects/[requestId]/_actions/fetch-thread';
import { shareAvailabilityAction } from '@/app/(dashboard)/projects/[requestId]/_actions/share-availability';
import {
  IntroCallBookingDialog,
  type IntroCallBookedSummary,
} from '@/components/booking/intro-call';
import {
  requestProposalAction,
  type RequestProposalResult,
} from '@/app/(dashboard)/projects/[requestId]/_actions/request-proposal';
import { createConversationRealtimeTokenAction } from '@/app/(dashboard)/projects/[requestId]/_actions/create-conversation-realtime-token';
import { sendConversationTypingAction } from '@/app/(dashboard)/projects/[requestId]/_actions/send-conversation-typing';
import type { TypingSignal } from '@/lib/realtime/channels';
import type { ConversationFileSharedPayload } from '@/lib/realtime/message-payload';
// BAL-421 — the five ANCHOR-AGNOSTIC leaves moved to `components/balo/conversation/`; the
// case surface is their second consumer. Pure path move, no behaviour change.
import { useConversationRealtime } from '@/components/balo/conversation/use-conversation-realtime';
import { MessageList, type ThreadDataState } from '@/components/balo/conversation/message-list';
import { MessageComposer } from '@/components/balo/conversation/message-composer';
import { TypingIndicator } from '@/components/balo/conversation/typing-indicator';
import {
  firstNamesByUserId,
  resolveTypingNames,
} from '@/components/balo/conversation/typing-names';
import { callRouteOf, deriveThreadActions, deriveThreadCallSlot } from './thread-actions';
import { ThreadTabs } from './thread-tabs';
import { ThreadHeader } from './thread-header';
import { ThreadNudge } from './thread-nudge';
import { MobileActionRail } from './mobile-action-rail';
import { MobileOverflowSheet, hasOverflowContent } from './mobile-overflow-sheet';
import { ProposalRequestDialog } from './proposal-request-dialog';
import { DeclineTrackDialog } from '../close/decline-track-dialog';
import { useRegisterClientBookCall, useRegisterExpertProposeTimes } from '../expert-call-bridge';
import { ShareFileSheet } from '../files/share-file-sheet';
import { ThreadFileCard } from '../files/thread-file-card';
import {
  deriveThreadShare,
  useRegisterThreadMessageSink,
  useRequestFiles,
  type ThreadMessageSink,
} from '../files/request-files-provider';
import { useRequestFileShare, type ShareCompleted } from '../files/use-request-file-share';
import type { ShareEntryPoint, ShareRecipients } from '../files/share-file-types';

interface ConversationStageProps {
  requestId: string;
  lens: 'client' | 'expert';
  requestStatus: ProjectRequestStatus;
  view: ConversationView;
  /** BAL-283 (D12) — prop-drilled from the page, NOT added to the conversation view-model:
   *  the confirm step's "Intro call for {requestTitle}" context strip. */
  requestTitle: string;
  /** BAL-283 (D12) — for `GuestInviteComposer`'s "Outside {company}" copy. */
  clientCompanyName: string;
  /** BAL-283 (D12) — the VIEWER's OWN email domain (never a counterparty's — ADR-1044 is not
   *  engaged), for the guest composer's "same company as you" disclosure. */
  viewerEmailDomain: string | null;
  /**
   * BAL-540 — true when the CLIENT lens viewer holds `CAPABILITIES.MANAGE_REQUESTS` on the
   * request's company (resolved server-side by the page, threaded down as a boolean — never
   * re-derived from a lens/role check, ADR-1029). Always ignored for the expert lens (an
   * expert never declines their own track from here). Defaults `false` so every existing call
   * site keeps compiling.
   */
  canDecline?: boolean;
  /** BAL-331 delivery engagement id — null until kickoff approves. Feeds the nudge's workspace link. */
  deliveryEngagementId?: string | null;
  /**
   * BAL-616 — true when that engagement is `active`. A completed or cancelled project keeps
   * `kickoff_approved` but no longer takes `project_call` bookings, so the won thread's call CTA
   * routes to the expert's profile instead of the in-place dialog.
   */
  deliveryActive?: boolean;
  /**
   * A deep-link action to run once on arrival (`?open=message|call` from a sign-in landing):
   * `message` focuses the composer, `call` opens the booking dialog (client lens only).
   */
  initialAction?: InitialStageAction;
}

/** What a deep link asks the stage to do on arrival. */
export type InitialStageAction = 'message' | 'call';

/** The query params a deep link carries, dropped once the action has run. */
const INITIAL_ACTION_PARAMS = ['thread', 'open'] as const;

interface ThreadData {
  state: ThreadDataState;
  messages: ConversationMessageView[];
  hasEarlier: boolean;
  loadingEarlier: boolean;
}

const EMPTY_THREAD_DATA: ThreadData = {
  state: 'loading',
  messages: [],
  hasEarlier: false,
  loadingEarlier: false,
};

/**
 * ⚠⚠ BAL-431 (OSD-2) — THIS SURFACE CARRIES NO IN-THREAD FILES AT ALL, AND THE EMPTY ARRAY
 * BELOW IS THE WHOLE MECHANISM. `MessageList` is a SHARED leaf (the case surface is its other
 * consumer, and cases DO still share files in-thread), so its `files` / `downloadingFileId` /
 * `onFileClick` props stay exactly as they are — the request stage simply has nothing to put
 * in them. With no files the merged timeline degenerates to messages only and `onFileClick` is
 * unreachable by construction, which is why the stub below can never fire.
 */
const NO_THREAD_FILES: ConversationFileView[] = [];
const noopFileClick = (): void => {
  // Unreachable: `NO_THREAD_FILES` is empty, so no file bubble is ever rendered to click.
};

/** Min interval between mark-read Server Action calls per thread (correction 8). */
const MARK_READ_MIN_INTERVAL_MS = 3000;
const STAGE_CARD_CLASS = 'flex h-[min(78dvh,760px)] min-h-[520px] flex-col overflow-hidden p-0';

/** Relationship statuses at which the read-only "View proposal" surface opens. */
const PROPOSAL_VIEW_STATUSES = new Set<string>(['proposal_submitted', 'accepted']);

/** Pure thread transform: prepend a deduped earlier-messages page. */
function withEarlierMessages(
  current: ThreadData,
  earlierPage: ConversationMessageView[],
  hasEarlier: boolean
): ThreadData {
  const known = new Set(current.messages.map((m) => m.id));
  const earlier = earlierPage.filter((m) => !known.has(m.id));
  return {
    ...current,
    messages: [...earlier, ...current.messages],
    hasEarlier,
    loadingEarlier: false,
  };
}

/**
 * Merges the newest page into an open thread: messages already shown stay as they are, unknown
 * ones are added, and the result stays in time order. A `file_shared` ping triggers this refetch.
 */
function withNewestPage(
  current: ConversationMessageView[],
  page: ConversationMessageView[]
): ConversationMessageView[] {
  const known = new Set(current.map((m) => m.id));
  const added = page.filter((m) => !known.has(m.id));
  if (added.length === 0) return current;
  return [...current, ...added].sort(
    (a, b) => a.createdAtIso.localeCompare(b.createdAtIso) || a.id.localeCompare(b.id)
  );
}

/** A share card carries no body when sent without a note; the tab preview then names the share. */
function previewOfMessage(message: ConversationMessageView): string | null {
  const preview = previewOfHtml(message.bodyHtml);
  if (preview !== null) return preview;
  return message.requestSharedFile === undefined ? null : SHARED_FILE_PREVIEW;
}

/** True when a drag carries files (rather than selected text or a link). */
function dragCarriesFiles(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files');
}

const EMPTY_RECIPIENTS: ShareRecipients = { side: 'client', liveTracks: [] };

/** The share dialog's open state: which thread it started from, and how it was configured. */
interface ShareDialogState {
  relationshipId: string;
  options: 'none' | 'thread';
  recipients: ShareRecipients;
  initialNote: string;
}

/** The post-guard derived render model for the active thread (pure). */
interface StageRenderModel {
  nudge: ReturnType<typeof threadNudgeFor>;
  actions: ReturnType<typeof deriveThreadActions>;
  single: boolean;
  showYouSuffix: boolean;
  profileHref: string | null;
  /** The profile deep link that opens the booking flow (`?book=1`), for the client only. */
  profileBookingHref: string | null;
  showProposalPill: boolean;
  showOverflow: boolean;
}

/**
 * Pure deriver for the active thread's render model — the chrome flags the JSX
 * reads (nudge, action matrix, single-thread strip, profile link, proposal pill,
 * overflow). Extracted so the component body stays branch-light; identical to the
 * prior inline computation.
 */
function deriveStageRender(input: {
  lens: 'client' | 'expert';
  requestStatus: ProjectRequestStatus;
  activeThread: ConversationThreadView;
  threadCount: number;
  /** The CLIENT PARTY's name — prospective expert-lens copy names the party (CLAUDE.md). */
  clientCompanyName: string | null;
  /** BAL-540 — threaded straight to `deriveThreadActions`. */
  canDecline: boolean;
  deliveryEngagementId: string | null;
  deliveryActive: boolean;
}): StageRenderModel {
  const {
    lens,
    requestStatus,
    activeThread,
    threadCount,
    clientCompanyName,
    canDecline,
    deliveryEngagementId,
    deliveryActive,
  } = input;
  const nudge = threadNudgeFor(
    lens,
    requestStatus,
    activeThread,
    clientCompanyName,
    deliveryEngagementId
  );
  const nudgeIsProposal = Boolean(nudge?.primary && /proposal/i.test(nudge.primary.label));
  const actions = deriveThreadActions({
    lens,
    requestStatus,
    thread: activeThread,
    nudgeIsProposal,
    canDecline,
    deliveryActive,
  });
  const profileHref =
    lens === 'client' && activeThread.expertUsername !== null
      ? `/experts/${activeThread.expertUsername}`
      : null;
  const profileBookingHref =
    profileHref === null ? null : `${profileHref}?book=1&src=request_thread`;
  const showProposalPill =
    lens === 'client' && activeThread.relationshipStatus === 'proposal_requested';
  return {
    nudge,
    actions,
    single: threadCount === 1,
    showYouSuffix: lens === 'expert',
    profileHref,
    profileBookingHref,
    showProposalPill,
    showOverflow: hasOverflowContent({
      profileHref,
      showProposalPill,
      declineSlot: actions.declineSlot,
    }),
  };
}

const noopSend = (): Promise<boolean> => Promise.resolve(false);
const CLOSED_COMPOSER_PLACEHOLDER = 'This request is closed — messaging is off.';
const HANDED_OVER_COMPOSER_PLACEHOLDER = 'This conversation has moved on — messaging is off.';

const noopDraftChange = (): void => {
  // Disabled composer — no draft to keep.
};

interface ComposerStateArgs {
  readOnly: boolean;
  /** The thread is the client's record of a handed-over track, not a closed request. */
  handedOver: boolean;
  activeDraft: string;
  sending: boolean;
  onDraftChange: (text: string) => void;
  onSend: (text: string) => Promise<boolean>;
  onFocusChange: (focused: boolean) => void;
}

interface ComposerState {
  disabled: boolean;
  disabledPlaceholder: string | undefined;
  sending: boolean;
  value: string;
  onChange: (text: string) => void;
  onSend: (text: string) => Promise<boolean>;
  onFocusChange: ((focused: boolean) => void) | undefined;
}

/**
 * The composer's live-or-inert props. A closed request's composer is disabled and inert: no
 * draft, no send, no focus tracking. Pure + module-scope so the component body stays
 * branch-light (keeps `ConversationStage` under the cognitive-complexity limit).
 */
function resolveComposerState(args: ComposerStateArgs): ComposerState {
  if (args.readOnly) {
    return {
      disabled: true,
      disabledPlaceholder: args.handedOver
        ? HANDED_OVER_COMPOSER_PLACEHOLDER
        : CLOSED_COMPOSER_PLACEHOLDER,
      sending: false,
      value: '',
      onChange: noopDraftChange,
      onSend: noopSend,
      onFocusChange: undefined,
    };
  }
  return {
    disabled: false,
    disabledPlaceholder: undefined,
    sending: args.sending,
    value: args.activeDraft,
    onChange: args.onDraftChange,
    onSend: args.onSend,
    onFocusChange: args.onFocusChange,
  };
}

/** The conversation whose typing channel to attach: the on-screen thread, and never a read-only one. */
function typingConversationIdOf(
  thread: Pick<ConversationThreadView, 'conversationId'> | null,
  readOnly: boolean
): string | null {
  if (thread === null || readOnly) return null;
  return thread.conversationId;
}

/** Names the counterparty for the composer and for Join's accessible name (party, not person). */
function resolveCounterpartyLabels(
  lens: 'client' | 'expert',
  thread: Pick<ConversationThreadView, 'expertFirstName' | 'expertName'>,
  clientCompanyName: string | null
): { composerExpertName: string; joinPartyLabel: string } {
  if (lens === 'expert') {
    return { composerExpertName: 'the client', joinPartyLabel: clientCompanyName ?? 'the client' };
  }
  return { composerExpertName: thread.expertFirstName, joinPartyLabel: thread.expertName };
}

/**
 * Fire the proposal-CTA-click funnel event. Extracted to module scope so the
 * build/view navigation callbacks stay branch-light.
 */
function trackProposalCtaClick(
  surface: ConversationProposalSurface,
  requestId: string,
  relationshipId: string,
  cta: ConversationProposalCta
): void {
  track(CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED, {
    request_id: requestId,
    relationship_id: relationshipId,
    surface,
    cta,
  });
}

/**
 * Open the expert proposal composer for `threadId`. No-op unless the thread is at
 * `proposal_requested`, or `proposal_submitted` with an open change request (the
 * route renders the revise composer then) — defence-in-depth, the Build/Revise CTA
 * only renders in those states. At module scope so the `handleBuildProposal`
 * callback stays branch-free.
 */
function openProposalComposer(args: {
  push: (href: string) => void;
  requestId: string;
  threadId: string | null;
  status: string | undefined;
  revising: boolean;
  surface: ConversationProposalSurface;
}): void {
  const { push, requestId, threadId, status, revising, surface } = args;
  const isRevise = status === 'proposal_submitted' && revising;
  if (threadId === null || !(status === 'proposal_requested' || isRevise)) return;
  trackProposalCtaClick(surface, requestId, threadId, isRevise ? 'revise' : 'build');
  push(`/projects/${requestId}/proposal/${threadId}`);
}

/**
 * Open the read-only proposal surface for `threadId` (client review / expert &
 * admin submitted view — the route dispatches by lens). No-op unless the thread is
 * submitted/accepted. `accept` adds `?accept=1`, which the client review reads to
 * open its accept confirmation on arrival. Module scope keeps the
 * `handleViewProposal` callback branch-free.
 */
function openProposalSurface(args: {
  push: (href: string) => void;
  requestId: string;
  threadId: string | null;
  status: string | undefined;
  surface: ConversationProposalSurface;
  accept?: boolean;
}): void {
  const { push, requestId, threadId, status, surface, accept = false } = args;
  if (threadId === null || !PROPOSAL_VIEW_STATUSES.has(status ?? '')) return;
  trackProposalCtaClick(surface, requestId, threadId, accept ? 'accept' : 'view');
  push(`/projects/${requestId}/proposal/${threadId}${accept ? '?accept=1' : ''}`);
}

interface LensProposalHandlers {
  onHeaderRequestProposal: (() => void) | null;
  onHeaderBuildProposal: (() => void) | null;
  onNudgeBuild: (() => void) | undefined;
  onNudgeAccept: (() => void) | undefined;
  onRailProposal: (() => void) | null;
  onRailBuildProposal: (() => void) | null;
}

/**
 * Resolve the lens-gated proposal-CTA handlers for the active thread: a handler is
 * wired only for the lens that owns that CTA (the wrong lens gets `null`/`undefined`
 * → a disabled stub). Pure + module-scope so the component body stays branch-light
 * (keeps `ConversationStage` under the cognitive-complexity limit).
 */
function resolveLensProposalHandlers(args: {
  lens: 'client' | 'expert';
  railProposalKind: string | undefined;
  headerRequestProposal: () => void;
  headerBuild: () => void;
  nudgeBuild: () => void;
  nudgeAccept: () => void;
  railProposal: () => void;
  railBuild: () => void;
}): LensProposalHandlers {
  const isClient = args.lens === 'client';
  const isExpert = args.lens === 'expert';
  return {
    onHeaderRequestProposal: isClient ? args.headerRequestProposal : null,
    onHeaderBuildProposal: isExpert ? args.headerBuild : null,
    onNudgeBuild: isExpert ? args.nudgeBuild : undefined,
    onNudgeAccept: isClient ? args.nudgeAccept : undefined,
    onRailProposal: isClient && args.railProposalKind === 'request' ? args.railProposal : null,
    onRailBuildProposal: isExpert ? args.railBuild : null,
  };
}

/** Zero-open-threads stage — invitation framing, never a blank panel. */
function EmptyConversationStage({
  lens,
}: Readonly<{ lens: 'client' | 'expert' }>): React.JSX.Element {
  const headline =
    lens === 'expert'
      ? 'Your conversation opens once you express interest'
      : 'Your conversation lives here';
  const sub =
    lens === 'expert'
      ? "Submit your expression of interest and you'll talk with the client right here — messages, files, and calls in one place."
      : "Once experts express interest, you'll message them directly to scope the work, share files, and line up a call — all in one place.";

  return (
    <RequestCard className={STAGE_CARD_CLASS}>
      <div className="border-border bg-muted/40 flex items-center gap-2 border-b px-4 py-3">
        <span className="bg-primary/10 text-primary flex h-7 w-7 items-center justify-center rounded-md">
          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <span className="text-foreground text-sm font-semibold">Conversation</span>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
        <span className="bg-muted mb-4 flex h-12 w-12 items-center justify-center rounded-xl">
          <MessageSquare className="text-muted-foreground h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-foreground text-sm font-semibold">{headline}</p>
        <p className="text-muted-foreground mt-1.5 max-w-sm text-sm leading-relaxed">{sub}</p>
      </div>
      <MessageComposer
        expertFirstName="them"
        disabled
        disabledPlaceholder={
          lens === 'expert'
            ? 'Messaging opens once you express interest…'
            : 'Messaging opens once an expert expresses interest…'
        }
        sending={false}
        uploading={null}
        value=""
        onChange={noopDraftChange}
        onSend={noopSend}
      />
    </RequestCard>
  );
}

/**
 * THE Phase-2 client island (BAL-271 / A4): tabbed multi-expert threads
 * (smart unread-aware default), per-thread nudges, realtime via Ably
 * (subscribe-only; the "typing…" signal for the ACTIVE thread is read here and sent through a
 * Server Action), plain-text composer. Tab ORDER is `view.threads`
 * verbatim — selection, never order, reacts to activity.
 * BAL-212 guard: the ONLY message write path is the composer submit.
 *
 * ── ⚠⚠ FILES ARE SHARED FROM HERE, STORED REQUEST-WIDE (BAL-617) ───────────────────────────
 *
 * The composer paperclip and a file dropped on the conversation open the share dialog straight
 * away (no composer staging); the audience is written on Share through the request-file
 * pipeline, never as a `conversation_files` row. The share posts a card message into each
 * receiving thread, and `MessageList` renders it through `ThreadFileCard`. The file list itself
 * (Files card, All files sheet) lives in `RequestFilesProvider`; this stage registers a sink so
 * the cards a share just posted appear in the open threads at once.
 *
 * What stays true from BAL-431 (OSD-2), so none of it is rediscovered as a bug:
 *   · `MessageList` receives an EMPTY `files` array — it is a SHARED leaf and the CASE surface
 *     still shares conversation files in-thread, so its interface is untouched.
 *   · The realtime hook's `onFile` is a documented no-op: nothing writes a conversation file
 *     against a relationship-anchored conversation any more.
 *   · `fetchThreadAction` is called with `includeFiles: false`.
 *   · `view.initialFiles` and `thread.fileCount` are still BUILT server-side (they belong to
 *     the shared conversation view-model) and are deliberately not read here.
 */
export function ConversationStage({
  requestId,
  lens,
  requestStatus,
  view,
  requestTitle,
  clientCompanyName,
  viewerEmailDomain,
  canDecline = false,
  deliveryEngagementId = null,
  deliveryActive = true,
  initialAction,
}: Readonly<ConversationStageProps>): React.JSX.Element {
  const { viewerUserId } = view;
  const router = useRouter();
  const [threads, setThreads] = useState<ConversationThreadView[]>(view.threads);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(view.defaultThreadId);
  const [threadData, setThreadData] = useState<Record<string, ThreadData>>(() =>
    view.defaultThreadId === null
      ? {}
      : {
          [view.defaultThreadId]: {
            state: 'ready',
            messages: view.initialMessages,
            hasEarlier: view.initialHasEarlier,
            loadingEarlier: false,
          },
        }
  );
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [declineDialogOpen, setDeclineDialogOpen] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const [callPending, setCallPending] = useState(false);
  const [introCallDialogOpen, setIntroCallDialogOpen] = useState(false);
  const [introCallSurface, setIntroCallSurface] = useState<ConversationCallSurface>('header');
  const [proposalDialogOpen, setProposalDialogOpen] = useState(false);
  // Per-thread composer drafts (Slack behaviour): a reply typed for expert A
  // survives a tab switch and can never be Enter-sent to expert B.
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const activeThreadIdRef = useRef(activeThreadId);
  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);
  // Read by the `file_shared` handler, which outlives any one render.
  const threadDataRef = useRef(threadData);
  useEffect(() => {
    threadDataRef.current = threadData;
  }, [threadData]);
  const lastMarkAtRef = useRef<Record<string, number>>({});
  const composerContainerRef = useRef<HTMLDivElement>(null);

  /**
   * BAL-424 — Ably payloads carry a `conversationId`; the island's thread identity is still
   * the RELATIONSHIP id. This is the ONE place the two are reconciled. Built from `view` (the
   * server-rendered prop), not from `threads` state, so the mapping is stable across every
   * optimistic update.
   */
  const threadIdByConversationId = useMemo(
    () => new Map(view.threads.map((t) => [t.conversationId, t.relationshipId])),
    [view.threads]
  );

  /**
   * The forward direction, for the analytics anchor. Every BAL-424 conversation event carries
   * `conversation_id` + `context_type`; on THIS surface the anchor is always `relationship`
   * (the Case surface is BAL-421's), and `request_id` / `relationship_id` remain present.
   */
  const conversationIdByThreadId = useMemo(
    () => new Map(view.threads.map((t) => [t.relationshipId, t.conversationId])),
    [view.threads]
  );
  const conversationIdOf = useCallback(
    (relationshipId: string): string => conversationIdByThreadId.get(relationshipId) ?? '',
    [conversationIdByThreadId]
  );

  const activeThread = threads.find((t) => t.relationshipId === activeThreadId) ?? null;
  const activeData: ThreadData =
    (activeThreadId === null ? undefined : threadData[activeThreadId]) ?? EMPTY_THREAD_DATA;
  /**
   * ⚠ THE ONE CONDITION FOR A LIVE COMPOSER. Without it the stage renders
   * `EmptyConversationStage`, whose composer is disabled; with it, the active thread's composer
   * is live. The typing subscription reads the SAME value, so "typing…" is attached exactly when
   * there is a composer to type into — and never for a thread that is not on screen.
   */
  const hasLiveComposer = threads.length > 0 && activeThread !== null;
  // BAL-616 — a closed request's threads are records: the composer shows disabled and nothing
  // is typed, sent or signalled. The rest of the stage (history, files, header) reads as usual.
  const handedOver = activeThread?.stage === 'handed_over';
  const readOnly = isConversationReadOnly(requestStatus) || handedOver;

  // ── Read-state plumbing ────────────────────────────────────────────────
  const markReadSafe = useCallback(
    (threadId: string): void => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - (lastMarkAtRef.current[threadId] ?? 0) < MARK_READ_MIN_INTERVAL_MS) return;
      lastMarkAtRef.current[threadId] = now;
      markThreadReadAction({ requestId, relationshipId: threadId }).catch(() => {
        // Watermark is best-effort; unread re-derives on next load.
      });
    },
    [requestId]
  );

  const clearUnread = useCallback((threadId: string): void => {
    setThreads((prev) =>
      prev.map((t) => (t.relationshipId === threadId && t.unread ? { ...t, unread: false } : t))
    );
  }, []);

  // ── Thread loading ─────────────────────────────────────────────────────
  const fetchThread = useCallback(
    (threadId: string): void => {
      setThreadData((prev) => ({ ...prev, [threadId]: { ...EMPTY_THREAD_DATA } }));
      // `includeFiles: false` (BAL-431 / OSD-2) — this surface renders no in-thread files, so
      // asking for them would be a wasted `listFiles` round trip on every tab switch.
      fetchThreadAction({ requestId, relationshipId: threadId, includeFiles: false })
        .then((result) => {
          setThreadData((prev) => ({
            ...prev,
            [threadId]: result.success
              ? {
                  state: 'ready',
                  messages: result.messages,
                  hasEarlier: result.hasEarlier,
                  loadingEarlier: false,
                }
              : { ...EMPTY_THREAD_DATA, state: 'error' },
          }));
        })
        .catch(() => {
          setThreadData((prev) => ({
            ...prev,
            [threadId]: { ...EMPTY_THREAD_DATA, state: 'error' },
          }));
        });
    },
    [requestId]
  );

  const selectThread = useCallback(
    (threadId: string, method: 'auto' | 'manual'): void => {
      const thread = threads.find((t) => t.relationshipId === threadId);
      track(CONVERSATION_EVENTS.CONVERSATION_THREAD_SELECTED, {
        request_id: requestId,
        relationship_id: threadId,
        conversation_id: conversationIdOf(threadId),
        method,
        was_unread: thread?.unread ?? false,
        thread_count: threads.length,
      });
      setActiveThreadId(threadId);
      setOverflowOpen(false);
      clearUnread(threadId);
      markReadSafe(threadId);
      if (threadData[threadId] === undefined) {
        fetchThread(threadId);
      }
    },
    [threads, threadData, requestId, clearUnread, markReadSafe, fetchThread, conversationIdOf]
  );

  const handleTabSelect = useCallback(
    (threadId: string): void => selectThread(threadId, 'manual'),
    [selectThread]
  );

  const handleRetry = useCallback((): void => {
    if (activeThreadId !== null) fetchThread(activeThreadId);
  }, [activeThreadId, fetchThread]);

  // Default-tab analytics + initial mark-read, once per mount.
  const mountedRef = useRef(false);
  useEffect(() => {
    if (mountedRef.current || view.defaultThreadId === null) return;
    mountedRef.current = true;
    const defaultThread = view.threads.find((t) => t.relationshipId === view.defaultThreadId);
    track(CONVERSATION_EVENTS.CONVERSATION_THREAD_SELECTED, {
      request_id: requestId,
      relationship_id: view.defaultThreadId,
      conversation_id: defaultThread?.conversationId ?? '',
      method: 'auto',
      was_unread: defaultThread?.unread ?? false,
      thread_count: view.threads.length,
    });
    clearUnread(view.defaultThreadId);
    markReadSafe(view.defaultThreadId);
  }, [view, requestId, clearUnread, markReadSafe]);

  // Returning to a visible tab marks the active thread read.
  useEffect(() => {
    const onVisibility = (): void => {
      const threadId = activeThreadIdRef.current;
      if (document.visibilityState === 'visible' && threadId !== null) {
        clearUnread(threadId);
        markReadSafe(threadId);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [clearUnread, markReadSafe]);

  // ── Realtime (subscribe-only on every thread's durable channel, plus the "typing…" signal
  //    for the ACTIVE thread only; optimistic echoes deduped by id) ─────────
  // The message handler keeps its state updaters PURE: the dedupe decision is made BEFORE
  // dispatching (the updaters are idempotent by construction). Never mutate a closure variable
  // inside one updater and read it in another — queued updaters replay per hook in declaration
  // order under batching.
  const handleRealtimeMessage = useCallback(
    (message: ConversationMessageView): void => {
      const threadId = threadIdByConversationId.get(message.conversationId);
      if (threadId === undefined) return;
      const fromViewer = message.senderUserId === viewerUserId;
      const activeVisible =
        threadId === activeThreadIdRef.current && document.visibilityState === 'visible';

      setThreadData((prev) => {
        const data = prev[threadId];
        if (data?.state !== 'ready') return prev;
        if (data.messages.some((m) => m.id === message.id)) return prev;
        return { ...prev, [threadId]: { ...data, messages: [...data.messages, message] } };
      });
      setThreads((prev) =>
        prev.map((t) => {
          if (t.relationshipId !== threadId) return t;
          let unread = t.unread;
          if (!fromViewer) unread = !activeVisible;
          return {
            ...t,
            latestMessagePreview: previewOfHtml(message.bodyHtml),
            latestMessageAtIso: message.createdAtIso,
            latestMessageFromViewer: fromViewer,
            latestMessageFromExpert: message.senderUserId === t.expertUserId,
            latestInboundActivityAtIso: fromViewer
              ? t.latestInboundActivityAtIso
              : message.createdAtIso,
            unread,
          };
        })
      );
      if (!fromViewer && activeVisible) markReadSafe(threadId);
    },
    [viewerUserId, markReadSafe, threadIdByConversationId]
  );

  /**
   * ⚠ DELIBERATE NO-OP (BAL-431 / OSD-2). `useConversationRealtime` is a SHARED hook whose
   * other consumer — the case surface — genuinely ingests file events, so `onFile` stays a
   * required part of its input. This surface has no in-thread file home left, and after the
   * retirement nothing writes a `conversation_files` row against a RELATIONSHIP-anchored
   * conversation, so no such event can be published on these channels in the first place.
   * Ignoring it is therefore the correct handling, not a dropped update — and it is a no-op
   * rather than a deleted subscription so a stray legacy echo can never crash the island.
   */
  const handleRealtimeFile = useCallback((): void => {
    // Intentionally empty — see the docblock above.
  }, []);

  /** Refetches a loaded thread's newest page (lens-correct) and merges what is new by id. */
  const refetchNewestPage = useCallback(
    (threadId: string): void => {
      fetchThreadAction({ requestId, relationshipId: threadId, includeFiles: false })
        .then((result) => {
          if (!result.success) return;
          setThreadData((prev) => {
            const data = prev[threadId];
            if (data?.state !== 'ready') return prev;
            const messages = withNewestPage(data.messages, result.messages);
            return messages === data.messages
              ? prev
              : { ...prev, [threadId]: { ...data, messages } };
          });
        })
        .catch((error: unknown) => {
          Sentry.captureException(error);
        });
    },
    [requestId]
  );

  /**
   * A card landed in a thread. The ping is content-free — the card is resolved per viewer on
   * read — so the newest page is refetched through the lens-correct action and merged by id.
   * The sender's own island already added the cards from the confirm result, so it skips this.
   */
  const handleRealtimeFileShared = useCallback(
    (payload: ConversationFileSharedPayload): void => {
      const threadId = threadIdByConversationId.get(payload.conversationId);
      if (threadId === undefined || payload.senderUserId === viewerUserId) return;
      const activeVisible =
        threadId === activeThreadIdRef.current && document.visibilityState === 'visible';
      setThreads((prev) =>
        prev.map((t) =>
          t.relationshipId === threadId
            ? {
                ...t,
                latestMessagePreview: SHARED_FILE_PREVIEW,
                latestMessageAtIso: payload.createdAtIso,
                latestMessageFromViewer: false,
                latestMessageFromExpert: payload.senderUserId === t.expertUserId,
                latestInboundActivityAtIso: payload.createdAtIso,
                unread: !activeVisible,
              }
            : t
        )
      );
      // A thread that was never opened has nothing to merge into; it loads in full when opened.
      if (threadDataRef.current[threadId]?.state === 'ready') {
        refetchNewestPage(threadId);
      }
      if (activeVisible) markReadSafe(threadId);
    },
    [viewerUserId, markReadSafe, threadIdByConversationId, refetchNewestPage]
  );

  // BAL-424 — channels are keyed on the CONVERSATION, so a Case (which has no relationship)
  // and a thread that carries over at kickoff both keep one stable channel for life.
  // A handed-over thread is a record: it has no channel to subscribe to.
  const conversationIds = useMemo(
    () => view.threads.filter((t) => t.stage !== 'handed_over').map((t) => t.conversationId),
    [view.threads]
  );
  // ⚠ MEMOIZED DELIBERATELY (BAL-421). `fetchToken` is an effect dependency inside the hook,
  // so an inline arrow would re-subscribe every channel on every render.
  const fetchRealtimeToken = useCallback(
    () => createConversationRealtimeTokenAction({ requestId }),
    [requestId]
  );
  // ⚠ TYPING FOR THE OPEN THREAD ONLY (AC6). Messages fan out to every thread, but Ably caps
  // attached channels at 200 per connection, so the typing channel follows the active tab: a tab
  // switch releases the old thread's typing channel and attaches the new one's.
  // The server publishes the viewer's typing signal after re-running the post gate, which speaks
  // relationship ids — so the conversation id the hook passes back is mapped to its thread here.
  const sendTyping = useCallback(
    (conversationId: string, signal: TypingSignal): Promise<unknown> => {
      const relationshipId = threadIdByConversationId.get(conversationId);
      if (relationshipId === undefined) return Promise.resolve();
      return sendConversationTypingAction({ requestId, relationshipId, signal });
    },
    [requestId, threadIdByConversationId]
  );

  const { status: realtimeStatus, typing } = useConversationRealtime({
    enabled: view.realtimeEnabled && conversationIds.length > 0,
    fetchToken: fetchRealtimeToken,
    conversationIds,
    onMessage: handleRealtimeMessage,
    onFile: handleRealtimeFile,
    onFileShared: handleRealtimeFileShared,
    typingConversationId: typingConversationIdOf(hasLiveComposer ? activeThread : null, readOnly),
    sendTyping,
  });

  // Names for the "typing…" line, from the active thread's already-loaded messages only — never
  // a new read. An id they do not name reads as "Someone".
  const namesByUserId = useMemo(
    () =>
      firstNamesByUserId(
        activeData.messages.map((message) => ({
          userId: message.senderUserId,
          name: message.senderName,
        }))
      ),
    [activeData.messages]
  );
  const typingClientIds = typing?.typingClientIds;
  const typingNames = useMemo(
    () => resolveTypingNames(typingClientIds ?? [], namesByUserId),
    [typingClientIds, namesByUserId]
  );

  // ── Composer: per-thread drafts + send ─────────────────────────────────
  const activeDraft = activeThreadId === null ? '' : (drafts[activeThreadId] ?? '');
  const handleDraftChange = useCallback(
    (text: string): void => {
      if (activeThreadId === null) return;
      setDrafts((prev) => ({ ...prev, [activeThreadId]: text }));
    },
    [activeThreadId]
  );

  // ── Sharing a file into the open thread (BAL-617) ───────────────────────
  const filesContext = useRequestFiles();
  const filesView = filesContext?.view ?? null;
  const completeShare = filesContext?.completeShare;
  const activeRelationshipId = activeThread?.relationshipId ?? null;
  const threadShare = useMemo(
    () =>
      filesView === null || activeRelationshipId === null
        ? null
        : deriveThreadShare(filesView, activeRelationshipId),
    [filesView, activeRelationshipId]
  );
  const canShareFile = threadShare?.allowed === true && !readOnly;
  const [shareDialog, setShareDialog] = useState<ShareDialogState | null>(null);
  const shareDialogRef = useRef(shareDialog);
  useEffect(() => {
    shareDialogRef.current = shareDialog;
  }, [shareDialog]);
  const [dragging, setDragging] = useState(false);

  const handleFileShared = useCallback(
    (result: ShareCompleted): void => {
      const dialog = shareDialogRef.current;
      setShareDialog(null);
      // The note was the draft, now sent with the file: clear it (Cancel keeps it).
      if (dialog !== null) setDrafts((prev) => ({ ...prev, [dialog.relationshipId]: '' }));
      completeShare?.(result);
    },
    [completeShare]
  );
  const fileShare = useRequestFileShare({
    requestId,
    recipients: shareDialog?.recipients ?? EMPTY_RECIPIENTS,
    defaultEntryPoint: 'composer',
    onShared: handleFileShared,
  });
  const { pickFile, cancel: cancelFileShare } = fileShare;

  const startFileShare = useCallback(
    (file: File, entryPoint: ShareEntryPoint): void => {
      if (threadShare === null || !canShareFile || activeThreadId === null) return;
      setShareDialog({
        relationshipId: activeThreadId,
        options: threadShare.options,
        recipients: threadShare.recipients,
        initialNote: activeDraft,
      });
      track(REQUEST_FILE_EVENTS.SHARE_DIALOG_OPENED, { entry_point: entryPoint });
      pickFile(file, entryPoint);
    },
    [threadShare, canShareFile, activeThreadId, activeDraft, pickFile]
  );
  const handleAttachPick = useCallback(
    (file: File): void => startFileShare(file, 'composer'),
    [startFileShare]
  );
  const handleCancelFileShare = useCallback((): void => {
    cancelFileShare();
    setShareDialog(null);
  }, [cancelFileShare]);

  const handleDragOver = useCallback(
    (event: React.DragEvent): void => {
      if (!canShareFile || shareDialog !== null || !dragCarriesFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    [canShareFile, shareDialog]
  );
  const handleDragLeave = useCallback((event: React.DragEvent): void => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
  }, []);
  const handleDrop = useCallback(
    (event: React.DragEvent): void => {
      if (!canShareFile) return;
      event.preventDefault();
      setDragging(false);
      if (shareDialog !== null) return;
      const [file] = Array.from(event.dataTransfer.files);
      if (file !== undefined) startFileShare(file, 'drop');
    },
    [canShareFile, shareDialog, startFileShare]
  );

  /** Cards a share just posted, handed over by the provider so the open threads show them at once. */
  const handleShareMessages = useCallback<ThreadMessageSink>(
    (posted) => {
      for (const { relationshipId, message } of posted) {
        setThreadData((prev) => {
          const data = prev[relationshipId];
          if (data?.state !== 'ready') return prev;
          if (data.messages.some((m) => m.id === message.id)) return prev;
          return { ...prev, [relationshipId]: { ...data, messages: [...data.messages, message] } };
        });
        setThreads((prev) =>
          prev.map((t) =>
            t.relationshipId === relationshipId
              ? {
                  ...t,
                  latestMessagePreview: previewOfMessage(message),
                  latestMessageAtIso: message.createdAtIso,
                  latestMessageFromViewer: true,
                  latestMessageFromExpert: viewerUserId === t.expertUserId,
                  viewerHasSentMessage: true,
                }
              : t
          )
        );
      }
    },
    [viewerUserId]
  );
  useRegisterThreadMessageSink(handleShareMessages);

  const renderSharedFile = useCallback(
    (message: ConversationMessageView, mine: boolean): React.ReactNode => (
      <ThreadFileCard message={message} mine={mine} />
    ),
    []
  );

  const handleSend = useCallback(
    async (text: string): Promise<boolean> => {
      if (activeThreadId === null) return false;
      const threadId = activeThreadId;
      setSending(true);
      try {
        const result = await postConversationMessageAction({
          requestId,
          relationshipId: threadId,
          body: text,
        });
        if (!result.success) {
          toast.error(result.error);
          return false;
        }
        // Clear ONLY the sent thread's draft (keyed by the id captured at send
        // start — a mid-send tab switch can't clear another thread's draft).
        setDrafts((prev) => ({ ...prev, [threadId]: '' }));
        const wasFirst = (threadData[threadId]?.messages.length ?? 0) === 0;
        const firstFromViewer =
          threads.find((t) => t.relationshipId === threadId)?.viewerHasSentMessage === false;
        const { message } = result;
        setThreadData((prev) => {
          const data = prev[threadId];
          if (data?.state !== 'ready') return prev;
          if (data.messages.some((m) => m.id === message.id)) return prev;
          return { ...prev, [threadId]: { ...data, messages: [...data.messages, message] } };
        });
        setThreads((prev) =>
          prev.map((t) =>
            t.relationshipId === threadId
              ? {
                  ...t,
                  latestMessagePreview: previewOfHtml(message.bodyHtml),
                  latestMessageAtIso: message.createdAtIso,
                  latestMessageFromViewer: true,
                  latestMessageFromExpert: viewerUserId === t.expertUserId,
                  viewerHasSentMessage: true,
                }
              : t
          )
        );
        // The action already advanced the watermark server-side.
        lastMarkAtRef.current[threadId] = Date.now();
        track(CONVERSATION_EVENTS.CONVERSATION_MESSAGE_SENT, {
          request_id: requestId,
          relationship_id: threadId,
          conversation_id: conversationIdOf(threadId),
          context_type: 'relationship',
          lens,
          body_length: text.trim().length,
          thread_count: threads.length,
          is_first_message_in_thread: wasFirst,
          // This composer is the project-request stage, never the in-call panel (BAL-132).
          during_meeting: false,
        });
        toast.success('Message sent');
        // The viewer's first message can change what the server-rendered page nudge asks for
        // (a direct request's take-it-on-or-pass choice, an expert-only nudge), so re-render the
        // page once for the expert lens.
        if (firstFromViewer && lens === 'expert') router.refresh();
        return true;
      } catch {
        toast.error('Could not send your message. Please try again.');
        return false;
      } finally {
        setSending(false);
      }
    },
    [activeThreadId, requestId, lens, threads, threadData, conversationIdOf, router, viewerUserId]
  );

  // ── Call CTA (BAL-283) ───────────────────────────────────────────────────
  //
  // Lens-specific from here: the CLIENT opens the live-availability dialog (no server call on
  // click — plan §12.5 step 2); the EXPERT fires `shareAvailabilityAction` directly (no dialog,
  // no picker — Ruling 3, plan §12.6 step 2).
  //
  // ⚠⚠ BOTH PATHS FLIP LOCAL STATE, AND `router.refresh()` ALONE IS NOT ENOUGH (round-1 C1).
  // `threads` is seeded ONCE from `view.threads`; a refresh PRESERVES client component state by
  // design (the sibling comment on `<ConversationStage key={view.id}>` in
  // `request-detail-shell.tsx` says so verbatim) and the key is the REQUEST id, which does not
  // change on a refresh. Without these flips the entire post-action half of BAL-283 was dead on
  // BOTH lenses: the expert's "Availability shared" pill never appeared and "Propose times"
  // stayed a live primary CTA that re-stamped the row on every click (with the 24h rule
  // silently suppressing the notification the toast implied was sent), and the client's booked
  // CTA never disappeared, letting them immediately book a second call. Same precedent as
  // `flipThreadToProposalRequested` below.

  /** Local flip: stamp `availabilitySharedAtIso` so the pill/nudge re-derive instantly. */
  const flipThreadToAvailabilityShared = useCallback(
    (threadId: string, sharedAtIso: string): void => {
      setThreads((prev) =>
        prev.map((t) =>
          t.relationshipId === threadId ? { ...t, availabilitySharedAtIso: sharedAtIso } : t
        )
      );
    },
    []
  );

  /** Local flip: add the booked call to the thread's upcoming list, soonest first. */
  const flipThreadToBooked = useCallback((threadId: string, booked: UpcomingCallView): void => {
    setThreads((prev) =>
      prev.map((t) =>
        t.relationshipId === threadId
          ? { ...t, upcomingCalls: insertUpcomingCall(t.upcomingCalls, booked) }
          : t
      )
    );
  }, []);

  /**
   * Track a call-CTA click against `thread` and resolve how the click reaches booking. The
   * route is the CLIENT's (`in_place` dialog, or `profile` link); the expert lens has none.
   */
  const trackCallCtaClick = useCallback(
    (
      thread: ConversationThreadView,
      surface: ConversationCallSurface
    ): ConversationCallRoute | null => {
      const slot =
        lens === 'client'
          ? deriveThreadCallSlot({ lens, requestStatus, thread, deliveryActive })
          : null;
      const route = slot === null ? null : callRouteOf(slot);
      track(CONVERSATION_EVENTS.CONVERSATION_CALL_CTA_CLICKED, {
        request_id: requestId,
        relationship_id: thread.relationshipId,
        lens,
        surface,
        request_status: requestStatus,
        upcoming_count: slot?.kind === 'upcoming' ? slot.more + 1 : 0,
        route,
      });
      return route;
    },
    [lens, requestStatus, requestId, deliveryActive]
  );

  /**
   * The client's click, after tracking: an in-place route opens the booking dialog unless the
   * thread already holds the cap, which answers with the cap copy instead. A `profile` route is
   * a link that navigates on its own, so there is nothing to open here. The cap is also
   * enforced server-side; this pre-check only spares the round trip.
   */
  const openClientCallDialog = useCallback(
    (
      thread: ConversationThreadView,
      surface: ConversationCallSurface,
      route: ConversationCallRoute | null
    ): void => {
      if (route === 'profile') return;
      if (thread.upcomingCalls.length >= UPCOMING_CALL_CAP) {
        const copy = upcomingCallCapCopy(thread.expertFirstName);
        toast.info(copy.title, { description: copy.body });
        return;
      }
      setIntroCallSurface(surface);
      setIntroCallDialogOpen(true);
    },
    []
  );

  const handleCall = useCallback(
    (surface: ConversationCallSurface): void => {
      if (activeThreadId === null || activeThread === null || callPending) return;
      const route = trackCallCtaClick(activeThread, surface);

      if (lens === 'client') {
        openClientCallDialog(activeThread, surface, route);
        return;
      }

      setCallPending(true);
      shareAvailabilityAction({ requestId, relationshipId: activeThreadId, surface })
        .then((result) => {
          if (!result.ok) {
            const message =
              result.code === 'not_permitted'
                ? 'This request has moved on — sharing availability isn’t needed anymore.'
                : 'Could not share your availability. Please try again.';
            toast.error(message);
            return;
          }
          track(CONVERSATION_EVENTS.CONVERSATION_AVAILABILITY_SHARED, {
            request_id: requestId,
            relationship_id: activeThreadId,
            surface,
            is_reshare: result.isReshare,
          });
          // ⚠ THE CLIENT PARTY, NOT `expertFirstName` (round-1 CRITICAL). This branch runs ONLY
          // for `lens === 'expert'`, and `expertFirstName` IS THE VIEWER — so Priya clicked
          // "Propose times" and was told "Priya can now pick a time from your calendar." The
          // right value was already a prop on this component and already threaded into
          // `IntroCallBookingDialog`.
          const description = result.calendarConnected
            ? `${clientCompanyName ?? 'The client'} can now pick a time from your calendar.`
            : 'Connect your calendar so clients can see your open slots.';
          toast.success(result.isReshare ? 'Availability shared again' : 'Availability shared', {
            description,
          });
          // Local flip FIRST (see the block comment above — the refresh cannot do this), then
          // the refresh to reconcile everything else the server render owns.
          flipThreadToAvailabilityShared(activeThreadId, result.sharedAtIso);
          router.refresh();
        })
        .catch(() => toast.error('Could not share your availability. Please try again.'))
        .finally(() => setCallPending(false));
    },
    [
      activeThreadId,
      activeThread,
      callPending,
      requestId,
      lens,
      router,
      clientCompanyName,
      trackCallCtaClick,
      openClientCallDialog,
      flipThreadToAvailabilityShared,
    ]
  );

  const handleIntroCallBooked = useCallback(
    (booked: IntroCallBookedSummary): void => {
      // ⚠ The thread the DIALOG booked against, captured from the dialog's own props — not
      // `activeThreadId`, which a tab switch could have moved while the request was in flight.
      flipThreadToBooked(booked.relationshipId, {
        meetingId: booked.meetingId,
        scheduledStartIso: booked.scheduledStartIso,
        contextType: booked.contextType,
      });
      router.refresh();
    },
    [router, flipThreadToBooked]
  );
  const handleHeaderCall = useCallback((): void => handleCall('header'), [handleCall]);
  const handleRailCall = useCallback((): void => handleCall('rail'), [handleCall]);
  const handleNudgeCall = useCallback((): void => handleCall('nudge'), [handleCall]);
  const handlePageNudgeCall = useCallback((): void => handleCall('page_nudge'), [handleCall]);
  // The page nudge's "Propose times" runs this same handler (see `expert-call-bridge.tsx`).
  useRegisterExpertProposeTimes(lens === 'expert' ? handlePageNudgeCall : null, callPending);

  // The Join click is an Up next click: both surfaces count in one event, told apart by `surface`.
  const handleJoin = useCallback((call: UpcomingCallView): void => {
    const minutes = signedMinutesUntilCalendarStart(new Date(), new Date(call.scheduledStartIso));
    track(DASHBOARD_EVENTS.UP_NEXT_CLICKED, {
      target: 'join',
      meeting_type: call.contextType,
      row_state: minutes <= 0 ? 'happening_now' : 'starting_soon',
      surface: 'request_thread',
    });
  }, []);

  // The kickoff board's "Pick a time" books through this stage's dialog, against the WON thread
  // (which may not be the one on screen). Offered only to the client, only while that thread has
  // no upcoming call: with one booked the board shows "Booked for …" instead.
  const kickoffBookThreadId =
    lens === 'client'
      ? (threads.find((t) => t.stage === 'won' && t.upcomingCalls.length === 0)?.relationshipId ??
        null)
      : null;
  const handleKickoffBookCall = useCallback((): void => {
    const thread = threads.find((t) => t.relationshipId === kickoffBookThreadId);
    if (thread === undefined) return;
    if (thread.relationshipId !== activeThreadId) selectThread(thread.relationshipId, 'manual');
    const route = trackCallCtaClick(thread, 'kickoff_board');
    openClientCallDialog(thread, 'kickoff_board', route);
  }, [
    threads,
    kickoffBookThreadId,
    activeThreadId,
    selectThread,
    trackCallCtaClick,
    openClientCallDialog,
  ]);
  useRegisterClientBookCall(kickoffBookThreadId === null ? null : handleKickoffBookCall);

  // ── Request proposal (BAL-272 / A5 — client lens only) ─────────────────
  // Surface + thread captured at CTA-click time; the modal blocks tab switches
  // while the confirm beat is up, but the ref keeps the commit race-proof.
  const proposalContextRef = useRef<{ threadId: string; surface: 'header' | 'rail' } | null>(null);

  /**
   * Local flip → `deriveThreadActions`/nudge/pills re-derive instantly.
   * FORWARD only (`eoi_submitted → proposal_requested`): an `already_requested`
   * reconcile must never regress a thread already at `proposal_submitted`/`accepted`.
   */
  const flipThreadToProposalRequested = useCallback((threadId: string): void => {
    setThreads((prev) =>
      prev.map((t) =>
        t.relationshipId === threadId && t.relationshipStatus === 'eoi_submitted'
          ? { ...t, relationshipStatus: 'proposal_requested' }
          : t
      )
    );
  }, []);

  const handleRequestProposal = useCallback(
    (surface: 'header' | 'rail'): void => {
      if (activeThreadId === null) return;
      // Belt-and-braces: the CTA only renders at `eoi_submitted` (kind:'request'),
      // but never let a stale surface open the commit beat past that state.
      if (activeThread?.relationshipStatus !== 'eoi_submitted') return;
      track(CONVERSATION_EVENTS.CONVERSATION_PROPOSAL_CTA_CLICKED, {
        request_id: requestId,
        relationship_id: activeThreadId,
        surface,
        cta: 'request',
      });
      proposalContextRef.current = { threadId: activeThreadId, surface };
      setProposalDialogOpen(true);
    },
    [activeThreadId, activeThread?.relationshipStatus, requestId]
  );
  const handleHeaderProposal = useCallback(
    (): void => handleRequestProposal('header'),
    [handleRequestProposal]
  );
  const handleRailProposal = useCallback(
    (): void => handleRequestProposal('rail'),
    [handleRequestProposal]
  );

  // ── Build proposal (BAL-288 / A6.2 — expert lens only) ─────────────────
  // Opens the proposal composer for the active thread. Gated to the expert
  // lens AND a `proposal_requested` relationship, or a `proposal_submitted` one
  // with an open change request (defence-in-depth: the Build/Revise CTA only
  // renders at those states). `surface` feeds the CONVERSATION_PROPOSAL_CTA_CLICKED funnel.
  const handleBuildProposal = useCallback(
    (surface: ConversationProposalSurface): void => {
      openProposalComposer({
        push: (href) => router.push(href),
        requestId,
        threadId: activeThreadId,
        status: activeThread?.relationshipStatus,
        revising: activeThread?.changeRequest != null,
        surface,
      });
    },
    [
      activeThreadId,
      activeThread?.relationshipStatus,
      activeThread?.changeRequest,
      requestId,
      router,
    ]
  );
  const handleHeaderBuild = useCallback(
    (): void => handleBuildProposal('header'),
    [handleBuildProposal]
  );
  const handleRailBuild = useCallback(
    (): void => handleBuildProposal('rail'),
    [handleBuildProposal]
  );
  const handleNudgeBuild = useCallback(
    (): void => handleBuildProposal('nudge'),
    [handleBuildProposal]
  );

  // ── View proposal (BAL-289 / A6.3 — BOTH lenses) ───────────────────────────
  // Opens the read-only proposal surface for the active thread. The route
  // dispatches by lens (client → review, expert/admin → submitted view), so the
  // same push serves both. Gated to a submitted/accepted relationship (defence-
  // in-depth: the View CTA only renders at those states). `surface` feeds the
  // CONVERSATION_PROPOSAL_CTA_CLICKED funnel.
  const handleViewProposal = useCallback(
    (surface: ConversationProposalSurface): void => {
      openProposalSurface({
        push: (href) => router.push(href),
        requestId,
        threadId: activeThreadId,
        status: activeThread?.relationshipStatus,
        surface,
      });
    },
    [activeThreadId, activeThread?.relationshipStatus, requestId, router]
  );
  const handleHeaderView = useCallback(
    (): void => handleViewProposal('header'),
    [handleViewProposal]
  );
  const handleRailView = useCallback((): void => handleViewProposal('rail'), [handleViewProposal]);
  const handleNudgeView = useCallback(
    (): void => handleViewProposal('nudge'),
    [handleViewProposal]
  );
  const handleNudgeAccept = useCallback((): void => {
    openProposalSurface({
      push: (href) => router.push(href),
      requestId,
      threadId: activeThreadId,
      status: activeThread?.relationshipStatus,
      surface: 'nudge',
      accept: true,
    });
  }, [activeThreadId, activeThread?.relationshipStatus, requestId, router]);

  const handleProposalConfirm = useCallback(async (): Promise<RequestProposalResult> => {
    const context = proposalContextRef.current;
    if (context === null) {
      return { success: false, error: 'Could not request the proposal. Please try again.' };
    }
    const result = await requestProposalAction({ requestId, relationshipId: context.threadId });
    if (!result.success && result.code === 'already_requested') {
      // Stale local state (another tab/session won the race) — reconcile so the
      // "Proposal requested" pill shows; the dialog closes without an error toast.
      flipThreadToProposalRequested(context.threadId);
      toast.info(result.error);
    }
    return result;
  }, [requestId, flipThreadToProposalRequested]);

  const handleProposalConfirmed = useCallback(
    (result: Extract<RequestProposalResult, { success: true }>): void => {
      const context = proposalContextRef.current;
      if (context === null) return;
      const confirmedThread = threads.find((t) => t.relationshipId === context.threadId);
      flipThreadToProposalRequested(context.threadId);
      track(PROJECT_EVENTS.PROJECT_PROPOSAL_REQUESTED, {
        request_id: requestId,
        relationship_id: context.threadId,
        expert_id: result.expertProfileId,
        actor: 'client',
        surface: context.surface,
        proposal_request_count: result.analytics.proposalRequestCount,
        ...(result.analytics.timeFromFirstEoiMs === null
          ? {}
          : { time_from_first_eoi_ms: result.analytics.timeFromFirstEoiMs }),
        message_count: result.analytics.messageCount,
        file_count: result.analytics.fileCount,
        thread_count: threads.length,
      });
      if (result.transitioned) {
        // Keeps the canonical transition stream complete (expert-invite precedent).
        track(PROJECT_EVENTS.PROJECT_REQUEST_STATUS_TRANSITIONED, {
          request_id: requestId,
          from: 'eoi_submitted',
          to: 'proposal_requested',
          actor: 'client',
        });
      }
      toast.success(
        `Proposal requested — ${confirmedThread?.expertFirstName ?? 'the expert'} has been notified.`
      );
    },
    [threads, requestId, flipThreadToProposalRequested]
  );

  // ── Load earlier (keyset) ──────────────────────────────────────────────
  const handleLoadEarlier = useCallback((): void => {
    if (activeThreadId === null) return;
    const threadId = activeThreadId;
    const data = threadData[threadId];
    if (data === undefined || data.loadingEarlier) return;
    const [oldest] = data.messages;
    if (oldest === undefined) return;

    setThreadData((prev) => {
      const current = prev[threadId];
      if (current === undefined) return prev;
      return { ...prev, [threadId]: { ...current, loadingEarlier: true } };
    });
    fetchThreadAction({
      requestId,
      relationshipId: threadId,
      before: { createdAtIso: oldest.createdAtIso, id: oldest.id },
      includeFiles: false,
    })
      .then((result) => {
        setThreadData((prev) => {
          const current = prev[threadId];
          if (current === undefined) return prev;
          if (!result.success)
            return { ...prev, [threadId]: { ...current, loadingEarlier: false } };
          return {
            ...prev,
            [threadId]: withEarlierMessages(current, result.messages, result.hasEarlier),
          };
        });
        if (!result.success) toast.error(result.error);
      })
      .catch(() => {
        setThreadData((prev) => {
          const current = prev[threadId];
          if (current === undefined) return prev;
          return { ...prev, [threadId]: { ...current, loadingEarlier: false } };
        });
        toast.error('Could not load earlier messages. Please try again.');
      });
  }, [activeThreadId, threadData, requestId]);

  const focusComposer = useCallback((): void => {
    composerContainerRef.current?.querySelector('textarea')?.focus();
  }, []);

  const handleOpenOverflow = useCallback((): void => setOverflowOpen(true), []);
  const handleDecline = useCallback((): void => setDeclineDialogOpen(true), []);

  // BAL-283 — the calendar's `emptyAction` escape ("Message {expert} instead"): closes the
  // dialog and focuses the composer, reusing the SAME `focusComposer` wiring already used by
  // the nudge/pill's reply action, per the design's "never a dead end" rule.
  const handleIntroCallMessage = useCallback((): void => {
    setIntroCallDialogOpen(false);
    focusComposer();
  }, [focusComposer]);

  // Runs a deep link's action once, after the first paint has mounted the composer. A closed
  // request is read-only, so there is nothing to type into or book: the visitor is told so
  // rather than left on a page where the click they made did nothing.
  const initialActionDone = useRef(false);
  useEffect(() => {
    if (initialAction === undefined || initialActionDone.current) return;
    if (!readOnly && !hasLiveComposer) return;
    initialActionDone.current = true;
    if (readOnly)
      toast.info(handedOver ? 'This conversation has moved on' : 'This request is closed');
    else if (initialAction === 'message') focusComposer();
    else if (lens === 'client') handleCall('header');
    const url = new URL(globalThis.location.href);
    for (const param of INITIAL_ACTION_PARAMS) url.searchParams.delete(param);
    globalThis.history.replaceState(globalThis.history.state, '', url);
  }, [initialAction, hasLiveComposer, readOnly, handedOver, lens, focusComposer, handleCall]);

  // ── Zero open threads — invitation, never a blank panel ────────────────
  if (!hasLiveComposer) {
    return <EmptyConversationStage lens={lens} />;
  }

  const {
    nudge,
    actions,
    single,
    showYouSuffix,
    profileHref,
    profileBookingHref,
    showProposalPill,
    showOverflow,
  } = deriveStageRender({
    lens,
    requestStatus,
    activeThread,
    threadCount: threads.length,
    clientCompanyName,
    canDecline,
    deliveryEngagementId,
    deliveryActive,
  });

  // Lens-gated handler wiring (pure helper — keeps the component body branch-light).
  const {
    onHeaderRequestProposal,
    onHeaderBuildProposal,
    onNudgeBuild,
    onNudgeAccept,
    onRailProposal,
    onRailBuildProposal,
  } = resolveLensProposalHandlers({
    lens,
    railProposalKind: actions.railProposal?.kind,
    headerRequestProposal: handleHeaderProposal,
    headerBuild: handleHeaderBuild,
    nudgeBuild: handleNudgeBuild,
    nudgeAccept: handleNudgeAccept,
    railProposal: handleRailProposal,
    railBuild: handleRailBuild,
  });
  // The `kind:'view'` review/submitted link is live for BOTH lenses (the route
  // dispatches by lens). Always wired; the slot only renders at submitted/accepted.
  const { composerExpertName, joinPartyLabel } = resolveCounterpartyLabels(
    lens,
    activeThread,
    clientCompanyName
  );
  const composer = resolveComposerState({
    readOnly,
    handedOver,
    activeDraft,
    sending,
    onDraftChange: handleDraftChange,
    onSend: handleSend,
    onFocusChange: setComposerFocused,
  });

  return (
    <div
      className="relative"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <RequestCard className={STAGE_CARD_CLASS}>
        {/* Strip row: tabs (mobile always; desktop hidden when single) + pinned mobile controls */}
        <div
          className={cn(
            'border-border bg-muted/40 flex items-stretch border-b',
            single && 'lg:hidden'
          )}
        >
          <ThreadTabs
            threads={threads}
            activeThreadId={activeThreadId}
            showYouSuffix={showYouSuffix}
            onSelect={handleTabSelect}
          />
          {/* Pinned mobile controls. The paperclip that used to sit here is RETIRED (BAL-431 /
            OSD-2) — files live in the request-level panel now — so the whole rail collapses
            when the overflow trigger has nothing to show, rather than leaving dead padding. */}
          {showOverflow && (
            <div className="flex shrink-0 items-center gap-1.5 px-2 py-1.5 lg:hidden">
              <button
                type="button"
                onClick={handleOpenOverflow}
                aria-label="More thread options"
                className="border-border bg-card text-muted-foreground focus-visible:ring-ring flex h-11 w-11 items-center justify-center rounded-[9px] border focus-visible:ring-2 focus-visible:outline-none"
              >
                <Ellipsis className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Desktop header — identity, call CTA, proposal slot (no Files pill: BAL-431 / OSD-2) */}
        <div className="hidden lg:block">
          <ThreadHeader
            thread={activeThread}
            showYouSuffix={showYouSuffix}
            actions={actions}
            callPending={callPending}
            profileHref={profileHref}
            profileBookingHref={profileBookingHref}
            deliveryEngagementId={deliveryEngagementId}
            joinPartyLabel={joinPartyLabel}
            onCall={handleHeaderCall}
            onBookAnother={handleHeaderCall}
            onJoin={handleJoin}
            onRequestProposal={onHeaderRequestProposal}
            onBuildProposal={onHeaderBuildProposal}
            onViewProposal={handleHeaderView}
            onDecline={actions.declineSlot === null ? null : handleDecline}
          />
        </div>

        {/* Realtime down (configured but the connection died) — quiet, non-blocking */}
        {realtimeStatus === 'failed' && (
          <div className="border-border bg-muted/40 text-muted-foreground flex items-center gap-2 border-b px-3.5 py-1.5 text-xs">
            <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Live updates paused — refresh to catch up.
          </div>
        )}

        {/* Per-thread nudge — the live edge at the top */}
        {nudge && (
          <div className="px-3.5 pt-3">
            <ThreadNudge
              nudge={nudge}
              callPending={callPending}
              onReply={focusComposer}
              onCall={handleNudgeCall}
              onBuild={onNudgeBuild}
              onView={handleNudgeView}
              onAccept={onNudgeAccept}
            />
          </div>
        )}

        <MessageList
          threadKey={activeThread.relationshipId}
          counterpartyFirstName={activeThread.expertFirstName}
          introHtml={activeThread.eoiHtml}
          lens={lens}
          viewerUserId={viewerUserId}
          state={activeData.state}
          messages={activeData.messages}
          files={NO_THREAD_FILES}
          hasEarlier={activeData.hasEarlier}
          loadingEarlier={activeData.loadingEarlier}
          downloadingFileId={null}
          onLoadEarlier={handleLoadEarlier}
          onRetry={handleRetry}
          onFileClick={noopFileClick}
          renderSharedFile={renderSharedFile}
        />

        {typing !== null && <TypingIndicator names={typingNames} className="px-4 pb-1" />}

        {/* The paperclip appears only while the viewer can share into this thread. */}
        <div ref={composerContainerRef}>
          <MessageComposer
            expertFirstName={composerExpertName}
            disabled={composer.disabled}
            disabledPlaceholder={composer.disabledPlaceholder}
            placeholder={nudge?.composerPlaceholder}
            sending={composer.sending}
            uploading={null}
            onAttach={canShareFile ? handleAttachPick : undefined}
            attachLabel="Share a file"
            value={composer.value}
            onChange={composer.onChange}
            onSend={composer.onSend}
            onFocusChange={composer.onFocusChange}
            onTyping={typing?.onKeystroke}
            onTypingStopped={typing?.onStopped}
          />
        </div>

        <MobileActionRail
          visible={!composerFocused}
          callSlot={actions.callSlot}
          callPending={callPending}
          expertName={activeThread.expertName}
          expertFirstName={activeThread.expertFirstName}
          upcomingCalls={activeThread.upcomingCalls}
          profileBookingHref={profileBookingHref}
          deliveryEngagementId={deliveryEngagementId}
          joinPartyLabel={joinPartyLabel}
          proposalCta={actions.railProposal}
          onCall={handleRailCall}
          onBookAnother={handleRailCall}
          onJoin={handleJoin}
          onProposal={onRailProposal}
          onBuildProposal={onRailBuildProposal}
          onViewProposal={handleRailView}
        />

        <MobileOverflowSheet
          open={overflowOpen}
          onOpenChange={setOverflowOpen}
          thread={activeThread}
          showProposalPill={showProposalPill}
          profileHref={profileHref}
          declineSlot={actions.declineSlot}
          onDecline={actions.declineSlot === null ? null : handleDecline}
        />

        {/* BAL-540 — the client's per-track decline confirm. `partyLabel` collapses to
          `expertName` (see `close-copy.ts`'s docblock: agency data is not yet plumbed onto the
          conversation view-model). */}
        {actions.declineSlot !== null && (
          <DeclineTrackDialog
            open={declineDialogOpen}
            onOpenChange={setDeclineDialogOpen}
            requestId={requestId}
            relationshipId={activeThread.relationshipId}
            expertName={activeThread.expertName}
            partyLabel={activeThread.expertName}
            companyName={clientCompanyName}
            stage={actions.declineSlot}
            variant="client"
          />
        )}

        {/* A5 confirm beat — committing action gets friction proportional to consequence. */}
        <ProposalRequestDialog
          open={proposalDialogOpen}
          onOpenChange={setProposalDialogOpen}
          expertFirstName={activeThread.expertFirstName}
          onConfirm={handleProposalConfirm}
          onConfirmed={handleProposalConfirmed}
        />

        {/* BAL-283 — the CLIENT lens's live-availability booking dialog. Mounted for the ACTIVE
          thread only; a tab switch while open would otherwise book against the wrong
          relationship. */}
        {lens === 'client' && (
          <IntroCallBookingDialog
            open={introCallDialogOpen}
            onOpenChange={setIntroCallDialogOpen}
            requestId={requestId}
            relationshipId={activeThread.relationshipId}
            expertProfileId={activeThread.expertProfileId}
            expertName={activeThread.expertName}
            expertFirstName={activeThread.expertFirstName}
            expertInitials={activeThread.expertInitials}
            requestTitle={requestTitle}
            clientCompanyName={clientCompanyName}
            viewerEmailDomain={viewerEmailDomain}
            viewerTimezone={Intl.DateTimeFormat().resolvedOptions().timeZone}
            surface={introCallSurface}
            callKind={activeThread.stage === 'won' ? 'call' : 'intro'}
            requestStatus={requestStatus}
            onBooked={handleIntroCallBooked}
            onMessage={handleIntroCallMessage}
          />
        )}

        {shareDialog !== null && (
          <ShareFileSheet
            open
            mode={{
              kind: 'thread',
              threadRelationshipId: shareDialog.relationshipId,
              options: shareDialog.options,
            }}
            recipients={shareDialog.recipients}
            upload={fileShare.upload}
            pending={fileShare.pending}
            confirming={fileShare.confirming}
            error={fileShare.error}
            initialNote={shareDialog.initialNote}
            onRetryUpload={fileShare.retryUpload}
            onSubmit={fileShare.submit}
            onCancel={handleCancelFileShare}
          />
        )}
      </RequestCard>
      {dragging && canShareFile && (
        <output className="border-primary bg-primary/5 text-primary pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed text-sm font-semibold">
          Drop to share a file
        </output>
      )}
    </div>
  );
}
