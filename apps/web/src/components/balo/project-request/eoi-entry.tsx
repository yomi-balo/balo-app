'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { CheckCircle2, Info, Loader2, Send, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { track, PROJECT_EVENTS } from '@/lib/analytics';
import {
  RichTextEditor,
  RichTextViewer,
  validateDescription,
  plainTextLength,
  DESCRIPTION_MAX_TEXT,
} from '@/components/balo/rich-text-editor';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { BookableSteps } from '@/components/balo/bookable-steps/bookable-steps';
import { useBookableSteps } from '@/components/balo/bookable-steps/use-bookable-steps';
import {
  bookableBlockerHref,
  bookableSendBlockReason,
  type BookableStepsView,
} from '@/lib/expert/bookable-steps';
import { RequestCard } from './request-card';
import {
  clearEoiDraft,
  markEoiBookableFlow,
  readEoiDraft,
  writeEoiDraft,
} from './eoi-draft-storage';
import { submitEoiAction } from '@/app/(dashboard)/projects/[requestId]/_actions/submit-eoi';
import { withdrawEoiAction } from '@/app/(dashboard)/projects/[requestId]/_actions/withdraw-eoi';

/**
 * Whether the viewport is the mobile (below `lg`) or desktop layout, or `null` until mounted.
 * `useIsMobile` answers `false` before its effect runs, so the answer is withheld for that first
 * render; otherwise a mobile viewer would briefly mount the desktop instance's steps.
 */
function useViewportKind(): 'mobile' | 'desktop' | null {
  const isMobile = useIsMobile();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  if (!mounted) return null;
  return isMobile ? 'mobile' : 'desktop';
}

interface EoiEntryProps {
  requestId: string;
  /** The signed-in viewer; scopes the stored draft so one tab never shows another user's pitch. */
  viewerUserId: string;
  /**
   * The viewer's resolved relationship (`ctx.relationshipId`), sent to withdraw as a claim the
   * server validates. `null` when the lens resolved none.
   */
  relationshipId: string | null;
  /** Seed: does the viewer-expert already have a live EOI? (from `view.viewerEoi`). */
  initialHasEoi: boolean;
  /** Seed: the viewer-expert's own submitted pitch HTML (re-rendered read-only). */
  initialMessageHtml: string | null;
  /** Compact placement (Phase-2 right column) trims padding/copy. */
  compact?: boolean;
  /**
   * Whether the viewer is the invited expert (`ctx.isInvitedExpert`). `false` for an agency
   * owner/admin covering a teammate's request, whose copy refers to the teammate rather than
   * the viewer. Defaults to `true`.
   */
  isInvitedExpert?: boolean;
  /** The client company, named in the "Interest sent" copy and the calendar step. */
  companyName: string;
  /**
   * The live "Before you send" view (BAL-706). `null`/absent leaves the card exactly as it was:
   * no steps block and no bookable gate on Send (the server still enforces it).
   */
  bookableSteps?: BookableStepsView | null;
  /**
   * Where this instance sits when the same card is mounted twice (Phase-2: mobile sheet and desktop
   * column, one of them CSS-hidden). Only the instance matching the viewport mounts the steps, so
   * the OAuth-return handling and `bookable_steps_shown` run once. Absent = a single instance.
   */
  stepsPlacement?: 'mobile' | 'desktop';
}

/** The request view carries no display name for the viewer's own relationship, so name no one. */
const TEAMMATE = 'your teammate';

interface EoiCopy {
  composeTitle: string;
  placeholder: string;
  editorLabel: string;
  sendButton: string;
  sentTitle: string;
  sentBody: string;
  withdrawTitle: string;
  validationShort: string;
  validationLong: (max: string) => string;
  submitToast: string;
}

