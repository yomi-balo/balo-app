'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Hourglass, Loader2, PhoneCall } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MeetingCallSurface } from '@/components/balo/meetings/meeting-call-surface';
import { preloadMeetingFrame } from '@/components/balo/meetings/meeting-frame';
import { CallNoticeWell } from '@/components/balo/meetings/call-notice-well';
import {
  JoinNoticeCard,
  JoinNotOpenYetNotice,
  JoinRetryNotice,
} from '@/components/balo/meetings/join-notice-card';
import { MemberJoinNotice } from '@/components/balo/meetings/member-join-notice';
import { MeetingConnectingCard } from '@/components/balo/meetings/meeting-connecting-card';
import { CallNowEndedCard } from '@/components/balo/meetings/call-now-ended-card';
import { CallNowFundingStep } from '@/components/balo/call-now/call-now-funding-step';
import { useFocusOnTransition } from '@/lib/meetings/use-focus-on-transition';
import { MeetingRouteContextProvider } from '@/lib/meetings/meeting-route-context';
import {
  DASHBOARD_BACK_TO,
  resolveBackTo,
  resolveContextNoun,
} from '@/lib/meetings/back-to-context';
import {
  MEMBER_JOIN_EXHAUSTED_LINE,
  isRetryableMemberJoinFailure,
  memberJoinRetryDelayMs,
} from '@/lib/meetings/member-join-retry';
import { parseMemberJoinEnvelope } from '@/lib/meetings/member-join-envelope';
import { formatScheduledStartLabel } from '@/lib/meetings/format-scheduled-start';
import { resolveWaitingSubject } from '@/lib/meetings/waiting-subject';
import { useMeetingStatePoll } from '@/lib/meetings/use-meeting-state-poll';
import { pollIntervalFor } from '@/lib/meetings/use-admission-poll';
import { resolveTopBarClock } from '@/lib/meetings/top-bar-clock';
import { joinAsMemberAction } from '@/app/join/_actions/join-as-member';
import { CALL_NOW_COPY } from '@/lib/call-now/call-now-copy';
import { useCallNowCallerRoom } from '@/lib/call-now/use-call-now-caller-room';
import {
  useCallNowAnswer,
  type AnswerFundingState,
  type AnswerNoticeFacts,
} from '@/lib/call-now/use-call-now-answer';
import type { CallNowCallerView } from '@/lib/call-now/call-now-types';
import { UNKNOWN_WAITING_FACTS, type WaitingFacts } from '@/lib/meetings/waiting-copy';
import {
  MEETING_STATE_RETRY_LABEL,
  MEETING_STATE_STALLED_COPY,
  type EndMeetingResult,
} from '@/lib/meetings/meeting-state';
import type { MemberJoinResponse } from '@/lib/meetings/join-api-client';
import type { MeetingMemberPanelRegistration } from '@/lib/meetings/meeting-panels';
import { meetingChannelName } from '@/lib/realtime/channels';
import { getMeetingStateAction } from '../_actions/get-meeting-state';
import { endMeetingAction } from '../_actions/end-meeting';
import { getMeetingGuestsAction } from '../_actions/get-meeting-guests';
import { inviteMeetingGuestsAction } from '../_actions/invite-meeting-guests';
import { decideGuestAdmissionAction } from '../_actions/decide-guest-admission';
import { resendGuestLinkAction } from '../_actions/resend-guest-link';
import { removeGuestAction } from '../_actions/remove-guest';
import { vouchGuestAction } from '../_actions/vouch-guest';
import { createMeetingRealtimeTokenAction } from '../_actions/create-meeting-realtime-token';
import { fetchMeetingThreadAction } from '../_actions/fetch-meeting-thread';
import { postMeetingMessageAction } from '../_actions/post-meeting-message';
import { sendMeetingReactionAction } from '../_actions/send-meeting-reaction';
import { sendMeetingTypingAction } from '../_actions/send-meeting-typing';
import { listMeetingFilesAction } from '@/app/(dashboard)/meetings/[meetingId]/_actions/list-meeting-files';
import { requestMeetingFileUploadAction } from '@/app/(dashboard)/meetings/[meetingId]/_actions/request-meeting-file-upload';
import { confirmMeetingFileUploadAction } from '@/app/(dashboard)/meetings/[meetingId]/_actions/confirm-meeting-file-upload';
import { getMeetingFileDownloadAction } from '@/app/(dashboard)/meetings/[meetingId]/_actions/get-meeting-file-download';
import { getMeetingDrawdownStateAction } from '../_actions/get-meeting-drawdown-state';

/**
 * BAL-435 — the THIRD mount of `MeetingCallSurface`, and the first production caller of
 * `joinAsMemberAction` (which BAL-132 shipped as a seam with no caller, naming this ticket).
 *
 * ⚠⚠ THE VENDOR CHUNK FETCH STARTS **IN PARALLEL WITH THE GRANT FETCH**, NOT AFTER IT. The AC is
 * "join-to-talking under three seconds for logged-in users" and the chunk is the long pole, so
 * both are kicked off in the same effect. `preloadMeetingFrame` uses the SAME module specifier as
 * the `dynamic()` inside `MeetingFrame`, so the bundler dedupes them to one chunk.
 *
 * ⚠ THE RETRY CADENCE IS THE **SHIPPED** ONE. A `409 meeting_not_provisioned` means the call room
 * is still being set up (the BAL-581 venue repair job heals it automatically) and is retried on
 * the shipped cadence, as is a transport failure or any 5xx (`MemberJoinFailureReason = 'outage'`).
 * `member-join-retry.ts` composes `pollIntervalFor` and `LOBBY_MAX_CONSECUTIVE_POLL_FAILURES`
 * rather than writing a second schedule.
 *
 * ⚠ NOTHING HERE TOUCHES THE TOKEN. The grant goes straight into `MeetingCallSurface`'s props;
 * it is never stored, logged or put in a URL.
 */

type Phase =
  | 'connecting'
  | 'joined'
  | 'retrying'
  | 'setting_up'
  | 'not_open'
  | 'not_open_yet'
  | 'answer_required'
  | 'answer_funding'
  | 'awaiting_connect'
  | 'answer_retry'
  | 'unavailable';

/**
 * BAL-651 — how often a colleague waiting for someone else's call re-attempts the join. The join
 * succeeds the moment the ring connects, so this is the whole wait.
 */
const AWAIT_CONNECT_RETRY_MS = 5_000;

/** The phases that wait on the join to be re-attempted on a timer: a colleague, or a failed who-is-this read. */
const RE_ATTEMPT_PHASES: ReadonlySet<Phase> = new Set<Phase>(['awaiting_connect', 'answer_retry']);

