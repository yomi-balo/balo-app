import 'server-only';

import { agenciesRepository, partyDomainsRepository, type PartyDomainForSettings } from '@balo/db';
import { departureRetiresLogin, isSoloAgency } from '@balo/shared/parties';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { log } from '@/lib/logging';
import { loadAgencyWork, type AgencyWorkData } from '@/lib/team-members/agency-work';
import { loadTeamInvites } from '@/lib/team-members/load-team-invites';
import {
  loadAgencyTeamMembers,
  resolveTeamViewer,
  type AgencyTeamMembers,
} from '@/lib/team-members/load-team-members';
import type { TeamInvitesDto, TeamMemberView, TeamViewer } from '@/lib/team-members/types';
import type { AgencyTeamTabData } from '../_components/settings-tabs';
import { getAgencyExpertStanding } from '@/lib/agency/expert-standing';

export interface AgencyTeamTabResult {
  showTeamTab: boolean;
  agencyTeam: AgencyTeamTabData | null;
}

const HIDDEN: AgencyTeamTabResult = { showTeamTab: false, agencyTeam: null };
const AGENCY_NAME_FALLBACK = 'Your agency';
/** A solo agency with a live domain still gets the tab (the Domains card lives there). */
const MIN_MEMBERS_FOR_TEAM_TAB = 2;

function describeFailure(reason: unknown): { error: string; stack: string | undefined } {
  return {
    error: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  };
}

function settledOr<T>(
  result: PromiseSettledResult<T>,
  fallback: T,
  message: string,
  ctx: object
): T {
  if (result.status === 'fulfilled') return result.value;
  log.error(message, { ...ctx, ...describeFailure(result.reason) });
  return fallback;
}

/**
 * The members whose login retires if they depart. Null when the members or the domain read
 * failed: unknown is not the same as "nobody", so the confirm words the departure neutrally.
 */
function loginRetiringUserIds(
  members: readonly TeamMemberView[] | null,
  liveDomains: ReadonlyArray<{ domain: string }> | null
): string[] | null {
  if (members === null || liveDomains === null) return null;
  const domains = liveDomains.map((row) => row.domain);
  return members
    .filter((member) => departureRetiresLogin(member.email, domains))
    .map((member) => member.userId);
}

/** The viewer's capabilities; a failed read degrades to "can do nothing" (read-only). */
async function resolveViewer(user: { id: string }, agencyId: string): Promise<TeamViewer> {
  try {
    return await resolveTeamViewer(user, { agencyId });
  } catch (error) {
    log.error('Failed to resolve the Team tab viewer', { agencyId, ...describeFailure(error) });
    return { userId: user.id, capabilities: [] };
  }
}

/**
 * Resolve the agency Team tab payload (BAL-684, replacing the BAL-347 Domains tab). Every live
 * agency member can read the tab — `PARTICIPATE` is the read gate — but the viewer's
 * `MANAGE_MEMBERS` is resolved FIRST, and the domains are read for, and sent to, managers
 * only (`domains` is `undefined` for everyone else, so they are never even fetched for a
 * non-manager).
 *
 * The tab's own reads are CONTAINED here (`Promise.allSettled`) so a failure degrades to the
 * card's own error state (`members: null` / `domains: null`) instead of rejecting up to the
 * page-level catch, which would blank the ENTIRE expert-settings surface.
 *
 * Whether the agency is solo comes from its expert standing (`isSoloAgency`), computed here so the
 * Members card never counts profiles itself; a failed standing read reads as not solo.
 *
 * Showing the tab needs POSITIVE evidence that the agency is not solo (ADR-1034): at least
 * `MIN_MEMBERS_FOR_TEAM_TAB` live members, or at least one live domain. When the reads that
 * would supply that evidence fail, the tab is hidden (with a warning) rather than shown as an
 * error to a possibly-solo expert. A manager whose domain read succeeded with a domain still
 * gets the tab, with the Members card in its error state. `agencyId === null` (independent
 * expert) yields no tab either.
 */
