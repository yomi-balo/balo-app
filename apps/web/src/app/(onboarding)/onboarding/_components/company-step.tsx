'use client';

import { forwardRef, useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, Loader2 } from 'lucide-react';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Button } from '@/components/ui/button';
import { InputFloating } from '@/components/enhanced/input-floating';
import { ShimmerButton } from '@/components/magicui/shimmer-button';
import {
  resolveOnboardingCompanyAction,
  nameWorkspaceAndCompleteAction,
  joinMatchedCompanyAction,
  requestJoinCompanyAction,
  completeOnboardingAction,
  type ResolveOnboardingCompanyResult,
} from '@/lib/auth/actions';
import type { AuthMethodSignal } from '@/lib/auth/auth-method';
import { companyWorkspaceSchema, type CompanyWorkspaceForm } from '@/lib/auth/company-name-schema';
import { defaultCountryFromTimeZone } from '@/lib/company/company-country';
import { CompanyCountrySelect } from '@/components/balo/company/company-country-select';
import { track, AUTH_EVENTS, ONBOARDING_EVENTS, DOMAIN_JOIN_EVENTS } from '@/lib/analytics';
import { forgetPendingHomeProject } from '@/lib/marketing/pending-home-project';
import type { InvitedCompanyView } from '@/lib/party-invites/types';
import { DomainJoinPending } from './domain-join-pending';
import { InvitedJoinStep } from './invited-join-step';

type Phase = 'resolving' | 'create' | 'join' | 'pending' | 'invited';

type JoinCompany = { name: string; memberCount: number; joinMode: 'auto' | 'request' };

function createHelperCopy(resolvedStatus: 'new' | 'blocked', wasPrefilled: boolean): string {
  return resolvedStatus === 'new' && wasPrefilled
    ? 'We suggested this from your email — edit if it’s not right.'
    : 'Tell us your company or team name.';
}

interface CompanyStepProps {
  authMethod?: AuthMethodSignal;
  timezone?: string | null;
  stepNumber: number;
  onBack: () => void;
  /** Overrides a terminal redirect, resolved at PUSH TIME (not at mount) so a TTL-backed
   * source can't go stale while the visitor works through the wizard. Returns an allow-listed
   * literal, never user input: the pending apply-intent override (`/expert/apply`, so a visitor
   * who started at the anonymous /expert/apply wizard but picked "Find an Expert" here still
   * lands back on their in-progress application) always wins; `'/'` follows it only when
   * `includeHome` is true AND a signed-out visitor came back from a home project panel sign-up
   * (D6 — the "Explore Balo while you wait" terminal passes `includeHome: false` so it keeps its
   * pre-BAL-582 destination and never returns to `/`). */
  resolveReturnTo?: (opts: { includeHome: boolean }) => string | null;
}

/**
 * BAL-350 onboarding company step (client terminal). Resolves the workspace
 * identity on mount (fail-open) and either renames it (CREATE branch) or, when an
 * actionable domain match exists, offers to JOIN the existing company (JOIN
 * branch — reachable once a same-domain company has been promoted to a shared
 * organization at the onboarding Intent step, BAL-369). Email is read server-side
 * by the resolve action, never passed as a prop.
 */