/** The EOI card copy: first person for the invited expert, third person for a covering viewer. */
function eoiCopy(isInvitedExpert: boolean, companyName: string): EoiCopy {
  if (isInvitedExpert) {
    return {
      composeTitle: 'Express your interest',
      placeholder:
        "Why you're a strong fit, relevant experience, your approach… A short, specific pitch starts the conversation.",
      editorLabel: 'Your expression of interest',
      sendButton: 'Send interest',
      sentTitle: 'Interest sent',
      sentBody: `${companyName} can read the pitch, message you and book a discovery call.`,
      withdrawTitle: 'Withdraw your interest?',
      validationShort: 'Add a few words about why you’re a strong fit.',
      validationLong: (max) => `Keep your pitch under ${max} characters.`,
      submitToast: 'Your interest has been sent — the client has been notified.',
    };
  }
  const teammateName = TEAMMATE;
  return {
    composeTitle: `Express interest for ${teammateName}`,
    placeholder: `Why ${teammateName} is a strong fit, relevant experience, their approach… A short, specific pitch starts the conversation.`,
    editorLabel: `Expression of interest for ${teammateName}`,
    sendButton: `Send interest for ${teammateName}`,
    sentTitle: `Interest sent for ${teammateName}`,
    sentBody: `${companyName} can read the pitch, message ${teammateName} and book a discovery call.`,
    withdrawTitle: `Withdraw ${teammateName}’s interest?`,
    validationShort: `Add a few words about why ${teammateName} is a strong fit.`,
    validationLong: (max) => `Keep the pitch under ${max} characters.`,
    submitToast: `Interest sent for ${teammateName} — the client has been notified.`,
  };
}

interface EoiStepsProps {
  readonly view: BookableStepsView;
  readonly requestId: string;
  readonly companyName: string;
  readonly onShown: () => void;
}

/**
 * The "Before you send" block. Its own component so `useBookableSteps` (which consumes the OAuth
 * return params) mounts exactly when a view exists, and never on a card that has none.
 */
function EoiSteps({
  view,
  requestId,
  companyName,
  onShown,
}: Readonly<EoiStepsProps>): React.JSX.Element | null {
  const state = useBookableSteps({ view, surface: 'eoi', onShown });
  if (!state.visible) return null;
  return (
    <div className="border-border mt-4 border-t pt-4">
      <BookableSteps
        view={view}
        surface="eoi"
        state={state}
        companyName={companyName}
        returnTo={`/projects/${requestId}`}
        heading="Before you send"
      />
    </div>
  );
}

/**
 * Expert EOI-entry island (BAL-270 / A3). Toggles between two states, seeded from
 * `view.viewerEoi`:
 *  - COMPOSE (no live EOI): a locked-format rich-text editor gated by
 *    `validateDescription`; submit calls `submitEoiAction`, on success flips to
 *    submitted + fires `PROJECT_EOI_SUBMITTED`.
 *  - SUBMITTED (live EOI): the pitch rendered read-only via `RichTextViewer`, with
 *    a withdraw affordance behind an `AlertDialog` confirm; on confirm calls
 *    `withdrawEoiAction`, fires `PROJECT_EOI_WITHDRAWN`, and flips back to compose
 *    (cleared) so the expert can resubmit.
 *
 * Four async states: loading = spinner on the active button while pending; empty =
 * the editor's invitation framing; error = `toast.error` keeping the draft;
 * success = `toast.success` + state flip. Errors never discard the typed draft.
 */
