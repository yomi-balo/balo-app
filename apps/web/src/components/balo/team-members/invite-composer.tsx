'use client';

import { useCallback, useId, useRef, useState, useTransition } from 'react';
import * as Sentry from '@sentry/nextjs';
import { AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import {
  checkInviteAddresses,
  inviteRefusalMessage,
  parseInviteAddresses,
  type InviteRefusal,
  type InviteRefusalReason,
} from '@balo/shared/parties';
import type { PartyInviteSurface } from '@balo/analytics/events';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PARTY_INVITE_EVENTS, track } from '@/lib/analytics';
import { sendPartyInvites } from '@/lib/actions/team-members/send-party-invites';
import type { TeamMembersDto } from '@/lib/team-members/types';
import { cn } from '@/lib/utils';
import { inviteHint } from './members-format';

type TrackedReason = 'malformed' | 'outside_domain' | 'already_member' | 'already_invited';

const TRACKED_REASONS: ReadonlySet<InviteRefusalReason> = new Set([
  'malformed',
  'outside_domain',
  'already_member',
  'already_invited',
]);

function isTrackedReason(reason: InviteRefusalReason | undefined): reason is TrackedReason {
  return reason !== undefined && TRACKED_REASONS.has(reason);
}

const SEND_ERROR = 'We couldn’t send that invite. Nothing went out, so try again.';

interface InviteComposerProps {
  party: TeamMembersDto['party'];
  partyName: string;
  partyId: string;
  joinMode: TeamMembersDto['joinMode'];
  /** The team's live domains. */
  domains: readonly string[];
  members: readonly { email: string; name: string }[];
  /** Addresses that already have an invite waiting. */
  waitingEmails: readonly string[];
  /** Where the composer is shown; tags the invite analytics. */
  surface: PartyInviteSurface;
  /** The field stands open with no panel around it (inside the "just you" invitation). */
  bare?: boolean;
  autoFocus?: boolean;
  onCancel?: () => void;
  onSent: (emails: string[]) => void;
}

/** Parse the field and check it against the team; null refusal means every address may be sent. */
function checkField(
  value: string,
  {
    domains,
    members,
    waitingEmails,
  }: Pick<InviteComposerProps, 'domains' | 'members' | 'waitingEmails'>
): { emails: string[]; refusal: InviteRefusal | null } {
  const emails = parseInviteAddresses(value);
  return { emails, refusal: checkInviteAddresses({ emails, domains, members, waitingEmails }) };
}

function sentToast(emails: readonly string[]): string {
  const [only] = emails;
  return emails.length === 1 && only !== undefined
    ? `Invite sent to ${only}`
    : `${emails.length} invites sent`;
}

/**
 * One field, one button. Accepts one address or several (commas or spaces) on the team's own
 * domains, and sends nothing unless every address passes. A refusal reads inline against the
 * field and the typed value stays, so fixing it is one edit.
 */
export function InviteComposer(props: Readonly<InviteComposerProps>): React.JSX.Element {
  const { party, partyName, partyId, joinMode, domains, bare = false, autoFocus = false } = props;
  const { onCancel, onSent, surface } = props;
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();
  const fieldId = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  const noteId = useId();

  const reportRefusal = useCallback(
    (reason: InviteRefusalReason | undefined, message: string) => {
      setError(message);
      if (isTrackedReason(reason)) {
        track(PARTY_INVITE_EVENTS.REJECTED_INLINE, { party_type: party, reason, surface });
      }
    },
    [party, surface]
  );

  const send = useCallback(
    async (emails: string[]): Promise<void> => {
      try {
        const result = await sendPartyInvites({ partyType: party, partyId, emails, surface });
        if (!result.success) {
          reportRefusal(result.reason, result.error);
          return;
        }
        setValue('');
        toast.success(sentToast(result.sent));
        fieldRef.current?.focus();
        onSent(result.sent);
      } catch (error_) {
        Sentry.captureException(error_);
        setError(SEND_ERROR);
      }
    },
    [party, partyId, surface, onSent, reportRefusal]
  );

  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (pending) return;
      const { emails, refusal } = checkField(value, props);
      if (refusal !== null) {
        reportRefusal(refusal.reason, inviteRefusalMessage(refusal, domains));
        return;
      }
      setError('');
      startTransition(() => send(emails));
    },
    [pending, value, props, domains, reportRefusal, send]
  );

  const handleChange = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    setValue(event.target.value);
    setError('');
  }, []);

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-label="Invite by email"
      className={cn(
        bare
          ? 'mx-auto max-w-[460px] text-left'
          : 'border-border bg-muted/60 mb-2 rounded-2xl border px-4 py-3.5'
      )}
    >
      <div className="flex flex-wrap items-end gap-2.5">
        <div className="flex min-w-[200px] flex-1 flex-col gap-1.5">
          <label htmlFor={fieldId} className="text-muted-foreground text-xs font-semibold">
            Work email
          </label>
          <Input
            id={fieldId}
            ref={fieldRef}
            type="text"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
            autoFocus={autoFocus}
            value={value}
            onChange={handleChange}
            placeholder={`name@${domains[0] ?? ''}`}
            aria-invalid={error !== ''}
            aria-describedby={noteId}
          />
        </div>
        <div className="flex w-full gap-1.5 sm:w-auto">
          {onCancel && (
            <Button
              type="button"
              variant="ghost"
              onClick={onCancel}
              className="flex-1 sm:flex-none"
            >
              Cancel
            </Button>
          )}
          <Button type="submit" disabled={pending} className="flex-1 sm:flex-none">
            {pending ? 'Sending…' : 'Send invite'}
          </Button>
        </div>
      </div>
      {error === '' ? (
        <p id={noteId} className="text-muted-foreground mt-2 text-[12.5px] leading-relaxed">
          {inviteHint(party, partyName, joinMode)} Separate several addresses with commas.
        </p>
      ) : (
        <p
          id={noteId}
          role="alert"
          className="text-destructive-strong mt-2 flex items-start gap-1.5 text-[12.5px] leading-relaxed"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-none" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </form>
  );
}
