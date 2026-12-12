import { and, eq, exists, inArray, isNotNull, isNull, lte, not, sql, type SQL } from 'drizzle-orm';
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
  users,
} from '../schema';
import { OPEN_PROPOSAL_STATUSES } from './proposals';

/**
 * agency-work (ADR-1062) — an agency's live work, split by whether the expert delivering it is
 * still a live member. Feeds the Team tab's per-member "N active" count and the managers'
 * "Needs an expert" band.
 *
 * Two kinds of work, read as two queries and merged:
 *  · ENGAGEMENTS — `status='active'` cases and projects whose `delivering_agency_id` is the
 *    agency (the pin survives the expert's departure, so the work stays the agency's).
 *  · PROPOSALS — current, open proposals (`OPEN_PROPOSAL_STATUSES`). A proposal has no agency
 *    pin, so the live arm reads the profile's `agency_id`, and the awaiting arm reads the
 *    expert's ENDED membership: a proposal is the agency's only when that membership recorded
 *    the proposal's profile as linked to this agency at departure
 *    (`departed_expert_profile_id`) AND the proposal was created during the membership
 *    (`joined_at <= created_at <= deleted_at`). That keeps out work for another agency, work
 *    from before the expert joined, and the expert's later solo work.
 *
 * Explicit projections only: names, titles and ids, never emails or other PII.
 */

export type AgencyWorkKind = 'case' | 'project' | 'proposal';

export interface AgencyWorkRow {
  kind: AgencyWorkKind;
  /** The engagement id (case/project) or the proposal id. */
  id: string;
  /** Link target: the engagement id, or the proposal's project request id. */
  targetId: string;
  title: string | null;
  clientName: string | null;
  expertUserId: string;
  /** Null when the expert's `users` row is soft-deleted. */
  expertFirstName: string | null;
  expertLastName: string | null;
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

/**
 * An ENDED membership of `agencyId` that recorded the outer proposal's profile as linked to this
 * agency at departure, and during which the proposal was created. `membershipId` narrows it to
 * one ended membership.
 */
function proposalMadeDuringEndedMembership(agencyId: string, membershipId?: string): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(agencyMembers)
      .where(
        and(
          eq(agencyMembers.agencyId, agencyId),
          eq(agencyMembers.departedExpertProfileId, proposals.expertProfileId),
          isNotNull(agencyMembers.deletedAt),
          lte(agencyMembers.joinedAt, proposals.createdAt),
          lte(proposals.createdAt, agencyMembers.deletedAt),
          membershipId === undefined ? undefined : eq(agencyMembers.id, membershipId)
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
            createdAt: row.createdAt,
          },
        ]
      : []
  );
}

async function selectProposalWork(agencyId: string, scope: WorkScope): Promise<AgencyWorkRow[]> {
  const ownership =
    scope.standing === 'live'
      ? and(eq(expertProfiles.agencyId, agencyId), liveMembershipOf(agencyId))
      : and(
          not(liveMembershipOf(agencyId)),
          proposalMadeDuringEndedMembership(agencyId, scope.membership?.id)
        );
  const rows = await db
    .select({
      id: proposals.id,
      projectRequestId: proposals.projectRequestId,
      title: projectRequests.title,
      clientName: companies.name,
      expertUserId: expertProfiles.userId,
      expertFirstName: users.firstName,
      expertLastName: users.lastName,
      createdAt: proposals.createdAt,
    })
    .from(proposals)
    .innerJoin(expertProfiles, eq(expertProfiles.id, proposals.expertProfileId))
    .leftJoin(users, and(eq(users.id, expertProfiles.userId), isNull(users.deletedAt)))
    .innerJoin(
      projectRequests,
      and(eq(projectRequests.id, proposals.projectRequestId), isNull(projectRequests.deletedAt))
    )
    .leftJoin(companies, eq(companies.id, projectRequests.companyId))
    .where(
      and(
        inArray(proposals.status, [...OPEN_PROPOSAL_STATUSES]),
        eq(proposals.isCurrent, true),
        isNull(proposals.deletedAt),
        ownership
      )
    );

  return rows.map((row) => ({
    kind: 'proposal',
    id: row.id,
    targetId: row.projectRequestId,
    title: row.title,
    clientName: row.clientName,
    expertUserId: row.expertUserId,
    expertFirstName: row.expertFirstName,
    expertLastName: row.expertLastName,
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
   * a proposal counts only when it was made for this agency during an ended membership (see the
   * module docblock).
   */
  listAwaitingExpert: async (agencyId: string): Promise<AgencyWorkRow[]> =>
    listWork(agencyId, { standing: 'departed' }),

  /**
   * How many of the "Needs an expert" band's items the ended membership `membershipId` left
   * there: the departed person's agency-pinned engagements, and the proposals made during THAT
   * membership (not an earlier one). Read it right after the departure commits. 0 when the
   * membership is unknown or still live.
   */
  countAwaitingForMembership: async (membershipId: string): Promise<number> => {
    const membership = await findEndedMembership(membershipId);
    if (membership === undefined) return 0;
    const rows = await listWork(membership.agencyId, { standing: 'departed', membership });
    return rows.length;
  },
};