/**
 * D16 — the longest wait the call page will sit through on its own before re-trying at `opensAt`. Past this the
 * card stays put and "Try again" is the person's move (a timer for a call days away helps nobody).
 */
const NOT_OPEN_YET_AUTO_RETRY_MAX_MS = 60 * 60_000;
/** A beat past `opensAt`, so the server's clock has certainly crossed the boundary too. */
const NOT_OPEN_YET_AUTO_RETRY_SLACK_MS = 1_000;
/**
 * A FLOOR ON THE DELAY, AND A CAP ON THE COUNT. A device clock running ahead of the server's reads `opensAt` as
 * already past while the server still refuses, which would otherwise re-try in a hot loop. The delay never drops
 * below this, and the call page gives up on its own after {@link NOT_OPEN_YET_AUTO_RETRY_MAX_ATTEMPTS} tries
 * ("Try again" resets the count).
 */
const NOT_OPEN_YET_AUTO_RETRY_MIN_MS = 5_000;
const NOT_OPEN_YET_AUTO_RETRY_MAX_ATTEMPTS = 5;

export interface CallClientProps {
  readonly meetingId: string;
  /** ⚠ Resolved SERVER-SIDE from the session. `null` ⇒ PreJoin omits its identity line. */
  readonly viewerName: string | null;
  /**
   * BAL-436 — the BARE, TOKENLESS join URL for this meeting, built SERVER-SIDE from `APP_URL`.
   *
   * ⚠⚠ IT IS BUILT ON THE SERVER AND HANDED DOWN, NOT ASSEMBLED HERE FROM
   * `globalThis.location`. A client-assembled origin is whatever host the page happens to be
   * served from — a preview deployment, a proxy, a locally-mapped hostname — and a host would
   * copy that into a colleague's inbox believing it was the product's own link.
   *
   * ⚠ IT CARRIES NO TOKEN. The raw guest token never comes back from the api and this UI never
   * builds a link; whoever opens this lands in the pending lobby and must be admitted.
   */
  readonly joinLinkUrl: string;
  /**
   * BAL-437 — ⚠⚠ **RESOLVED SERVER-SIDE, ONCE.** `false` ⇒ this meeting has NO conversation
   * anchor (an `admin` call, a `project_discovery`, two ambiguous holder contexts, or a thread
   * that was never provisioned) ⇒ the Chat slot is ABSENT: no toolbar button, no More-sheet
   * row, no panel.
   *
   * ⚠ IT IS RESOLVED IN THE RSC RATHER THAN BY A FIRST CLIENT FETCH SO THERE IS NO **FLASH** —
   * a Chat button that appears on mount and vanishes when the first answer arrives is worse
   * than one that was never there.
   */
  readonly hasChat: boolean;
  /**
   * BAL-437 — ⚠ `false` ⇒ NO `ABLY_API_KEY` ⇒ the Reactions control is ABSENT (a reaction with
   * no transport reaches nobody) while CHAT STAYS REGISTERED, because chat has a durable record
   * and works entirely over HTTP. It degrades visibly with one line in the panel instead.
   */
  readonly isRealtimeEnabled: boolean;
  /**
   * BAL-437 — `conversation:{conversationId}`, built SERVER-SIDE from the gate's own resolution,
   * or `null` when there is no anchor.
   *
   * ⚠ IT IS NOT ASSEMBLED HERE FROM A CONVERSATION ID PASSED DOWN, because the conversation id
   * has no other use on this surface and shipping one to the browser that nothing renders is a
   * gratuitous identifier. The CHANNEL NAME is the only thing the client needs.
   */
  readonly chatChannelName: string | null;
  /**
   * `typing:{conversationId}` for the SAME thread as {@link chatChannelName}, built by the same
   * RSC resolution, or `null` exactly when that is `null`. Handed through to the realtime
   * registration unchanged, for the reason `chatChannelName` is: the client needs the channel
   * name, never the conversation id.
   */
  readonly typingChannelName: string | null;
  /**
   * BAL-403 — ⚠⚠ **RESOLVED SERVER-SIDE, ONCE**, mirroring `hasChat` exactly. `false` ⇒ the
   * Balance slot is ABSENT: no toolbar button, no More-sheet row, no poll, no fetch, no panel.
   *
   * ⚠⚠ `false` FOR A NON-`case` MEETING, OR A `case` WHOSE CLIENT HAS NOT YET BEEN ADMITTED —
   * BAL-466's join seam (`joinMeetingAsMember`) opens the `credit_sessions` row this RSC read
   * answers `true` for. See `page.tsx`'s `resolveBalanceSlot` docblock, and this component's own
   * post-join re-resolve effect for the member whose OWN join creates that row.
   */
  readonly hasBalance: boolean;
  /**
   * BAL-651 — the ring this viewer placed, verified server-side from `?ring=`, or `null` for an
   * ordinary join. Non-null makes the room show "Calling" while the ring is out and an end card
   * when it runs out or is declined.
   */
  readonly callNowCaller?: CallNowCallerView | null;
}

function noop(): void {}

interface AnswerRequiredStepProps {
  readonly notice: AnswerNoticeFacts | null;
  readonly answering: boolean;
  readonly onAnswer: () => void;
  readonly headingRef: React.RefCallback<HTMLHeadingElement>;
}

/** BAL-651 — the notice an expert-started ring lands the client on; only its button commits. */
function AnswerRequiredStep({
  notice,
  answering,
  onAnswer,
  headingRef,
}: Readonly<AnswerRequiredStepProps>): React.JSX.Element {
  if (notice === null) {
    return (
      <CallNoticeWell>
        <MemberJoinNotice reason="unavailable" headingRef={headingRef} />
        <DashboardLink />
      </CallNoticeWell>
    );
  }
  const terms =
    notice.rateLine === null
      ? CALL_NOW_COPY.clientTermsNoRate
      : CALL_NOW_COPY.clientTerms(notice.rateLine);
  return (
    <CallNoticeWell>
      <JoinNoticeCard
        icon={PhoneCall}
        title={CALL_NOW_COPY.answerTitle(notice.callerName)}
        body={terms}
        headingRef={headingRef}
      >
        <Button
          type="button"
          className="mt-5 min-h-11 w-full sm:w-auto"
          disabled={answering}
          onClick={onAnswer}
        >
          {answering && <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />}
          {CALL_NOW_COPY.answerAction}
        </Button>
      </JoinNoticeCard>
      <DashboardLink />
    </CallNoticeWell>
  );
}

interface AnswerFundingStepProps {
  readonly funding: AnswerFundingState;
  readonly onFunded: (ringId: string) => Promise<boolean>;
  readonly onBack: () => void;
  readonly onBookInstead: () => void;
}

