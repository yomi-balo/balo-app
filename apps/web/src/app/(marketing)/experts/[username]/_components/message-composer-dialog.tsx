'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { Clock, Loader2, Send } from 'lucide-react';
import { expertReplyLine } from '@balo/shared/experts';
import { track, CASE_MESSAGING_EVENTS, type ExpertMessageComposerSource } from '@/lib/analytics';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { openCaseByMessageAction } from '@/lib/cases/actions/open-case-by-message';
import {
  OPEN_CASE_FAILURE_COPY,
  OPEN_CASE_TITLE_MAX,
  validateOpenCaseFields,
  type OpenCaseByMessageFieldErrors,
} from '@/lib/cases/open-case-by-message-schema';

export interface MessageComposerExpert {
  expertProfileId: string;
  firstName: string;
  headline: string | null;
  /** The agency the expert works through, or null for an independent expert. */
  agencyName: string | null;
  avatarUrl: string | null;
  initials: string;
}

interface MessageComposerDialogProps {
  open: boolean;
  onClose: () => void;
  /** Where the composer was opened from, for the open event. */
  source: ExpertMessageComposerSource;
  expert: MessageComposerExpert;
  /** Whether the expert can be booked, recorded on the sent event. */
  bookable: boolean;
}

/**
 * The message composer: a client writes a title and a first message to an expert. Sending opens
 * a case with that message and lands the client on it. Validation runs on Send and keeps what
 * was typed; a refusal from the server leaves the dialog open with its reason in a toast.
 */
export function MessageComposerDialog({
  open,
  onClose,
  source,
  expert,
  bookable,
}: Readonly<MessageComposerDialogProps>): React.JSX.Element {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [tried, setTried] = useState(false);
  const [pending, setPending] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  // One nonce per open: a double-click or retry of the same Send replays one case, while a
  // fresh open is a fresh message.
  const nonceRef = useRef<string>('');
  const { expertProfileId, firstName } = expert;

  useEffect(() => {
    if (!open) return;
    nonceRef.current = crypto.randomUUID();
    track(CASE_MESSAGING_EVENTS.EXPERT_MESSAGE_COMPOSER_OPENED, {
      expert_id: expertProfileId,
      source,
    });
  }, [open, expertProfileId, source]);

  const errors: OpenCaseByMessageFieldErrors = tried
    ? validateOpenCaseFields({ title, message }, firstName)
    : {};

  const handleOpenAutoFocus = useCallback((event: Event) => {
    event.preventDefault();
    titleRef.current?.focus();
  }, []);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next && !pending) onClose();
    },
    [onClose, pending]
  );

  const handleSend = useCallback(async () => {
    setTried(true);
    const found = validateOpenCaseFields({ title, message }, firstName);
    if (found.title !== undefined || found.message !== undefined) return;

    setPending(true);
    try {
      const result = await openCaseByMessageAction({
        expertProfileId,
        title,
        message,
        nonce: nonceRef.current,
      });
      if (!result.ok) {
        toast.error(OPEN_CASE_FAILURE_COPY[result.code]);
        setPending(false);
        return;
      }
      track(CASE_MESSAGING_EVENTS.CASE_MESSAGE_SENT_FIRST, {
        expert_id: expertProfileId,
        bookable,
      });
      toast.success('Message sent');
      // `pending` stays true on success: the dialog hands over to the case page, and Send must
      // not be clickable again in the meantime.
      router.push(`/cases/${result.engagementId}`);
    } catch (error) {
      Sentry.captureException(error);
      toast.error(OPEN_CASE_FAILURE_COPY.failed);
      setPending(false);
    }
  }, [title, message, firstName, expertProfileId, bookable, router]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[520px]" onOpenAutoFocus={handleOpenAutoFocus}>
        <DialogHeader className="border-border/60 flex-row items-center gap-3 border-b px-6 pt-6 pb-4">
          <Avatar className="h-10 w-10 rounded-xl">
            {expert.avatarUrl !== null && <AvatarImage src={expert.avatarUrl} alt="" />}
            <AvatarFallback className="bg-primary/10 text-primary rounded-xl text-sm font-semibold">
              {expert.initials}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-base">Message {firstName}</DialogTitle>
            {expert.headline !== null && (
              <DialogDescription className="truncate text-xs">
                {expert.headline}
                {expert.agencyName === null ? '' : ` @ ${expert.agencyName}`}
              </DialogDescription>
            )}
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-6 py-5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="message-composer-title">
              What do you need help with? <span className="text-destructive">*</span>
            </Label>
            <Input
              id="message-composer-title"
              ref={titleRef}
              value={title}
              maxLength={OPEN_CASE_TITLE_MAX}
              required
              aria-required="true"
              aria-invalid={errors.title !== undefined}
              aria-describedby={
                errors.title === undefined
                  ? 'message-composer-title-count'
                  : 'message-composer-title-err message-composer-title-count'
              }
              onChange={(event) => setTitle(event.target.value)}
              disabled={pending}
            />
            <div className="flex items-start justify-between gap-3">
              {errors.title === undefined ? (
                <span />
              ) : (
                <p id="message-composer-title-err" className="text-destructive text-[13px]">
                  {errors.title}
                </p>
              )}
              <span
                id="message-composer-title-count"
                className="text-muted-foreground ml-auto text-[13px] tabular-nums"
              >
                {title.length}/{OPEN_CASE_TITLE_MAX}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="message-composer-body">
              Message <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="message-composer-body"
              className="min-h-32"
              value={message}
              required
              aria-required="true"
              aria-invalid={errors.message !== undefined}
              aria-describedby="message-composer-body-hint"
              onChange={(event) => setMessage(event.target.value)}
              disabled={pending}
            />
            {errors.message === undefined ? (
              <p id="message-composer-body-hint" className="text-muted-foreground text-[13px]">
                Your org, what you’ve tried, and when you’d like to talk.
              </p>
            ) : (
              <p id="message-composer-body-hint" className="text-destructive text-[13px]">
                {errors.message}
              </p>
            )}
          </div>
        </div>

        <div className="border-border/60 flex items-center justify-between gap-3 border-t px-6 py-4">
          <span className="text-muted-foreground flex items-center gap-1.5 text-[13px]">
            <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {expertReplyLine(firstName)}
          </span>
          <Button type="button" onClick={handleSend} disabled={pending}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="size-4" aria-hidden="true" />
            )}
            Send message
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
