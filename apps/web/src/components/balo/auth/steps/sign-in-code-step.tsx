'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Loader2, Mail } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AuthHeader } from '../auth-header';
import { VerificationCodeInput } from '../verification-code-input';
import { reportAuthActionFailure } from '../report-auth-action-failure';
import { sendSignInCodeAction, verifySignInCodeAction } from '@/lib/auth/actions';
import { resolveErrorMessage } from '@/lib/auth/auth-error-copy';
import { track, AUTH_EVENTS, analytics } from '@/lib/analytics';
import { forgetSetupIntent } from '@/lib/stripe/setup-intent-return';

const RESEND_DELAY_SECONDS = 30;

const ACCOUNT_EXISTS_COPY =
  resolveErrorMessage('account_exists') ?? 'An account with this email already exists.';

type Refusal = 'validation' | 'rate_limited' | 'invalid_code' | 'account_exists' | 'failed';

const REFUSAL_COPY: Record<Refusal, string> = {
  validation: 'Enter the 6-digit code from the email.',
  invalid_code: "That code didn't work or has expired. Check it, or send a new one.",
  rate_limited: 'Too many attempts. Wait a few minutes, then try again.',
  account_exists: ACCOUNT_EXISTS_COPY,
  failed: "We couldn't sign you in. Try again, or use your password.",
};

interface SignInCodeStepProps {
  email: string;
  formError: string | null;
  /** The in-app path the visitor is signing in from; the server decides whether it is kept. */
  returnTo?: string;
  onSuccess: () => void;
  onError: (error: string) => void;
  onBack: () => void;
  onCreateAccount: () => void;
}

export function SignInCodeStep({
  email,
  formError,
  returnTo,
  onSuccess,
  onError,
  onBack,
  onCreateAccount,
}: Readonly<SignInCodeStepProps>): React.JSX.Element {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [noAccount, setNoAccount] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(RESEND_DELAY_SECONDS);
  const codeRef = useRef<HTMLDivElement>(null);
  // The digit inputs are disabled while a code is checked, which drops focus; it returns once they
  // are enabled again.
  const refocusRef = useRef(false);

  const focusFirstDigit = useCallback((): void => {
    codeRef.current?.querySelector('input')?.focus();
  }, []);

  useEffect(() => {
    if (!isSubmitting && refocusRef.current) {
      refocusRef.current = false;
      focusFirstDigit();
    }
  }, [isSubmitting, focusFirstDigit]);

  useEffect(() => {
    if (secondsLeft <= 0) return undefined;
    const timer = setTimeout(() => setSecondsLeft((current) => current - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft]);

  const handleVerify = useCallback(
    async (enteredCode: string): Promise<void> => {
      if (isSubmitting) return;
      setIsSubmitting(true);
      setNoAccount(false);
      try {
        const result = await verifySignInCodeAction({
          email,
          code: enteredCode,
          returnTo,
        });

        if (result.ok) {
          // A sign-in that starts this session ends any capture the tab bound for a previous one.
          forgetSetupIntent();
          track(AUTH_EVENTS.LOGIN_COMPLETED, {
            method: 'email_code',
            is_returning_user: !result.needsOnboarding,
          });
          analytics.identify(result.userId, {
            email: result.email,
            active_mode: result.activeMode,
            platform_role: result.platformRole,
          });
          if (result.redirectTo !== null) router.push(result.redirectTo);
          onSuccess();
          return;
        }

        track(AUTH_EVENTS.LOGIN_FAILED, { method: 'email_code', error_message: result.error });
        refocusRef.current = true;
        setCode('');
        if (result.error === 'no_account') {
          setNoAccount(true);
          onError('');
        } else {
          onError(REFUSAL_COPY[result.error]);
        }
      } catch (error) {
        const message = reportAuthActionFailure(error, 'sign_in_code_verify');
        track(AUTH_EVENTS.LOGIN_FAILED, { method: 'email_code', error_message: message });
        refocusRef.current = true;
        setCode('');
        onError(message);
      } finally {
        setIsSubmitting(false);
      }
    },
    [email, isSubmitting, onError, onSuccess, returnTo, router]
  );

  const handleResend = useCallback(async (): Promise<void> => {
    if (isResending) return;
    setIsResending(true);
    setNoAccount(false);
    try {
      const result = await sendSignInCodeAction({ email });
      if (result.ok) {
        track(AUTH_EVENTS.SIGN_IN_CODE_REQUESTED, { resend: true });
        toast.success('If that address has an account, a new code is on its way');
        onError('');
        setCode('');
        setSecondsLeft(RESEND_DELAY_SECONDS);
        focusFirstDigit();
      } else {
        onError(REFUSAL_COPY[result.error]);
      }
    } catch (error) {
      onError(reportAuthActionFailure(error, 'sign_in_code_send'));
    } finally {
      setIsResending(false);
    }
  }, [email, isResending, onError, focusFirstDigit]);

  const handleResendClick = useCallback((): void => {
    handleResend().catch(() => {
      // handleResend reports its own failures.
    });
  }, [handleResend]);

  const handleVerifyClick = useCallback((): void => {
    handleVerify(code).catch(() => {
      // handleVerify reports its own failures.
    });
  }, [handleVerify, code]);

  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <div className="flex w-full items-center">
        <button
          type="button"
          onClick={onBack}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -ml-1 rounded-sm p-1 transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
          aria-label="Back to password"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
      </div>

      <div className="bg-primary/10 flex h-14 w-14 items-center justify-center rounded-full">
        <Mail className="text-primary h-7 w-7" />
      </div>

      <AuthHeader
        title="Check your email"
        subtitle={`If ${email} has a Balo account, we've sent it a 6-digit sign-in code.`}
      />

      <div ref={codeRef} className="flex justify-center">
        <VerificationCodeInput
          value={code}
          onChange={setCode}
          onComplete={handleVerify}
          disabled={isSubmitting}
          autoFocus
        />
      </div>

      <Button
        type="button"
        className="w-full"
        onClick={handleVerifyClick}
        disabled={code.length !== 6 || isSubmitting}
      >
        {isSubmitting ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Verifying...
          </>
        ) : (
          'Verify'
        )}
      </Button>

      {isSubmitting && (
        <p className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
          <Loader2 className="h-4 w-4 animate-spin" />
          Signing you in...
        </p>
      )}

      {noAccount && (
        <p className="text-destructive text-center text-sm" role="alert">
          There&apos;s no Balo account for {email} yet.{' '}
          <button
            type="button"
            onClick={onCreateAccount}
            className="text-primary hover:text-primary/80 focus-visible:ring-ring rounded-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            Create one
          </button>
        </p>
      )}

      {formError && (
        <p className="text-destructive text-center text-sm" role="alert">
          {formError}
        </p>
      )}

      <p className="text-muted-foreground text-sm">
        Didn&apos;t receive the code?{' '}
        {secondsLeft > 0 ? (
          <span>You can ask for a new one in {secondsLeft}s</span>
        ) : (
          <button
            type="button"
            onClick={handleResendClick}
            disabled={isResending}
            className="text-primary hover:text-primary/80 focus-visible:ring-ring rounded-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-50"
          >
            Resend code
          </button>
        )}
      </p>
    </div>
  );
}
