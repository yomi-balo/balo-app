'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'motion/react';
import { NameStep } from './name-step';
import { WelcomeStep } from './welcome-step';
import { TimezoneStep } from './timezone-step';
import { IntentStep } from './intent-step';
import { CompanyStep } from './company-step';
import { ConsultingStep } from './consulting-step';
import { AgencySetupStep } from './agency-setup-step';
import { OnboardingFrame } from './onboarding-frame';
import { OnboardingProgress, onboardingStepLabel } from './onboarding-progress';
import { cn } from '@/lib/utils';
import { track, ONBOARDING_EVENTS } from '@/lib/analytics';
import type { AuthMethodSignal } from '@/lib/auth/auth-method';
import {
  hasPendingApplyIntent,
  PENDING_APPLY_PATH,
  resolveOnboardingReturnTo,
} from '@/lib/auth/onboarding-return-to';
import { hasPendingHomeProject } from '@/lib/marketing/pending-home-project';
import { isContactStandingPath } from '@/lib/proposal-contact/return-to';
import {
  buildOnboardingSteps,
  parseOnboardingBranch,
  type OnboardingBranch,
} from '../_lib/onboarding-steps';

interface OnboardingWizardProps {
  firstName: string | null;
  authMethod?: AuthMethodSignal;
}

