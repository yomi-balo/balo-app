'use server';

import 'server-only';

import { z } from 'zod';
import { agencyDeparturesRepository } from '@balo/db';
import { requireOnboardedUser } from '@/lib/auth/session';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { log } from '@/lib/logging';
import { OWNER_ROLE_ERROR, REMOVE_FAILED_ERROR, STALE_ERROR } from './member-action-errors';
import {
  gateMemberRemoval,
  removalRefusalError,
  runAgencyDepartureEffects,
} from './member-removal-shared';
import { revalidateTeamSurface } from './party-scope';

export type RemoveAgencyMemberResult =
  | {
      success: true;
      removed: boolean;
      /** Live work that moved to "Needs an expert" with this removal; 0 on a no-op. */
      awaitingCount: number;
    }
  | { success: false; error: string };

const inputSchema = z.object({
  agencyId: z.uuid(),
  userId: z.uuid(),
});

const IMPERSONATION_ERROR =
  'Removing a team member is not available while viewing as someone else.';

const NO_OP: RemoveAgencyMemberResult = { success: true, removed: false, awaitingCount: 0 };

function fail(error: string): RemoveAgencyMemberResult {
  return { success: false, error };
}

/**
 * Remove a member from an agency (BAL-685): the membership ends, and the person's login retires
 * when their email is on the agency's domain. Needs `manage_members`; removing an admin needs the
 * owner-only `manage_org`; the owner and the caller themselves are never removable. The write is
 * a compare-and-set against both the target's and the remover's live role this action just read,
 * so a concurrent role change on either reports "stale" instead of removing. A repeat (or
 * concurrent duplicate) is a quiet no-op: `{ success: true, removed: false }`. The calendar
 * disconnect, notification and analytics run after the commit and never fail the action.
 */
export async function removeAgencyMember(input: {
  agencyId: string;
  userId: string;
}): Promise<RemoveAgencyMemberResult> {
  let session;
  try {
    session = await requireOnboardedUser();
  } catch {
    return fail('You must be signed in to do this.');
  }

  // The audit trail and the removed person's notice name `session.id` as the actor; under
  // impersonation that is the impersonated owner/admin, not the staff member acting.
  if (isImpersonatedSession(session)) {
    log.warn('Agency member removal refused — impersonated session', {
      userId: session.id,
      impersonatorUserId: session.impersonatorUserId,
    });
    return fail(IMPERSONATION_ERROR);
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return fail('Invalid request.');
  }
  const { agencyId, userId } = parsed.data;

  try {
    const gate = await gateMemberRemoval(session, {
      partyType: 'agency',
      partyId: agencyId,
      userId,
    });
    if (!gate.ok) {
      const refusal = removalRefusalError(gate.refusal);
      return refusal === undefined ? NO_OP : fail(refusal);
    }

    const outcome = await agencyDeparturesRepository.endAgencyMembership({
      agencyId,
      userId,
      actorUserId: session.id,
      reason: 'removed',
      expectedRole: gate.role,
      actorExpectedRole: gate.actorRole,
    });

    if (outcome.outcome === 'stale') return fail(STALE_ERROR);
    if (outcome.outcome === 'refused_owner') return fail(OWNER_ROLE_ERROR);
    if (outcome.outcome === 'not_found') return NO_OP;

    const awaitingCount = await runAgencyDepartureEffects({
      kind: 'removed',
      agencyId,
      userId,
      actorUserId: session.id,
      ended: outcome,
    });
    log.info('Agency member removed', {
      agencyId,
      targetUserId: userId,
      actorUserId: session.id,
      endedRole: outcome.endedRole,
      joinMethod: outcome.joinMethod,
      loginRetired: outcome.loginRetired,
      soloAgencyId: outcome.soloAgencyId,
      departedExpertProfileId: outcome.departedExpertProfileId,
    });
    revalidateTeamSurface('agency');
    return { success: true, removed: true, awaitingCount };
  } catch (error) {
    log.error('Failed to remove agency member', {
      agencyId,
      targetUserId: userId,
      actorUserId: session.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return fail(REMOVE_FAILED_ERROR);
  }
}