export const CompanyStep = forwardRef<HTMLHeadingElement, CompanyStepProps>(function CompanyStep(
  { authMethod, timezone, stepNumber, onBack, resolveReturnTo },
  ref
) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('resolving');
  const [resolvedStatus, setResolvedStatus] = useState<'new' | 'blocked'>('new');
  // True only when the create field was actually prefilled — gates the
  // "we suggested this" helper so it never sits under an empty field.
  const [wasPrefilled, setWasPrefilled] = useState(false);
  const [joinCompany, setJoinCompany] = useState<JoinCompany | null>(null);
  const [invite, setInvite] = useState<InvitedCompanyView | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Analytics inputs known only after resolve — kept in refs so they don't
  // re-trigger effects or renders.
  const initialSuggestionRef = useRef('');
  const resolveFailedOpenRef = useRef(false);
  // The email-derived name carried on a `matched` result — prefills the create
  // field when the user escapes the JOIN branch via "This isn't my company".
  const matchedSuggestionRef = useRef('');

  const form = useForm<CompanyWorkspaceForm>({
    resolver: zodResolver(companyWorkspaceSchema),
    defaultValues: { companyName: '', countryCode: '' },
  });

  // BAL-712 — preselect the home market from the browser time zone. Set on mount, never in
  // `defaultValues`: the zone differs between server and client render (SSR mismatch). Any
  // non-Australian zone leaves the required field empty rather than guessing.
  useEffect(() => {
    const preselected = defaultCountryFromTimeZone(
      timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    );
    if (preselected !== null && form.getValues('countryCode') === '') {
      form.setValue('countryCode', preselected);
    }
  }, [form, timezone]);

  // STEP_VIEWED fires once on mount (mirrors every existing step).
  useEffect(() => {
    track(ONBOARDING_EVENTS.STEP_VIEWED, {
      step: 'company',
      step_number: stepNumber,
      auth_method: authMethod,
    });
  }, [stepNumber, authMethod]);

  // Resolve the workspace identity on mount. The action already fails open
  // server-side; this client `catch` is the belt-and-suspenders RPC-level guard.
  useEffect(() => {
    let live = true;
    const applyCreate = (status: 'new' | 'blocked', suggestion: string): void => {
      initialSuggestionRef.current = suggestion;
      setWasPrefilled(suggestion !== '');
      setResolvedStatus(status);
      form.reset({ ...form.getValues(), companyName: suggestion });
      setPhase('create');
    };

    const resolve = async (): Promise<void> => {
      try {
        const result: ResolveOnboardingCompanyResult = await resolveOnboardingCompanyAction();
        if (!live) return;
        switch (result.status) {
          case 'invited':
            matchedSuggestionRef.current = result.suggestion;
            setInvite(result.invite);
            setPhase('invited');
            return;
          case 'matched':
            matchedSuggestionRef.current = result.suggestion;
            setJoinCompany(result.company);
            setPhase('join');
            return;
          default:
            applyCreate(result.status, result.status === 'blocked' ? '' : result.suggestion);
        }
      } catch {
        if (!live) return;
        // Fail open: behave as an unmatched corporate domain, empty prefill.
        resolveFailedOpenRef.current = true;
        applyCreate('new', '');
      }
    };
    resolve().catch(Sentry.captureException);

    return () => {
      live = false;
    };
  }, [form]);

  // Focus the heading once the phase settles (wizard convention — the wizard's
  // own focus effect no-ops while `resolving` has no heading).
  useEffect(() => {
    if (phase === 'resolving') return;
    const timer = setTimeout(() => {
      if (ref && typeof ref === 'object' && 'current' in ref) {
        ref.current?.focus();
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [phase, ref]);

  // Fire the interstitial-viewed event once when the JOIN branch renders. Keyed
  // on phase + joinCompany so it fires on entry and never re-fires on transition
  // to pending / create (both leave `phase !== 'join'`).
  useEffect(() => {
    if (phase !== 'join' || joinCompany === null) return;
    track(DOMAIN_JOIN_EVENTS.INTERSTITIAL_VIEWED, {
      mode: joinCompany.joinMode,
      party_type: 'company',
    });
  }, [phase, joinCompany]);

  const onCreateSubmit = useCallback(
    (data: CompanyWorkspaceForm): void => {
      setActionError(null);
      startTransition(async () => {
        const result = await nameWorkspaceAndCompleteAction(data.companyName, data.countryCode);
        if (!result.success) {
          setActionError(result.error);
          return;
        }
        const initialSuggestion = initialSuggestionRef.current;
        const prefillUsed = initialSuggestion !== '';
        const prefillEdited = prefillUsed && data.companyName !== initialSuggestion;
        track(AUTH_EVENTS.SIGNUP_COMPANY_NAME_CAPTURED, {
          domain_type: resolvedStatus === 'blocked' ? 'blocked' : 'new',
          prefill_used: prefillUsed,
          prefill_edited: prefillEdited,
          auth_method: authMethod,
        });
        track(ONBOARDING_EVENTS.STEP_COMPLETED, {
          step: 'company',
          step_number: stepNumber,
          auth_method: authMethod,
          resolve_failed_open: resolveFailedOpenRef.current || undefined,
        });
        track(ONBOARDING_EVENTS.COMPLETED, {
          intent: 'client',
          timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        router.push(
          resolveReturnTo?.({ includeHome: true }) ?? result.data?.redirectTo ?? '/dashboard'
        );
      });
    },
    [authMethod, resolvedStatus, stepNumber, timezone, router, resolveReturnTo]
  );

  // Escape hatch from the JOIN branch / pending screen — "This isn't my company /
  // set up my own". Records the opt-out and prefills the create field with the
  // matched suggestion so the user lands on a filled field, not a blank one.
  const handleCreateInstead = useCallback((): void => {
    track(DOMAIN_JOIN_EVENTS.INTERSTITIAL_OPTED_OUT, {
      mode: joinCompany?.joinMode ?? 'request',
      party_type: 'company',
    });
    const suggestion = matchedSuggestionRef.current;
    resolveFailedOpenRef.current = false;
    initialSuggestionRef.current = suggestion; // keeps prefill_used analytics correct
    setWasPrefilled(suggestion !== '');
    setJoinCompany(null);
    setResolvedStatus('new');
    setActionError(null);
    form.reset({ ...form.getValues(), companyName: suggestion });
    setPhase('create');
  }, [form, joinCompany]);

  // "Not now" on the invited card. The invite stays open (it is deferred, not declined), so no
  // opt-out event fires; the person carries on to name their own workspace, prefilled.
  const handleInviteDeferred = useCallback((): void => {
    const suggestion = matchedSuggestionRef.current;
    resolveFailedOpenRef.current = false;
    initialSuggestionRef.current = suggestion;
    setWasPrefilled(suggestion !== '');
    setInvite(null);
    setResolvedStatus('new');
    setActionError(null);
    form.reset({ ...form.getValues(), companyName: suggestion });
    setPhase('create');
  }, [form]);

  // JOIN interstitial primary action (reachable when `status: 'matched'` — a
  // same-domain company promoted to a shared organization at the Intent step,
  // BAL-369). Branches on join mode: `auto` creates the membership + completes
  // onboarding + navigates; `request` files a pending request + transitions to the
  // waiting screen. Both fail CLOSED — a write failure surfaces an inline banner
  // with NO navigation.
  const handleInterstitialPrimary = useCallback((): void => {
    if (joinCompany === null) return;
    const mode = joinCompany.joinMode;
    setActionError(null);
    startTransition(async () => {
      if (mode === 'auto') {
        const result = await joinMatchedCompanyAction();
        if (!result.success) {
          setActionError(result.error);
          return;
        }
        track(DOMAIN_JOIN_EVENTS.INTERSTITIAL_CONTINUED, { mode: 'auto', party_type: 'company' });
        track(AUTH_EVENTS.SIGNUP_COMPANY_JOINED, {
          party_type: 'company',
          auth_method: authMethod,
        });
        track(ONBOARDING_EVENTS.STEP_COMPLETED, {
          step: 'company',
          step_number: stepNumber,
          auth_method: authMethod,
        });
        track(ONBOARDING_EVENTS.COMPLETED, {
          intent: 'client',
          timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        router.push(
          resolveReturnTo?.({ includeHome: true }) ?? result.data?.redirectTo ?? '/dashboard'
        );
        return;
      }

      const result = await requestJoinCompanyAction();
      if (!result.success) {
        setActionError(result.error);
        return;
      }
      track(DOMAIN_JOIN_EVENTS.INTERSTITIAL_CONTINUED, { mode: 'request', party_type: 'company' });
      setPhase('pending');
    });
  }, [joinCompany, authMethod, stepNumber, timezone, router, resolveReturnTo]);

  // "Explore Balo while you wait" from the pending screen — completes onboarding
  // (client mode, no rename/join) and navigates. Fails CLOSED — an inline banner
  // keeps the user on the pending screen with the request intact. D6: this terminal is
  // EXCLUDED from the home return — it keeps its pre-BAL-582 destination (apply override,
  // then `redirectTo`, then `/dashboard`) — and forgets the pending home marker on success so a
  // later visit to `/` doesn't auto-open the panel. The `entry:home` draft itself is untouched.
  const handleExplore = useCallback((): void => {
    setActionError(null);
    startTransition(async () => {
      const result = await completeOnboardingAction('client');
      if (!result.success) {
        setActionError(result.error);
        return;
      }
      forgetPendingHomeProject();
      track(ONBOARDING_EVENTS.STEP_COMPLETED, {
        step: 'company',
        step_number: stepNumber,
        auth_method: authMethod,
      });
      track(ONBOARDING_EVENTS.COMPLETED, {
        intent: 'client',
        timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      router.push(
        resolveReturnTo?.({ includeHome: false }) ?? result.data?.redirectTo ?? '/dashboard'
      );
    });
  }, [authMethod, stepNumber, timezone, router, resolveReturnTo]);

  if (phase === 'resolving') {
    return (
      <div className="flex w-full flex-col items-center gap-3 py-10 text-center" aria-live="polite">
        <Loader2 className="text-primary h-7 w-7 animate-spin" aria-hidden="true" />
        <p className="text-muted-foreground text-sm">Setting up your workspace&hellip;</p>
      </div>
    );
  }

  if (phase === 'invited' && invite !== null) {
    return (
      <InvitedJoinStep
        ref={ref}
        invite={invite}
        authMethod={authMethod}
        timezone={timezone}
        stepNumber={stepNumber}
        resolveReturnTo={resolveReturnTo}
        onNotNow={handleInviteDeferred}
      />
    );
  }

  if (phase === 'join' && joinCompany !== null) {
    const isRequestMode = joinCompany.joinMode === 'request';
    const primaryLabel = isRequestMode
      ? `Request to join ${joinCompany.name}`
      : `Join ${joinCompany.name}`;
    const busyLabel = isRequestMode ? 'Sending request…' : 'Joining…';
    return (
      <div className="flex w-full flex-col items-center text-center">
        <div
          aria-hidden="true"
          className="bg-primary text-primary-foreground mb-5 flex h-14 w-14 items-center justify-center rounded-2xl text-2xl font-semibold"
        >
          {joinCompany.name.charAt(0)}
        </div>
        <h1
          ref={ref}
          tabIndex={-1}
          className="text-foreground text-xl font-semibold outline-none sm:text-2xl"
        >
          Join {joinCompany.name}?
        </h1>
        <p className="text-muted-foreground mt-2 max-w-md text-sm leading-relaxed">
          Your email domain is managed by{' '}
          <span className="text-foreground font-medium">{joinCompany.name}</span>.{' '}
          {isRequestMode
            ? 'Ask to join their workspace — an admin will review your request.'
            : `You'll join their workspace with ${joinCompany.memberCount} teammates already on Balo.`}
        </p>

        {actionError !== null && (
          <div
            role="alert"
            className="border-destructive/25 bg-destructive/10 text-destructive mt-4 w-full max-w-sm rounded-lg border px-3 py-2.5 text-left text-sm"
          >
            {actionError}
          </div>
        )}

        <div className="mt-7 flex w-full max-w-sm flex-col gap-3">
          <ShimmerButton
            type="button"
            onClick={handleInterstitialPrimary}
            disabled={isPending}
            className="h-11 w-full rounded-lg text-sm font-medium"
            shimmerColor="rgba(255, 255, 255, 0.15)"
            background="var(--primary)"
          >
            {isPending ? (
              <span className="flex items-center" aria-live="polite">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                {busyLabel}
              </span>
            ) : (
              primaryLabel
            )}
          </ShimmerButton>
          <Button
            variant="outline"
            size="lg"
            onClick={handleCreateInstead}
            disabled={isPending}
            className="h-11 w-full"
          >
            This isn&apos;t my company
          </Button>
        </div>
      </div>
    );
  }

  if (phase === 'pending') {
    return (
      <DomainJoinPending
        companyName={joinCompany?.name ?? ''}
        isBusy={isPending}
        actionError={actionError}
        onExplore={handleExplore}
        onCreateInstead={handleCreateInstead}
      />
    );
  }

  // CREATE branch (status: new | blocked).
  const helperCopy = createHelperCopy(resolvedStatus, wasPrefilled);

  return (
    <div className="flex w-full flex-col items-center text-center">
      <h1
        ref={ref}
        tabIndex={-1}
        className="text-foreground text-xl font-semibold outline-none sm:text-2xl"
      >
        What is your company name?
      </h1>
      <p className="text-muted-foreground mt-2 max-w-md text-sm leading-relaxed">
        This is how your company appears to consultants on Balo. You can change it anytime in
        settings.
      </p>

      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(onCreateSubmit)}
          className="mt-8 w-full max-w-sm space-y-4 text-left"
        >
          <FormField
            control={form.control}
            name="companyName"
            render={({ field, fieldState }) => (
              <FormItem>
                <FormControl>
                  <InputFloating
                    label="Company name"
                    autoComplete="organization"
                    autoFocus
                    aria-required="true"
                    disabled={isPending}
                    {...field}
                  />
                </FormControl>
                {fieldState.error ? (
                  <FormMessage />
                ) : (
                  <FormDescription>{helperCopy}</FormDescription>
                )}
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="countryCode"
            render={({ field, fieldState }) => (
              <FormItem>
                <FormLabel>
                  Country
                  <span aria-hidden="true" className="text-destructive">
                    {' '}
                    *
                  </span>
                </FormLabel>
                <FormControl>
                  <CompanyCountrySelect
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isPending}
                    invalid={fieldState.error !== undefined}
                    required
                  />
                </FormControl>
                {fieldState.error ? (
                  <FormMessage />
                ) : (
                  <FormDescription>Used to work out tax on your invoices.</FormDescription>
                )}
              </FormItem>
            )}
          />

          {actionError !== null && (
            <div
              role="alert"
              className="border-destructive/25 bg-destructive/10 text-destructive rounded-lg border px-3 py-2.5 text-sm"
            >
              {actionError}
            </div>
          )}

          <ShimmerButton
            type="submit"
            disabled={isPending}
            className="h-11 w-full rounded-lg text-sm font-medium"
            shimmerColor="rgba(255, 255, 255, 0.15)"
            background="var(--primary)"
          >
            {isPending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Saving&hellip;
              </>
            ) : (
              'Continue'
            )}
          </ShimmerButton>
        </form>
      </Form>

      <Button variant="ghost" size="sm" onClick={onBack} disabled={isPending} className="mt-4">
        <ArrowLeft className="mr-2 h-4 w-4" />
        Back
      </Button>
    </div>
  );
});