const variants = {
  enter: (dir: number) => ({ x: dir > 0 ? 80 : -80, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (dir: number) => ({ x: dir > 0 ? -80 : 80, opacity: 0 }),
};

export function OnboardingWizard({
  firstName,
  authMethod,
}: Readonly<OnboardingWizardProps>): React.JSX.Element {
  const router = useRouter();
  const searchParams = useSearchParams();

  // BAL-361: the fail-closed middleware gate appends ?forced=1 when it redirected an
  // un-onboarded user here (e.g. from /experts). Used for the explanatory line + analytics.
  const forced = searchParams.get('forced') === '1';

  // HIGH 3 (BAL-502 FIX round) — a new signup started from the anonymous
  // /expert/apply wizard carries `?returnTo=/expert/apply` (threaded by
  // `signup-step.tsx` / `verify-step.tsx` / the OAuth callback route via
  // `buildOnboardingUrl`). `hasPendingApplyIntent` exact-matches it — never
  // forwards the raw param into a `router.push`, so this is a boolean gate, not
  // an open-redirect surface. `null` here means "no pending intent", and every
  // existing terminal redirect (`result.data?.redirectTo ?? '/dashboard'`) is
  // untouched for that population.
  //
  // Held in state, read once: each step change `router.replace`s a fresh `?step=` URL that
  // drops `returnTo`, and a render-time read would forget the intent one step in.
  const [carriedReturnTo] = useState<string | null>(() =>
    resolveOnboardingReturnTo(searchParams.get('returnTo'))
  );
  const pendingApplyReturnTo = hasPendingApplyIntent(carriedReturnTo) ? PENDING_APPLY_PATH : null;
  // A contact's proposal path (BAL-695), carried when a claim failed and they got a personal
  // workspace. It is the destination of the company-step terminals, never the expert shortcut.
  const contactReturnTo = pendingApplyReturnTo === null ? carriedReturnTo : null;

  // BAL-582 D1/D6 — resolved at PUSH TIME by the Company step, not read once here: the marker
  // carries a TTL, and a wizard session can outlast it. The marker itself is consumed later,
  // back on `/`, by the hero's resume effect — not here. `includeHome` is `false` for the
  // "Explore Balo while you wait" terminal only (D6): that terminal never returns to `/`. Its
  // destination is the apply override, then a carried shared standing path (BAL-696), then
  // `redirectTo`, then `/dashboard`. A contact landing path (BAL-695) is not carried there.
  const resolveReturnTo = useCallback(
    (opts: { includeHome: boolean }): string | null => {
      if (pendingApplyReturnTo !== null) return pendingApplyReturnTo;
      if (!opts.includeHome) {
        return contactReturnTo !== null && isContactStandingPath(contactReturnTo)
          ? contactReturnTo
          : null;
      }
      return contactReturnTo ?? (hasPendingHomeProject() ? '/' : null);
    },
    [pendingApplyReturnTo, contactReturnTo]
  );

  const needsNameStep = firstName === null;
  // BAL-699: the step list is data, so the count the progress bar shows can never fall behind
  // a branch that adds a step. The client branch ends at the company step; the expert branch
  // continues with the consulting question and, on "No", the agency set-up.
  const [branch, setBranch] = useState<OnboardingBranch>(() =>
    parseOnboardingBranch(searchParams.get('branch'))
  );
  const steps = buildOnboardingSteps({ needsNameStep, branch });
  const totalSteps = steps.length;

  function clampStep(step: number): number {
    return Math.max(1, Math.min(totalSteps, step));
  }

  const stepFromUrl = parseInt(searchParams.get('step') ?? '1', 10);
  const [currentStep, setCurrentStep] = useState(
    Number.isNaN(stepFromUrl) ? 1 : clampStep(stepFromUrl)
  );
  const [direction, setDirection] = useState(1);
  const [selectedTimezone, setSelectedTimezone] = useState<string | null>(null);
  const [collectedName, setCollectedName] = useState<string | null>(firstName);

  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      headingRef.current?.focus();
    }, 350);
    return () => clearTimeout(timer);
  }, [currentStep]);

  // BAL-361: emit landing analytics once per wizard mount. The middleware fail-closed
  // gate tags a forced arrival with `?forced=1&from=<path>`; a fresh signup arrives via
  // the auth step's router.push('/onboarding') with no marker. Step changes use
  // router.replace (the component stays mounted), so this fires exactly once.
  useEffect(() => {
    const from = searchParams.get('from') ?? undefined;
    track(ONBOARDING_EVENTS.LANDING_REACHED, { forced, from });
    if (forced) {
      track(ONBOARDING_EVENTS.FORCED_ON_LOGIN, { from });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const goToStep = useCallback(
    (step: number, dir: number, nextBranch: OnboardingBranch) => {
      setDirection(dir);
      setCurrentStep(step);
      setBranch(nextBranch);
      // The branch rides the URL so a reload on a branch-only step lands on the same step.
      const branchParam = nextBranch === 'expert' ? '&branch=expert' : '';
      router.replace(`/onboarding?step=${step}${branchParam}`, { scroll: false });
    },
    [router]
  );

  const goForward = useCallback(() => {
    if (currentStep < totalSteps) {
      goToStep(currentStep + 1, 1, branch);
    }
  }, [currentStep, totalSteps, branch, goToStep]);

  // Picking "Become an Expert" switches branch and moves on in one update, so the new step
  // list and the step number change together.
  const goForwardAsExpert = useCallback(() => {
    goToStep(currentStep + 1, 1, 'expert');
  }, [currentStep, goToStep]);

  const goBack = useCallback(() => {
    if (currentStep <= 1) return;
    // Backing out to Intent drops the expert branch, so the count reads as it did before the pick.
    const nextBranch = steps[currentStep - 2] === 'intent' ? 'client' : branch;
    goToStep(currentStep - 1, -1, nextBranch);
  }, [currentStep, steps, branch, goToStep]);

  const handleNameComplete = useCallback(
    (data: { firstName: string; lastName: string }) => {
      setCollectedName(data.firstName);
      goForward();
    },
    [goForward]
  );

  function renderStep(): React.JSX.Element {
    const stepNumber = currentStep;
    switch (steps[currentStep - 1]) {
      case 'name':
        return <NameStep ref={headingRef} onContinue={handleNameComplete} />;
      case 'timezone':
        return (
          <TimezoneStep
            ref={headingRef}
            onContinue={goForward}
            onBack={goBack}
            onTimezoneSelected={setSelectedTimezone}
            stepNumber={stepNumber}
          />
        );
      case 'intent':
        return (
          <IntentStep
            ref={headingRef}
            onBack={goBack}
            onClientContinue={goForward}
            onExpertContinue={goForwardAsExpert}
            timezone={selectedTimezone}
            stepNumber={stepNumber}
            pendingApplyReturnTo={pendingApplyReturnTo}
          />
        );
      case 'company':
        return (
          <CompanyStep
            ref={headingRef}
            authMethod={authMethod}
            timezone={selectedTimezone}
            onBack={goBack}
            stepNumber={stepNumber}
            resolveReturnTo={resolveReturnTo}
          />
        );
      case 'consulting':
        return (
          <ConsultingStep
            ref={headingRef}
            stepNumber={stepNumber}
            timezone={selectedTimezone}
            onManage={goForward}
            onBack={goBack}
            pendingApplyReturnTo={pendingApplyReturnTo}
          />
        );
      case 'agency_setup':
        return (
          <AgencySetupStep
            ref={headingRef}
            stepNumber={stepNumber}
            timezone={selectedTimezone}
            onBack={goBack}
            pendingApplyReturnTo={pendingApplyReturnTo}
          />
        );
      case 'welcome':
      default:
        return (
          <WelcomeStep
            ref={headingRef}
            firstName={collectedName}
            onContinue={goForward}
            stepNumber={stepNumber}
          />
        );
    }
  }

  // The intent step is the wide one (its two-card grid) and the only one that left-aligns
  // its copy on mobile, so the lines above the step follow its alignment.
  const isIntentStep = steps[currentStep - 1] === 'intent';
  const leadAlign = isIntentStep ? 'text-left md:text-center' : 'text-center';

  return (
    <OnboardingFrame progress={<OnboardingProgress current={currentStep} total={totalSteps} />}>
      {forced && (
        <p className={cn('text-muted-foreground mb-6 w-full text-sm', leadAlign)}>
          Finish setting up your account to continue.
        </p>
      )}
      {/* Mobile moves the step count out of the header to sit over the heading. The
          progressbar's `aria-valuetext` already announces it. */}
      <p
        aria-hidden="true"
        className={cn(
          'text-muted-foreground mb-2.5 w-full text-[13px] leading-[1.3] font-medium md:hidden',
          leadAlign
        )}
      >
        {onboardingStepLabel(currentStep, totalSteps)}
      </p>
      <div
        className={cn(
          'flex w-full flex-1 flex-col md:flex-none',
          isIntentStep ? 'md:max-w-[864px]' : 'max-w-lg'
        )}
        aria-live="polite"
        aria-atomic="true"
      >
        <AnimatePresence mode="wait" custom={direction}>
          <motion.div
            key={currentStep}
            custom={direction}
            variants={variants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.3, ease: 'easeInOut' }}
            className="flex flex-1 flex-col"
          >
            {renderStep()}
          </motion.div>
        </AnimatePresence>
      </div>
    </OnboardingFrame>
  );
}
