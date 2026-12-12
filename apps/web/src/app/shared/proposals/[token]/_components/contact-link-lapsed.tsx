'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import { Clock, Loader2, MailCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/layout/logo';
import { requestFreshContactLink } from '../_actions/refresh-contact-link';

interface ContactLinkLapsedProps {
  token: string;
  /** The bound address with its local part hidden; the only form of it this page shows. */
  maskedEmail: string;
}

/**
 * The contact's link has lapsed or been replaced by a resend. Never a dead end: they can ask for
 * a fresh link, which is always emailed to the address the proposal was sent to and never to
 * one typed here.
 */
export function ContactLinkLapsed({
  token,
  maskedEmail,
}: Readonly<ContactLinkLapsedProps>): React.JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sent = sentTo !== null;

  useEffect(() => {
    if (sent) headingRef.current?.focus();
  }, [sent]);

  const handleSend = useCallback(async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      const result = await requestFreshContactLink({ token });
      if (result.ok) {
        setSentTo(result.maskedEmail);
        toast.success('We sent a fresh link');
      } else {
        setError(result.message);
      }
    } catch (error_) {
      Sentry.captureException(error_);
      setError("We couldn't send a fresh link. Try again in a moment.");
    }
    setBusy(false);
  }, [token]);

  const Icon = sent ? MailCheck : Clock;

  return (
    <div className="flex flex-col items-center px-4 pt-6">
      <div className="mb-6">
        <Logo asLink={false} height={24} />
      </div>
      <div className="border-border bg-card flex w-full max-w-md flex-col items-center rounded-2xl border p-8 text-center">
        <span
          aria-hidden="true"
          className="border-border bg-muted/40 text-muted-foreground mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border"
        >
          <Icon className="h-6 w-6" />
        </span>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-foreground text-xl font-semibold outline-none"
        >
          {sent ? 'Check your email' : 'This link has stopped working'}
        </h1>
        <p className="text-muted-foreground mt-2 max-w-sm text-sm leading-relaxed">
          {sent ? (
            <>
              We sent a fresh link to{' '}
              <span className="text-foreground font-semibold">{sentTo}</span>. It opens the latest
              version of the proposal.
            </>
          ) : (
            <>
              Links to a proposal stop working after a while, or when a new one is sent. We can
              email a fresh link to{' '}
              <span className="text-foreground font-semibold">{maskedEmail}</span>, the address this
              proposal was sent to.
            </>
          )}
        </p>

        {error !== null && (
          <div
            role="alert"
            className="border-destructive/25 bg-destructive/10 text-destructive mt-4 w-full max-w-sm rounded-lg border px-3 py-2.5 text-left text-sm"
          >
            {error}
          </div>
        )}

        <div className="mt-7 flex w-full max-w-sm flex-col gap-3">
          <Button
            type="button"
            variant={sent ? 'outline' : 'default'}
            size="lg"
            className="min-h-11 w-full"
            disabled={busy}
            onClick={handleSend}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {sent ? 'Send it again' : 'Email me a fresh link'}
          </Button>
        </div>

        <p className="text-muted-foreground mt-6 text-xs">
          Not the right person? Ask whoever sent you the proposal to share it with you.
        </p>
      </div>
    </div>
  );
}
