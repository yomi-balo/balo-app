import 'server-only';

import {
  agenciesRepository,
  partyInvitesRepository,
  payoutsRepository,
  projectEngagementsRepository,
} from '@balo/db';
import { extractEmailDomain } from '@balo/shared/domains';
import { personDisplayName } from '@balo/shared/parties';
import type { SessionUser } from '@/lib/auth/session';
import { CAPABILITIES, hasCapability } from '@/lib/authz';
import { loadOversightAgencies } from '@/lib/projects-inbox/agency-oversight';

/**
 * BAL-699 — everything the agency dashboard renders, for a member with no expert profile. The
 * view carries facts, not copy: `buildAgencyReadySteps` and the component turn them into words.
 * No money appears here by design.
 */
export interface AgencyDashboardView {
  firstName: string;
  agencyName: string;
  /** The viewer's email domain, which anyone at the agency can use to join by applying. */
  domain: string | null;
  /** The viewer can manage the agency's members: they see the set-up list and the team numbers. */
  manages: boolean;
  /** The viewer can manage the agency's billing: they can open the Payouts tab to add details. */
  managesBilling: boolean;
  memberCount: number;
  approvedCount: number;
  inReviewCount: number;
  /** Invites still waiting to be accepted; always 0 for a non-manager, who never reads them. */
  waitingInviteCount: number;
  firstApprovedName: string | null;
  liveProjectCount: number;
  hasPayoutDetails: boolean;
  /** The viewer has an expert profile of their own (in review): "Start consulting" has nothing to offer. */
  hasExpertProfile: boolean;
  /** Projects (the agency view) has something to show this viewer. */
  canOpenProjects: boolean;
}

async function resolveWaitingInviteCount(agencyId: string): Promise<number> {
  const waiting = await partyInvitesRepository.listWaitingForParty('agency', agencyId);
  return waiting.length;
}

export async function loadAgencyDashboard(
  user: SessionUser,
  agencyId: string
): Promise<AgencyDashboardView> {
  const [summary, standing, manages, managesBilling, hasPayoutDetails, liveByAgency, oversight] =
    await Promise.all([
      agenciesRepository.getSummaryById(agencyId),
      agenciesRepository.getExpertStanding(agencyId),
      hasCapability(user, CAPABILITIES.MANAGE_MEMBERS, { agencyId }),
      hasCapability(user, CAPABILITIES.MANAGE_BILLING, { agencyId }),
      payoutsRepository.hasPayoutDetails(agencyId),
      projectEngagementsRepository.countLiveByAgency([agencyId]),
      loadOversightAgencies(user),
    ]);
  if (summary === undefined) throw new Error(`Agency ${agencyId} not found`);

  // Only a manager sees who is still to join, so only a manager's invites are read.
  const waitingInviteCount = manages ? await resolveWaitingInviteCount(agencyId) : 0;

  const firstApprovedName =
    standing.firstApproved === null
      ? null
      : personDisplayName(standing.firstApproved.firstName, standing.firstApproved.lastName, '') ||
        null;

  return {
    firstName: user.firstName ?? 'there',
    agencyName: summary.name,
    domain: extractEmailDomain(user.email),
    manages,
    managesBilling,
    memberCount: summary.memberCount,
    approvedCount: standing.approvedCount,
    inReviewCount: standing.inReviewCount,
    waitingInviteCount,
    firstApprovedName,
    liveProjectCount: liveByAgency.get(agencyId) ?? 0,
    hasPayoutDetails,
    hasExpertProfile: Boolean(user.expertProfileId),
    canOpenProjects: oversight.length > 0,
  };
}
