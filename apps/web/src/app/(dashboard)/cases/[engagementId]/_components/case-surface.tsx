'use client';

import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Reveal } from '@/components/balo/engagement/reveal';
import { EngagementRatingCard } from '@/components/balo/reviews/engagement-rating-card';
import { track, RECAP_EVENTS, CALL_NOW_EVENTS } from '@/lib/analytics';
import { MISSED_CALL_COPY } from '@/lib/call-now/missed-call-copy';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { useRefreshOnMeetingsChanged } from '@/hooks/use-refresh-on-meetings-changed';
import type { CaseConsultationRowView, CaseSurfaceView } from '@/lib/cases/case-view-types';
import { RescheduleDialog } from '@/components/booking/reschedule-dialog';
import { ProposeTimesDialog } from '@/components/booking/propose-times-dialog';
import { CancelConsultationDialog } from '@/components/booking/cancel-consultation-dialog';
import { InviteColleagueDialog } from '@/components/booking/invite-colleague-dialog';
import { resolveCaseAction } from '../_actions/resolve-case';
import { dismissResolutionRequestAction } from '../_actions/dismiss-resolution-request';
import { CaseHeader } from './case-header';
import { CaseNudge } from './case-nudge';
import { CaseBookableStrip } from './case-bookable-strip';
import { RescheduleProposalCard } from './reschedule-proposal-card';
import { CaseConversationPanel } from './case-conversation-panel';
import { ConsultationList } from './consultation-list';
import type {
  ConsultationRowActionVerb,
  ConsultationRowTriggerSlot,
} from './consultation-row-menu';
import { CasePartyCard } from './case-party-card';
import type { FollowUpRequest } from './case-slot-quick-pick';
import { ConvertToProject } from './convert-to-project';
import { CaseActionItems } from './case-action-items';
import { CaseFilesCard } from './case-files-card';
import { CasePeopleCard } from './case-people-card';
import { MarkResolvedButton, RequestResolutionButton } from './case-actions';
import type { ProductTaxonomy } from '@/lib/search/taxonomy';
import type { CaseCallNowView } from '@/lib/call-now/call-now-types';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';
import { canBookInPage } from '@/lib/call-now/book-in-page';
import { useCallNowSurface } from '@/lib/call-now/use-call-now-surface';
import { CallNowDialog } from './call-now-dialog';
import { trackCallNowClicked } from './call-now-entry';
import { useCallNowView } from './use-call-now-view';

/**
 * BAL-421 — the DESKTOP case surface.
 *
 * ⚠⚠ DESKTOP ONLY, AND THE MOBILE FOLLOW-UP MUST BE **PURE COMPOSITION** OVER THE SAME
 * `CaseSurfaceView`. `case-surface-mobile.jsx` is deliberately NOT implemented here, and a
 * desktop reflow is explicitly not accepted as a substitute (owner decision D1). Every
 * mobile-specific decision in that reference — the Details sheet with segmented tabs, the
 * always-visible expert strip, inline conversation expansion — is a re-arrangement of the
 * SAME view model. That is only true for as long as NO desktop-only field is introduced into
 * `CaseSurfaceView`, so: do not add one. Shape data in the loader, never in a component.
 *
 * ⚠ TWO COLUMNS BY WRAP, NOT BY BREAKPOINT (the design reference's `flex-wrap` + `flex-basis`).
 * The rail drops under the main column when the viewport cannot hold both, with no media query
 * to keep in sync.
 *
 * ⚠ THE LENS IS A DISCRIMINANT ALL THE WAY DOWN. The earnings block is not conditionally
 * hidden on the client arm — a client-lens view has no `earnings` FIELD to pass, so the
 * fee-concealment invariant is structural rather than a render-time `&&`.
 *
 * ⚠ `viewerEmailDomain` (UX-2, BAL-400 round 2) is SESSION-derived, passed in from `page.tsx`
 * (`getCurrentUser().email`) — never sourced from `view`, since `CasePartyView` structurally
 * excludes email. Optional/defaulted to `null` so the many existing render call-sites that
 * predate this prop keep compiling unchanged.
 */

/**
 * Exactly one of the four verbs, carrying everything the matching dialog needs — never
 * re-read from `view`, so a dialog opened from row #3 can't end up showing row #1's data.
 */
