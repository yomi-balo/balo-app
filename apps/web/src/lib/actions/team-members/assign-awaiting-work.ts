'use server';

import 'server-only';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  engagementHandoversRepository,
  engagementsRepository,
  type HandoverRefusal,
} from '@balo/db';
import { requireOnboardedUser } from '@/lib/auth/session';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { administersDeliveringAgency } from '@/lib/authz/engagement';
import { log } from '@/lib/logging';
import {
  HANDOVER_CALL_IN_PROGRESS_ERROR,
  HANDOVER_CLOSED_ERROR,
  HANDOVER_EXPERT_ON_TEAM_ERROR,
  HANDOVER_FAILED_ERROR,
  HANDOVER_HAS_REVIEWS_ERROR,
  HANDOVER_INELIGIBLE_ERROR,
  HANDOVER_STALE_ERROR,
  NO_PERMISSION_ERROR,
} from './member-action-errors';
import { runHandoverEffects } from './handover-effects';
import { revalidateTeamSurface } from './party-scope';

export type AssignAwaitingWorkResult =
  | { success: true; assigned: boolean }
  | { success: false; error: string };

const inputSchema = z.object({
  engagementId: z.uuid(),
  toUserId: z.uuid(),
});

const IMPERSONATION_ERROR = 'Handing work over is not available while viewing as someone else.';

const REFUSAL_ERRORS: Record<HandoverRefusal, string> = {
  not_found: NO_PERMISSION_ERROR,
  not_live: HANDOVER_CLOSED_ERROR,
  stale: HANDOVER_STALE_ERROR,
  expert_still_on_team: HANDOVER_EXPERT_ON_TEAM_ERROR,
  no_permission: NO_PERMISSION_ERROR,
  ineligible_expert: HANDOVER_INELIGIBLE_ERROR,
  has_reviews: HANDOVER_HAS_REVIEWS_ERROR,
  call_in_progress: HANDOVER_CALL_IN_PROGRESS_ERROR,
};

function fail(error: string): AssignAwaitingWorkResult {
  return { success: false, error };
}

/**
 * Hand an engagement whose expert left the agency to a teammate (BAL-686, ADR-1046). Gated on
 * `administersDeliveringAgency`, the agency half of `manage_engagement`, before any other read;
 * the repository re-reads the actor's live role and the new expert's standing inside its
 * transaction, so this is the coarse gate and the menu is only a hint. A repeat (or concurrent
 * duplicate) is a quiet `{ success: true, assigned: false }`. The calendar hand-off,
 * notification and analytics run after the commit and never fail the action.
 */
export async function assignAwaitingWork(input: {
  engagementId: string;
  toUserId: string;
}): Promise<AssignAwaitingWorkResult> {
  let session;
  try {
    session = await requireOnboardedUser();
  } catch {
    return fail('You must be signed in to do this.');
  }

  // The audit row and the notices name `session.id` as the actor; under impersonation that is
  // the impersonated owner/admin, not the staff member acting.
  if (isImpersonatedSession(session)) {
    log.warn('Expert handover refused — impersonated session', {
      userId: session.id,
      impersonatorUserId: session.impersonatorUserId,
    });
    return fail(IMPERSONATION_ERROR);
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return fail('Invalid request.');
  }
  const { engagementId, toUserId } = parsed.data;

  try {
    const engagement = await engagementsRepository.findById(engagementId);
    const deliveringAgencyId = engagement?.deliveringAgencyId ?? null;
    // A missing or non-agency engagement answers exactly like a refused caller, so the action
    // doesn't confirm which engagement ids exist.
    if (engagement === undefined || deliveringAgencyId === null) {
      return fail(NO_PERMISSION_ERROR);
    }

    const permitted = await administersDeliveringAgency(session, {
      expertProfileId: engagement.expertProfileId,
      agency: { from: 'engagement', deliveringAgencyId },
    });
    if (!permitted) {
      return fail(NO_PERMISSION_ERROR);
    }

    const outcome = await engagementHandoversRepository.reassignDeliveringExpert({
      engagementId,
      expectedFromExpertProfileId: engagement.expertProfileId,
      toUserId,
      actorUserId: session.id,
    });

    if (outcome.outcome === 'already_assigned') return { success: true, assigned: false };
    if (outcome.outcome !== 'reassigned') return fail(REFUSAL_ERRORS[outcome.outcome]);

    await runHandoverEffects({
      engagementId,
      toUserId,
      actorUserId: session.id,
      reassigned: outcome,
    });
    log.info('Engagement expert reassigned', {
      engagementId,
      fromExpertProfileId: outcome.fromExpertProfileId,
      toExpertProfileId: outcome.toExpertProfileId,
      actorUserId: session.id,
      reprojectedMeetingCount: outcome.upcomingMeetings.length,
    });
    revalidateTeamSurface('agency');
    revalidatePath(`/engagements/${engagementId}`);
    revalidatePath(`/cases/${engagementId}`);
    return { success: true, assigned: true };
  } catch (error) {
    log.error('Failed to hand over engagement', {
      engagementId,
      toUserId,
      actorUserId: session.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return fail(HANDOVER_FAILED_ERROR);
  }
}
