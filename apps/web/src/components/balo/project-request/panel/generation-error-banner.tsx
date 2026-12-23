'use client';

import { motion, useReducedMotion } from 'motion/react';
import { AlertCircle } from 'lucide-react';
import {
  isNothingToDraftFailure,
  type ProjectBriefFailureReason,
} from '@balo/shared/project-requests';
import { BRIEF_RATE_LIMITED_ERROR } from '@/lib/project-request/brief-start-errors';
import { cn } from '@/lib/utils';

interface CopyEntry {
  readonly headline: string;
  readonly clause: string;
}

/** Copy map (gender-neutral, never blames the client's files). */
const COPY_BY_REASON: Record<ProjectBriefFailureReason, CopyEntry> = {
  unreadable: {
    headline: "We couldn't draft a brief from these files.",
    clause: "The documents didn't have enough readable text.",
  },
  empty_extraction: {
    headline: "We couldn't draft a brief from these files.",
    clause: "The documents didn't have enough readable text.",
  },
  too_large: {
    headline: 'These files are a bit much to read in one go.',
    clause: 'Try again with fewer or smaller documents.',
  },
  truncated: {
    headline: 'Something went wrong generating your brief.',
    clause: 'Your files are still attached.',
  },
  invalid_output: {
    headline: 'Something went wrong generating your brief.',
    clause: 'Your files are still attached.',
  },
  model_unavailable: {
    headline: 'Something went wrong generating your brief.',
    clause: 'Your files are still attached.',
  },
  unknown: {
    headline: 'Something went wrong generating your brief.',
    clause: 'Your files are still attached.',
  },
  not_found: {
    headline: 'Something went wrong generating your brief.',
    clause: 'Your files are still attached.',
  },
  enqueue_failed: {
    headline: 'Something went wrong generating your brief.',
    clause: 'Your files are still attached.',
  },
  timed_out: {
    headline: 'This is taking longer than expected.',
    clause: 'Your files are still attached — try again, or write it yourself.',
  },
  // BAL-589 — case-source failures. Never surfaced through `COPY_BY_REASON` on the `case`
  // variant below (which has ONE copy for every reason), but every member of
  // `ProjectBriefFailureReason` still needs an entry here so this map stays total — the
  // `review`/`upload` variants on a DOCUMENTS mount fall back to this table too.
  case_unavailable: {
    headline: "We couldn't draft a brief from this case.",
    clause: 'Write your brief yourself below.',
  },
  no_case_history: {
    headline: 'This case has no messages or call notes to draft from yet.',
    clause: 'Write your brief yourself below.',
  },
  // BAL-708 — the model found no work to scope in the uploaded files. Nothing a retry fixes.
  no_project_content: {
    headline: "We couldn't find a project in these files.",
    clause: 'Try a brief, RFP or scoping notes, or write it yourself.',
  },
  // Only a surface with nowhere to ask the follow-up question shows this.
  needs_detail: {
    headline: 'We need a little more detail to draft this.',
    clause: 'Add a sentence about what you need, or write it yourself.',
  },
};

/** The `describe` step's copy for any reason without its own: text or files, so no "files". */
const DESCRIBE_DEFAULT_COPY: CopyEntry = {
  headline: 'Something went wrong drafting your brief.',
  clause: 'What you added is still here.',
};

const DESCRIBE_UNREADABLE_COPY: CopyEntry = {
  headline: "We couldn't read enough to draft a brief.",
  clause: 'Add a few words about what you need, or try different files.',
};

const DESCRIBE_COPY_BY_REASON: Partial<Record<ProjectBriefFailureReason, CopyEntry>> = {
  no_project_content: {
    headline: "We couldn't find a project in what you added.",
    clause:
      'Tell us in a sentence or two what you need done, or add a brief, RFP or scoping notes.',
  },
  unreadable: DESCRIBE_UNREADABLE_COPY,
  empty_extraction: DESCRIBE_UNREADABLE_COPY,
  too_large: COPY_BY_REASON.too_large,
  timed_out: {
    headline: 'This is taking longer than expected.',
    clause: 'What you added is still here.',
  },
};

