'use client';

import { forwardRef, useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { ArrowLeft, Building2, Loader2, Mail, Users } from 'lucide-react';
import { toast } from 'sonner';
import { possessive } from '@balo/shared/parties';
import { Button } from '@/components/ui/button';
import { useLogout } from '@/components/layout/use-logout';
import { resolveAgencySetupAction } from '@/lib/auth/actions/resolve-agency-setup';
import { setUpAgencyAndCompleteAction } from '@/lib/auth/actions/set-up-agency-and-complete';
import { track, ONBOARDING_EVENTS } from '@/lib/analytics';
import type { AgencySetupPreview, ExpertAgencySoloReason } from '@/lib/expert-agency/types';
import { HELP_SUPPORT_EMAIL } from '@/lib/help/support';
import { forgetPendingHomeProject } from '@/lib/marketing/pending-home-project';
import { cn } from '@/lib/utils';
import { useCompleteAsExpert } from './use-complete-as-expert';

interface AgencySetupStepProps {
  stepNumber: number;
  timezone?: string | null;
  onBack: () => void;
  /** Non-null only for a signup that started at the anonymous /expert/apply wizard. */
  pendingApplyReturnTo?: string | null;
}

type HeadingRef = React.Ref<HTMLHeadingElement>;
type Refusal = Extract<AgencySetupPreview, { kind: 'refused' }>;

const HEADING_CLASS =
  'text-foreground text-2xl font-semibold tracking-[-0.02em] outline-none sm:text-3xl';
const LEAD_CLASS = 'text-muted-foreground mx-auto mt-3 max-w-md text-base leading-relaxed';

// ── Shared pieces ───────────────────────────────────────────────

function StepIcon({
  tone,
  children,
}: Readonly<{ tone: 'agency' | 'neutral'; children: React.ReactNode }>): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'mx-auto mb-5 flex size-13 items-center justify-center rounded-[14px] border text-xl font-bold',
        tone === 'agency'
          ? 'border-success/25 bg-success/10 text-success'
          : 'border-border bg-muted text-muted-foreground'
      )}
    >
      {children}
    </div>
  );
}

function BackButton({
  onBack,
  disabled,
}: Readonly<{ onBack: () => void; disabled: boolean }>): React.JSX.Element {
  return (
    <Button
      variant="ghost"
      onClick={onBack}
      disabled={disabled}
      className="text-foreground/80 hover:text-foreground mt-4 h-11 self-center rounded-[10px] text-[15px] has-[>svg]:px-4"
    >
      <ArrowLeft />
      Back
    </Button>
  );
}

function PrimaryButton({
  busy,
  busyLabel,
  onClick,
  children,
}: Readonly<{
  busy: boolean;
  busyLabel: string;
  onClick: () => void;
  children: React.ReactNode;
}>): React.JSX.Element {
  return (
    <Button size="lg" onClick={onClick} disabled={busy} className="h-11 w-full">
      {busy ? (
        <>
          <Loader2 className="animate-spin" aria-hidden="true" />
          {busyLabel}
        </>
      ) : (
        children
      )}
    </Button>
  );
}

function InlineError({ children }: Readonly<{ children: React.ReactNode }>): React.JSX.Element {
  return (
    <div
      role="alert"
      className="border-destructive/25 bg-destructive/10 text-destructive mt-4 rounded-lg border px-3 py-2.5 text-sm"
    >
      {children}
    </div>
  );
}

// ── Provision ───────────────────────────────────────────────────

function provisionNextSteps(agencyName: string): readonly string[] {
  return [
    'Invite your consultants. Each one applies as an expert, and Balo reviews them.',
    `Once one is approved, add the bank details Balo pays ${agencyName} into.`,
    'Follow their projects from the Agency view.',
  ];
}

interface ProvisionViewProps {
  headingRef: HeadingRef;
  agencyName: string;
  domain: string;
  error: string | null;
  busy: boolean;
  onConfirm: () => void;
  onBack: () => void;
}