export type ConsultationActionSelection =
  | {
      verb: 'cancel';
      source: 'nudge' | 'row';
      meetingId: string;
      scheduledStartIso: string;
      scheduledMinutes: number;
      ordinal: number | null;
      /** Sourced per-selection from the SAME row, never `view.nudge`. */
      canReschedule: boolean;
      canProposeReschedule: boolean;
      isPendingReschedule: boolean;
    }
  | {
      verb: 'reschedule';
      source: 'nudge' | 'row';
      meetingId: string;
      scheduledStartIso: string;
      scheduledMinutes: number;
      ordinal: number | null;
    }
  | {
      verb: 'propose';
      source: 'nudge' | 'row';
      meetingId: string;
      scheduledStartIso: string;
      scheduledMinutes: number;
      ordinal: number | null;
    }
  | {
      verb: 'invite';
      source: 'row';
      /** WHICH control opened it, so focus returns to that one and not the other. */
      triggerSlot: ConsultationRowTriggerSlot;
      meetingId: string;
      scheduledStartIso: string;
      scheduledMinutes: number;
      ordinal: number | null;
      /** The row's live seat count, for the composer's "{n} of 10". ⚠ Never re-read from `view`. */
      guestCount: number;
    };

/** A fresh `[]` in JSX would re-render the composer every paint. */
const EMPTY_SCOPE_DOMAINS: readonly string[] = [];

/**
 * BAL-573 — routes focus back to whichever row control opened the dialog for `selection`.
 * `source: 'row'` is required (a `'nudge'`-opened dialog has no row trigger to return to); the
 * slot is the row's kebab for every verb except `invite`, which remembers which of its two
 * triggers — the kebab or the guest-count control — opened it.
 */
function focusRowTrigger(
  selection: ConsultationActionSelection | null,
  focusTrigger: (meetingId: string, slot?: ConsultationRowTriggerSlot) => void
): void {
  if (selection?.source !== 'row') return;
  focusTrigger(selection.meetingId, selection.verb === 'invite' ? selection.triggerSlot : 'menu');
}

/** Nudge kinds the viewer's own send clears locally. */
const OWN_SEND_CLEARS: ReadonlySet<string> = new Set(['reply_needed', 'missed_call']);

/** The `?book=1` follow-up's source: the bookable notice's link names itself in `src`. */
function bookFollowUpSource(params: URLSearchParams): FollowUpRequest['source'] {
  return params.get('src') === 'bookable_notice' ? 'bookable_notice' : 'call_now';
}

/**
 * The expert's `missed_call` nudge actions. Reply is the plain composer focus, tracked only while
 * that nudge shows; "Ask to book" puts an editable line in the composer (a counter, so the same
 * line can be asked for again after it is cleared); "Set up bookings" scrolls to the bookable
 * strip.
 */
function useMissedCallNudgeActions(
  nudgeKind: string | undefined,
  focusComposer: () => void
): {
  onReply: () => void;
  onAskToBook: () => void;
  onSetUpBookings: () => void;
  composerPrefill: { text: string; seq: number };
} {
  const [composerPrefill, setComposerPrefill] = useState<{ text: string; seq: number }>({
    text: '',
    seq: 0,
  });
  const onReply = useCallback(() => {
    if (nudgeKind === 'missed_call') {
      track(CALL_NOW_EVENTS.MISSED_CALL_NEXT_STEP_CLICKED, { surface: 'nudge', action: 'reply' });
    }
    focusComposer();
  }, [nudgeKind, focusComposer]);
  const onAskToBook = useCallback(() => {
    track(CALL_NOW_EVENTS.MISSED_CALL_NEXT_STEP_CLICKED, {
      surface: 'nudge',
      action: 'ask_to_book',
    });
    setComposerPrefill((previous) => ({ text: MISSED_CALL_COPY.askToBook, seq: previous.seq + 1 }));
  }, []);
  const onSetUpBookings = useCallback(() => {
    track(CALL_NOW_EVENTS.MISSED_CALL_NEXT_STEP_CLICKED, {
      surface: 'nudge',
      action: 'set_up_bookings',
    });
    const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document
      .getElementById('case-bookable-strip')
      ?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    document.getElementById('case-bookable-strip-title')?.focus({ preventScroll: true });
  }, []);
  return { onReply, onAskToBook, onSetUpBookings, composerPrefill };
}

