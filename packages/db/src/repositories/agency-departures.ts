import { and, eq, isNull } from 'drizzle-orm';
import { roleIsOwner } from '@balo/shared/authz';
import { deriveExpertChecklist } from '@balo/shared/experts';
import { departureRetiresLogin, soloAgencyName } from '@balo/shared/parties';
import { db } from '../client';
import { agencyMembers, expertProfiles, partyDomains, users } from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { agenciesRepository } from './agencies';
import { auditEventsRepository } from './audit-events';
import { expertSearchabilityRepository } from './expert-searchability';
import { expertsRepository } from './experts';
import { cancelLiveInvitesForEmailInTx } from './party-invites';

/**
 * agency-departures (ADR-1062) — ending an agency membership, by removal or by leaving, in ONE
 * transaction. Kept apart from `party-memberships.ts` so it can call `agenciesRepository`
 * (which imports `party-memberships`) without an import cycle. `@balo/db` never notifies or
 * tracks: the caller maps the result to notifications, analytics and the calendar disconnect
 * after commit.
 *
 * Whether the person keeps their login is decided by `departureRetiresLogin` over the agency's
 * live domains:
 *  · RETIRE — the login's email is on one of the agency's domains, so the login belongs to the
 *    agency. `users.status` becomes `inactive`, and a profile linked to this agency is detached
 *    and marked departed, which keeps it out of search for good.
 *  · KEEP — the login is the person's own. A profile linked to this agency moves to a new
 *    agency-of-one, and the person stays signed in.
 */

export type AgencyJoinMethod = (typeof agencyMembers.$inferSelect)['joinMethod'];

export type AgencyDepartureReason = 'removed' | 'left';

interface EndAgencyMembershipBase {
  agencyId: string;
  /** The member whose membership ends. */
  userId: string;
  /** Who ended it: the remover, or the member themselves when they leave. */
  actorUserId: string;
  /** The member's role the caller gated on; a different live role → `stale`. */
  expectedRole: string;
}

export type EndAgencyMembershipInput =
  | (EndAgencyMembershipBase & {
      reason: 'removed';
      /** The remover's own role the caller gated on; a different or ended membership → `stale`. */
      actorExpectedRole: string;
    })
  | (EndAgencyMembershipBase & { reason: 'left' });

export type EndAgencyMembershipResult =
  | {
      outcome: 'ended';
      /** The ended `agency_members` row; `agencyWorkRepository.countAwaitingForMembership` reads it. */
      membershipId: string;
      /** The `party_membership.removed` / `.left` audit row — the notification's correlation id. */
      auditEventId: string;
      endedRole: string;
      joinMethod: AgencyJoinMethod;
      loginRetired: boolean;
      /** Whether the person has any expert profile, whichever agency it links (or none). */
      hadExpertProfile: boolean;
      /** Set on the retire path when a profile linked this agency (calendar disconnect target). */
      departedExpertProfileId: string | null;
      /** Set on the own-email path when a profile linked this agency. */
      soloAgencyId: string | null;
      cancelledInviteIds: string[];
    }
  | { outcome: 'not_found' }
  | { outcome: 'refused_owner' }
  | { outcome: 'stale' };

const DEPARTURE_AUDIT_ACTION: Record<AgencyDepartureReason, string> = {
  removed: 'party_membership.removed',
  left: 'party_membership.left',
};

interface DepartingPerson {
  email: string;
  firstName: string | null;
  lastName: string | null;
}

interface LockedMember {
  id: string;
  role: string;
  joinMethod: AgencyJoinMethod;
}

/** Lock the LIVE agency membership for (agency, user), whatever its join method. */
async function lockLiveAgencyMember(
  tx: DbExecutor,
  agencyId: string,
  userId: string
): Promise<LockedMember | undefined> {
  const [row] = await tx
    .select({
      id: agencyMembers.id,
      role: agencyMembers.role,
      joinMethod: agencyMembers.joinMethod,
    })
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, agencyId),
        eq(agencyMembers.userId, userId),
        isNull(agencyMembers.deletedAt)
      )
    )
    .for('update');
  return row;
}

/** The remover's LIVE role in the agency, held `FOR SHARE` so it cannot change before commit. */
async function lockRemoverRole(
  tx: DbExecutor,
  agencyId: string,
  actorUserId: string
): Promise<string | undefined> {
  const [row] = await tx
    .select({ role: agencyMembers.role })
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, agencyId),
        eq(agencyMembers.userId, actorUserId),
        isNull(agencyMembers.deletedAt)
      )
    )
    .for('share');
  return row?.role;
}