export async function resolveAgencyTeamTab(
  user: { id: string },
  agencyId: string | null
): Promise<AgencyTeamTabResult> {
  if (!agencyId) {
    return HIDDEN;
  }
  const isMember = await hasCapability(user, CAPABILITIES.PARTICIPATE, { agencyId });
  if (!isMember) {
    return HIDDEN;
  }

  const ctx = { agencyId };
  const viewer = await resolveViewer(user, agencyId);
  const manages = viewer.capabilities.includes(CAPABILITIES.MANAGE_MEMBERS);

  const [
    summaryResult,
    standingResult,
    membersResult,
    domainsResult,
    invitesResult,
    workResult,
    liveDomainsResult,
  ] = await Promise.allSettled([
    agenciesRepository.getSummaryById(agencyId),
    getAgencyExpertStanding(agencyId),
    loadAgencyTeamMembers(agencyId),
    manages ? partyDomainsRepository.listForPartySettings('agency', agencyId) : undefined,
    manages ? loadTeamInvites('agency', agencyId, true) : null,
    loadAgencyWork(agencyId, { userId: user.id, manages }),
    partyDomainsRepository.listByParty('agency', agencyId),
  ]);

  const summary = settledOr(
    summaryResult,
    null,
    'Failed to load agency summary for the Team tab',
    ctx
  );
  const standing = settledOr(
    standingResult,
    null,
    'Failed to load agency expert standing for the Team tab',
    ctx
  );
  const team = settledOr<AgencyTeamMembers | null>(
    membersResult,
    null,
    'Failed to load agency team members',
    ctx
  );
  const members = team?.members ?? null;
  const domains = manages
    ? settledOr<PartyDomainForSettings[] | null | undefined>(
        domainsResult,
        null,
        'Failed to load agency domains for the Team tab',
        ctx
      )
    : undefined;

  const invites = settledOr<TeamInvitesDto | null>(
    invitesResult,
    null,
    'Failed to load agency invites for the Team tab',
    ctx
  );

  const work = settledOr<AgencyWorkData>(
    workResult,
    { activeCounts: null, liveWork: null, awaitingExpert: manages ? null : undefined },
    'Failed to load agency work for the Team tab',
    ctx
  );
  const liveDomains = settledOr<Array<{ domain: string }> | null>(
    liveDomainsResult,
    null,
    'Failed to load agency domains for the departure confirm',
    ctx
  );

  // A manager left alone with handover work still needs the tab, so the band is evidence too.
  const hasEvidence =
    (members?.length ?? 0) >= MIN_MEMBERS_FOR_TEAM_TAB ||
    (domains?.length ?? 0) >= 1 ||
    (work.awaitingExpert?.length ?? 0) > 0;
  if (!hasEvidence) {
    if (members === null || domains === null) {
      log.warn('Hiding the Team tab: the reads that decide its visibility failed', ctx);
    }
    return HIDDEN;
  }
  if (standing === null) {
    // Without the standing we can't tell a solo consultant from an agency, so we can't choose
    // between the solo view and the agency view. Hide the tab, as the other failed reads do.
    log.warn('Hiding the Team tab: the solo verdict could not be read', ctx);
    return HIDDEN;
  }

  return {
    showTeamTab: true,
    agencyTeam: {
      party: 'agency',
      partyId: agencyId,
      partyName: summary?.name ?? AGENCY_NAME_FALLBACK,
      primaryDomain: domains?.[0]?.domain ?? null,
      joinMode: null,
      members,
      soloAgency: isSoloAgency(standing),
      viewer,
      invites,
      domains,
      activeCounts: work.activeCounts,
      liveWork: work.liveWork,
      loginRetiringUserIds: loginRetiringUserIds(members, liveDomains),
      awaitingExpert: work.awaitingExpert,
      ...(manages ? { clientRates: team?.clientRates ?? null } : {}),
    },
  };
}
