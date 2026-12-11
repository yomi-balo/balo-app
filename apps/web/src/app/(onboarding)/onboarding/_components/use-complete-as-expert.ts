'use client';

import { useCallback, useRef, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { completeOnboardingAction } from '@/lib/auth/actions/complete-onboarding';
import { track, ONBOARDING_EVENTS } from '@/lib/analytics';
import { forgetPendingHomeProject } from '@/lib/marketing/pending-home-project';

type CompleteAsExpertStep = 'intent' | 'consulting' | 'agency_setup';

interface UseCompleteAsExpertOptions {
  /** The step the person is leaving, for the step-completed event. */
  step: CompleteAsExpertStep;
  stepNumber: number;
  /** The step-completed event's `value` (what they picked). */
  value: string;
  timezone: string | null | undefined;
  /** Non-null only for a signup that started at the anonymous /expert/apply wizard. It wins over
   * the action's redirect, so that population always lands back on the application. */
  pendingApplyReturnTo: string | null;
  /** Runs after a failed completion, once the error toast is up, so the caller can unlock. */
  onFailure?: () => void;
}

interface UseCompleteAsExpert {
  start: () => void;
  isPending: boolean;
}

/**
 * The expert terminal of onboarding: complete as an expert, record the step and the completion,
 * drop a stale home-project marker, and go to the application. Shared by every place that ends
 * onboarding this way (the intent step for a pending apply, the consulting question's "Yes", and
 * the set-up refusal's "I'll consult as an independent expert"), so there is one copy of it.
 *
 * A synchronous latch closes the same-tick double-fire window (double click, Enter plus click)
 * that `isPending` alone leaves open until the next render. A failure releases it for a retry.
 */
export function useCompleteAsExpert({
  step,
  stepNumber,
  value,
  timezone,
  pendingApplyReturnTo,
  onFailure,
}: Readonly<UseCompleteAsExpertOptions>): UseCompleteAsExpert {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const startedRef = useRef(false);

  const start = useCallback((): void => {
    if (startedRef.current) return;
    startedRef.current = true;

    startTransition(async () => {
      const result = await completeOnboardingAction('expert');
      if (!result.success) {
        startedRef.current = false;
        toast.error(result.error);
        onFailure?.();
        return;
      }
      track(ONBOARDING_EVENTS.STEP_COMPLETED, { step, step_number: stepNumber, value });
      track(ONBOARDING_EVENTS.COMPLETED, {
        intent: 'expert',
        timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      // BAL-582 D1 — a signed-in visit to `/` within the marker's window would otherwise
      // reopen the home project panel. The expert path never returns to `/`.
      forgetPendingHomeProject();
      router.push(pendingApplyReturnTo ?? result.data?.redirectTo ?? '/dashboard');
    });
  }, [step, stepNumber, value, timezone, pendingApplyReturnTo, onFailure, router]);

  return { start, isPending };
}
