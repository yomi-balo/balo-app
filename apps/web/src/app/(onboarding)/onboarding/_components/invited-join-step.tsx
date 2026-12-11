'use client';

import { forwardRef, useCallback, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { LocalDate } from '@/components/local-date';
import { joinInvitedCompanyAction } from '@/lib/auth/actions';
import type { AuthMethodSignal } from '@/lib/auth/auth-method';
import { track, AUTH_EVENTS, ONBOARDING_EVENTS } from '@/lib/analytics';
import type { InvitedCompanyView } from '@/lib/party-invites/types';
import {
  InviteCard,
  InviteCardActions,
  InviteCardAlert,
  InviteCardBody,
  InviteFoot,
  InvitePrimaryButton,
  InviteSecondaryButton,
  teammatesLabel,
} from './invite-card';

interface InvitedJoinStepProps {
  invite: InvitedCompanyView;
  authMethod?: AuthMethodSignal;
  timezone?: string | null;
  stepNumber: number;
  /** Overrides the terminal redirect, resolved at push time (see `CompanyStep`). */
  resolveReturnTo?: (opts: { includeHome: boolean }) => string | null;
  /** "Not now": the wizard carries on to the name-your-workspace step. The invite stays open. */
  onNotNow: () => void;
}

/**
 * The onboarding company step's invited variant: a new sign-up whose verified address has a
 * waiting own-domain invite. It takes the place of the domain-match join screen whatever the join
 * mode. Joining completes onboarding in the team's workspace; "Not now" defers without declining.
 */
export const InvitedJoinStep = forwardRef<HTMLHeadingElement, InvitedJoinStepProps>(
  function InvitedJoinStep(
    { invite, authMethod, timezone, stepNumber, resolveReturnTo, onNotNow },
    ref
  ) {
    const router = useRouter();
    const [isPending, startTransition] = useTransition();
    const [error, setError] = useState<string | null>(null);

    const join = useCallback((): void => {
      setError(null);
      startTransition(async () => {
        try {
          const result = await joinInvitedCompanyAction(invite.inviteId);
          if (!result.success) {
            setError(result.error);
            return;
          }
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
          toast.success(`You've joined ${result.data?.companyName ?? invite.companyName}`);
          router.push(
            resolveReturnTo?.({ includeHome: true }) ?? result.data?.redirectTo ?? '/dashboard'
          );
        } catch (error_) {
          Sentry.captureException(error_);
          setError(
            `We couldn't add you to ${invite.companyName}. Check your connection and try again.`
          );
        }
      });
    }, [invite, authMethod, stepNumber, timezone, router, resolveReturnTo]);

    return (
      <InviteCard
        tile={invite.companyName.charAt(0)}
        heading={`Join ${invite.companyName}?`}
        headingRef={ref}
      >
        <InviteCardBody>
          <span className="text-foreground font-medium">{invite.inviterName}</span> invited you.
          You&apos;ll join their workspace with {teammatesLabel(invite.teammateCount)} already on
          Balo.
        </InviteCardBody>
        {error !== null && <InviteCardAlert message={error} />}
        <InviteCardActions>
          <InvitePrimaryButton busy={isPending} busyLabel="Joining…" onClick={join}>
            Join {invite.companyName}
          </InvitePrimaryButton>
          <InviteSecondaryButton busy={isPending} onClick={onNotNow}>
            Not now
          </InviteSecondaryButton>
        </InviteCardActions>
        <InviteFoot>
          You can still join later from the invite email, until <LocalDate iso={invite.expiresAt} />
          .
        </InviteFoot>
      </InviteCard>
    );
  }
);
