'use client';

import { useCallback, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { Clock, Mail, MailX, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { LocalDate } from '@/components/local-date';
import { useLogout } from '@/components/layout/use-logout';
import { acceptPartyInvite } from '@/lib/actions/team-members/accept-party-invite';
import { switchWorkspaceAction } from '@/lib/auth/actions/switch-workspace';
import type { InviteAcceptView as InviteAcceptViewData } from '@/lib/party-invites/types';
import {
  InviteCard,
  InviteCardActions,
  InviteCardAlert,
  InviteCardBody,
  InviteFoot,
  InvitePrimaryButton,
  InviteSecondaryButton,
  teammatesLabel,
  useFocusHeadingOnMount,
} from './invite-card';

const DASHBOARD_PATH = '/dashboard';

function joinFailedMessage(companyName: string): string {
  return `We couldn't add you to ${companyName}. Check your connection and try again.`;
}

type ViewOf<S extends InviteAcceptViewData['state']> = Extract<InviteAcceptViewData, { state: S }>;

function BackToDashboard(): React.JSX.Element {
  const router = useRouter();
  const goBack = useCallback(() => router.push(DASHBOARD_PATH), [router]);
  return <InviteSecondaryButton onClick={goBack}>Back to dashboard</InviteSecondaryButton>;
}

function ReadyState({ view }: Readonly<{ view: ViewOf<'ready'> }>): React.JSX.Element {
  const router = useRouter();
  const headingRef = useFocusHeadingOnMount();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const join = useCallback((): void => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await acceptPartyInvite({ inviteId: view.inviteId });
        if (!result.success) {
          setError(result.error);
          return;
        }
        toast.success(
          result.joined
            ? `You've joined ${result.companyName}`
            : `You're already in ${result.companyName}`
        );
        router.push(DASHBOARD_PATH);
      } catch (error_) {
        Sentry.captureException(error_);
        setError(joinFailedMessage(view.companyName));
      }
    });
  }, [view.inviteId, view.companyName, router]);

  const notNow = useCallback(() => router.push(DASHBOARD_PATH), [router]);

  return (
    <InviteCard
      tile={view.companyName.charAt(0)}
      heading={`Join ${view.companyName}?`}
      headingRef={headingRef}
    >
      <InviteCardBody>
        <span className="text-foreground font-medium">{view.inviterName}</span> invited you.
        You&apos;ll join their workspace with {teammatesLabel(view.teammateCount)} already on Balo.
        Your own workspace stays as it is, and you can switch between the two from the workspace
        menu.
      </InviteCardBody>
      {error !== null && <InviteCardAlert message={error} />}
      <InviteCardActions>
        <InvitePrimaryButton busy={isPending} busyLabel="Joining…" onClick={join}>
          Join {view.companyName}
        </InvitePrimaryButton>
        <InviteSecondaryButton busy={isPending} onClick={notNow}>
          Not now
        </InviteSecondaryButton>
      </InviteCardActions>
      <InviteFoot>
        Signed in as <span className="text-foreground font-medium">{view.email}</span>. The invite
        stays open until <LocalDate iso={view.expiresAt} />.
      </InviteFoot>
    </InviteCard>
  );
}

function AlreadyState({ view }: Readonly<{ view: ViewOf<'already'> }>): React.JSX.Element {
  const router = useRouter();
  const headingRef = useFocusHeadingOnMount();
  const [isPending, startTransition] = useTransition();

  const continueToTeam = useCallback((): void => {
    startTransition(async () => {
      // A failed switch still lands on the dashboard: the person is already a member and can
      // pick the workspace from the menu.
      try {
        await switchWorkspaceAction(view.workspaceKey);
      } catch (error) {
        Sentry.captureException(error);
      }
      router.push(DASHBOARD_PATH);
    });
  }, [view.workspaceKey, router]);

  return (
    <InviteCard
      tile={view.companyName.charAt(0)}
      tone="success"
      heading={`You're already on the ${view.companyName} team`}
      headingRef={headingRef}
    >
      <InviteCardBody>
        This invite has done its job.{' '}
        <span className="text-foreground font-medium">{view.companyName}</span> is in your workspace
        menu.
      </InviteCardBody>
      <InviteCardActions>
        <InvitePrimaryButton busy={isPending} busyLabel="Opening…" onClick={continueToTeam}>
          Continue to {view.companyName}
        </InvitePrimaryButton>
      </InviteCardActions>
    </InviteCard>
  );
}

