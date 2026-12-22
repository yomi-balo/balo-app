import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { CAPABILITIES, roleHasCapability } from '@balo/shared/authz';
import { agencyMembers, expertProfiles } from '../../schema';
import { assertExpertOwnerLiveTx, ExpertNoLongerAvailableError } from './expert-owner-live';
import type { DbTx } from './engagement-supertype';

/**
 * The gates the two handover repositories share (BAL-686 engagements, BAL-702 proposals): who may
 * hand work over, and who may take it. Each helper takes a row lock that holds until the caller's
 * transaction ends, so both repositories document the same tail of their lock order: actor's
 * membership → the new member's membership → their `users` row → their profile. An agency
 * departure takes membership → users → profile, so the two cannot deadlock.
 */

export interface EligibleProfile {
  id: string;
  rateCents: number | null;
}

/** The user's LIVE role in the agency, held `FOR SHARE` so it cannot change before commit. */
export async function lockLiveRole(
  tx: DbTx,
  agencyId: string,
  userId: string
): Promise<string | undefined> {
  const [row] = await tx
    .select({ role: agencyMembers.role })
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, agencyId),
        eq(agencyMembers.userId, userId),
        isNull(agencyMembers.deletedAt)
      )
    )
    .for('share');
  return row?.role;
}

/**
 * The new expert's profile (id and rate), or undefined when they are not eligible: a live
 * membership of the agency, an approved profile linked to it, and a login that is live.
 * Locks the membership, the login and the profile `FOR SHARE`.
 */
export async function lockEligibleProfile(
  tx: DbTx,
  agencyId: string,
  toUserId: string
): Promise<EligibleProfile | undefined> {
  if ((await lockLiveRole(tx, agencyId, toUserId)) === undefined) return undefined;
  const eligible = and(
    eq(expertProfiles.userId, toUserId),
    eq(expertProfiles.agencyId, agencyId),
    eq(expertProfiles.applicationStatus, 'approved'),
    isNotNull(expertProfiles.approvedAt)
  );
  const [candidate] = await tx
    .select({ id: expertProfiles.id })
    .from(expertProfiles)
    .where(eligible)
    .limit(1);
  if (candidate === undefined) return undefined;
  try {
    await assertExpertOwnerLiveTx(tx, candidate.id);
  } catch (error) {
    if (error instanceof ExpertNoLongerAvailableError) return undefined;
    throw error;
  }
  const [locked] = await tx
    .select({ id: expertProfiles.id, rateCents: expertProfiles.rateCents })
    .from(expertProfiles)
    .where(and(eq(expertProfiles.id, candidate.id), eligible))
    .for('share');
  return locked;
}

/** Whether the actor's live agency role carries `MANAGE_MEMBERS`; locks their membership `FOR SHARE`. */
export async function actorMayHandOver(
  tx: DbTx,
  agencyId: string,
  actorUserId: string
): Promise<boolean> {
  const role = await lockLiveRole(tx, agencyId, actorUserId);
  return role !== undefined && roleHasCapability(role, CAPABILITIES.MANAGE_MEMBERS);
}