export function EoiEntry({
  requestId,
  relationshipId,
  initialHasEoi,
  initialMessageHtml,
  compact = false,
  isInvitedExpert = true,
  companyName,
  bookableSteps = null,
  viewerUserId,
  stepsPlacement,
}: Readonly<EoiEntryProps>): React.JSX.Element {
  const viewport = useViewportKind();
  const showSteps = stepsPlacement === undefined || viewport === stepsPlacement;
  const copy = eoiCopy(isInvitedExpert, companyName);
  const [submitted, setSubmitted] = useState(initialHasEoi);
  const [submittedHtml, setSubmittedHtml] = useState(initialMessageHtml ?? '');
  const [draft, setDraft] = useState('');
  const [draftSaved, setDraftSaved] = useState(false);
  const [showValidation, setShowValidation] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  // Gating reuses the shared `validateDescription` contract (non-null ⇒ invalid),
  // but the inline COPY is EOI-framed for an expert pitching themselves — distinct
  // from the project-brief voice the shared validator emits. Derived locally from
  // the plain-text length so we don't fork the shared `plain-text.ts` strings (the
  // project-drawer brief still depends on those). Mirrors submit-eoi.ts's copy.
  const validationError = validateDescription(draft);
  let validationMessage: string | null = null;
  if (validationError !== null) {
    validationMessage =
      plainTextLength(draft) > DESCRIPTION_MAX_TEXT
        ? copy.validationLong(DESCRIPTION_MAX_TEXT.toLocaleString('en-US'))
        : copy.validationShort;
  }

  const sendBlockReason =
    bookableSteps === null ? null : bookableSendBlockReason(bookableSteps, isInvitedExpert);
  // Only the profile reason has somewhere to go, and only for the expert it is about.
  const profileHref =
    bookableSteps !== null && isInvitedExpert && bookableSteps.missing.length === 0
      ? bookableBlockerHref(bookableSteps)
      : null;
  const reasonId = `eoi-send-reason-${requestId}-${stepsPlacement ?? 'single'}`;

  // A calendar connect leaves the page, so the pitch is restored from this session's draft. A
  // live EOI means the stored draft is stale and is dropped instead.
  useEffect(() => {
    if (initialHasEoi) {
      clearEoiDraft(viewerUserId, requestId);
      return;
    }
    const stored = readEoiDraft(viewerUserId, requestId);
    if (stored !== null && stored.html !== '') {
      setDraft(stored.html);
      setDraftSaved(true);
    }
  }, [viewerUserId, requestId, initialHasEoi]);

  const handleDraftChange = useCallback(
    (html: string): void => {
      setDraft(html);
      setDraftSaved(writeEoiDraft(viewerUserId, requestId, html));
    },
    [viewerUserId, requestId]
  );

  const handleStepsShown = useCallback((): void => {
    markEoiBookableFlow(viewerUserId, requestId);
  }, [viewerUserId, requestId]);

  const handleSubmit = useCallback((): void => {
    if (validateDescription(draft) !== null) {
      setShowValidation(true);
      return;
    }
    const becameBookableInFlow = readEoiDraft(viewerUserId, requestId)?.bookableFlow ?? false;
    startTransition(async () => {
      const result = await submitEoiAction({ requestId, message: draft });
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      track(PROJECT_EVENTS.PROJECT_EOI_SUBMITTED, {
        request_id: requestId,
        relationship_id: result.relationshipId,
        expert_id: result.expertProfileId,
        time_to_eoi_ms: result.timeToEoiMs,
        became_bookable_in_flow: becameBookableInFlow,
      });
      clearEoiDraft(viewerUserId, requestId);
      setSubmittedHtml(draft);
      setSubmitted(true);
      setShowValidation(false);
      toast.success(copy.submitToast);
    });
  }, [draft, viewerUserId, requestId, copy.submitToast]);

  const handleWithdraw = useCallback((): void => {
    startTransition(async () => {
      const result = await withdrawEoiAction({
        requestId,
        relationshipId: relationshipId ?? undefined,
      });
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      track(PROJECT_EVENTS.PROJECT_EOI_WITHDRAWN, {
        request_id: requestId,
        relationship_id: result.relationshipId,
        expert_id: result.expertProfileId,
      });
      clearEoiDraft(viewerUserId, requestId);
      setWithdrawOpen(false);
      setSubmitted(false);
      setSubmittedHtml('');
      setDraft('');
      setDraftSaved(false);
      toast.success('Interest withdrawn. You can resubmit any time.');
    });
  }, [viewerUserId, requestId, relationshipId]);

  if (submitted) {
    return (
      <RequestCard
        className={cn(
          'animate-in fade-in slide-in-from-bottom-2 fill-mode-both duration-500 motion-reduce:animate-none',
          compact ? 'p-4' : 'p-6'
        )}
      >
        <div className="mb-3 flex items-center gap-2">
          <span className="bg-success/10 text-success flex h-7 w-7 items-center justify-center rounded-md">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <p className="text-foreground text-sm font-semibold">{copy.sentTitle}</p>
            <p className="text-muted-foreground text-xs leading-relaxed">{copy.sentBody}</p>
          </div>
        </div>

        <div className="border-border bg-muted/30 text-foreground rounded-xl border p-3.5 text-sm leading-relaxed">
          <RichTextViewer value={submittedHtml} />
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={() => setWithdrawOpen(true)}
            disabled={isPending}
            className="text-destructive hover:bg-destructive/10 focus-visible:ring-ring inline-flex min-h-11 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-60"
          >
            Withdraw interest
          </button>
        </div>

        <AlertDialog open={withdrawOpen} onOpenChange={setWithdrawOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{copy.withdrawTitle}</AlertDialogTitle>
              <AlertDialogDescription>
                You can resubmit later, but the client will no longer see this pitch.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isPending}>Keep my interest</AlertDialogCancel>
              <AlertDialogAction
                onClick={(event) => {
                  // Keep the dialog mounted while the action runs — close on success.
                  event.preventDefault();
                  handleWithdraw();
                }}
                disabled={isPending}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  'Withdraw'
                )}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </RequestCard>
    );
  }

  return (
    <RequestCard
      className={cn(
        'animate-in fade-in slide-in-from-bottom-2 fill-mode-both duration-500 motion-reduce:animate-none',
        compact ? 'p-4' : 'p-6'
      )}
    >
      <div className="mb-3 flex items-center gap-2">
        <span className="bg-primary/10 text-primary flex h-7 w-7 items-center justify-center rounded-md">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <p className="text-foreground text-sm font-semibold">{copy.composeTitle}</p>
          <p className="text-muted-foreground text-xs leading-relaxed">
            A short, specific pitch starts the conversation with the client.
          </p>
        </div>
      </div>

      <RichTextEditor
        value={draft}
        onChange={handleDraftChange}
        placeholder={copy.placeholder}
        ariaLabel={copy.editorLabel}
      />

      {showValidation && validationMessage !== null && (
        <p role="alert" className="text-destructive mt-2 text-xs">
          {validationMessage}
        </p>
      )}

      {draftSaved && plainTextLength(draft) > 0 && (
        <p className="text-muted-foreground mt-1.5 text-right text-xs" aria-live="polite">
          Draft saved
        </p>
      )}

      {bookableSteps !== null && showSteps && (
        <EoiSteps
          view={bookableSteps}
          requestId={requestId}
          companyName={companyName}
          onShown={handleStepsShown}
        />
      )}

      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        {sendBlockReason !== null && (
          <span
            id={reasonId}
            aria-live="polite"
            className="text-muted-foreground inline-flex items-center gap-1.5 text-xs"
          >
            <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {profileHref === null ? (
              sendBlockReason
            ) : (
              <Link
                href={profileHref}
                className="text-primary focus-visible:ring-ring rounded-sm underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none"
              >
                {sendBlockReason}
              </Link>
            )}
          </span>
        )}
        <button
          type="button"
          onClick={handleSubmit}
          disabled={isPending || validationError !== null || sendBlockReason !== null}
          aria-describedby={sendBlockReason === null ? undefined : reasonId}
          className="bg-primary focus-visible:ring-ring text-primary-foreground hover:bg-primary/90 inline-flex min-h-11 items-center gap-2 rounded-[10px] px-4 text-[13.5px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-60"
        >
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {copy.sendButton}
        </button>
      </div>
    </RequestCard>
  );
}