/** BAL-651 — the funding step that takes the room's place when the answer is refused for credit. */
function AnswerFundingStep({
  funding,
  onFunded,
  onBack,
  onBookInstead,
}: Readonly<AnswerFundingStepProps>): React.JSX.Element {
  return (
    <CallNoticeWell>
      <div className="w-full max-w-md">
        <CallNowFundingStep
          request={funding.request}
          callerLens="expert"
          fundingCode={funding.fundingCode}
          context="answer"
          onFunded={() => onFunded(funding.ringId)}
          onBack={onBack}
          onBookInstead={onBookInstead}
          onBusyChange={noop}
        />
      </div>
    </CallNoticeWell>
  );
}

interface AnswerStepProps {
  readonly phase: 'answer_required' | 'answer_funding';
  readonly notice: AnswerNoticeFacts | null;
  readonly funding: AnswerFundingState | null;
  readonly answering: boolean;
  readonly onAnswer: () => void;
  readonly onFunded: (ringId: string) => Promise<boolean>;
  readonly onBack: () => void;
  readonly onBookInstead: () => void;
  readonly headingRef: React.RefCallback<HTMLHeadingElement>;
}

/** BAL-651 — whichever of the two answer states the room is in, in place of the room. */
function AnswerStep({
  phase,
  notice,
  funding,
  answering,
  onAnswer,
  onFunded,
  onBack,
  onBookInstead,
  headingRef,
}: Readonly<AnswerStepProps>): React.JSX.Element {
  if (phase === 'answer_required') {
    return (
      <AnswerRequiredStep
        notice={notice}
        answering={answering}
        onAnswer={onAnswer}
        headingRef={headingRef}
      />
    );
  }
  if (funding === null) {
    return (
      <CallNoticeWell>
        <MemberJoinNotice reason="unavailable" headingRef={headingRef} />
        <DashboardLink />
      </CallNoticeWell>
    );
  }
  return (
    <AnswerFundingStep
      funding={funding}
      onFunded={onFunded}
      onBack={onBack}
      onBookInstead={onBookInstead}
    />
  );
}

/**
 * BAL-651 — the neutral wait while the read that says who the viewer is to this call is retried.
 * It never claims the call is for someone else: the viewer may be the very person being called.
 */
function AnswerRetryStep({
  headingRef,
}: Readonly<{ headingRef: React.RefCallback<HTMLHeadingElement> }>): React.JSX.Element {
  return (
    <CallNoticeWell>
      <JoinNoticeCard
        icon={Hourglass}
        title={CALL_NOW_COPY.connectingTitle}
        body={CALL_NOW_COPY.connectingBody}
        headingRef={headingRef}
      />
      <DashboardLink />
    </CallNoticeWell>
  );
}

/** BAL-651 — a colleague of the person being called: never offered Answer, never a dead end. */
function AwaitConnectStep({
  headingRef,
}: Readonly<{ headingRef: React.RefCallback<HTMLHeadingElement> }>): React.JSX.Element {
  return (
    <CallNoticeWell>
      <JoinNoticeCard
        icon={Hourglass}
        title={CALL_NOW_COPY.waitConnectTitle}
        body={CALL_NOW_COPY.waitConnectBody}
        headingRef={headingRef}
      />
      <DashboardLink />
    </CallNoticeWell>
  );
}

/** The two waits that re-attempt the join on a timer, by phase (see {@link RE_ATTEMPT_PHASES}). */
const WAIT_STEPS: Partial<
  Record<
    Phase,
    (props: { readonly headingRef: React.RefCallback<HTMLHeadingElement> }) => React.JSX.Element
  >
> = {
  awaiting_connect: AwaitConnectStep,
  answer_retry: AnswerRetryStep,
};