export function CaseSurface({
  view,
  viewerEmailDomain = null,
  productsTaxonomy,
  callNowView = null,
  bookableSetup = null,
}: Readonly<{
  view: CaseSurfaceView;
  viewerEmailDomain?: string | null;
  /** The booking dialog's product picker, for a new case started from this one. */
  productsTaxonomy?: ProductTaxonomy;
  /**
   * BAL-651 — the Call now read for this viewer, a sibling of `view` so `CaseSurfaceView` stays
   * desktop-neutral. Streamed: the page renders without waiting for it, and the entry appears
   * when it lands. `null` when there is no read at all (an impersonated session); it resolves to
   * `null` when the entry must not render.
   */
  callNowView?: Promise<CaseCallNowView | null> | null;
  /**
   * BAL-706 — the delivering expert's live "become bookable" steps for this open case. `null` for
   * every other viewer, a closed case, or a failed read. A sibling of `view`, so
   * `CaseSurfaceView` stays desktop-neutral.
   */
  bookableSetup?: BookableStepsView | null;
}>): React.JSX.Element {
  const router = useRouter();
  const { settled: callNowSettled, callNow } = useCallNowView(callNowView);
  const [pending, startTransition] = useTransition();

  // Retained after close so the exiting dialog keeps its subject through the close animation;
  // `dialogOpen` alone drives visibility.
  const [selection, setSelection] = useState<ConsultationActionSelection | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  // An OPEN case books its follow-up in-page, by asking the party card's quick-pick to open its
  // `existing_work` dialog on the calendar with this case fixed — never a trip to the profile,
  // which would also refuse a paused expert (BAL-591).
  const [followUpRequest, setFollowUpRequest] = useState<FollowUpRequest>({
    seq: 0,
    source: 'book_again',
  });
  const requestFollowUp = useCallback((source: FollowUpRequest['source']) => {
    setFollowUpRequest((prev) => ({ seq: prev.seq + 1, source }));
  }, []);
  const handlePartyBookFollowUp = useCallback(
    () => requestFollowUp('book_again'),
    [requestFollowUp]
  );
  const handleNudgeBookFollowUp = useCallback(
    () => requestFollowUp('case_nudge'),
    [requestFollowUp]
  );
  // In-page booking reads the public availability route, so it follows the same rule as the
  // profile link: an expert who is no longer publicly listed is not bookable from here.
  // An expert nobody can book gets no in-page booking either: the button would be dead.
  const bookFollowUpInPage =
    view.expertBookable &&
    canBookInPage({
      lens: view.lens,
      isOpen: view.header.isOpen,
      hasPublicProfile: view.party.profileHref !== null,
    });

  // The expert's Reply asks the conversation composer to focus; a counter so each tap fires.
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);
  const handleReply = useCallback(() => {
    setComposerFocusRequest((previous) => previous + 1);
  }, []);
  const missedCall = useMissedCallNudgeActions(view.nudge?.kind, handleReply);

  // Sending does not refresh the page, so the expert's own reply clears `reply_needed` locally.
  // `awaiting_reply` is a server-side predicate the panel cannot evaluate (it cannot tell the
  // expert's side from a client colleague's), so while that nudge shows, a message from anyone but
  // the viewer refreshes the page and the nudge recomputes. Keyed by nudge kind so a later server
  // refresh with a different nudge shows.
  const [clearedNudgeKind, setClearedNudgeKind] = useState<string | null>(null);
  const handleThreadMessage = useCallback(
    (own: boolean) => {
      const kind = view.nudge?.kind;
      if (kind !== undefined && OWN_SEND_CLEARS.has(kind) && own) setClearedNudgeKind(kind);
      if (kind === 'awaiting_reply' && !own) router.refresh();
    },
    [view.nudge?.kind, router]
  );
  const nudge = view.nudge?.kind === clearedNudgeKind ? null : view.nudge;

  // BAL-651 — Call now's confirm. "Book a time" there closes the dialog and asks the quick-pick
  // for the same in-page follow-up the party card's CTA uses.
  const [callNowOpen, setCallNowOpen] = useState(false);
  // Minted by the entry tap and kept after the confirm closes, so the dialog stays mounted for its
  // close animation. A new tap replaces it.
  const [callNowAttemptId, setCallNowAttemptId] = useState<string | null>(null);
  const handleOpenCallNow = useCallback((attemptId: string) => {
    setCallNowAttemptId(attemptId);
    setCallNowOpen(true);
  }, []);
  const callNowSurface = useCallNowSurface();
  // The missed-call toast's "Call back" lands here with `?call=1`: open the confirm once, then drop
  // the param. Keyed on the param itself so a Call back from this very case fires again. Waits for
  // the streamed Call now read, so the param is not dropped before there is a confirm to open.
  const callParam = useSearchParams().get('call');
  useEffect(() => {
    if (callParam !== '1' || !callNowSettled) return;
    const { search, pathname } = globalThis.location;
    const params = new URLSearchParams(search);
    params.delete('call');
    const rest = params.toString();
    globalThis.history.replaceState(
      globalThis.history.state,
      '',
      rest.length > 0 ? `${pathname}?${rest}` : pathname
    );
    if (callNow?.entry !== 'button' || callNow.confirm === null) return;
    handleOpenCallNow(
      trackCallNowClicked({
        callNow,
        lens: view.lens,
        surface: callNowSurface,
        entry: 'missed_call_back',
      })
    );
  }, [callParam, callNowSettled, callNow, view.lens, callNowSurface, handleOpenCallNow]);
  // The missed-call toast's "Reply" lands here with `?reply=1`: focus the composer once, then drop
  // the param. Keyed on the param itself so a Reply from this very case fires again.
  const replyParam = useSearchParams().get('reply');
  useEffect(() => {
    if (replyParam !== '1') return;
    const { search, pathname } = globalThis.location;
    const params = new URLSearchParams(search);
    params.delete('reply');
    const rest = params.toString();
    globalThis.history.replaceState(
      globalThis.history.state,
      '',
      rest.length > 0 ? `${pathname}?${rest}` : pathname
    );
    handleReply();
  }, [replyParam, handleReply]);
  const handleCallNowBookTime = useCallback(() => requestFollowUp('call_now'), [requestFollowUp]);

  // The call room's "Book a time" and the ended card land here with `?book=1`: read it once,
  // open the follow-up, and drop the param so a refresh or a back-navigation doesn't reopen it.
  const bookParamHandledRef = useRef(false);
  useEffect(() => {
    if (bookParamHandledRef.current) return;
    const { search, pathname } = globalThis.location;
    const params = new URLSearchParams(search);
    if (params.get('book') !== '1') return;
    bookParamHandledRef.current = true;
    if (bookFollowUpInPage) {
      requestFollowUp(bookFollowUpSource(params));
    }
    params.delete('book');
    params.delete('src');
    const rest = params.toString();
    globalThis.history.replaceState(
      globalThis.history.state,
      '',
      rest.length > 0 ? `${pathname}?${rest}` : pathname
    );
  }, [bookFollowUpInPage, requestFollowUp]);

  // Keyed by `meetingId#slot` so a closed dialog can restore focus to the control that opened
  // it — the row's own `DropdownMenu` has already unmounted by then, so Radix's own
  // focus-return has nothing to fire into, and a row can now have TWO triggers (the kebab and
  // the guest-count control).
  const triggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const registerTrigger = useCallback(
    (meetingId: string, slot: ConsultationRowTriggerSlot, node: HTMLButtonElement | null) => {
      const key = `${meetingId}#${slot}`;
      if (node) {
        triggerRefs.current.set(key, node);
      } else {
        triggerRefs.current.delete(key);
      }
    },
    []
  );
  const focusTrigger = useCallback(
    (meetingId: string, slot: ConsultationRowTriggerSlot = 'menu') => {
      // Deferred a frame: the node may be re-registering (a re-render landed new props on the
      // same row) at the instant the dialog's own callback fires.
      requestAnimationFrame(() => {
        triggerRefs.current.get(`${meetingId}#${slot}`)?.focus();
      });
    },
    []
  );

  // `SectionHead` only becomes a focus target when this ref is supplied.
  const consultationsHeadingRef = useRef<HTMLHeadingElement>(null);

  // Refresh-on-focus, plus a bounded room-readiness refresh owned by `CaseNudge`
  // (`use-room-ready-refresh.ts`) while the nudge's call room is still being set up:
  // `router.refresh()` already runs from four existing handlers here, and the conversation
  // composer's draft is local `useState`, so a focus refresh can't clobber a half-typed message.
  useRefreshOnFocus();
  useRefreshOnMeetingsChanged();

  const counterpartyFirstName = view.conversation.counterpartyFirstName;

  // The nudge's two client-lens actions. Both live here rather than in the nudge so the nudge
  // stays a pure renderer of one `CaseNudgeView`.
  const handleMarkResolved = useCallback(() => {
    track(RECAP_EVENTS.CASE_ACTION_CLICKED, { action: 'mark_resolved', lens: view.lens });
    startTransition(async () => {
      const result = await resolveCaseAction({ engagementId: view.engagementId });
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      toast.success('Case marked resolved.');
      router.refresh();
    });
  }, [router, view.engagementId, view.lens]);

  const handleDismissAsk = useCallback(() => {
    track(RECAP_EVENTS.CASE_ACTION_CLICKED, {
      action: 'dismiss_resolution_request',
      lens: view.lens,
    });
    startTransition(async () => {
      const result = await dismissResolutionRequestAction({ engagementId: view.engagementId });
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      // ⚠ NO SUCCESS TOAST. Dismissing is a QUIET act — it clears a banner, tells the expert
      // nothing, and changes no state the viewer came here for. A toast celebrating it would
      // be noise. The banner disappearing IS the confirmation.
      router.refresh();
    });
  }, [router, view.engagementId, view.lens]);

  // `selectNextScheduled` and `mapCaseConsultations` draw from the same `meetings` list, so
  // this lookup is never structurally empty in practice; the `?? …` fallbacks are defensive only.
  const nudgeMeetingId =
    view.nudge !== null && view.nudge.kind === 'upcoming' ? view.nudge.meetingId : null;
  const nudgeRow =
    nudgeMeetingId === null
      ? null
      : (view.consultations.find((row) => row.meetingId === nudgeMeetingId) ?? null);

  const handleOpenReschedule = useCallback(() => {
    if (view.nudge?.kind !== 'upcoming') return;
    setSelection({
      verb: 'reschedule',
      source: 'nudge',
      meetingId: view.nudge.meetingId,
      scheduledStartIso: view.nudge.scheduledStartIso,
      scheduledMinutes: nudgeRow?.scheduledMinutes ?? view.nudge.durationMinutes,
      ordinal: nudgeRow?.ordinal ?? null,
    });
    setDialogOpen(true);
  }, [view.nudge, nudgeRow]);

  const handleOpenPropose = useCallback(() => {
    if (view.nudge?.kind !== 'upcoming') return;
    setSelection({
      verb: 'propose',
      source: 'nudge',
      meetingId: view.nudge.meetingId,
      scheduledStartIso: view.nudge.scheduledStartIso,
      scheduledMinutes: nudgeRow?.scheduledMinutes ?? view.nudge.durationMinutes,
      ordinal: nudgeRow?.ordinal ?? null,
    });
    setDialogOpen(true);
  }, [view.nudge, nudgeRow]);

  const handleRowAction = useCallback(
    (
      verb: ConsultationRowActionVerb,
      row: CaseConsultationRowView,
      slot: ConsultationRowTriggerSlot
    ) => {
      const shared = {
        source: 'row' as const,
        meetingId: row.meetingId,
        scheduledStartIso: row.scheduledStartIso,
        scheduledMinutes: row.scheduledMinutes,
        ordinal: row.ordinal,
      };
      if (verb === 'invite') {
        track(RECAP_EVENTS.CASE_ACTION_CLICKED, { action: 'invite', lens: view.lens });
        setSelection({
          verb: 'invite',
          ...shared,
          triggerSlot: slot,
          guestCount: row.guestCount,
        });
        setDialogOpen(true);
        return;
      }
      if (verb === 'cancel') {
        setSelection({
          verb: 'cancel',
          ...shared,
          canReschedule: row.canReschedule,
          canProposeReschedule: row.canProposeReschedule,
          isPendingReschedule: row.state === 'pending_reschedule',
        });
      } else if (verb === 'reschedule') {
        setSelection({ verb: 'reschedule', ...shared });
      } else {
        setSelection({ verb: 'propose', ...shared });
      }
      setDialogOpen(true);
    },
    [view.lens]
  );

  /** The cancel dialog's "Reschedule instead" / "Propose a new time". Re-keys the CURRENT
   *  selection in place; `dialogOpen` stays `true` throughout, so this is a straight component
   *  swap (`CancelConsultationDialog` unmounts, `RescheduleDialog`/`ProposeTimesDialog`
   *  mounts), not a close-then-reopen. */
  const handleMoveFromCancel = useCallback(
    (verb: 'reschedule' | 'propose') => {
      if (selection?.verb !== 'cancel') return;
      const { meetingId, scheduledStartIso, scheduledMinutes, ordinal, source } = selection;
      setSelection({ verb, source, meetingId, scheduledStartIso, scheduledMinutes, ordinal });
    },
    [selection]
  );

  /** Dismissal without success. `selection` is guaranteed non-null: this only ever fires from
   *  a mounted dialog, and a dialog only mounts when `selection` names it. A `source: 'nudge'`
   *  open has no row trigger to return to — sending focus to the row's kebab would move it
   *  (and possibly scroll) to a control the user never interacted with. */
  const handleDialogClose = useCallback(() => {
    setDialogOpen(false);
    focusRowTrigger(selection, focusTrigger);
  }, [selection, focusTrigger]);

  /**
   * Cancel success, and every terminal failure. The selection's trigger is either gone (a
   * successful cancel) or untrustworthy (a 409), so focus goes to the section heading instead.
   */
  const closeAndFocusHeading = useCallback(() => {
    setDialogOpen(false);
    consultationsHeadingRef.current?.focus();
    router.refresh();
  }, [router]);

  /** Reschedule success. The row stays mounted (same `meetingId`, only the schedule changed),
   *  so focus returns to the trigger rather than the heading — but only for `source: 'row'`; a
   *  nudge-opened dialog has no row trigger the user came from. */
  const handleRescheduled = useCallback(() => {
    setDialogOpen(false);
    focusRowTrigger(selection, focusTrigger);
    router.refresh();
  }, [selection, focusTrigger, router]);

  /** Propose success (and its terminal failures — `propose-times-dialog.tsx` shares one
   *  callback for both). The row survives either way, so the trigger is the right target for a
   *  `source: 'row'` open; a nudge-opened dialog has no row trigger to return to. */
  const handleProposed = useCallback(() => {
    setDialogOpen(false);
    focusRowTrigger(selection, focusTrigger);
    router.refresh();
  }, [selection, focusTrigger, router]);

  /** BAL-573 — invite success. Mirrors `handleRescheduled`: close, focus the trigger that
   *  opened the dialog, and `router.refresh()` — which is what updates the row's guest count. */
  const handleInvited = useCallback(() => {
    setDialogOpen(false);
    // `verb: 'invite'` only ever carries `source: 'row'` (see the type above), so
    // `focusRowTrigger` resolves to `selection.triggerSlot`, the same slot this handler acts on.
    focusRowTrigger(selection, focusTrigger);
    router.refresh();
  }, [selection, focusTrigger, router]);

  // BAL-411 — `RescheduleProposalCard`'s `onChanged`: no local dialog state to close, just a
  // refresh (accept/decline/withdraw all resolve to a page revalidate already; this covers the
  // client-side render before the next server round trip lands).
  const handleProposalChanged = useCallback(() => {
    router.refresh();
  }, [router]);

  const canProposeReschedule = nudgeRow?.canProposeReschedule ?? false;
  // Item 18 — same posture, for the Withdraw button's holder set (see `RescheduleProposalCard`).
  const canManageReschedule = view.lens === 'expert' && view.canManageReschedule;

  // The card is the record of calls. With none yet it earns its place only as an invitation, so
  // it is unmounted wherever that invitation would be dead: an expert lens, a closed case, or an
  // expert nobody can book.
  const showConsultationList =
    view.consultations.length > 0 ||
    (view.lens === 'client' && view.header.isOpen && view.expertBookable);

  return (
    <div className="from-background to-muted/30 min-h-full bg-gradient-to-b">
      <div className="mx-auto w-full max-w-[1060px] px-4 py-8 sm:px-6 lg:px-8">
        <Reveal>
          <CaseHeader
            header={view.header}
            // BAL-589 — client lens only, on BOTH open and closed cases; a render
            // hint, never authorization (see `ConvertToProject`'s own docblock).
            action={view.lens === 'client' ? <ConvertToProject view={view} /> : undefined}
          />
          {/* ⚠ No horizontal padding: these are peer cards and belong on the same vertical
              edges as every other card on the surface. */}
          <div>
            <CaseNudge
              nudge={nudge}
              lens={view.lens}
              counterpartyLabel={counterpartyFirstName}
              counterpartyFirstName={counterpartyFirstName}
              onReply={missedCall.onReply}
              onAskToBook={missedCall.onAskToBook}
              onSetUpBookings={bookableSetup === null ? undefined : missedCall.onSetUpBookings}
              profileHref={view.party.profileHref}
              onBookFollowUp={bookFollowUpInPage ? handleNudgeBookFollowUp : undefined}
              onMarkResolved={handleMarkResolved}
              onDismissAsk={handleDismissAsk}
              canReschedule={nudgeRow?.canReschedule ?? false}
              onReschedule={handleOpenReschedule}
              canProposeReschedule={canProposeReschedule}
              onProposeReschedule={handleOpenPropose}
              busy={pending}
            />
            {view.rescheduleProposals.map((proposal) => (
              <RescheduleProposalCard
                key={proposal.meetingId}
                engagementId={view.engagementId}
                lens={view.lens}
                proposal={proposal}
                counterpartyLabel={counterpartyFirstName}
                onChanged={handleProposalChanged}
                canManageReschedule={canManageReschedule}
              />
            ))}
            {bookableSetup !== null && (
              <CaseBookableStrip
                view={bookableSetup}
                companyName={view.counterpartyPartyLabel}
                engagementId={view.engagementId}
              />
            )}
          </div>
        </Reveal>

        {selection !== null && selection.verb === 'reschedule' && (
          <RescheduleDialog
            // Forces a full remount per meeting — the dialog otherwise stays mounted across a
            // row-to-row swap, and its own `pickerView`/availability state (owned inside
            // `useSuggestedTimesPicker`) is reset only on a DISMISSED close, never on a
            // successful one. See `use-suggested-times-picker.ts`.
            key={selection.meetingId}
            open={dialogOpen}
            onClose={handleDialogClose}
            onRescheduled={handleRescheduled}
            onTerminalFailure={closeAndFocusHeading}
            engagementId={view.engagementId}
            meetingId={selection.meetingId}
            expertProfileId={view.expertProfileId}
            currentScheduledStartIso={selection.scheduledStartIso}
            durationMinutes={selection.scheduledMinutes}
            caseTitle={view.header.title}
            ordinal={selection.ordinal}
            source={selection.source}
            // The deterministic `onCloseAutoFocus` target for this dialog's terminal close;
            // see `RescheduleDialog`'s module docblock.
            headingRef={consultationsHeadingRef}
          />
        )}

        {selection !== null && selection.verb === 'cancel' && (
          <CancelConsultationDialog
            key={selection.meetingId}
            open={dialogOpen}
            onClose={handleDialogClose}
            onCancelled={closeAndFocusHeading}
            onTerminalFailure={closeAndFocusHeading}
            onMoveInstead={handleMoveFromCancel}
            lens={view.lens}
            engagementId={view.engagementId}
            meetingId={selection.meetingId}
            // ⚠⚠ THE PARTY LABEL, NOT `counterpartyFirstName` — the one register this dialog's
            // prospective copy ("… will see the slot open up again") must NOT take. CLAUDE.md's
            // attribution-by-tense rule names the PARTY there: the agency for an agency-delivered
            // case (a client who booked through CloudPeak may never have been told the expert is
            // Alex), the person's own name only when the expert is independent.
            // `counterpartyPartyLabel` is resolved server-side from the SAME
            // `expertPartyDisplayName` the cancellation email uses, so the dialog and the email
            // cannot disagree. `counterpartyFirstName` is passed alongside it for the ONE
            // retrospective sentence (a live proposal's "who suggested it") that does take the
            // person.
            counterpartyLabel={view.counterpartyPartyLabel}
            counterpartyFirstName={counterpartyFirstName}
            scheduledStartIso={selection.scheduledStartIso}
            ordinal={selection.ordinal}
            scheduledMinutes={selection.scheduledMinutes}
            source={selection.source}
            canReschedule={selection.canReschedule}
            canProposeReschedule={selection.canProposeReschedule}
            isPendingReschedule={selection.isPendingReschedule}
            // The deterministic `onCloseAutoFocus` target for this dialog's terminal closes.
            headingRef={consultationsHeadingRef}
          />
        )}

        {selection !== null && selection.verb === 'propose' && (
          <ProposeTimesDialog
            key={selection.meetingId}
            open={dialogOpen}
            onClose={handleDialogClose}
            onProposed={handleProposed}
            // A terminal failure can leave the row unmounted, so it must not silently no-op
            // through `focusTrigger`.
            onTerminalFailure={closeAndFocusHeading}
            engagementId={view.engagementId}
            meetingId={selection.meetingId}
            expertProfileId={view.expertProfileId}
            currentScheduledStartIso={selection.scheduledStartIso}
            durationMinutes={selection.scheduledMinutes}
            caseTitle={view.header.title}
            ordinal={selection.ordinal}
            // The deterministic `onCloseAutoFocus` target for this dialog's terminal closes.
            headingRef={consultationsHeadingRef}
          />
        )}

        {selection !== null && selection.verb === 'invite' && (
          <InviteColleagueDialog
            key={selection.meetingId}
            open={dialogOpen}
            onClose={handleDialogClose}
            onInvited={handleInvited}
            meetingId={selection.meetingId}
            caseTitle={view.header.title}
            scheduledStartIso={selection.scheduledStartIso}
            ordinal={selection.ordinal}
            existingGuestCount={selection.guestCount}
            clientCompanyName={view.clientCompanyName}
            // ⚠ COPY, NOT AUTHORIZATION (CLAUDE.md allows `lens` to gate the VIEW, never the
            // mutation). `resolveGuestAccessScope` step (2) widens a grant only for a
            // CLIENT-side inviter, so on the expert lens nothing the viewer types can widen
            // anything and the composer must not say it can.
            caseScopeDomains={view.lens === 'client' ? view.caseScopeDomains : EMPTY_SCOPE_DOMAINS}
            lens={view.lens}
          />
        )}

        {callNow?.confirm && callNowAttemptId !== null && (
          <CallNowDialog
            attemptId={callNowAttemptId}
            calleeOnline={callNow.calleeOnline}
            open={callNowOpen}
            onOpenChange={setCallNowOpen}
            calleeLabel={callNow.calleeLabel}
            confirm={callNow.confirm}
            onBookTime={bookFollowUpInPage ? handleCallNowBookTime : null}
          />
        )}

        <div className="mt-3 flex flex-wrap items-start gap-3">
          {/* Main column — the conversation LEADS it. Between calls, the conversation is
              the case; the consultation list is the record of what has already happened. */}
          <div className="flex min-w-0 flex-col gap-3" style={{ flex: '1 1 420px' }}>
            <Reveal delay={0.05}>
              <CaseConversationPanel
                engagementId={view.engagementId}
                conversation={view.conversation}
                lens={view.lens}
                viewerUserId={view.viewerUserId}
                focusRequest={composerFocusRequest}
                prefill={missedCall.composerPrefill}
                hasConsultations={view.consultations.length > 0}
                onThreadMessage={handleThreadMessage}
              />
            </Reveal>
            {showConsultationList && (
              <Reveal delay={0.1}>
                <ConsultationList
                  consultations={view.consultations}
                  lens={view.lens}
                  counterpartyLabel={counterpartyFirstName}
                  onRowAction={handleRowAction}
                  registerTrigger={registerTrigger}
                  headingRef={consultationsHeadingRef}
                  onBookCall={bookFollowUpInPage ? handlePartyBookFollowUp : undefined}
                />
              </Reveal>
            )}
          </div>

          {/* Rail */}
          <div className="flex flex-col gap-3" style={{ flex: '0 1 288px', minWidth: 264 }}>
            <Reveal delay={0.15}>
              <CasePartyCard
                party={view.party}
                lens={view.lens}
                earnings={view.lens === 'expert' ? view.earnings : undefined}
                isOpen={view.header.isOpen}
                counterpartyFirstName={counterpartyFirstName}
                engagementId={view.engagementId}
                expertProfileId={view.expertProfileId}
                caseTitle={view.header.title}
                consultationCount={view.header.consultationCount}
                expertBookable={view.expertBookable}
                openedAtIso={view.header.openedAtIso}
                viewerEmailDomain={viewerEmailDomain}
                productsTaxonomy={productsTaxonomy}
                onBookFollowUp={bookFollowUpInPage ? handlePartyBookFollowUp : undefined}
                followUpRequest={followUpRequest}
                callNow={callNow}
                onCallNow={handleOpenCallNow}
              />
            </Reveal>
            <Reveal delay={0.2}>
              <CaseActionItems engagementId={view.engagementId} actionItems={view.actionItems} />
            </Reveal>
            <Reveal delay={0.25}>
              <CaseFilesCard
                engagementId={view.engagementId}
                files={view.files}
                truncated={view.filesTruncated}
                lens={view.lens}
                isOpen={view.header.isOpen}
                counterpartyFirstName={counterpartyFirstName}
              />
            </Reveal>
            <Reveal delay={0.3}>
              <CasePeopleCard
                groups={view.peopleGroups}
                lens={view.lens}
                clientCompanyName={view.clientCompanyName}
                hasCaseScopeDomains={view.lens === 'client' && view.caseScopeDomains.length > 0}
              />
              {/* ⚠ THE TWO LIFECYCLE ACTIONS RENDER ONLY WHEN THE VIEW SAYS THEY CAN. Both
                  flags are FALSE on a closed case, so a resolved case offers neither — and
                  neither is ever rendered disabled. */}
              {view.lens === 'client' && view.canClose && (
                <div className="mt-3">
                  <MarkResolvedButton engagementId={view.engagementId} />
                </div>
              )}
              {view.lens === 'expert' && view.canRequestResolution && (
                <div className="mt-3">
                  <RequestResolutionButton engagementId={view.engagementId} />
                </div>
              )}
              {view.lens === 'client' && view.rating !== null && (
                <div className="mt-3">
                  <EngagementRatingCard
                    frame="rail"
                    surface="case_surface"
                    engagementKind="case"
                    rating={view.rating}
                    counterpartyName={counterpartyFirstName}
                  />
                </div>
              )}
            </Reveal>
          </div>
        </div>
      </div>
    </div>
  );
}
