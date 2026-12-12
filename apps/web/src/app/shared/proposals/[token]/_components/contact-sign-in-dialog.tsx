'use client';

import { useCallback, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import { Loader2 } from 'lucide-react';
import type { ContactLanding } from '@balo/shared/project-requests';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { LEGAL_DOCUMENT_META } from '@/lib/legal/legal-catalog';
import { PROJECT_TERMS_PAGE_PATH } from '@/lib/legal/project-terms-versions';
import { sendContactSignInCode, startContactOAuth } from '../_actions/contact-sign-in';
import { ContactCodeStep } from './contact-code-step';
import {
  SIGN_IN_NOTE,
  additionalTermsClause,
  browserTimezone,
  codeCtaLabel,
  dialogHeading,
  dialogKindOf,
  dialogLead,
  signInAsLine,
  type ContactDialogKind,
  type ContactViewSummary,
} from './contact-copy';

type Busy = 'google' | 'microsoft' | 'code' | null;

const LINK_CLASS =
  'text-foreground hover:text-primary focus-visible:ring-ring rounded-sm underline underline-offset-2 focus-visible:ring-2 focus-visible:outline-none';

interface ContactSignInDialogProps {
  /** The action being signed in for, or null while the dialog is closed. */
  landing: ContactLanding | null;
  summary: ContactViewSummary;
  onClose: () => void;
}

interface ChooseStepProps {
  kind: ContactDialogKind;
  landing: ContactLanding;
  summary: ContactViewSummary;
  /** The terms tick as last set, so Back from the code step returns to it ticked. */
  termsAgreed: boolean;
  onCode: (termsAgreed: boolean) => void;
}

function TermsOfUseLine(): React.JSX.Element {
  return (
    <p className="text-muted-foreground text-xs leading-relaxed">
      By continuing, you agree to Balo&apos;s{' '}
      <a
        href={LEGAL_DOCUMENT_META['user-terms'].pagePath}
        target="_blank"
        rel="noopener noreferrer"
        className={LINK_CLASS}
      >
        Terms of Use
        <span className="sr-only"> (opens in a new tab)</span>
      </a>{' '}
      and{' '}
      <a
        href={LEGAL_DOCUMENT_META['privacy-policy'].pagePath}
        target="_blank"
        rel="noopener noreferrer"
        className={LINK_CLASS}
      >
        Privacy Policy
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      .
    </p>
  );
}

function AcceptTick({
  summary,
  checked,
  onCheckedChange,
}: Readonly<{
  summary: ContactViewSummary;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}>): React.JSX.Element {
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id="contact-accept-terms"
        checked={checked}
        onCheckedChange={(value) => onCheckedChange(value === true)}
        className="mt-0.5"
      />
      <label htmlFor="contact-accept-terms" className="text-foreground text-sm leading-relaxed">
        I agree, for {summary.companyName}, to the{' '}
        <a
          href={PROJECT_TERMS_PAGE_PATH}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK_CLASS}
        >
          Balo Project T&amp;Cs
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        {additionalTermsClause(summary.expertFirstName, summary.additionalTermCount)}.
      </label>
    </div>
  );
}

function ChooseStep({
  kind,
  landing,
  summary,
  termsAgreed,
  onCode,
}: Readonly<ChooseStepProps>): React.JSX.Element {
  const [agreed, setAgreed] = useState(termsAgreed);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const needsTick = kind === 'accept';
  const locked = needsTick && !agreed;

  const handleProvider = useCallback(
    async (provider: 'google' | 'microsoft'): Promise<void> => {
      setError(null);
      setBusy(provider);
      try {
        // A successful start redirects the browser to the provider and does not return.
        const result = await startContactOAuth({
          token: summary.token,
          action: landing,
          provider,
          termsAgreed: needsTick ? agreed : undefined,
          timezone: browserTimezone(),
        });
        setError(result.message);
      } catch (error_) {
        Sentry.captureException(error_);
        setError('We could not sign you in. Try again.');
      }
      setBusy(null);
    },
    [summary.token, landing, needsTick, agreed]
  );

  const handleCode = useCallback(async (): Promise<void> => {
    setError(null);
    setBusy('code');
    try {
      const result = await sendContactSignInCode({ token: summary.token });
      if (result.ok) {
        onCode(agreed);
      } else {
        setError(result.message);
      }
    } catch (error_) {
      Sentry.captureException(error_);
      setError('We could not send a code. Try again.');
    }
    setBusy(null);
  }, [summary.token, agreed, onCode]);

  const disabled = locked || busy !== null;

  return (
    <div className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{dialogHeading(kind, summary.expertFirstName)}</DialogTitle>
        <DialogDescription>{dialogLead(kind, summary)}</DialogDescription>
      </DialogHeader>

      {needsTick && <AcceptTick summary={summary} checked={agreed} onCheckedChange={setAgreed} />}

      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground text-sm">
          {signInAsLine(kind)}{' '}
          <span className="text-foreground font-semibold">{summary.recipientEmail}</span>
        </p>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="min-h-11 w-full"
          disabled={disabled}
          onClick={() => handleProvider('google')}
        >
          {busy === 'google' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Continue with Google
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="min-h-11 w-full"
          disabled={disabled}
          onClick={() => handleProvider('microsoft')}
        >
          {busy === 'microsoft' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Continue with Microsoft
        </Button>
        <Button
          type="button"
          size="lg"
          className="min-h-11 w-full"
          disabled={disabled}
          onClick={handleCode}
        >
          {busy === 'code' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Email me a code
        </Button>
        {locked && <p className="text-muted-foreground text-sm">Tick the box above first.</p>}
        {error !== null && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <TermsOfUseLine />
      </div>

      <p className="text-muted-foreground border-border border-t pt-3 text-xs leading-relaxed">
        {SIGN_IN_NOTE}
      </p>
    </div>
  );
}

function DialogBody({
  landing,
  summary,
}: Readonly<{ landing: ContactLanding; summary: ContactViewSummary }>): React.JSX.Element {
  const kind = dialogKindOf(landing);
  const [step, setStep] = useState<'choose' | 'code'>('choose');
  const [termsAgreed, setTermsAgreed] = useState(false);

  const handleCode = useCallback((agreed: boolean) => {
    setTermsAgreed(agreed);
    setStep('code');
  }, []);
  const handleBack = useCallback(() => setStep('choose'), []);

  if (step === 'code') {
    return (
      <ContactCodeStep
        token={summary.token}
        action={landing}
        email={summary.recipientEmail}
        termsAgreed={termsAgreed}
        ctaLabel={codeCtaLabel(kind)}
        onBack={handleBack}
      />
    );
  }
  return (
    <ChooseStep
      kind={kind}
      landing={landing}
      summary={summary}
      termsAgreed={termsAgreed}
      onCode={handleCode}
    />
  );
}

/**
 * The sign-in card a signed-out contact sees when they act on the proposal. Accept shows the
 * terms tick, which gates every sign-in button (dialog 5); the other landings sign in only
 * (dialog 4b). Sign-in is Google, Microsoft or an emailed code, always as the address the link
 * is bound to. The body remounts per open, so each open starts on the first step.
 */
export function ContactSignInDialog({
  landing,
  summary,
  onClose,
}: Readonly<ContactSignInDialogProps>): React.JSX.Element {
  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open) onClose();
    },
    [onClose]
  );
  return (
    <Dialog open={landing !== null} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        {landing !== null && <DialogBody key={landing} landing={landing} summary={summary} />}
      </DialogContent>
    </Dialog>
  );
}