function OtherState({ view }: Readonly<{ view: ViewOf<'other'> }>): React.JSX.Element {
  const headingRef = useFocusHeadingOnMount();
  const logout = useLogout();
  const [isSigningOut, setIsSigningOut] = useState(false);

  const switchAccount = useCallback((): void => {
    setIsSigningOut(true);
    logout({ returnTo: `/onboarding/invite/${view.inviteId}` });
  }, [logout, view.inviteId]);

  return (
    <InviteCard
      tile={<UserRound size={26} />}
      tone="muted"
      heading="This invite is for a different account"
      headingRef={headingRef}
    >
      <InviteCardBody>
        It was sent to <span className="text-foreground font-medium">{view.maskedEmail}</span>, and
        you&apos;re signed in as{' '}
        <span className="text-foreground font-medium">{view.signedInAs}</span>. Sign in with the
        address the invite was sent to and open the link again.
      </InviteCardBody>
      <InviteCardActions>
        <InvitePrimaryButton busy={isSigningOut} busyLabel="Signing out…" onClick={switchAccount}>
          Sign out and switch account
        </InvitePrimaryButton>
        <BackToDashboard />
      </InviteCardActions>
    </InviteCard>
  );
}

function UnverifiedState({ view }: Readonly<{ view: ViewOf<'unverified'> }>): React.JSX.Element {
  const headingRef = useFocusHeadingOnMount();
  return (
    <InviteCard
      tile={<Mail size={26} />}
      tone="muted"
      heading="Confirm your email address first"
      headingRef={headingRef}
    >
      <InviteCardBody>
        Balo adds people to a team only once their email address is confirmed, and{' '}
        <span className="text-foreground font-medium">{view.email}</span> isn&apos;t yet. Write to{' '}
        <span className="text-foreground font-medium">support@getbalo.com</span> from that address
        and we&apos;ll confirm it. The invite stays open until <LocalDate iso={view.expiresAt} />.
      </InviteCardBody>
      <InviteCardActions>
        <BackToDashboard />
      </InviteCardActions>
    </InviteCard>
  );
}

function ExpiredState({ view }: Readonly<{ view: ViewOf<'expired'> }>): React.JSX.Element {
  const headingRef = useFocusHeadingOnMount();
  return (
    <InviteCard
      tile={<Clock size={26} />}
      tone="muted"
      heading="This invite has expired"
      headingRef={headingRef}
    >
      <InviteCardBody>
        <span className="text-foreground font-medium">
          {view.inviterName} @ {view.companyName}
        </span>{' '}
        invited you on <LocalDate iso={view.sentAt} />, and an invite stays open for 30 days. Ask{' '}
        {view.inviterFirstName} or another {view.companyName} admin to send a new one.
      </InviteCardBody>
      <InviteCardActions>
        <BackToDashboard />
      </InviteCardActions>
    </InviteCard>
  );
}

function ClosedState(): React.JSX.Element {
  const headingRef = useFocusHeadingOnMount();
  return (
    <InviteCard
      tile={<MailX size={26} />}
      tone="muted"
      heading="This invite is no longer open"
      headingRef={headingRef}
    >
      <InviteCardBody>
        It may have been withdrawn, or the link may be incomplete. Ask an admin on your team to send
        a new one.
      </InviteCardBody>
      <InviteCardActions>
        <BackToDashboard />
      </InviteCardActions>
    </InviteCard>
  );
}

/**
 * The accept screen for a company invite, one small component per state. The `other` and `closed`
 * arms never receive a company or inviter name: the viewer has not shown the invite is theirs.
 */
export function InviteAcceptView({
  view,
}: Readonly<{ view: InviteAcceptViewData }>): React.JSX.Element {
  switch (view.state) {
    case 'ready':
      return <ReadyState view={view} />;
    case 'already':
      return <AlreadyState view={view} />;
    case 'other':
      return <OtherState view={view} />;
    case 'unverified':
      return <UnverifiedState view={view} />;
    case 'expired':
      return <ExpiredState view={view} />;
    case 'closed':
      return <ClosedState />;
  }
}