/**
 * Lock the departing member's row and, on a removal, the remover's row. The two locks are taken
 * in user-id order, so two managers removing each other at once queue rather than deadlock: the
 * second finds its own membership ended and reports `stale`. `removerStillHoldsRole` is true for
 * a leave, which has no separate remover.
 */
async function lockMemberAndRemover(
  tx: DbExecutor,
  input: EndAgencyMembershipInput
): Promise<{ member: LockedMember | undefined; removerStillHoldsRole: boolean }> {
  const lockMember = (): Promise<LockedMember | undefined> =>
    lockLiveAgencyMember(tx, input.agencyId, input.userId);
  if (input.reason === 'left') {
    return { member: await lockMember(), removerStillHoldsRole: true };
  }
  const lockRemover = (): Promise<string | undefined> =>
    lockRemoverRole(tx, input.agencyId, input.actorUserId);
  if (input.actorUserId < input.userId) {
    const removerRole = await lockRemover();
    const member = await lockMember();
    return { member, removerStillHoldsRole: removerRole === input.actorExpectedRole };
  }
  const member = await lockMember();
  const removerRole = await lockRemover();
  return { member, removerStillHoldsRole: removerRole === input.actorExpectedRole };
}

/** Whether the person has any expert profile, whichever agency it links (or none). */
async function hasAnyExpertProfile(tx: DbExecutor, userId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: expertProfiles.id })
    .from(expertProfiles)
    .where(eq(expertProfiles.userId, userId))
    .limit(1);
  return row !== undefined;
}

/**
 * Lock the departing person's `users` row. Serialises every departure of one person, so a
 * concurrent status write or second departure waits for this one.
 */
async function lockDepartingPerson(tx: DbExecutor, userId: string): Promise<DepartingPerson> {
  const [person] = await tx
    .select({ email: users.email, firstName: users.firstName, lastName: users.lastName })
    .from(users)
    .where(eq(users.id, userId))
    .for('update');
  if (person === undefined) {
    throw new Error('endAgencyMembership: departing member has no users row');
  }
  return person;
}

/** The agency's live domains — the same predicate as `partyDomainsRepository.listByParty`. */
async function selectLiveAgencyDomains(tx: DbExecutor, agencyId: string): Promise<string[]> {
  const rows = await tx
    .select({ domain: partyDomains.domain })
    .from(partyDomains)
    .where(
      and(
        eq(partyDomains.partyType, 'agency'),
        eq(partyDomains.partyId, agencyId),
        isNull(partyDomains.deletedAt)
      )
    );
  return rows.map((row) => row.domain);
}

/**
 * The retire path: detach a profile linked to this agency (marking it departed), then make the
 * login inactive. A login that is already `suspended` stays suspended.
 */
async function retireLogin(
  tx: DbExecutor,
  input: EndAgencyMembershipInput,
  profileId: string | undefined
): Promise<void> {
  if (profileId !== undefined) {
    const detached = await expertsRepository.detachFromAgencyOnDeparture(
      profileId,
      input.agencyId,
      tx
    );
    if (!detached) {
      throw new Error(
        `endAgencyMembership: expert profile ${profileId} no longer links agency ${input.agencyId}`
      );
    }
  }
  await tx
    .update(users)
    .set({ status: 'inactive' })
    .where(and(eq(users.id, input.userId), eq(users.status, 'active')));
}

/**
 * Re-derive searchability for a profile the departure touched, on the same transaction, so the
 * committed state is never searchable for a profile the departure made incomplete.
 */
async function reconcileSearchable(
  tx: DbExecutor,
  profileId: string,
  actorUserId: string
): Promise<void> {
  const snapshot = await expertSearchabilityRepository.loadInputs(profileId, tx);
  if (snapshot === undefined) {
    throw new Error(`endAgencyMembership: expert profile ${profileId} vanished mid-departure`);
  }
  const derived = deriveExpertChecklist(snapshot.inputs);
  await expertSearchabilityRepository.applySearchable(
    {
      expertProfileId: profileId,
      searchable: derived.allComplete,
      actorUserId,
      source: 'agency_membership_ended',
      failingItems: derived.failingItems,
    },
    tx
  );
}

/**
 * Settle the profile linked to this agency (`profileId`, already row-locked) and the login after
 * the membership row has ended. Returns the profile the retire path detached and the
 * agency-of-one the own-email path created.
 */
