import { notFound, redirect } from 'next/navigation';
import {
  type PartyDomainForSettings,
  partyDomainsRepository,
  companiesRepository,
  auditEventsRepository,
  partyJoinRequestsRepository,
  usersRepository,
} from '@balo/db';
import { getCurrentUser } from '@/lib/auth/session';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { log } from '@/lib/logging';
import { loadTeamInvites } from '@/lib/team-members/load-team-invites';
import { loadTeamMembers, resolveTeamViewer } from '@/lib/team-members/load-team-members';
import { loadUpcomingBookingCounts } from '@/lib/team-members/upcoming-bookings';
import { MembersAccessClient, type MembersAdminDto } from './_components/members-access-client';

/**
 * The read-only Domains list for this company, contained so a failed read degrades to the
 * Domains section's own error state (`null`) instead of blanking the whole surface.
 */
async function loadDomains(companyId: string): Promise<PartyDomainForSettings[] | null> {
  try {
    return await partyDomainsRepository.listForPartySettings('company', companyId);
  } catch (error) {
    log.error('Failed to load company domains for members & access', {
      companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return null;
  }
}

async function loadLastChangedByName(
  actorUserId: string | null | undefined
): Promise<string | null> {
  if (!actorUserId) return null;
  const [changer] = await usersRepository.findNamesByIds([actorUserId]);
  const name = changer
    ? [changer.firstName, changer.lastName].filter(Boolean).join(' ').trim()
    : '';
  return name.length > 0 ? name : null;
}

/**
 * The manager-only reads: domains, the latest join-mode change, and the pending and resolved
 * join requests. Called ONLY for a viewer who holds `MANAGE_MEMBERS`, so a plain member's
 * request never reads (or serialises) any of it.
 */
async function loadAdminData(
  companyId: string,
  mode: MembersAdminDto['mode']
): Promise<MembersAdminDto> {
  const [domains, latestChange, pending, resolved] = await Promise.all([
    loadDomains(companyId),
    auditEventsRepository.findLatestByEntityAndAction({
      entityType: 'company',
      entityId: companyId,
      action: 'company.join_mode_changed',
    }),
    partyJoinRequestsRepository.listPendingByParty('company', companyId),
    partyJoinRequestsRepository.listResolvedByParty('company', companyId),
  ]);

  return {
    domains,
    mode,
    lastChangedByName: await loadLastChangedByName(latestChange?.actorUserId),
    lastChangedAt: latestChange?.createdAt ?? null,
    pending,
    resolved,
  };
}

function onlyLiveMembers(
  counts: Record<string, number> | null,
  members: ReadonlyArray<{ userId: string }> | null
): Record<string, number> | null {
  if (counts === null) return null;
  const live = new Set((members ?? []).map((member) => member.userId));
  return Object.fromEntries(Object.entries(counts).filter(([userId]) => live.has(userId)));
}

/**
 * Company Team (BAL-347, reshaped by BAL-684). Gating order: sign-in → `PARTICIPATE` on the
 * session company (every live member sees the list) → `notFound()` for a PERSONAL workspace
 * (only a company promoted to a shared organization at the onboarding Intent step reaches this
 * surface). The viewer's `MANAGE_MEMBERS` / `MANAGE_ORG` are read live, in parallel with the
 * member list; only a manager then triggers the domains / join-mode / request-queue / invite
 * reads, and the client DTO carries `admin: null` and `invites: null` for everyone else. The same
 * manager-only batch reads each person's upcoming-consultation count for the removal confirm
 * (BAL-690); a failed count read is `null` and only drops that caution line.
 */
export default async function MembersAccessPage(): Promise<React.JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }

  const companyId = user.companyId;

  const allowed = await hasCapability(user, CAPABILITIES.PARTICIPATE, { companyId });
  if (!allowed) {
    notFound();
  }

  const company = await companiesRepository.findById(companyId);
  // Personal workspaces have no member-management surface (BAL-347 decision). The
  // same row also carries `domainJoinMode` for the join-mode section below.
  if (company === undefined || company.isPersonal) {
    notFound();
  }

  try {
    const [viewer, members] = await Promise.all([
      resolveTeamViewer(user, { companyId }),
      loadTeamMembers('company', companyId),
    ]);
    const manages = viewer.capabilities.includes(CAPABILITIES.MANAGE_MEMBERS);
    const [admin, invites, allUpcomingCounts] = manages
      ? await Promise.all([
          loadAdminData(companyId, company.domainJoinMode),
          loadTeamInvites('company', companyId, true),
          loadUpcomingBookingCounts(companyId),
        ])
      : [null, null, null];
    // The counts carry every meeting booker (staff, former members). The client only needs the
    // people on the list, so drop every other id before it crosses the serialization boundary.
    const upcomingConsultations = onlyLiveMembers(allUpcomingCounts, members);

    return (
      <MembersAccessClient
        dto={{
          companyId,
          companyName: company.name,
          team: {
            party: 'company',
            partyId: companyId,
            partyName: company.name,
            primaryDomain: admin?.domains?.[0]?.domain ?? null,
            joinMode: admin?.mode ?? null,
            members,
            viewer,
            invites,
            upcomingConsultations,
          },
          admin,
        }}
      />
    );
  } catch (error) {
    log.error('Failed to load members & access', {
      userId: user.id,
      companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    throw error;
  }
}