export function CallClient({
  meetingId,
  viewerName,
  joinLinkUrl,
  hasChat,
  isRealtimeEnabled,
  chatChannelName,
  typingChannelName,
  hasBalance,
  callNowCaller = null,
}: Readonly<CallClientProps>): React.JSX.Element {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('connecting');
  /** D16 — ISO instant the join window opens, from the api's `409 meeting_not_open_yet`. */
  const [opensAt, setOpensAt] = useState<string | null>(null);
  /**
   * D16 — bumped on EVERY `not_open_yet` answer, so the auto-retry effect re-arms even when an attempt lands back
   * on the same phase with the same `opensAt` (React batches `connecting` → `not_open_yet` into one render).
   */
  const [notOpenYetSeq, setNotOpenYetSeq] = useState(0);
  const [response, setResponse] = useState<MemberJoinResponse | null>(null);
  const [balanceAppeared, setBalanceAppeared] = useState(false);
  const [isExhausted, setIsExhausted] = useState(false);
  /**
   * BAL-651 — bumped on EVERY wait answer, so the re-attempt timer re-arms even when each attempt
   * lands back on the same `awaiting_connect` phase.
   */
  const [awaitSeq, setAwaitSeq] = useState(0);
  const failureCountRef = useRef(0);
  /** D16 — automatic re-tries spent on the current `not_open_yet` card. */
  const notOpenYetRetriesRef = useRef(0);
  const startedAtRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** F4 (BAL-466 fix round) — the post-join balance probe's ONE bounded retry timer. */
  const probeRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * ⚠ THE RETRY RE-ENTERS THROUGH A REF, NOT THROUGH THE CALLBACK'S OWN IDENTITY. A `setTimeout`
   * closing over `attempt` would either need `attempt` in its own dependency list (a cycle) or
   * capture a stale one; the ref is the shipped `useAdmissionPoll` pattern for the same reason.
   */
  const attemptRef = useRef<() => void>(() => {});
  /**
   * BAL-651 — ⚠⚠ THE CALLER'S OWN RING. `null` for an ordinary join, so nothing below polls, ticks
   * or renders for anyone but the person who placed a Call now. The status here is the SERVER's
   * answer (polled while `ringing`); the browser never decides a ring has run out.
   */
  const { endedOutcome, calling } = useCallNowCallerRoom(callNowCaller);

  /**
   * ⚠ FOCUS FOLLOWS THE PHASE, via the same callback-ref policy both join surfaces use — an
   * effect reading `ref.current` on a state change focuses the element that is about to unmount.
   * The ring's end card is a state of its own, so it arms the same intent.
   */
  const headingRef = useFocusOnTransition(endedOutcome ?? phase);

  const handleAnswerOpened = useCallback((grant: MemberJoinResponse): void => {
    setResponse(grant);
    setPhase('joined');
  }, []);
  const handleAnswerFunding = useCallback((): void => setPhase('answer_funding'), []);
  const handleAnswerRequired = useCallback((): void => setPhase('answer_required'), []);
  const handleAwaitConnect = useCallback((): void => {
    setAwaitSeq((seq) => seq + 1);
    setPhase('awaiting_connect');
  }, []);
  const handleAnswerConnecting = useCallback((): void => {
    setAwaitSeq((seq) => seq + 1);
    setPhase('answer_retry');
  }, []);
  const handleAnswerUnavailable = useCallback((): void => setPhase('unavailable'), []);
  const {
    offerAnswer,
    answerNotice,
    answering,
    answerFunding,
    commitAnswer,
    handleAnswer,
    handleFundingBack,
    handleFundingBook,
  } = useCallNowAnswer({
    meetingId,
    onOpened: handleAnswerOpened,
    onFunding: handleAnswerFunding,
    onRequired: handleAnswerRequired,
    onAwaitConnect: handleAwaitConnect,
    onConnecting: handleAnswerConnecting,
    onUnavailable: handleAnswerUnavailable,
  });

  const attempt = useCallback((): void => {
    // ⚠ DELIBERATELY NOT AWAITED and NOT `void`-PREFIXED: this repo does not enable type-aware
    // linting so `no-floating-promises` never fires, and SonarCloud S3735 flags the operator —
    // the position `lobby-client.tsx` and `use-admission-poll.ts` already state by name.
    joinAsMemberAction({ meetingId })
      .then((result) => {
        if (result.success) {
          setResponse(result.grant);
          setPhase('joined');
          return;
        }
        const { reason } = result;
        if (reason === 'answer_required') {
          // BAL-651 — an expert-started ring awaits this client's commit. Nothing is committed
          // here: the Answer button on this page is the explicit act that places the answer.
          offerAnswer(result.ringId);
          return;
        }
        if (reason === 'account_refused') {
          // BAL-568 — the session-sync route re-reads the live row, destroys the cookie and
          // lands on /login?error=… with BAL-197's copy. ⚠ Never `logoutAction()` (it loses the
          // message).
          globalThis.location.assign('/api/auth/session-sync?returnTo=/login');
          return;
        }
        if (reason === 'not_open_yet') {
          // D16 — NON-terminal: the call exists and this person may join, just not yet. The card names the time
          // (`opensAt`, in the viewer's zone) and the effect below re-tries once it has passed.
          setOpensAt(result.opensAt ?? null);
          setNotOpenYetSeq((seq) => seq + 1);
          setPhase('not_open_yet');
          return;
        }
        if (!isRetryableMemberJoinFailure(reason)) {
          // ⚠ THE TYPED REASON, NOT A COARSE COLLAPSE (BAL-581) — `memberJoinFailureReasonFor`'s
          // allowlist decides what may be distinguished; `not_open` renders a distinct member
          // notice, and every other non-retryable reason collapses to `unavailable`.
          setPhase(reason === 'not_open' ? 'not_open' : 'unavailable');
          return;
        }
        failureCountRef.current += 1;
        setPhase(reason === 'not_provisioned' ? 'setting_up' : 'retrying');
        const delay = memberJoinRetryDelayMs(
          failureCountRef.current,
          Date.now() - startedAtRef.current
        );
        if (delay === null) {
          // ⚠ THE CARD STAYS AND ITS "Try again" BUTTON STAYS LIVE — giving up on the SCHEDULE is
          // not giving up on the person.
          setIsExhausted(true);
          return;
        }
        timerRef.current = setTimeout(() => attemptRef.current(), delay);
      })
      .catch(() => {
        // ⚠ THE TRANSPORT ARM. The Server Action itself threw, so no server answered and we
        // genuinely cannot say the meeting is unavailable. The retry card is the honest one.
        setPhase('retrying');
        setIsExhausted(true);
      });
  }, [meetingId, offerAnswer]);

  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);

  useEffect(() => {
    startedAtRef.current = Date.now();
    // ⚠⚠ BOTH STARTED TOGETHER. See the module docblock.
    preloadMeetingFrame();
    attempt();
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, [attempt]);

  const handleRetry = useCallback((): void => {
    /*
      ⚠⚠ CANCEL THE PENDING AUTOMATIC ATTEMPT FIRST. The retry card renders as soon as
      `setPhase('retrying')` runs — i.e. DURING the back-off window — so "Try again" was starting
      a second attempt chain while the scheduled one was still armed. That meant duplicate
      `joinAsMemberAction` calls (duplicate Daily token mints, each valid until scheduled end +
      24h and non-revocable), `timerRef.current` overwritten so the orphaned timer could never be
      cleared on unmount, and `failureCountRef` reset underneath a live chain.
    */
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    failureCountRef.current = 0;
    notOpenYetRetriesRef.current = 0;
    setIsExhausted(false);
    startedAtRef.current = Date.now();
    setPhase('connecting');
    attempt();
  }, [attempt]);

  /*
    BAL-651 — A COLLEAGUE WAITS FOR SOMEONE ELSE'S CALL. One timer per wait answer re-runs the join,
    which asks the server again who this viewer is to the ring: the real callee sees Answer on the
    next try, a colleague gets in the moment the ring connects, and a ring that ended falls into the
    ordinary unavailable handling. A failed who-is-this read (`answer_retry`) is retried the same
    way, so a real callee recovers to Answer. Nothing is committed here.
  */
  useEffect(() => {
    if (!RE_ATTEMPT_PHASES.has(phase)) return;
    const timer = setTimeout(() => attemptRef.current(), AWAIT_CONNECT_RETRY_MS);
    return () => clearTimeout(timer);
  }, [phase, awaitSeq]);

  /*
    D16 — WHEN THE WINDOW OPENS WHILE THE CARD IS UP, JOIN FOR THE PERSON. A bounded, single timer: it fires a beat
    after `opensAt` (at most an hour out) and re-runs the join exactly as "Try again" does. Nothing polls.
  */
  useEffect(() => {
    if (phase !== 'not_open_yet' || opensAt === null) return;
    if (notOpenYetRetriesRef.current >= NOT_OPEN_YET_AUTO_RETRY_MAX_ATTEMPTS) return;
    const waitMs = Date.parse(opensAt) - Date.now() + NOT_OPEN_YET_AUTO_RETRY_SLACK_MS;
    if (!Number.isFinite(waitMs) || waitMs > NOT_OPEN_YET_AUTO_RETRY_MAX_MS) return;
    const timer = setTimeout(
      () => {
        const spent = notOpenYetRetriesRef.current + 1;
        handleRetry();
        // `handleRetry` is "Try again" and resets the count; an AUTOMATIC re-try must keep spending it.
        notOpenYetRetriesRef.current = spent;
      },
      Math.max(waitMs, NOT_OPEN_YET_AUTO_RETRY_MIN_MS)
    );
    return () => clearTimeout(timer);
  }, [phase, opensAt, notOpenYetSeq, handleRetry]);

  /*
    ⚠⚠ THE ENVELOPE IS **PARSED**, NOT READ. `join-api-client.ts` returns `parsed as T` — an
    unchecked cast of an external JSON body — and everything beside the grant's five fields is
    consumed here, outside `validateGrant`'s seam. `back-to-context.ts`'s table is TOTAL at
    compile time and was an unguarded lookup at runtime, so an unexpected `context.type` was
    `undefined(...)`: a TypeError on the join path, on the surface where failing is most
    expensive. Each field degrades to `null` on its own, and `null` is a live path everywhere.
  */
  const envelope = useMemo(() => parseMemberJoinEnvelope(response), [response]);
  const context = envelope.context;

  /**
   * BAL-466 — ⚠⚠ **THE POST-JOIN RE-RESOLVE.** `page.tsx` resolves `hasBalance` in the RSC, and
   * the credit session is opened by the API's admission seam (`joinMeetingAsMember`) — which
   * runs AFTER this page rendered. So for the member whose join CREATES the session, the RSC's
   * verdict is a stale `false`, and without this the panel would never register for the very
   * person paying for the call.
   *
   * ⚠⚠ IT ASKS THE SAME QUESTION, THROUGH THE SAME FUNCTION. This calls
   * `getMeetingDrawdownStateAction` — whose body is one call to `resolveInCallDrawdown`, the
   * ONE composed gate `page.tsx` also calls. There is no second gate, no second predicate and
   * nothing new to keep in sync; `state !== null` is byte-for-byte the boolean the RSC computed,
   * re-asked at a moment when the answer can differ.
   *
   * ⚠ ONCE PER SUCCESSFUL ANSWER, AND ONLY WHEN THE RSC SAID `false`. `hasBalance === true`
   * already registers the slot and its own poll takes over; probing again would be a wasted
   * round trip. The effect is keyed on the grant, so it cannot fire before admission.
   *
   * ── ⚠⚠ F4 (review fix round) — ONE BOUNDED RETRY ON A TRANSPORT FAILURE ──────────────────
   *
   * This fires at the single busiest, most contention-prone moment on the connection — right
   * after a Daily room join, in parallel with the vendor chunk fetch (see the module docblock).
   * The prior shape caught and swallowed a failed fetch with no retry, and the effect's own dep
   * array never changes again on its own after a successful join — so a single transient blip
   * (mobile network, VPN hiccup, tab still settling) permanently hid the only money-visibility
   * surface for the rest of a call the viewer is actively being billed for; `useDrawdownPoll`
   * only starts once this slot registers, so there is no other backstop.
   *
   * ⚠ BOUNDED, NOT A POLL: at most ONE retry, after `pollIntervalFor(0)` — the SAME shipped
   * cadence `attempt()` above uses for the join retry, not a second one invented here. A
   * `result.success && state === null` answer is a real verdict (denied / no session), not a
   * transport blip, and is NOT retried — only the `.catch()` arm (the fetch itself failing) is.
   *
   * ── ⚠⚠ F15 (review fix round) — PRE-FILTERED, NOT A SECOND PREDICATE ─────────────────────
   *
   * `envelope.context?.type === 'case' && envelope.viewerRole === 'client'` short-circuits the
   * probe for every shape where `resolveInCallDrawdown` structurally answers `null` anyway
   * (expert-side joins, intro calls, `project_discovery`, `request_interaction`, `admin`
   * meetings) — each wasted probe was a full Server Action round trip through the composed
   * participation gate for an answer already known. The composed gate inside
   * `getMeetingDrawdownStateAction` stays the ONLY authority; this filter cannot make anything
   * MORE permissive, because every case it skips already answers `null` there too.
   */
  useEffect(() => {
    if (response === null || hasBalance || balanceAppeared) return;
    if (context?.type !== 'case' || envelope.viewerRole !== 'client') return;
    let cancelled = false;
    let attempts = 0;
    const MAX_PROBE_ATTEMPTS = 2; // the first attempt + ONE bounded retry — never a poll.

    const runProbe = (): void => {
      attempts += 1;
      getMeetingDrawdownStateAction({ meetingId })
        .then((result) => {
          if (cancelled) return;
          if (result.success && result.state !== null) setBalanceAppeared(true);
          // else: a real verdict (denied / not yet opened) — not retried, see docblock.
        })
        .catch(() => {
          if (cancelled) return;
          if (attempts < MAX_PROBE_ATTEMPTS) {
            probeRetryTimerRef.current = setTimeout(runProbe, pollIntervalFor(0));
          }
          /* bounded retry exhausted — absent slot is the shipped degradation from here */
        });
    };

    runProbe();
    return () => {
      cancelled = true;
      if (probeRetryTimerRef.current !== null) {
        clearTimeout(probeRetryTimerRef.current);
        probeRetryTimerRef.current = null;
      }
    };
  }, [response, hasBalance, balanceAppeared, meetingId, context, envelope.viewerRole]);

  /**
   * BAL-567 — the subject is now a full {@link MeetingHrefSubject}, because `resolveBackTo`
   * delegates to the one shared `hrefForMeeting` table.
   *
   * ⚠ `owningRowFound: true` IS AN ASSERTION THIS CALL SITE IS ENTITLED TO MAKE, not a default.
   * `apps/api` emits a `context` envelope ONLY after `authorizeMeetingParticipation` has granted
   * this member the call AND `resolveMeetingContextLabel` has resolved the owning row — so by
   * the time `context !== null` here, the row is verified. The flag exists for the REPOSITORY
   * paths (`upcoming-meetings.ts`), which can hold an unverified `meeting_contexts.context_id`;
   * this path cannot.
   *
   * ⚠ `projectRequestId` COMES FROM THE SERVER AND IS NEVER SUBSTITUTED WITH `context.id`.
   * Filling it from `id` is exactly the wrong-id bug BAL-567 removed: on `request_interaction`
   * that id is a `request_expert_relationships.id`, not a request.
   */
  const subject = useMemo(
    () =>
      context === null
        ? null
        : {
            owningRowFound: true,
            contextType: context.type,
            contextId: context.id,
            projectRequestId: context.projectRequestId,
          },
    [context]
  );
  // ⚠ STABLE IDENTITIES, so `MeetingRouteContextProvider`'s memo is not defeated on every render.
  const backTo = useMemo(
    () => (subject === null ? DASHBOARD_BACK_TO : resolveBackTo(subject)),
    [subject]
  );
  const contextNoun = useMemo(() => resolveContextNoun(subject), [subject]);

  /**
   * ⚠⚠ RULING R10 — WHO THE WAITING STAGE IS WAITING FOR, ASSEMBLED HERE AND NOWHERE ELSE.
   *
   * `viewerRole` is the SERVER's resolved side (`authorizeMeetingParticipation`), so the stage
   * branches on a fact about the room rather than on a lens. All three pieces or none: a subject
   * with a real name and a placeholder time is exactly how `"the scheduled time"` shipped as a
   * literal string. The label is formatted in the VIEWER's timezone, in the browser.
   */
  const waiting = useMemo(
    () =>
      resolveWaitingSubject({
        viewerRole: envelope.viewerRole,
        counterpartyFirstName: envelope.counterpartyFirstName,
        scheduledStartLabel: formatScheduledStartLabel(envelope.scheduledStart),
      }),
    [envelope]
  );

  /**
   * ⚠ WHERE A MEMBER GOES WHEN THE CALL ENDS: BAL-389's end-of-call screen at
   * `/meetings/{id}/end`, which landed in `02cd447` while this branch was open. That ticket's
   * `page.tsx` names THIS handler as its only producer — *"BAL-435 owns the in-meeting route and
   * the Leave handler, and supplies the producer with a one-line
   * `router.replace('/meetings/{id}/end')`"* — and forbids any other entry point.
   *
   * ⚠ `replace`, NOT `push`. The call is over and the room is gone; leaving it in history means
   * Back returns a person to a dead frame that can only re-render its failure state.
   *
   * ⚠ NO QUERY PARAM, AND THE `reason` IS DELIBERATELY NOT FORWARDED. The end-of-call page
   * declares no `searchParams` prop and states it "reads no query string", so `?ended=host`
   * would be a value nothing consumes — it resolves what to say from server state instead.
   *
   * ⚠ HENCE THE HANDLER TAKES NO PARAMETER AT ALL. Every exit lands on the same URL, so naming
   * a `reason` it does not read would be a claim this function does not keep. It still satisfies
   * the `(reason: MeetingExitReason) => void` prop — a function may ignore trailing arguments —
   * and the reason is not lost: the frame records it on the leave analytics event before calling
   * this. If the end-of-call screen ever needs to distinguish an ejection from a walk-out, that
   * is a server-state question there, not a query param here.
   */
  const handleExit = useCallback((): void => {
    router.replace(`/meetings/${meetingId}/end`);
  }, [meetingId, router]);

  /**
   * BAL-436 — ⚠⚠ **THE SIDE-PANEL REGISTRATION, AND THE ONLY PLACE IT IS BUILT.**
   *
   * ⚠ IT CLOSES OVER `meetingId`, WHICH IS WHY THAT ID IS NOT ON `MeetingPanelRegistration`.
   * No panel component ever handles a meeting id it could send to the wrong action — the
   * closure IS the containment.
   *
   * ⚠ MEMOISED ON `meetingId` ALONE. Every Server Action reference is a module-level import
   * and therefore already stable, so this object's identity changes only when the meeting
   * does — which is what keeps `MeetingRouteContextProvider`'s own `useMemo` from being
   * defeated on every render.
   *
   * ⚠⚠ BAL-445 — THIS IS THE **MEMBER** REGISTRATION. Both guest mounts now DO mount
   * `MeetingRouteContextProvider` (`join-control.tsx` and `lobby-client.tsx`), but with a
   * `MeetingGuestPanelRegistration` — a NARROWER TYPE, not this one with flags off. That guest
   * registration is built independently in each guest mount, closing over its own token and
   * `resolveMeetingGuestSubject`-gated Server Actions; it shares no code with this memo beyond
   * the `MeetingPanelRegistration` union both arms belong to.
   */
  const panels = useMemo<MeetingMemberPanelRegistration>(
    () => ({
      audience: 'member',
      joinLinkUrl,
      loadGuests: () => getMeetingGuestsAction({ meetingId }),
      inviteGuests: (emails) => inviteMeetingGuestsAction({ meetingId, emails }),
      decideAdmission: (guestId, decision) =>
        decideGuestAdmissionAction({ meetingId, guestId, decision }),
      resendLink: (guestId) => resendGuestLinkAction({ meetingId, guestId }),
      removeGuest: (guestId) => removeGuestAction({ meetingId, guestId }),
      vouchGuest: (guestId, email) => vouchGuestAction({ meetingId, guestId, email }),
      files: {
        list: () => listMeetingFilesAction({ meetingId }),
        requestUpload: (input) => requestMeetingFileUploadAction({ meetingId, ...input }),
        // ⚠ `source: 'files_tab'` IS FIXED HERE. The Files panel is one of the two in-call
        // entry points and it always knows which it is; letting a component choose would put a
        // funnel dimension in the hands of a caller that has no reason to vary it.
        confirmUpload: (input) =>
          confirmMeetingFileUploadAction({ meetingId, ...input, source: 'files_tab' }),
        download: (fileId) => getMeetingFileDownloadAction({ meetingId, fileId }),
      },
      /**
       * BAL-437 — ⚠⚠ `null` ⇒ NO CHAT SLOT. `hasChat` is the RSC's verdict, so the control is
       * absent from first paint rather than after a round trip.
       *
       * ⚠⚠ `confirmUpload` BINDS `source: 'chat'` — THE MIRROR OF `'files_tab'` ABOVE, and the
       * only difference between the two entry points. Both reach the SAME action and therefore
       * the same single `publishMeetingEvent`, which is what makes "one shared fan-out"
       * structural. Letting a component choose the source would put a funnel dimension in the
       * hands of a caller with no reason to vary it.
       */
      chat: hasChat
        ? {
            fetchThread: (before) => fetchMeetingThreadAction({ meetingId, before }),
            postMessage: (body) => postMeetingMessageAction({ meetingId, body }),
            requestUpload: (input) => requestMeetingFileUploadAction({ meetingId, ...input }),
            confirmUpload: (input) =>
              confirmMeetingFileUploadAction({ meetingId, ...input, source: 'chat' }),
          }
        : null,
      /**
       * BAL-437 — ⚠⚠ `null` ⇒ NO REACTIONS CONTROL AND NO ABLY CLIENT AT ALL.
       *
       * ⚠ THE MEETING CHANNEL IS ALWAYS PRESENT WHEN REALTIME IS: reactions are meeting-grain
       * and need no conversation anchor. The conversation channel is `null` in exactly the cases
       * `hasChat` is false.
       *
       * ⚠⚠ **THE "reactions, no chat" SHAPE IS `project_discovery` — NOT `admin`.** An earlier
       * version of this line named `admin`, which is wrong in a way worth pinning:
       * `selectPrimaryMeetingContext` DROPS admin rows, so an admin-only meeting resolves to a
       * primary context of `none` and the participation gate DENIES it outright. Such a call
       * therefore gets no chat, **no reactions and no token at all** — its artefacts resolve on
       * the platform axis (ADR-1035). Same for an `ambiguous` context. `project_discovery` is
       * the shape that really does grant the meeting channel while naming no thread.
       *
       * ⚠ THE TYPING CHANNEL TRAVELS WITH THE CONVERSATION CHANNEL — both from the RSC's one
       * resolution, both `null` together — and never falls back to the meeting channel: typing
       * is conversation-grain, exactly as chat is.
       */
      realtime: isRealtimeEnabled
        ? {
            fetchToken: () => createMeetingRealtimeTokenAction({ meetingId }),
            sendReaction: (input) => sendMeetingReactionAction({ meetingId, ...input }),
            sendTyping: (signal) => sendMeetingTypingAction({ meetingId, signal }),
            meetingChannel: meetingChannelName(meetingId),
            conversationChannel: chatChannelName,
            typingChannel: typingChannelName,
          }
        : null,
      /**
       * BAL-403 / BAL-466 — ⚠⚠ `null` ⇒ NO BALANCE SLOT. `hasBalance` is the RSC's verdict, and
       * `balanceAppeared` is the post-join re-resolve above: the credit session for a `case`
       * meeting is opened by the API's admission seam, which runs AFTER this page rendered, so
       * the RSC's `false` is stale for the very member whose join creates the session.
       *
       * ⚠⚠ `loadDrawdownState` CLOSES OVER `meetingId` ONLY — no credit-session id crosses this
       * registration. The id is returned BY the action's own success answer, not supplied TO it;
       * see `meeting-panels.ts`'s `GetMeetingDrawdownResult` docblock for why that keeps the
       * "registration stays id-free" rule intact.
       */
      balance:
        hasBalance || balanceAppeared
          ? { loadDrawdownState: () => getMeetingDrawdownStateAction({ meetingId }) }
          : null,
    }),
    [
      meetingId,
      joinLinkUrl,
      hasChat,
      isRealtimeEnabled,
      chatChannelName,
      typingChannelName,
      hasBalance,
      balanceAppeared,
    ]
  );

  /**
   * BAL-134 (§7.2) — ⚠⚠ **THE ONE POLLED READ, AND THE ONLY PRODUCER OF THE SERVER MIRROR.**
   *
   * ⚠ IT WRITES NOTHING. Daily's `participant-joined` / `participant-left` events stay UI-only
   * inside the frame; presence is observed server-to-server (D1), because a browser-reported
   * join is a money input supplied by a party to the transaction. This hook creating no
   * client→server presence path is what preserves `join-link-never-writes.test.ts`'s posture.
   *
   * ⚠ `enabled` WAITS FOR THE GRANT. Before the member join resolves there is nothing to mirror
   * and the read would 404 on a meeting the viewer has not been admitted to.
   */
  const loadState = useCallback(() => getMeetingStateAction({ meetingId }), [meetingId]);
  const { snapshot, stopReason, retry } = useMeetingStatePoll({
    load: loadState,
    enabled: response !== null,
  });

  /**
   * ⚠ `'pre-start'` UNTIL THE FIRST POLL LANDS — exactly what BAL-435 hard-coded, so the window
   * before the mirror arrives is the shipped behaviour rather than a flash of a later phase.
   */
  const waitingPhase = snapshot?.phase ?? 'pre-start';
  /** ⚠ MEMOISED: `resolveTopBarClock` returns a fresh object, and this joins the provider's memo. */
  const clock = useMemo(() => resolveTopBarClock({ snapshot }), [snapshot]);

  /**
   * BAL-134 — ⚠⚠ **THE FACTS THE WAITING COPY MAY NOT ASSERT WITHOUT**, lifted off the mirror.
   *
   * Each one exists because a sentence was found claiming something the browser could not know:
   * the no-show floor (a hard-coded "15-minute" literal that drifts from an overridden server),
   * the settled outcome (a terminal status is NOT evidence of a no-show settlement), and whether
   * an expert has actually been OBSERVED present (the copy claimed counted time inside the
   * webhook-observation window, where the server measures zero).
   *
   * ⚠ ALL THREE DEGRADE TO "UNKNOWN" WITH NO MIRROR, and every string is written so that the
   * unknown answer claims LESS. ⚠ `expertPresenceOpen === null` — an api that has not yet
   * deployed the field — keeps the shipped behaviour by falling back to "ever joined".
   */
  const waitingFacts = useMemo<WaitingFacts>(() => {
    if (snapshot === null) return UNKNOWN_WAITING_FACTS;
    return {
      noShowFloorMinutes: snapshot.noShowFloorMinutes,
      noShowHeld: snapshot.noShowHeld,
      outcome: snapshot.outcome,
      expertPresenceObserved:
        snapshot.expertPresenceOpen ?? snapshot.clocks.expertFirstJoinedAt !== null,
      // BAL-474 (R6-C3) — the server sends it only to the delivering expert, only in the voided-no-show state.
      caseClosure: snapshot.caseClosure,
    };
  }, [snapshot]);

  /**
   * BAL-134 — ⚠⚠ **THE ERROR STATE OF THE FOUR, AND THE ONE THAT WAS MISSING.**
   *
   * `isStopped` was computed by the hook and DISCARDED here, so after eight failures or a
   * refusal the poll stopped permanently and nothing told anybody: the phase froze mid-wait and
   * an expert would never reach *"you're free to leave"*. This is the quiet degradation notice —
   * same posture as the `JoinRetryNotice` above, and deliberately NOT a toast, because the
   * condition persists and a toast does not.
   *
   * ⚠ `'terminal'` IS EXCLUDED. A poll that stopped because the meeting ENDED has nothing to
   * reconnect to; the mirror is complete and the route is already navigating away.
   */
  const hasStalled = stopReason === 'unreachable';

  /**
   * BAL-134 / ADR-1049 — ⚠⚠ **THE END ACTION, WIRED ONLY ON THE MEMBER ROUTE.**
   *
   * Both guest surfaces leave `endMeeting` at its default `null` (N5, fix-round-2 — corrected:
   * NOT "mount no provider" — both DO mount `MeetingRouteContextProvider`; neither passes
   * `endMeeting` explicitly) — the second, independent half of the `canEndMeeting` gate. ⚠ The
   * UI gate is not the gate: `apps/api` re-resolves both authority axes behind the tenancy gate
   * on every call and collapses every denial to `404`.
   */
  const endMeeting = useCallback((): Promise<EndMeetingResult> => {
    return endMeetingAction({ meetingId });
  }, [meetingId]);

  /*
    BAL-651 — A RING THAT RAN OUT OR WAS DECLINED ENDS THE ROOM FOR THE CALLER, AHEAD OF EVERY JOIN
    STATE. The meeting is closed to join once the ring ends, so a join still in flight would
    otherwise land on "not available"; the end card says what actually happened.
  */
  if (callNowCaller !== null && endedOutcome !== null) {
    return (
      <div className="relative h-full w-full">
        <CallNowEndedCard
          outcome={endedOutcome}
          calleeLabel={callNowCaller.calleeLabel}
          copyArm={callNowCaller.copyArm}
          bookInPage={callNowCaller.bookInPage}
          engagementId={callNowCaller.engagementId}
          ringId={callNowCaller.ringId}
          attemptId={callNowCaller.attemptId}
          headingRef={headingRef}
        />
      </div>
    );
  }

  if (phase === 'answer_required' || phase === 'answer_funding') {
    return (
      <AnswerStep
        phase={phase}
        notice={answerNotice}
        funding={answerFunding}
        answering={answering}
        onAnswer={handleAnswer}
        onFunded={commitAnswer}
        onBack={handleFundingBack}
        onBookInstead={handleFundingBook}
        headingRef={headingRef}
      />
    );
  }

  const WaitStep = WAIT_STEPS[phase];
  if (WaitStep !== undefined) {
    return <WaitStep headingRef={headingRef} />;
  }

  if (phase === 'unavailable') {
    return (
      <CallNoticeWell>
        <MemberJoinNotice reason="unavailable" headingRef={headingRef} />
        <DashboardLink />
      </CallNoticeWell>
    );
  }

  if (phase === 'not_open_yet') {
    return (
      <CallNoticeWell>
        <JoinNotOpenYetNotice opensAt={opensAt} headingRef={headingRef} onRetry={handleRetry} />
        <DashboardLink />
      </CallNoticeWell>
    );
  }

  if (phase === 'not_open') {
    return (
      <CallNoticeWell>
        <MemberJoinNotice reason="not_open" headingRef={headingRef} />
        <DashboardLink />
      </CallNoticeWell>
    );
  }

  if (phase === 'setting_up') {
    return (
      <CallNoticeWell>
        <MemberJoinNotice reason="not_provisioned" headingRef={headingRef} onRetry={handleRetry} />
        {isExhausted ? (
          <p className="text-muted-foreground mt-4 max-w-md text-center text-[12.5px] leading-relaxed">
            {MEMBER_JOIN_EXHAUSTED_LINE}
          </p>
        ) : null}
        <DashboardLink />
      </CallNoticeWell>
    );
  }

  if (phase === 'retrying') {
    return (
      <CallNoticeWell>
        <JoinRetryNotice headingRef={headingRef} onRetry={handleRetry} />
        {isExhausted ? (
          <p className="text-muted-foreground mt-4 max-w-md text-center text-[12.5px] leading-relaxed">
            {MEMBER_JOIN_EXHAUSTED_LINE}
          </p>
        ) : null}
        <DashboardLink />
      </CallNoticeWell>
    );
  }

  if (phase === 'connecting' || response === null) {
    return (
      <CallNoticeWell>
        <MeetingConnectingCard headingRef={headingRef} />
      </CallNoticeWell>
    );
  }

  return (
    <MeetingRouteContextProvider
      meetingId={meetingId}
      viewerName={viewerName}
      title={context?.title ?? null}
      backTo={backTo}
      contextNoun={contextNoun}
      waiting={waiting}
      onExit={handleExit}
      panels={panels}
      waitingPhase={waitingPhase}
      calling={calling}
      waitingFacts={waitingFacts}
      clock={clock}
      endMeeting={endMeeting}
    >
      <div className="relative h-full w-full">
        {hasStalled ? <MeetingStateStalledNotice onRetry={retry} /> : null}
        <MeetingCallSurface
          roomUrl={response.roomUrl}
          token={response.token}
          isOwner={response.isOwner}
          /*
            ⚠⚠ THE SERVER'S END-AUTHORITY VERDICT, PASSED THROUGH — NEVER RE-DERIVED, AND NEVER
            `isOwner`. `isOwner` is `hasEngagementCapability(HOST_MEETINGS)` and is the only
            input to the Daily owner token; `canEndMeeting` is that OR the client principal's
            `CONSUME_CREDITS` membership, composed in `apps/api`'s `authorize-end-meeting.ts`.
          */
          canEndMeeting={response.canEndMeeting}
          expiresAt={response.expiresAt}
          participantId={response.participantId}
          headingRef={headingRef}
        />
      </div>
    </MeetingRouteContextProvider>
  );
}

