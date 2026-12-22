'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { CheckCircle2, CircleSlash, Loader2, Send } from 'lucide-react';
import { CALL_NOW_EVENTS } from '@balo/analytics/events';
import type { CallSide } from '@balo/shared/meetings';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { postCaseMessageAction } from '@/app/(dashboard)/cases/[engagementId]/_actions/post-case-message';
import { track } from '@/lib/analytics';
import { CALL_NOW_COPY } from '@/lib/call-now/call-now-copy';
import { MISSED_CALL_COPY } from '@/lib/call-now/missed-call-copy';
import { trackCallNowBookInstead } from '@/lib/call-now/use-call-now-caller-room';
import { useCallNowSurface } from '@/lib/call-now/use-call-now-surface';
import { MeetingAvatar } from './meeting-avatar';

export interface CallNowEndedCardProps {
  /** How the ring ended without a call: nobody picked up, or the other side said not now. */
  readonly outcome: 'unanswered' | 'declined';
  readonly calleeLabel: string;
  /** The caller's side: only the client caller gets the message box. */
  readonly copyArm: CallSide;
  /** The client can book the expert in the case page, so "Book a time" has somewhere to go. */
  readonly bookInPage: boolean;
  readonly engagementId: string;
  /** The ended ring, sent with the client's message so the server can tell it is a missed-call note. */
  readonly ringId: string;
  /**
   * The entry tap's attempt id, for the book-instead event. `null` for a ring started before attempt
   * ids were persisted: the card then tracks nothing.
   */
  readonly attemptId: string | null;
  readonly headingRef?: React.Ref<HTMLHeadingElement>;
}

/** Declined leaves no missed-call item, so only the unanswered body says the call will be seen. */
function endedBody(
  outcome: CallNowEndedCardProps['outcome'],
  copyArm: CallSide,
  calleeLabel: string
): string {
  if (outcome === 'declined') {
    return copyArm === 'client'
      ? CALL_NOW_COPY.declinedClient(calleeLabel)
      : CALL_NOW_COPY.declinedExpert;
  }
  return copyArm === 'client'
    ? CALL_NOW_COPY.noAnswerClient(calleeLabel)
    : CALL_NOW_COPY.noAnswerExpert(calleeLabel);
}

interface MessageBoxProps {
  readonly outcome: CallNowEndedCardProps['outcome'];
  readonly calleeLabel: string;
  readonly engagementId: string;
  readonly ringId: string;
  readonly attemptId: string | null;
}

/**
 * The client's "Leave {name} a message" box. The message is the client's own words in the case
 * conversation; the ring id marks it as left from the call room. A failed send keeps the draft.
 */
