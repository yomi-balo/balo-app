import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth/session';
import { analyticsIdentifyPropsFor } from '@/lib/auth/impersonation';
import { loadInviteAcceptView } from '@/lib/party-invites/accept-view';
import type { InviteAcceptView as InviteAcceptViewData } from '@/lib/party-invites/types';
import { AnalyticsIdentify } from '@/components/providers/analytics-identify';
import { InviteAcceptView } from '../../_components/invite-accept-view';
import { OnboardingFrame } from '../../_components/onboarding-frame';

interface InviteAcceptPageProps {
  params: Promise<{ inviteId: string }>;
}

const inviteIdSchema = z.uuid();

/**
 * BAL-689 accept screen for an own-domain company invite, for an account that has finished
 * onboarding. The link carries no secret: `loadInviteAcceptView` decides what this viewer may see
 * from the signed-in account's own address, so a forwarded link shows a stranger only the masked
 * address or a closed card.
 *
 * A signed-in account that has not finished onboarding is sent into the wizard, where the company
 * step's invited variant offers the same invite.
 */
export default async function InviteAcceptPage({
  params,
}: Readonly<InviteAcceptPageProps>): Promise<React.JSX.Element> {
  const { inviteId } = await params;

  const user = await getCurrentUser();
  if (!user) {
    const returnTo = encodeURIComponent(`/onboarding/invite/${inviteId}`);
    redirect(`/login?returnTo=${returnTo}`);
  }

  if (!user.onboardingCompleted) {
    redirect('/onboarding');
  }

  const view: InviteAcceptViewData = inviteIdSchema.safeParse(inviteId).success
    ? await loadInviteAcceptView(user, inviteId)
    : { state: 'closed' };

  return (
    <>
      <AnalyticsIdentify {...analyticsIdentifyPropsFor(user)} />
      <OnboardingFrame>
        <InviteAcceptView view={view} />
      </OnboardingFrame>
    </>
  );
}
