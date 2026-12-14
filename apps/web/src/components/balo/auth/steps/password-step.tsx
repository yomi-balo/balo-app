'use client';

import { useCallback, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, Loader2, Mail, Pencil } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Form, FormField, FormItem, FormControl, FormMessage } from '@/components/ui/form';
import { Button } from '@/components/ui/button';
import { InputPassword } from '@/components/enhanced/input-password';
import { ShimmerButton } from '@/components/magicui/shimmer-button';
import { AuthHeader } from '../auth-header';
import { reportAuthActionFailure } from '../report-auth-action-failure';
import { sendSignInCodeAction, signInAction } from '@/lib/auth/actions';
import { track, AUTH_EVENTS, analytics } from '@/lib/analytics';
import { forgetSetupIntent } from '@/lib/stripe/setup-intent-return';
import { signInSchema, type SignInFormData } from '../schemas';

interface PasswordStepProps {
  email: string;
  formError: string | null;
  /** An already-onboarded account is sent here after sign-in. Validated by the caller. */
  returnTo?: string;
  onSuccess: () => void;
  onForgotPassword: () => void;
  /** The emailed sign-in code was requested; the caller moves to the code step. */
  onSignInCodeSent: () => void;
  onCreateAccount: () => void;
  onBack: () => void;
  onError: (error: string) => void;
}

export function PasswordStep({
  email,
  formError,
  returnTo,
  onSuccess,
  onForgotPassword,
  onSignInCodeSent,
  onCreateAccount,
  onBack,
  onError,
}: Readonly<PasswordStepProps>): React.JSX.Element {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSendingCode, setIsSendingCode] = useState(false);

  const form = useForm<SignInFormData>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email, password: '' },
  });

  const onSubmit = async (data: SignInFormData): Promise<void> => {
    setIsSubmitting(true);
    try {
      const result = await signInAction(data);
      if (result.success) {
        // FIX ROUND 1 F5 (security S4) — the tab-scoped SetupIntent binding
        // (`@/lib/stripe/setup-intent-return`) is bound to the TAB, not to the session that
        // wrote it. `useLogout`'s `forgetSetupIntent()` call closes the explicit sign-OUT half
        // of the shared-machine false-paint (BAL-529 §C): A starts a capture, signs out, the tab
        // stays open. But a SESSION-EXPIRY teardown never runs any client code at all —
        // `clearMiddlewareSession` (middleware.ts) tears the session down server-side on decode
        // failure and redirects to `/login`, so A's binding survives untouched in that tab's
        // sessionStorage. Clearing it here, on the SIGN-IN success that starts B's session,
        // closes that remaining path too: a binding is meaningless to a session that did not
        // create it, whichever way the PREVIOUS session ended.
        //
        // ⚠⚠ FIX ROUND 2 G2 — this call covers ONLY this one path (email/password sign-in). It
        // is NOT a complete closure of the shared-machine scenario: OAuth sign-in
        // (`social-auth-buttons.tsx` → the `/api/auth/callback` route's `createSession`),
        // sign-up (`sign-up.ts`'s `session.save()`) and email verification
        // (`verify-email.ts`'s `session.save()`) all establish B's session with NO client code
        // running and none of them clears this binding. See `use-logout.ts`'s docblock for the
        // full, corrected accounting — an earlier version of THIS comment claimed "no third gap
        // currently known", which was false.
        forgetSetupIntent();
        track(AUTH_EVENTS.LOGIN_COMPLETED, {
          method: 'email',
          is_returning_user: !result.data?.needsOnboarding,
        });
        analytics.identify(result.data?.userId ?? '', {
          email: result.data?.email,
          active_mode: result.data?.activeMode,
          platform_role: result.data?.platformRole,
        });
        if (result.data?.needsOnboarding) {
          router.push('/onboarding');
        } else if (returnTo) {
          router.push(returnTo);
        }
        onSuccess();
      } else {
        track(AUTH_EVENTS.LOGIN_FAILED, {
          method: 'email',
          error_message: result.error,
        });
        onError(result.error);
      }
    } catch (error) {
      const message = reportAuthActionFailure(error, 'sign_in');
      track(AUTH_EVENTS.LOGIN_FAILED, { method: 'email', error_message: message });
      onError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendCode = useCallback(async (): Promise<void> => {
    setIsSendingCode(true);
    try {
      const result = await sendSignInCodeAction({ email });
      if (result.ok) {
        track(AUTH_EVENTS.SIGN_IN_CODE_REQUESTED, { resend: false });
        onSignInCodeSent();
      } else {
        onError(
          result.error === 'rate_limited'
            ? 'Too many attempts. Wait a few minutes, then try again.'
            : 'Enter a valid email address.'
        );
      }
    } catch (error) {
      onError(reportAuthActionFailure(error, 'sign_in_code_send'));
    } finally {
      setIsSendingCode(false);
    }
  }, [email, onError, onSignInCodeSent]);

  const handleSendCodeClick = useCallback((): void => {
    handleSendCode().catch(() => {
      // handleSendCode reports its own failures.
    });
  }, [handleSendCode]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start">
        <button
          type="button"
          onClick={onBack}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -ml-1 rounded-sm p-1 transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
          aria-label="Back to email"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
      </div>

      <AuthHeader
        title="Welcome back"
        subtitle="Enter your password, or get a sign-in code by email"
      />

      {/* Email pill display */}
      <div className="bg-muted/50 flex items-center justify-between rounded-lg px-4 py-3">
        <span className="text-foreground text-sm font-medium">{email}</span>
        <button
          type="button"
          onClick={onBack}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring rounded-sm p-1 transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
          aria-label="Change email"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          {/* Hidden email field for password managers */}
          <input type="hidden" name="email" value={email} autoComplete="email" />

          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <InputPassword
                    label="Password"
                    autoComplete="current-password"
                    disabled={isSubmitting}
                    autoFocus
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className="flex justify-end">
            <button
              type="button"
              onClick={onForgotPassword}
              className="text-primary hover:text-primary/80 focus-visible:ring-ring rounded-sm text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              Forgot password?
            </button>
          </div>

          {formError && (
            <p className="text-destructive text-center text-sm" role="alert">
              {formError}
            </p>
          )}

          <ShimmerButton
            type="submit"
            disabled={isSubmitting}
            className="h-11 w-full rounded-lg text-sm font-medium"
            shimmerColor="rgba(255, 255, 255, 0.15)"
            background="var(--primary)"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Signing in...
              </>
            ) : (
              'Sign In'
            )}
          </ShimmerButton>
        </form>
      </Form>

      <Button
        type="button"
        variant="outline"
        className="h-11 w-full rounded-lg"
        disabled={isSendingCode || isSubmitting}
        onClick={handleSendCodeClick}
      >
        {isSendingCode ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Sending code...
          </>
        ) : (
          <>
            <Mail className="h-4 w-4" />
            Email me a sign-in code
          </>
        )}
      </Button>

      <p className="text-muted-foreground text-center text-sm">
        Don&apos;t have an account?{' '}
        <button
          type="button"
          onClick={onCreateAccount}
          className="text-primary hover:text-primary/80 focus-visible:ring-ring rounded-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          Create one
        </button>
      </p>
    </div>
  );
}
