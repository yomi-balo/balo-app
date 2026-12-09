'use client';

import { MembersSection } from '@/components/balo/team-members/members-section';
import type { TeamMembersDto } from '@/lib/team-members/types';
import type { MembersAdminDto } from './members-access-client';
import { ResolvedDisclosure } from './resolved-disclosure';
import { useJoinRequestQueue } from './use-join-request-queue';
import { WaitingToJoinBand } from './waiting-to-join-band';

/** The manager-only add-ons: the waiting band, its header pill and the resolved history. */
function ManagedMembersCard({
  team,
  admin,
}: Readonly<{ team: TeamMembersDto; admin: MembersAdminDto }>): React.JSX.Element {
  const queue = useJoinRequestQueue(admin.pending);
  const waiting = queue.visible.length;

  return (
    <MembersSection
      dto={team}
      headerPill={waiting > 0 ? `${waiting} waiting` : undefined}
      waitingBand={<WaitingToJoinBand mode={admin.mode} queue={queue} />}
      footerDisclosure={<ResolvedDisclosure resolved={admin.resolved} />}
    />
  );
}

/**
 * The company Members card (BAL-684). Every live member gets the shared list; only a viewer
 * who can manage members (`admin` non-null) also gets the join-request band and history.
 */
export function CompanyMembersCard({
  team,
  admin,
}: Readonly<{ team: TeamMembersDto; admin: MembersAdminDto | null }>): React.JSX.Element {
  if (admin === null) {
    return <MembersSection dto={team} />;
  }
  return <ManagedMembersCard team={team} admin={admin} />;
}