export interface GenerationErrorBannerProps {
  reason: ProjectBriefFailureReason;
  /** BAL-589 — `'case'` is the case-conversion manual step's failure state: one copy for every
   *  reason but the nothing-to-draft ones (the client never sees which internal check failed), Try
   *  again + Dismiss. Both nothing-to-draft reasons (`no_case_history`, `no_project_content` —
   *  see `isNothingToDraftFailure`) get their own copy and drop Try again (fix round 4, X4a) —
   *  there is nothing to retry until the case itself has more history. */
  variant: 'upload' | 'describe' | 'review' | 'case';
  /**
   * BAL-589 fix round 4 (X4c) — the start-action error (the hourly rate limit, the
   * wrong-workspace check), shown in place of the generic copy when present. Read by the `case`
   * and `describe` variants; `describe` also drops Try again on the hourly limit.
   */
  startError?: string | null;
  onRetry?: () => void;
  onWriteItMyself?: () => void;
  /** Holds the write-it-myself button back for now. */
  writeItMyselfDisabled?: boolean;
  onDismiss?: () => void;
}

/** The ONE copy for a case-source failure with no more specific message to show, regardless
 *  of reason. */
const CASE_VARIANT_COPY: CopyEntry = {
  headline: "We couldn't draft a brief from this case — write it yourself below.",
  clause: '',
};

/** X4a — a case with no message/call history to draft from: no retry makes this succeed, so
 *  the banner offers none. */
const CASE_NO_HISTORY_COPY: CopyEntry = {
  headline:
    "This case doesn't have any messages or call notes to draft from yet — write the brief yourself below.",
  clause: '',
};

/** BAL-708 — the model found no piece of work to scope in the case history: like
 *  {@link CASE_NO_HISTORY_COPY}, no retry changes the answer, so the banner offers none. */
const CASE_NO_PROJECT_CONTENT_COPY: CopyEntry = {
  headline:
    "We couldn't find a piece of work to scope in this case yet — write the brief yourself below.",
  clause: '',
};

/** Case-variant copy keyed by the reasons that have their own message. */
const CASE_COPY_BY_REASON: Partial<Record<ProjectBriefFailureReason, CopyEntry>> = {
  no_case_history: CASE_NO_HISTORY_COPY,
  no_project_content: CASE_NO_PROJECT_CONTENT_COPY,
};

/** The review variant's copy — a regenerate attempt failed, the prior draft is untouched. */
const REVIEW_VARIANT_COPY: CopyEntry = {
  headline: "Couldn't regenerate — your previous draft is unchanged.",
  clause: '',
};

/** The banner's headline/clause for a given variant — an if/else chain, not a nested ternary
 *  (SonarCloud S3358): `case` and `review` have fixed copy, `describe` and `upload` look up
 *  `reason` in their own tables. */
function copyFor(
  variant: GenerationErrorBannerProps['variant'],
  reason: ProjectBriefFailureReason,
  startError: string | null | undefined
): CopyEntry {
  if (variant === 'case') {
    const reasonCopy = CASE_COPY_BY_REASON[reason];
    if (reasonCopy !== undefined) return reasonCopy;
    return startErrorCopy(startError, '') ?? CASE_VARIANT_COPY;
  }
  if (variant === 'review') return REVIEW_VARIANT_COPY;
  if (variant === 'describe') {
    return (
      startErrorCopy(startError, DESCRIBE_DEFAULT_COPY.clause) ??
      DESCRIBE_COPY_BY_REASON[reason] ??
      DESCRIBE_DEFAULT_COPY
    );
  }
  return COPY_BY_REASON[reason];
}

/** The start action's own message as the headline, when it sent one. */
function startErrorCopy(startError: string | null | undefined, clause: string): CopyEntry | null {
  if (startError === null || startError === undefined || startError.length === 0) return null;
  return { headline: startError, clause };
}

interface ErrorBannerActionsProps {
  variant: GenerationErrorBannerProps['variant'];
  reason: ProjectBriefFailureReason;
  startError?: string | null;
  onRetry?: () => void;
  onWriteItMyself?: () => void;
  /** Holds the write-it-myself button back for now. */
  writeItMyselfDisabled?: boolean;
  onDismiss?: () => void;
}