/**
 * BAL-134 — ⚠⚠ **THE POLL GAVE UP. SAY SO, QUIETLY, AND KEEP THE AFFORDANCE LIVE.**
 *
 * ⚠ IT DOES NOT CLAIM THE CALL IS OVER, AND THAT DISTINCTION IS THE WHOLE POINT: the Daily
 * connection is untouched — audio, video and the room are fine — and only the *status* line has
 * stopped advancing. "Disconnected" would be false and alarming mid-call.
 *
 * ⚠ AN `<output>`, NOT `role="status"` — SonarCloud S6819. It carries the same implicit live
 * region, so the degradation is announced once, when it happens.
 *
 * ⚠ `pointer-events-none` ON THE WRAPPER, RE-ENABLED ON THE CARD: it floats over a live video
 * stage and must not swallow a click aimed at a tile, but its own button has to remain pressable.
 */
function MeetingStateStalledNotice({
  onRetry,
}: Readonly<{ onRetry: () => void }>): React.JSX.Element {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4">
      <output
        aria-live="polite"
        className="bg-card/95 border-border text-muted-foreground pointer-events-auto flex items-center gap-3 rounded-lg border px-3 py-2 text-[12.5px] shadow-lg backdrop-blur"
      >
        {MEETING_STATE_STALLED_COPY}
        <button
          type="button"
          onClick={onRetry}
          className="text-foreground hover:bg-muted focus-visible:ring-ring min-h-9 rounded-md px-2 font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
        >
          {MEETING_STATE_RETRY_LABEL}
        </button>
      </output>
    </div>
  );
}

/** ⚠ The dashboard fallback — the context is not known yet on any of the pre-call states. */
function DashboardLink(): React.JSX.Element {
  return (
    <Link
      href={DASHBOARD_BACK_TO.href}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring mt-5 inline-flex min-h-11 items-center rounded-lg px-2 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
    >
      {DASHBOARD_BACK_TO.label}
    </Link>
  );
}
