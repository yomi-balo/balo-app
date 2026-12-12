'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ContactLanding } from '@balo/shared/project-requests';
import { Button } from '@/components/ui/button';
import { DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { sendContactSignInCode, verifyContactSignInCode } from '../_actions/contact-sign-in';
import { browserTimezone } from './contact-copy';

interface ContactCodeStepProps {
  token: string;
  action: ContactLanding;
  email: string;
  /** Whether the accept tick was ticked; only an accept sign-in sends it. */
  termsAgreed: boolean;
  ctaLabel: string;
  onBack: () => void;
}

/**
 * The second step of the sign-in dialogs (rendered inside the dialog, which names it): the contact types the six-digit code emailed to the
 * address the link is bound to. A correct code signs them in and lands them on the in-app page
 * with their chosen action open.
 */
export function ContactCodeStep({
  token,
  action,
  email,
  termsAgreed,
  ctaLabel,
  onBack,
}: Readonly<ContactCodeStepProps>): React.JSX.Element {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const handleVerify = useCallback(
    async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();
      setError(null);
      setVerifying(true);
      try {
        const result = await verifyContactSignInCode({
          token,
          code,
          action,
          termsAgreed,
          timezone: browserTimezone(),
        });
        if (result.ok) {
          router.push(result.redirectTo);
          return;
        }
        setError(result.message);
      } catch (error_) {
        Sentry.captureException(error_);
        setError('We could not sign you in. Try again.');
      }
      setVerifying(false);
    },
    [token, code, action, termsAgreed, router]
  );

  const handleResend = useCallback(async (): Promise<void> => {
    setError(null);
    setResending(true);
    try {
      const result = await sendContactSignInCode({ token });
      if (result.ok) {
        toast.success('We sent a new code');
      } else {
        setError(result.message);
      }
    } catch (error_) {
      Sentry.captureException(error_);
      setError('We could not send a new code. Try again.');
    }
    setResending(false);
  }, [token]);

  const busy = verifying || resending;

  return (
    <form onSubmit={handleVerify} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1">
        <DialogTitle ref={headingRef} tabIndex={-1} className="outline-none">
          Check your email
        </DialogTitle>
        <DialogDescription>
          We sent a 6-digit code to <span className="text-foreground font-semibold">{email}</span>.
          It works for 10 minutes.
        </DialogDescription>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="contact-code">Code</Label>
        <Input
          id="contact-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={8}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          aria-invalid={error === null ? undefined : true}
          aria-describedby={error === null ? undefined : 'contact-code-error'}
          className="h-11 text-center text-lg tracking-[0.3em]"
        />
      </div>

      {error !== null && (
        <p id="contact-code-error" role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}

      <Button
        type="submit"
        size="lg"
        className="min-h-11 w-full"
        disabled={busy || code.length < 6}
      >
        {verifying && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {ctaLabel}
      </Button>

      <div className="flex justify-between gap-3 text-sm">
        <button
          type="button"
          onClick={onBack}
          disabled={busy}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring min-h-11 rounded-sm underline underline-offset-2 focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
        >
          Back
        </button>
        <button
          type="button"
          onClick={handleResend}
          disabled={busy}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring min-h-11 rounded-sm underline underline-offset-2 focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
        >
          {resending ? 'Sending…' : 'Send a new code'}
        </button>
      </div>
    </form>
  );
}
