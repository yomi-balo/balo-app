import { and, eq, exists, inArray, isNotNull, isNull, not, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../client';
import {
  agencyMembers,
  caseEngagements,
  companies,
  engagements,
  expertProfiles,
  projectEngagements,
  projectRequests,
  proposals,
  requestExpertRelationships,
  users,
} from '../schema';
import { expertOwnerIsLive } from './_shared/expert-owner-live';
import { OPEN_PROPOSAL_STATUSES } from './proposals';

/**
 * agency-work (ADR-1062) — an agency's live work, split by whether the expert delivering it is
 * still a live member. Feeds the Team tab's per-member "N active" count and the managers'
 * "Needs an expert" band.
 *
 * The work is the agency's active cases and projects: `status='active'` engagements whose
 * `delivering_agency_id` is the agency. The pin survives the expert's departure, so the work stays
 * the agency's.
 *
 * It also carries the agency's open proposals, for the departed standing only (BAL-702). A
 * proposal has no agency pin, so it belongs to the agency through the ended membership: the
 * proposal's expert left this agency, with `departed_expert_profile_id` naming that profile, and
 * the proposal was created inside the membership window. It is listed while the login is retired
 * and the expert has not rejoined, the track is still open, and the request is not closed,
 * accepted or kicked off. Live members' proposals never appear, so the per-member "N active"
 * count stays engagements-only.
 *
 * Explicit projections only: names, titles and ids, never emails or other PII.
 */

export type AgencyWorkKind = 'case' | 'project' | 'proposal';

export interface AgencyWorkRow {
  kind: AgencyWorkKind;
  /** The engagement id, or the proposal id for a proposal. */
  id: string;
  /** Link target: the engagement id, or the project request id for a proposal. */
  targetId: string;
  title: string | null;
  clientName: string | null;
  expertUserId: string;
  /** Null when the expert's `users` row is soft-deleted. */
  expertFirstName: string | null;
  expertLastName: string | null;
  /** The expert profile's own per-minute rate before any fee; null when none is set (always null for a proposal). Server-side only. */
  expertRateCents: number | null;
  createdAt: Date;
}

/**
 * Whose work a read returns: experts still in the agency, or experts who have left it. A
 * departed read given `membership` returns only the work that one ended membership left
 * awaiting an expert.
 */
type WorkScope = { standing: 'live' } | { standing: 'departed'; membership?: EndedMembership };

/** An ended `agency_members` row. */
interface EndedMembership {
  id: string;
  agencyId: string;
  userId: string;
}

/** A live `agency_members` row for (agency, the outer row's expert). */
function liveMembershipOf(agencyId: string): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(agencyMembers)
      .where(
        and(
          eq(agencyMembers.agencyId, agencyId),
          eq(agencyMembers.userId, expertProfiles.userId),
          isNull(agencyMembers.deletedAt)
        )
      )
  );
}

/** On a one-membership read, only that membership's person delivers the engagement. */
function engagementOfMembershipPerson(scope: WorkScope): SQL | undefined {
  if (scope.standing === 'live' || scope.membership === undefined) return undefined;
  return eq(expertProfiles.userId, scope.membership.userId);
}

async function selectEngagementWork(agencyId: string, scope: WorkScope): Promise<AgencyWorkRow[]> {
  const membership = liveMembershipOf(agencyId);
  const rows = await db
    .select({
      id: engagements.id,
      engagementType: engagements.engagementType,
      caseTitle: caseEngagements.title,
      requestTitle: projectRequests.title,
      clientName: companies.name,
      expertUserId: expertProfiles.userId,
      expertFirstName: users.firstName,
      expertLastName: users.lastName,
      expertRateCents: expertProfiles.rateCents,
      createdAt: engagements.createdAt,
    })
    .from(engagements)
    .innerJoin(expertProfiles, eq(expertProfiles.id, engagements.expertProfileId))
    .leftJoin(users, and(eq(users.id, expertProfiles.userId), isNull(users.deletedAt)))
    .leftJoin(companies, eq(companies.id, engagements.companyId))
    .leftJoin(
      caseEngagements,
      and(eq(caseEngagements.engagementId, engagements.id), isNull(caseEngagements.deletedAt))
    )
    .leftJoin(
      projectEngagements,
      and(eq(projectEngagements.engagementId, engagements.id), isNull(projectEngagements.deletedAt))
    )
    .leftJoin(
      projectRequests,
      and(
        eq(projectRequests.id, projectEngagements.projectRequestId),
        isNull(projectRequests.deletedAt)
      )
    )
    .where(
      and(
        eq(engagements.deliveringAgencyId, agencyId),
        eq(engagements.status, 'active'),
        inArray(engagements.engagementType, ['case', 'project']),
        isNull(engagements.deletedAt),
        scope.standing === 'live' ? membership : not(membership),
        engagementOfMembershipPerson(scope)
      )
    );

  return rows.flatMap((row) =>
    row.engagementType === 'case' || row.engagementType === 'project'
      ? [
          {
            kind: row.engagementType,
            id: row.id,
            targetId: row.id,
            title: row.engagementType === 'case' ? row.caseTitle : row.requestTitle,
            clientName: row.clientName,
            expertUserId: row.expertUserId,
            expertFirstName: row.expertFirstName,
            expertLastName: row.expertLastName,
            expertRateCents: row.expertRateCents,
            createdAt: row.createdAt,
          },
        ]
      : []
  );
}

