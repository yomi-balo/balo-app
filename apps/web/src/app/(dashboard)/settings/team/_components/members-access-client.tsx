'use client';

import type {
  PartyDomainForSettings,
  PendingJoinRequestRow,
  ResolvedJoinRequestRow,
} from '@balo/db';
import { DomainsSection } from '@/components/balo/domain-join/domains-section';
import type { TeamMembersDto } from '@/lib/team-members/types';
import { PartyHeader } from './party-header';
import { CompanyMembersCard } from './company-members-card';
import { JoinModeSection } from './join-mode-section';

/**
 * Everything only a viewer who can manage members receives. A plain member's DTO carries
 * `admin: null`, so domains, join mode and the request queue are never read or serialised.
 */
export interface MembersAdminDto {
  domains: PartyDomainForSettings[] | null;
  mode: 'auto' | 'request' | 'off';
  lastChangedByName: string | null;
  lastChangedAt: Date | null;
  pending: PendingJoinRequestRow[];
  resolved: ResolvedJoinRequestRow[];
}

export interface MembersAccessDto {
  companyId: string;
  companyName: string;
  team: TeamMembersDto;
  admin: MembersAdminDto | null;
}

/**
 * The company Team shell (BAL-347, reshaped by BAL-684): the Members card for every live
 * member, then — only for a viewer who can manage members — Domains and Join mode. The
 * join-request queue lives inside the Members card. Company-only by placement: the agency
 * surface never imports this tree.
 */
export function MembersAccessClient({
  dto,
}: Readonly<{ dto: MembersAccessDto }>): React.JSX.Element {
  const { admin } = dto;
  return (
    <div className="mx-auto max-w-3xl">
      <PartyHeader companyName={dto.companyName} canManage={admin !== null} />
      <div className="flex flex-col gap-4">
        <CompanyMembersCard team={dto.team} admin={admin} />
        {admin !== null && (
          <>
            <DomainsSection party="company" partyName={dto.companyName} domains={admin.domains} />
            <JoinModeSection
              companyId={dto.companyId}
              initialMode={admin.mode}
              lastChangedByName={admin.lastChangedByName}
              lastChangedAt={admin.lastChangedAt}
              invitesOn={dto.team.invites != null}
            />
          </>
        )}
      </div>
    </div>
  );
}