/** A retry is offered unless it cannot work: nothing to draft from, or the hourly limit. */
function canRetry(
  variant: 'upload' | 'describe',
  reason: ProjectBriefFailureReason,
  startError: string | null | undefined
): boolean {
  if (isNothingToDraftFailure(reason)) return false;
  return variant !== 'describe' || startError !== BRIEF_RATE_LIMITED_ERROR;
}

/** The banner's action row — extracted so `GenerationErrorBanner` itself needs no nested
 *  ternary to pick between the variants' very different button sets. */
function ErrorBannerActions({
  variant,
  reason,
  startError,
  onRetry,
  onWriteItMyself,
  writeItMyselfDisabled,
  onDismiss,
}: Readonly<ErrorBannerActionsProps>): React.JSX.Element {
  if (variant === 'upload' || variant === 'describe') {
    return (
      <div className="flex flex-col gap-2 sm:flex-row">
        {canRetry(variant, reason, startError) && (
          <button
            type="button"
            onClick={onRetry}
            className="border-border bg-card text-foreground hover:bg-muted focus-visible:ring-ring inline-flex min-h-11 w-full items-center justify-center rounded-[11px] border px-4 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none sm:w-auto"
          >
            Try again
          </button>
        )}
        <button
          type="button"
          onClick={() => onWriteItMyself?.()}
          disabled={writeItMyselfDisabled}
          className={cn(
            'disabled:pointer-events-none disabled:opacity-50',
            'bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring inline-flex min-h-11 w-full items-center justify-center rounded-[11px] px-4 text-sm font-semibold shadow-sm transition-all focus-visible:ring-2 focus-visible:outline-none sm:w-auto'
          )}
        >
          {variant === 'describe' ? 'Use the form instead' : 'Write it myself instead'}
        </button>
      </div>
    );
  }

  // X4a — a nothing-to-draft reason has nothing a retry can fix: Dismiss only, same as `review`.
  if (variant === 'case' && !isNothingToDraftFailure(reason)) {
    return (
      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={onRetry}
          className="border-border bg-card text-foreground hover:bg-muted focus-visible:ring-ring inline-flex min-h-11 w-full items-center justify-center rounded-[11px] border px-4 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none sm:w-auto"
        >
          Try again
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex min-h-11 items-center justify-center rounded-[11px] px-4 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none sm:w-auto"
        >
          Dismiss
        </button>
      </div>
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={onDismiss}
        className="border-border bg-card text-foreground hover:bg-muted focus-visible:ring-ring inline-flex min-h-11 items-center justify-center rounded-[11px] border px-4 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none"
      >
        Dismiss
      </button>
    </div>
  );
}

/**
 * BAL-254 — the inline failure banner shown in place of the spinner on `upload` or `describe`, in place of
 * the AI banner's position on `review` (never both at once), and (BAL-589) above an empty
 * editor on a case mount's `manual` step. Mount animation reuses the EXISTING shake vocabulary
 * from `document-uploader.tsx` (`x: [0, -4, 4, 0]` on a failed row) — zero new animation
 * vocabulary introduced for this surface.
 */
export function GenerationErrorBanner({
  reason,
  variant,
  startError,
  onRetry,
  onWriteItMyself,
  writeItMyselfDisabled,
  onDismiss,
}: Readonly<GenerationErrorBannerProps>): React.JSX.Element {
  const reduce = useReducedMotion();
  const copy = copyFor(variant, reason, startError);

  return (
    <motion.div
      role="alert"
      initial={reduce ? false : { opacity: 0 }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, x: [0, -4, 4, 0] }}
      transition={{ duration: 0.3 }}
      className="border-destructive/30 bg-destructive/5 flex flex-col gap-3 rounded-xl border p-4"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="text-destructive mt-0.5 h-4.5 w-4.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-foreground text-sm font-semibold">{copy.headline}</p>
          {copy.clause.length > 0 && (
            <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">{copy.clause}</p>
          )}
        </div>
      </div>

      <ErrorBannerActions
        variant={variant}
        reason={reason}
        startError={startError}
        onRetry={onRetry}
        onWriteItMyself={onWriteItMyself}
        writeItMyselfDisabled={writeItMyselfDisabled}
        onDismiss={onDismiss}
      />
    </motion.div>
  );
}
