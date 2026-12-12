'use server';

import 'server-only';

import { z } from 'zod';
import { agencyDeparturesRepository, partyMembershipsRepository } from '@balo/db';
import { evaluateMemberRemoval } from '@balo/shared/authz';
import { requireOnboardedUser } from '@/lib/auth/session';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { log } from '@/lib/logging';
import { LEAVE_FAILED_ERROR, OWNER_CANNOT_LEAVE_ERROR, STALE_ERROR } from './member-action-errors';
import { runAgencyDepartureEffects } from './member-removal-shared';
import { revalidateTeamSurface } from './party-scope';

export type LeaveAgencyResult =
  | { success: true; left: boolean; signedOut: boolean }
  | { success: false; error: string };

const inputSchema = z.object({ agencyId: z.uuid() });

const IMPERSONATION_ERROR = 'Leaving a team is not available while viewing as someone else.';
const NOT_A_MEMBER: LeaveAgencyResult = { success: true, left: false, signedOut: false };

function fail(error: string): LeaveAgencyResult {
  return { success: false, error };
}

/**
 * Leave an agency (BAL-685). A live membership is the only gate: no capability is needed to
 * leave, and the owner can't (`evaluateMemberRemoval` interprets the role). The write is a
 * compare-and-set against the role this action just read. `signedOut` is true only when the
 * login retired with the membership; the client then ends the session. A leaver who keeps their
 * login stays signed in. A repeat is a quiet no-op.
 */
export async function leaveAgency(input: { agencyId: string }): Promise<LeaveAgencyResult> {
  let session;
  try {
    session = await requireOnboardedUser();
  } catch {
    return fail('You must be signed in to do this.');
  }

  if (isImpersonatedSession(session)) {
    log.warn('Agency leave refused — impersonated session', {
      userId: session.id,
      impersonatorUserId: session.impersonatorUserId,
    });
    return fail(IMPERSONATION_ERROR);
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return fail('Invalid request.');
  }
  const { agencyId } = parsed.data;

  try {
    const role = await partyMembershipsRepository.getMemberRole('agency', agencyId, session.id);
    if (role === undefined) return NOT_A_MEMBER;
    if (evaluateMemberRemoval(role).kind === 'refused') return fail(OWNER_CANNOT_LEAVE_ERROR);

    const outcome = await agencyDeparturesRepository.endAgencyMembership({
      agencyId,
      userId: session.id,
      actorUserId: session.id,
      reason: 'left',
      expectedRole: role,
    });

    if (outcome.outcome === 'stale') return fail(STALE_ERROR);
    if (outcome.outcome === 'refused_owner') return fail(OWNER_CANNOT_LEAVE_ERROR);
    if (outcome.outcome === 'not_found') return NOT_A_MEMBER;

    await runAgencyDepartureEffects({
      kind: 'left',
      agencyId,
      userId: session.id,
      actorUserId: session.id,
      ended: outcome,
    });
    log.info('Agency member left', {
      agencyId,
      targetUserId: session.id,
      actorUserId: session.id,
      endedRole: outcome.endedRole,
      joinMethod: outcome.joinMethod,
      loginRetired: outcome.loginRetired,
      soloAgencyId: outcome.soloAgencyId,
      departedExpertProfileId: outcome.departedExpertProfileId,
    });
    // A re-render for a login that just retired would hit the liveness redirect inside the
    // action response, so the surface is only revalidated when the leaver stays signed in.
    if (!outcome.loginRetired) {
      revalidateTeamSurface('agency');
    }
    return { success: true, left: true, signedOut: outcome.loginRetired };
  } catch (error) {
    log.error('Failed to leave agency', {
      agencyId,
      actorUserId: session.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return fail(LEAVE_FAILED_ERROR);
  }
}
