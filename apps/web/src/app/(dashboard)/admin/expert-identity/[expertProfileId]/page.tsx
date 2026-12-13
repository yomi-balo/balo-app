import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { expertIdentityRepository } from '@balo/db';
import { PLATFORM_CAPABILITY_LABELS } from '@balo/shared/authz';
import { EntityCrumb } from '@/components/layout/breadcrumb-context';
import { getCurrentUser } from '@/lib/auth/session';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { StaffExpertIdentityWorkspace } from '../_components/staff-expert-identity-workspace';
import { toExpertIdentityPageDto } from '../_lib/expert-identity-view';

/**
 * The Balo-staff page for one expert profile that has lost its agency: a dormant profile (the
 * owner was removed or left) or one carried to a new account whose agency step did not finish.
 * Lookup links here.
 *
 * Reachability is gated on `VIEW_PLATFORM_ADMIN` (same as Lookup); anyone else gets a 404. The
 * two writes render only for holders of `MANAGE_EXPERT_IDENTITY`, and every Server Action
 * re-checks that capability against the live row, so this render-time read is cosmetic.
 *
 * The browser receives a projected `ExpertIdentityPageDto`, never the repository snapshot.
 */

export const metadata: Metadata = {
  title: 'Expert identity — Balo',
  robots: { index: false, follow: false },
};

interface AdminExpertIdentityPageProps {
  params: Promise<{ expertProfileId: string }>;
}

export default async function AdminExpertIdentityPage({
  params,
}: Readonly<AdminExpertIdentityPageProps>): Promise<React.JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  if (!hasPlatformCapability(user, PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN)) {
    notFound();
  }

  const { expertProfileId: rawId } = await params;
  const parsedId = z.uuid().safeParse(rawId);
  if (!parsedId.success) {
    notFound();
  }

  const snapshot = await expertIdentityRepository.getForStaff(parsedId.data);
  if (snapshot === undefined) {
    notFound();
  }

  const dto = toExpertIdentityPageDto(snapshot);
  const canAct = hasPlatformCapability(user, PLATFORM_CAPABILITIES.MANAGE_EXPERT_IDENTITY);
  const permissionName =
    PLATFORM_CAPABILITY_LABELS[PLATFORM_CAPABILITIES.MANAGE_EXPERT_IDENTITY].name;

  return (
    <>
      <EntityCrumb label={`${dto.name}’s profile`} />
      <StaffExpertIdentityWorkspace dto={dto} canAct={canAct} permissionName={permissionName} />
    </>
  );
}