/** A proposal's request is still in play: not closed, accepted or kicked off. */
const REQUEST_STATUSES_OUT_OF_PLAY = ['closed', 'accepted', 'kickoff_approved'] as const;

/**
 * Open proposals left by a departed expert. Only the `departed` standing reads proposals.
 *
 * The ended membership is joined on `departed_expert_profile_id`, with the proposal created
 * inside `[joined_at, deleted_at]`. Windows for one (agency, user) are disjoint, so a proposal
 * matches at most one membership row.
 */
async function selectProposalWork(agencyId: string, scope: WorkScope): Promise<AgencyWorkRow[]> {
  if (scope.standing === 'live') return [];

  const ended = alias(agencyMembers, 'ended_membership');
  const rows = await db
    .select({
      id: proposals.id,
      targetId: proposals.projectRequestId,
      title: projectRequests.title,
      clientName: companies.name,
      expertUserId: expertProfiles.userId,
      expertFirstName: users.firstName,
      expertLastName: users.lastName,
      createdAt: proposals.createdAt,
    })
    .from(proposals)
    .innerJoin(
      ended,
      and(
        eq(ended.agencyId, agencyId),
        eq(ended.departedExpertProfileId, proposals.expertProfileId),
        isNotNull(ended.deletedAt),
        sql`${proposals.createdAt} >= ${ended.joinedAt}`,
        sql`${proposals.createdAt} <= ${ended.deletedAt}`
      )
    )
    .innerJoin(
      requestExpertRelationships,
      and(
        eq(requestExpertRelationships.id, proposals.relationshipId),
        isNull(requestExpertRelationships.deletedAt),
        inArray(requestExpertRelationships.status, ['proposal_requested', 'proposal_submitted']),
        isNull(requestExpertRelationships.declinedAt),
        isNull(requestExpertRelationships.notSelectedAt)
      )
    )
    .innerJoin(
      projectRequests,
      and(
        eq(projectRequests.id, proposals.projectRequestId),
        isNull(projectRequests.deletedAt),
        not(inArray(projectRequests.status, [...REQUEST_STATUSES_OUT_OF_PLAY]))
      )
    )
    .innerJoin(expertProfiles, eq(expertProfiles.id, proposals.expertProfileId))
    .leftJoin(users, and(eq(users.id, expertProfiles.userId), isNull(users.deletedAt)))
    .leftJoin(companies, eq(companies.id, projectRequests.companyId))
    .where(
      and(
        isNull(proposals.deletedAt),
        eq(proposals.isCurrent, true),
        inArray(proposals.status, [...OPEN_PROPOSAL_STATUSES]),
        not(expertOwnerIsLive),
        not(liveMembershipOf(agencyId)),
        scope.membership === undefined ? undefined : eq(ended.id, scope.membership.id)
      )
    );

  return rows.map((row) => ({
    kind: 'proposal',
    id: row.id,
    targetId: row.targetId,
    title: row.title,
    clientName: row.clientName,
    expertUserId: row.expertUserId,
    expertFirstName: row.expertFirstName,
    expertLastName: row.expertLastName,
    expertRateCents: null,
    createdAt: row.createdAt,
  }));
}

/** Oldest first, then by id, so the order is total. */
function byCreatedAtThenId(a: AgencyWorkRow, b: AgencyWorkRow): number {
  const delta = a.createdAt.getTime() - b.createdAt.getTime();
  if (delta !== 0) return delta;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

async function listWork(agencyId: string, scope: WorkScope): Promise<AgencyWorkRow[]> {
  const [engagementRows, proposalRows] = await Promise.all([
    selectEngagementWork(agencyId, scope),
    selectProposalWork(agencyId, scope),
  ]);
  return [...engagementRows, ...proposalRows].sort(byCreatedAtThenId);
}

async function findEndedMembership(membershipId: string): Promise<EndedMembership | undefined> {
  const [row] = await db
    .select({
      id: agencyMembers.id,
      agencyId: agencyMembers.agencyId,
      userId: agencyMembers.userId,
    })
    .from(agencyMembers)
    .where(and(eq(agencyMembers.id, membershipId), isNotNull(agencyMembers.deletedAt)));
  return row;
}

export const agencyWorkRepository = {
  /**
   * Live work delivered by experts who are still live members of `agencyId`, oldest first. The
   * caller groups it by `expertUserId` for the per-member "N active" count.
   */
  listLiveWorkByMember: async (agencyId: string): Promise<AgencyWorkRow[]> =>
    listWork(agencyId, { standing: 'live' }),

  /**
   * Live work whose expert is no longer a live member of `agencyId`, oldest first: the
   * "Needs an expert" band. Engagements stay the agency's through their delivering-agency pin;
   * a departed expert's open proposals come through the ended membership.
   */
  listAwaitingExpert: async (agencyId: string): Promise<AgencyWorkRow[]> =>
    listWork(agencyId, { standing: 'departed' }),

  /**
   * How many of the "Needs an expert" band's items the ended membership `membershipId` left
   * there: the departed person's active engagements pinned to the agency plus their open
   * proposals made for it during that membership. Read it right after the
   * departure commits. 0 when the membership is unknown or still live.
   */
  countAwaitingForMembership: async (membershipId: string): Promise<number> => {
    const membership = await findEndedMembership(membershipId);
    if (membership === undefined) return 0;
    const rows = await listWork(membership.agencyId, { standing: 'departed', membership });
    return rows.length;
  },
};