function ProvisionView({
  headingRef,
  agencyName,
  domain,
  error,
  busy,
  onConfirm,
  onBack,
}: Readonly<ProvisionViewProps>): React.JSX.Element {
  const summary: ReadonlyArray<readonly [string, string]> = [
    ['Agency', agencyName],
    ['Email domain', domain],
    ['Your role', 'Owner'],
    ['Expert profile', "None — you won't consult"],
  ];

  return (
    <div className="flex w-full flex-col">
      <div className="text-center">
        <StepIcon tone="agency">
          <Building2 className="size-6" />
        </StepIcon>
        <h1 ref={headingRef} tabIndex={-1} className={HEADING_CLASS}>
          Set up {agencyName} on Balo
        </h1>
        <p className={LEAD_CLASS}>
          You&apos;re the first person from {domain} here, so you&apos;ll own {agencyName} on Balo.
          Consultants who sign up with an @{domain} email join it automatically.
        </p>
      </div>

      <dl className="bg-card mt-7 rounded-xl border px-5 py-1.5">
        {summary.map(([label, value]) => (
          <div
            key={label}
            className="border-border/60 flex justify-between gap-4 border-t py-3 text-sm first:border-t-0"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-foreground text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-6">
        <p className="text-foreground mb-1.5 text-[13px] font-semibold">What happens next</p>
        <ol className="flex flex-col">
          {provisionNextSteps(agencyName).map((item, index) => (
            <li key={item} className="flex gap-3 py-2 text-sm">
              <span
                aria-hidden="true"
                className="border-border text-muted-foreground flex size-[22px] shrink-0 items-center justify-center rounded-full border text-xs font-semibold"
              >
                {index + 1}
              </span>
              <span className="text-muted-foreground leading-relaxed">{item}</span>
            </li>
          ))}
        </ol>
      </div>

      {error !== null && <InlineError>{error}</InlineError>}

      <div className="mt-6">
        <PrimaryButton busy={busy} busyLabel="Setting up…" onClick={onConfirm}>
          Set up {agencyName}
        </PrimaryButton>
      </div>
      <BackButton onBack={onBack} disabled={busy} />
    </div>
  );
}

// ── Join ────────────────────────────────────────────────────────

interface JoinViewProps {
  headingRef: HeadingRef;
  agencyName: string;
  memberCount: number;
  error: string | null;
  busy: boolean;
  onConfirm: () => void;
  onBack: () => void;
}

function colleaguesLine(memberCount: number): string {
  if (memberCount < 1) return '';
  return memberCount === 1
    ? ' 1 colleague is already here.'
    : ` ${memberCount} colleagues are already here.`;
}

function JoinView({
  headingRef,
  agencyName,
  memberCount,
  error,
  busy,
  onConfirm,
  onBack,
}: Readonly<JoinViewProps>): React.JSX.Element {
  return (
    <div className="flex w-full flex-col">
      <div className="text-center">
        <StepIcon tone="agency">{agencyName.charAt(0)}</StepIcon>
        <h1 ref={headingRef} tabIndex={-1} className={HEADING_CLASS}>
          You&apos;re joining {agencyName}
        </h1>
        <p className={LEAD_CLASS}>
          You signed up with a work email, so you&apos;re part of {possessive(agencyName)} team on
          Balo.
          {colleaguesLine(memberCount)}
        </p>
      </div>

      <div className="border-success/25 bg-success/10 text-foreground mt-6 flex gap-3 rounded-lg border px-4 py-3 text-sm leading-relaxed">
        <Users aria-hidden="true" className="text-success mt-0.5 size-4 shrink-0" />
        <p>
          You&apos;ll join as a team member without an expert profile. An owner or admin at{' '}
          {agencyName} can make you an admin, so you can manage the team and payout details.
        </p>
      </div>

      {error !== null && <InlineError>{error}</InlineError>}

      <div className="mt-6">
        <PrimaryButton busy={busy} busyLabel="Joining…" onClick={onConfirm}>
          Continue
        </PrimaryButton>
      </div>
      <BackButton onBack={onBack} disabled={busy} />
    </div>
  );
}

// ── Refusals ────────────────────────────────────────────────────

interface RefusalCopy {
  title: string;
  body: React.ReactNode;
  /** Whether the person can carry on as an independent consultant instead. */
  canConsult: boolean;
}

const REFUSAL_COPY: Record<ExpertAgencySoloReason, (refusal: Refusal) => RefusalCopy> = {
  personal_domain: ({ email }) => ({
    title: 'Use your work email to set up an agency',
    body: (
      <>
        An agency on Balo belongs to its company&apos;s email domain. That&apos;s how your
        consultants join it. <strong className="text-foreground">{email}</strong> is a personal
        address.
      </>
    ),
    canConsult: true,
  }),
  company_domain: ({ domain, email }) => ({
    title: `${domain ?? 'Your email domain'} is set up as a client company`,
    body: (
      <>
        {domain ?? email} uses Balo to hire experts, so its email domain can&apos;t also hold an
        agency. If your firm does both, contact Balo support and we&apos;ll help.
      </>
    ),
    canConsult: true,
  }),
  unverified: ({ email }) => ({
    title: 'Confirm your email first',
    body: (
      <>
        Check <strong className="text-foreground">{email}</strong> for the confirmation link. Balo
        uses your confirmed work email to set up or join your agency.
      </>
    ),
    canConsult: false,
  }),
};

interface RefusalViewProps {
  headingRef: HeadingRef;
  refusal: Refusal;
  consultPending: boolean;
  onConsult: () => void;
  onSignInAgain: () => void;
  onBack: () => void;
}

function RefusalActions({
  reason,
  busy,
  onSignInAgain,
}: Readonly<{
  reason: ExpertAgencySoloReason;
  busy: boolean;
  onSignInAgain: () => void;
}>): React.JSX.Element {
  if (reason === 'company_domain') {
    return (
      <Button size="lg" asChild className="h-11 w-full">
        <a href={`mailto:${HELP_SUPPORT_EMAIL}`}>Contact Balo support</a>
      </Button>
    );
  }
  return (
    <Button size="lg" onClick={onSignInAgain} disabled={busy} className="h-11 w-full">
      {reason === 'personal_domain' ? 'Sign in with my work email' : 'Sign in again'}
    </Button>
  );
}

function RefusalView({
  headingRef,
  refusal,
  consultPending,
  onConsult,
  onSignInAgain,
  onBack,
}: Readonly<RefusalViewProps>): React.JSX.Element {
  const copy = REFUSAL_COPY[refusal.reason](refusal);

  return (
    <div className="flex w-full flex-col">
      <div className="text-center">
        <StepIcon tone="neutral">
          <Mail className="size-[22px]" />
        </StepIcon>
        <h1 ref={headingRef} tabIndex={-1} className={HEADING_CLASS}>
          {copy.title}
        </h1>
        <p className={LEAD_CLASS}>{copy.body}</p>
      </div>

      <div className="mx-auto mt-7 flex w-full max-w-sm flex-col gap-2.5">
        <RefusalActions
          reason={refusal.reason}
          busy={consultPending}
          onSignInAgain={onSignInAgain}
        />
        {copy.canConsult && (
          <Button
            variant="outline"
            size="lg"
            onClick={onConsult}
            disabled={consultPending}
            className="h-11 w-full"
          >
            {consultPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            I&apos;ll consult as an independent expert
          </Button>
        )}
      </div>
      <BackButton onBack={onBack} disabled={consultPending} />
    </div>
  );
}

// ── Loading and error ───────────────────────────────────────────

function LoadingView(): React.JSX.Element {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex w-full flex-col items-center gap-3 py-10 text-center"
    >
      <Loader2 className="text-primary size-7 animate-spin" aria-hidden="true" />
      <p className="text-muted-foreground text-sm">Checking your work email&hellip;</p>
    </div>
  );
}

function ResolveErrorView({
  headingRef,
  onRetry,
  onBack,
}: Readonly<{
  headingRef: HeadingRef;
  onRetry: () => void;
  onBack: () => void;
}>): React.JSX.Element {
  return (
    <div className="flex w-full flex-col">
      <div className="text-center">
        <h1 ref={headingRef} tabIndex={-1} className={HEADING_CLASS}>
          We couldn&apos;t check your email just now
        </h1>
        <p className={LEAD_CLASS}>Nothing was changed. Please try again.</p>
      </div>
      <div className="mt-6">
        <Button size="lg" onClick={onRetry} className="h-11 w-full">
          Retry
        </Button>
      </div>
      <BackButton onBack={onBack} disabled={false} />
    </div>
  );
}

// ── The step ────────────────────────────────────────────────────

const WRITE_ERROR = (agencyName: string): string =>
  `We couldn't set up ${agencyName} just now. Please try again.`;

function agencyNameOf(preview: AgencySetupPreview | null): string {
  return preview !== null && 'agencyName' in preview ? preview.agencyName : 'your agency';
}

/**
 * BAL-699 — the profile-less agency set-up, the step after "No, I'll manage my team". It shows
 * what the person's verified work email resolves to (a new agency to own, an existing one to
 * join, or a refusal that creates nothing), then writes it in one Server Action that also ends
 * onboarding. The read and the write both come from the server's DB-sourced email; the client
 * sends nothing.
 */
export const AgencySetupStep = forwardRef<HTMLHeadingElement, AgencySetupStepProps>(
  function AgencySetupStep({ stepNumber, timezone, onBack, pendingApplyReturnTo = null }, ref) {
    const router = useRouter();
    const logout = useLogout();
    const [preview, setPreview] = useState<AgencySetupPreview | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [isPending, startTransition] = useTransition();
    const submittingRef = useRef(false);
    const latestLoad = useRef(0);

    const consult = useCompleteAsExpert({
      step: 'agency_setup',
      stepNumber,
      value: 'consult',
      timezone,
      pendingApplyReturnTo,
    });

    const load = useCallback(async (): Promise<void> => {
      const mine = ++latestLoad.current;
      setPreview(null);
      let next: AgencySetupPreview;
      try {
        next = await resolveAgencySetupAction();
      } catch (error) {
        Sentry.captureException(error);
        next = { kind: 'error' };
      }
      if (mine === latestLoad.current) setPreview(next);
    }, []);

    useEffect(() => {
      track(ONBOARDING_EVENTS.STEP_VIEWED, { step: 'agency_setup', step_number: stepNumber });
    }, [stepNumber]);

    useEffect(() => {
      load().catch(Sentry.captureException);
      return () => {
        latestLoad.current += 1;
      };
    }, [load]);

    // The heading is not in the DOM while the preview loads, so the wizard's own focus effect
    // finds nothing; focus it once the view settles.
    useEffect(() => {
      if (preview === null) return;
      const timer = setTimeout(() => {
        if (ref && typeof ref === 'object' && 'current' in ref) ref.current?.focus();
      }, 120);
      return () => clearTimeout(timer);
    }, [preview, ref]);

    const handleRetry = useCallback((): void => {
      load().catch(Sentry.captureException);
    }, [load]);

    const handleSignInAgain = useCallback((): void => {
      logout({ returnTo: '/onboarding' });
    }, [logout]);

    const handleConfirm = useCallback((): void => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      setActionError(null);
      const name = agencyNameOf(preview);

      startTransition(async () => {
        try {
          const result = await setUpAgencyAndCompleteAction();
          if (result.success) {
            track(ONBOARDING_EVENTS.STEP_COMPLETED, {
              step: 'agency_setup',
              step_number: stepNumber,
              value: result.outcome,
            });
            track(ONBOARDING_EVENTS.COMPLETED, {
              intent: 'agency_admin',
              timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
            });
            toast.success(
              result.outcome === 'join'
                ? `You've joined ${result.agencyName}`
                : `${result.agencyName} is ready`
            );
            forgetPendingHomeProject();
            router.push(result.redirectTo);
            return;
          }
          submittingRef.current = false;
          if ('refusal' in result) {
            // The email stopped resolving to an agency between the preview and the write.
            // Re-read, so the refusal is shown with the address it is about.
            await load();
            return;
          }
          setActionError(WRITE_ERROR(name));
          toast.error(result.error);
        } catch (error) {
          submittingRef.current = false;
          Sentry.captureException(error);
          setActionError(WRITE_ERROR(name));
          toast.error('Something went wrong. Please try again.');
        }
      });
    }, [preview, stepNumber, timezone, router, load]);

    if (preview === null) return <LoadingView />;

    switch (preview.kind) {
      case 'provision':
        return (
          <ProvisionView
            headingRef={ref}
            agencyName={preview.agencyName}
            domain={preview.domain}
            error={actionError}
            busy={isPending}
            onConfirm={handleConfirm}
            onBack={onBack}
          />
        );
      case 'join':
        return (
          <JoinView
            headingRef={ref}
            agencyName={preview.agencyName}
            memberCount={preview.memberCount}
            error={actionError}
            busy={isPending}
            onConfirm={handleConfirm}
            onBack={onBack}
          />
        );
      case 'refused':
        return (
          <RefusalView
            headingRef={ref}
            refusal={preview}
            consultPending={consult.isPending}
            onConsult={consult.start}
            onSignInAgain={handleSignInAgain}
            onBack={onBack}
          />
        );
      case 'error':
        return <ResolveErrorView headingRef={ref} onRetry={handleRetry} onBack={onBack} />;
    }
  }
);
