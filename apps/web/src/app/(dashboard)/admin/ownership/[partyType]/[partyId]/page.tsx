import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { partyDomainsStaffRepository } from '@balo/db';
import { PLATFORM_CAPABILITY_LABELS } from '@balo/shared/authz';
import { EntityCrumb } from '@/components/layout/breadcrumb-context';
import { getCurrentUser } from '@/lib/auth/session';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { loadTeamMembers } from '@/lib/team-members/load-team-members';
import { StaffOwnershipWorkspace } from '../../_components/staff-ownership-workspace';
import { toOwnershipMemberDto } from '../../_lib/ownership-view';

/**
 * The Balo-staff ownership page for one company or agency.
 *
 * Reachability is gated on `VIEW_PLATFORM_ADMIN` (same as Lookup, which links here); anyone else
 * gets a 404. The "Make owner" controls render only for holders of `TRANSFER_PARTY_OWNERSHIP`, and
 * the Server Action re-checks that capability against the live row, so this render-time read is
 * cosmetic.
 *
 * The browser receives members projected to `OwnershipMemberDto`, never the repository rows.
 */

export const metadata: Metadata = {
  title: 'Party ownership — Balo',
  robots: { index: false, follow: false },
};

interface AdminPartyOwnershipPageProps {
  params: Promise<{ partyType: string; partyId: string }>;
}

const partyTypeSchema = z.enum(['company', 'agency']);

export default async function AdminPartyOwnershipPage({
  params,
}: Readonly<AdminPartyOwnershipPageProps>): Promise<React.JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  if (!hasPlatformCapability(user, PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN)) {
    notFound();
  }

  const { partyType: rawPartyType, partyId: rawPartyId } = await params;
  const parsedType = partyTypeSchema.safeParse(rawPartyType);
  const parsedId = z.uuid().safeParse(rawPartyId);
  if (!parsedType.success || !parsedId.success) {
    notFound();
  }

  const party = await partyDomainsStaffRepository.getPartyForStaff(parsedType.data, parsedId.data);
  if (party === undefined) {
    notFound();
  }

  const members = await loadTeamMembers(party.partyType, party.partyId);
  const canTransfer = hasPlatformCapability(user, PLATFORM_CAPABILITIES.TRANSFER_PARTY_OWNERSHIP);
  const permissionName =
    PLATFORM_CAPABILITY_LABELS[PLATFORM_CAPABILITIES.TRANSFER_PARTY_OWNERSHIP].name;

  return (
    <>
      <EntityCrumb label={`${party.name} ownership`} />
      <StaffOwnershipWorkspace
        party={{
          partyType: party.partyType,
          partyId: party.partyId,
          name: party.name,
          isPersonal: party.isPersonal,
          memberCount: party.memberCount,
        }}
        members={members === null ? null : members.map(toOwnershipMemberDto)}
        canTransfer={canTransfer}
        permissionName={permissionName}
      />
    </>
  );
}
