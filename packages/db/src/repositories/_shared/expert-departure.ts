import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { agencies, agencyMembers, auditEvents, users } from '../../schema';
import type { DbExecutor } from './db-executor';

/**
 * The departure that left an expert profile dormant (BAL-692): the newest agency membership that
 * `agencyDeparturesRepository.endAgencyMembership` ended while the profile was linked to that
 * agency, with how it ended. Read by the staff dormant-profile page and by Put back.
 *
 * The membership row is the one with `departed_expert_profile_id` = the profile and `deleted_at`
 * set. That marker is written on both departure paths (retire and own-email), so a caller that
 * needs "dormant" must still check the profile itself (`agency_id IS NULL AND
 * agency_departed_at IS NOT NULL`).
 */

const DEPARTURE_ACTIONS = {
  'party_membership.removed': 'removed',
  'party_membership.left': 'left',
} as const satisfies Record<string, ProfileDepartureHow>;

/** How the membership ended: removed by a manager, or left by the member. */
export type ProfileDepartureHow = 'removed' | 'left';

type AgencyJoinMethod = (typeof agencyMembers.$inferSelect)['joinMethod'];

export interface ProfileDeparture {
  /** The ended `agency_members` row. */
  membershipId: string;
  agencyId: string;
  agencyName: string;
  /** The member whose membership ended: the profile's owner at the time. */
  userId: string;
  /** When the membership ended (`agency_members.deleted_at`). */
  endedAt: Date;
  /** The ended row's join method; Put back reuses it for the fresh row. */
  joinMethod: AgencyJoinMethod;
  how: ProfileDepartureHow;
  /** Who ended it (`deleted_by_user_id`): the manager, or the member themselves. */
  actorUserId: string | null;
  actorFirstName: string | null;
  actorLastName: string | null;
  /**
   * Whether the departure retired the login (`loginRetired` on its audit row). `false` when the
   * audit row is missing, so a caller gated on it fails closed.
   */
  loginRetired: boolean;
}

interface DepartureAudit {
  how: ProfileDepartureHow;
  loginRetired: boolean;
}

/** The ended membership's `party_membership.removed` / `.left` audit row, newest first. */
async function selectDepartureAudit(
  membershipId: string,
  exec: DbExecutor
): Promise<DepartureAudit | undefined> {
  const [row] = await exec
    .select({ action: auditEvents.action, metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, 'agency_member'),
        eq(auditEvents.entityId, membershipId),
        inArray(auditEvents.action, Object.keys(DEPARTURE_ACTIONS))
      )
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.seq))
    .limit(1);
  if (row === undefined) return undefined;
  const how = DEPARTURE_ACTIONS[row.action as keyof typeof DEPARTURE_ACTIONS];
  return { how, loginRetired: metadataLoginRetired(row.metadata) };
}

/** `metadata.loginRetired === true`; anything else (missing, malformed) reads as false. */
function metadataLoginRetired(metadata: unknown): boolean {
  if (typeof metadata !== 'object' || metadata === null) return false;
  return (metadata as Record<string, unknown>)['loginRetired'] === true;
}

/**
 * The newest departure of `expertProfileId` (see the module docblock), or `undefined` when no
 * ended membership names it. `how` falls back to the row's own deleter when the audit row is
 * missing: the member themselves means `left`, anyone else `removed`.
 */
export async function selectLatestDeparture(
  expertProfileId: string,
  exec: DbExecutor
): Promise<ProfileDeparture | undefined> {
  const [row] = await exec
    .select({
      membershipId: agencyMembers.id,
      agencyId: agencyMembers.agencyId,
      agencyName: agencies.name,
      userId: agencyMembers.userId,
      endedAt: agencyMembers.deletedAt,
      joinMethod: agencyMembers.joinMethod,
      actorUserId: agencyMembers.deletedByUserId,
      actorFirstName: users.firstName,
      actorLastName: users.lastName,
    })
    .from(agencyMembers)
    .innerJoin(agencies, eq(agencies.id, agencyMembers.agencyId))
    .leftJoin(users, eq(users.id, agencyMembers.deletedByUserId))
    .where(
      and(
        eq(agencyMembers.departedExpertProfileId, expertProfileId),
        isNotNull(agencyMembers.deletedAt)
      )
    )
    .orderBy(desc(agencyMembers.deletedAt), desc(agencyMembers.id))
    .limit(1);
  // The WHERE requires `deleted_at`; the null check only narrows the column's type.
  if (!row?.endedAt) return undefined;

  const audit = await selectDepartureAudit(row.membershipId, exec);
  const fallbackHow: ProfileDepartureHow = row.actorUserId === row.userId ? 'left' : 'removed';
  return {
    ...row,
    endedAt: row.endedAt,
    how: audit?.how ?? fallbackHow,
    loginRetired: audit?.loginRetired ?? false,
  };
}