async function settleDepartedProfile(
  tx: DbExecutor,
  input: EndAgencyMembershipInput,
  person: DepartingPerson,
  loginRetired: boolean,
  profileId: string | undefined
): Promise<{ departedExpertProfileId: string | null; soloAgencyId: string | null }> {
  if (loginRetired) {
    await retireLogin(tx, input, profileId);
  }
  if (profileId === undefined) {
    return { departedExpertProfileId: null, soloAgencyId: null };
  }
  let soloAgencyId: string | null = null;
  if (!loginRetired) {
    const solo = await agenciesRepository.provisionSolo(
      {
        name: soloAgencyName(person.firstName, person.lastName),
        userId: input.userId,
        actorUserId: input.actorUserId,
        expertProfileId: profileId,
        replacesAgencyId: input.agencyId,
      },
      tx
    );
    soloAgencyId = solo.agencyId;
  }
  await reconcileSearchable(tx, profileId, input.actorUserId);
  return { departedExpertProfileId: loginRetired ? profileId : null, soloAgencyId };
}

export const agencyDeparturesRepository = {
  /**
   * End an agency member's membership in ONE transaction. Locks the live row (any join method,
   * including legacy `personal_workspace` rows), then:
   *
   *   · no live row → `not_found` (a repeat or a concurrent duplicate; writes nothing)
   *   · the owner role → `refused_owner`; a role other than `expectedRole` → `stale`; on a
   *     removal, a remover whose own live role is not `actorExpectedRole` (or who is no longer
   *     a live member) → `stale`; no write
   *   · else lock the `users` row, decide `loginRetired` from the agency's live domains, lock
   *     the profile linked to this agency, soft-delete the membership (`deleted_at`,
   *     `deleted_by_user_id`, and `departed_expert_profile_id` = that profile, else null),
   *     audit `party_membership.removed` or `party_membership.left` (ids and roles only, never
   *     names or emails), cancel the person's open invites to the agency, then settle the
   *     linked profile and the login (see the module docblock) and re-derive the profile's
   *     searchability with source `agency_membership_ended` — then `ended`.
   *
   * A profile linked to a DIFFERENT agency is never touched, though the login can still retire
   * under the domain rule. The caller owns the capability checks and everything after commit.
   */
  endAgencyMembership: async (
    input: EndAgencyMembershipInput,
    exec?: DbExecutor
  ): Promise<EndAgencyMembershipResult> => {
    const run = async (tx: DbExecutor): Promise<EndAgencyMembershipResult> => {
      const { member, removerStillHoldsRole } = await lockMemberAndRemover(tx, input);
      if (member === undefined) return { outcome: 'not_found' };
      if (roleIsOwner(member.role)) return { outcome: 'refused_owner' };
      if (member.role !== input.expectedRole || !removerStillHoldsRole) {
        return { outcome: 'stale' };
      }

      const person = await lockDepartingPerson(tx, input.userId);
      const loginRetired = departureRetiresLogin(
        person.email,
        await selectLiveAgencyDomains(tx, input.agencyId)
      );
      const linkedProfileId = await expertsRepository.findProfileIdLinkedToAgencyForUpdate(
        input.userId,
        input.agencyId,
        tx
      );

      const now = new Date();
      await tx
        .update(agencyMembers)
        .set({
          deletedAt: now,
          deletedByUserId: input.actorUserId,
          departedExpertProfileId: linkedProfileId ?? null,
        })
        .where(eq(agencyMembers.id, member.id));
      const audit = await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: DEPARTURE_AUDIT_ACTION[input.reason],
          entityType: 'agency_member',
          entityId: member.id,
          metadata: {
            partyType: 'agency',
            partyId: input.agencyId,
            userId: input.userId,
            endedRole: member.role,
            joinMethod: member.joinMethod,
            loginRetired,
          },
        },
        tx
      );
      const cancelled = await cancelLiveInvitesForEmailInTx(
        tx,
        {
          partyType: 'agency',
          partyId: input.agencyId,
          email: person.email,
          actorUserId: input.actorUserId,
          reason: input.reason === 'left' ? 'member_left' : 'member_removed',
        },
        now
      );
      const settled = await settleDepartedProfile(tx, input, person, loginRetired, linkedProfileId);
      const hadExpertProfile =
        linkedProfileId !== undefined || (await hasAnyExpertProfile(tx, input.userId));

      return {
        outcome: 'ended',
        membershipId: member.id,
        auditEventId: audit.id,
        endedRole: member.role,
        joinMethod: member.joinMethod,
        loginRetired,
        hadExpertProfile,
        ...settled,
        cancelledInviteIds: cancelled.map((invite) => invite.id),
      };
    };
    return exec ? run(exec) : db.transaction(run);
  },
};