function LeaveMessageBox({
  outcome,
  calleeLabel,
  engagementId,
  ringId,
  attemptId,
}: Readonly<MessageBoxProps>): React.JSX.Element {
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const sentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (sent !== null) sentRef.current?.focus();
  }, [sent]);

  const handleSend = useCallback(async (): Promise<void> => {
    const text = draft.trim();
    if (text.length === 0) {
      setInvalid(true);
      fieldRef.current?.focus();
      return;
    }
    setSending(true);
    try {
      const result = await postCaseMessageAction({
        engagementId,
        body: text,
        missedCallRingId: ringId,
      });
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      setSent(text);
      toast.success(MISSED_CALL_COPY.sentToast);
      track(CALL_NOW_EVENTS.MESSAGE_LEFT, {
        outcome: outcome === 'unanswered' ? 'no_answer' : 'declined',
        attempt_id: attemptId,
      });
    } catch (error) {
      Sentry.captureException(error);
      toast.error('Something went wrong. Try again.');
    } finally {
      setSending(false);
    }
  }, [draft, engagementId, ringId, outcome, attemptId]);

  if (sent !== null) {
    return (
      <div
        ref={sentRef}
        role="status"
        tabIndex={-1}
        className="border-border bg-card flex w-full max-w-[420px] items-start gap-3 rounded-lg border p-4 text-left outline-none"
      >
        <CheckCircle2
          className="text-success mt-0.5 h-[18px] w-[18px] shrink-0"
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="text-foreground text-sm font-medium">
            {MISSED_CALL_COPY.sent(calleeLabel)}
          </p>
          <p className="text-muted-foreground mt-1 text-sm break-words whitespace-pre-wrap">
            “{sent}”
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex w-full max-w-[420px] flex-col gap-2 text-left">
      <label htmlFor={fieldId} className="text-foreground text-sm font-medium">
        {MISSED_CALL_COPY.leaveLabel(calleeLabel)}
      </label>
      <Textarea
        id={fieldId}
        ref={fieldRef}
        value={draft}
        placeholder={MISSED_CALL_COPY.leavePlaceholder}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        disabled={sending}
        onChange={(event) => {
          setDraft(event.target.value);
          if (invalid) setInvalid(false);
        }}
      />
      {invalid ? (
        <p id={errorId} className="text-destructive text-sm">
          {MISSED_CALL_COPY.emptyError}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          className="min-h-11 sm:min-h-9"
          disabled={sending}
          onClick={() => void handleSend()}
        >
          {sending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
          {MISSED_CALL_COPY.send}
        </Button>
      </div>
    </div>
  );
}

/**
 * The caller's end state when a Call now ring ran out or was declined, in the call room's own
 * shell. It replaces the frame, so it wins over any ended notice. A quiet fact, not a failure:
 * the caller is offered the useful next steps. A client caller can leave a message in either
 * outcome. Only an unanswered call says the other side will see it: a declined one leaves no
 * missed-call item behind. There is no "Cancel": nothing is left to cancel.
 */
export function CallNowEndedCard({
  outcome,
  calleeLabel,
  copyArm,
  bookInPage,
  engagementId,
  ringId,
  attemptId,
  headingRef,
}: Readonly<CallNowEndedCardProps>): React.JSX.Element {
  const surface = useCallNowSurface();
  const handleBookInstead = useCallback((): void => {
    trackCallNowBookInstead({ attemptId, callerSide: copyArm, surface });
  }, [attemptId, copyArm, surface]);

  const title =
    outcome === 'declined'
      ? CALL_NOW_COPY.declinedTitle(calleeLabel)
      : CALL_NOW_COPY.noAnswerTitle(calleeLabel);
  const body = endedBody(outcome, copyArm, calleeLabel);
  const casePath = `/cases/${engagementId}`;

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-5 px-6 text-center">
      <div className="relative">
        <MeetingAvatar name={calleeLabel} size={72} />
        <span className="bg-card absolute -right-1 -bottom-1 flex h-[26px] w-[26px] items-center justify-center rounded-full">
          <CircleSlash className="text-warning h-[18px] w-[18px]" aria-hidden="true" />
        </span>
      </div>

      <div>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-foreground text-lg font-semibold outline-none"
        >
          {title}
        </h1>
        {body === '' ? null : (
          <output
            aria-live="polite"
            className="text-muted-foreground mx-auto mt-1 block max-w-[360px] text-sm leading-relaxed"
          >
            {body}
          </output>
        )}
      </div>

      {copyArm === 'client' ? (
        <LeaveMessageBox
          outcome={outcome}
          calleeLabel={calleeLabel}
          engagementId={engagementId}
          ringId={ringId}
          attemptId={attemptId}
        />
      ) : null}

      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row-reverse">
        {copyArm === 'client' && bookInPage ? (
          <Button asChild className="min-h-11 w-full sm:w-auto">
            <Link href={`${casePath}?book=1`} onClick={handleBookInstead}>
              {CALL_NOW_COPY.bookInstead}
            </Link>
          </Button>
        ) : null}
        <Button asChild variant="outline" className="min-h-11 w-full sm:w-auto">
          <Link href={casePath}>{CALL_NOW_COPY.backToCase}</Link>
        </Button>
      </div>
    </div>
  );
}
