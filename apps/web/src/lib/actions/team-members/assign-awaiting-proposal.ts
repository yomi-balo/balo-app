'use server';

import 'server-only';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { proposalHandoversRepository, type ProposalHandoverRefusal } from '@balo/db';
import { requireOnboardedUser } from '@/lib/auth/session';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { CAPABILITIES, hasCapability } from '@/lib/authz';
import { log } from '@/lib/logging';
import type { AssignAwaitingWorkResult } from './assign-awaiting-work';
import {
  HANDOVER_CLOSED_ERROR,
  HANDOVER_EXPERT_ON_TEAM_ERROR,
  HANDOVER_FAILED_ERROR,
  HANDOVER_INELIGIBLE_ERROR,
  HANDOVER_PROPOSAL_CALL_IN_PROGRESS_ERROR,
  HANDOVER_STALE_ERROR,
  HANDOVER_TEAMMATE_ON_REQUEST_ERROR,
  NO_PERMISSION_ERROR,
} from './member-action-errors';
import { runProposalHandoverEffects } from './proposal-handover-effects';
import { revalidateTeamSurface } from './party-scope';

const inputSchema = z.object({
  agencyId: z.uuid(),
  proposalId: z.uuid(),
  toUserId: z.uuid(),
});

const IMPERSONATION_ERROR = 'Handing work over is not available while viewing as someone else.';

const REFUSAL_ERRORS: Record<ProposalHandoverRefusal, string> = {
  not_found: NO_PERMISSION_ERROR,
  no_permission: NO_PERMISSION_ERROR,
  not_live: HANDOVER_CLOSED_ERROR,
  stale: HANDOVER_STALE_ERROR,
  expert_still_on_team: HANDOVER_EXPERT_ON_TEAM_ERROR,
  ineligible_expert: HANDOVER_INELIGIBLE_ERROR,
  teammate_already_on_request: HANDOVER_TEAMMATE_ON_REQUEST_ERROR,
  call_in_progress: HANDOVER_PROPOSAL_CALL_IN_PROGRESS_ERROR,
};

function fail(error: string): AssignAwaitingWorkResult {
  return { success: false, error };
}

/**
 * Hand a departed expert's open proposal to a teammate (BAL-702, ADR-1046). Gated on
 * `manage_members` in the agency before any other read; the repository re-reads the actor's live
 * role and the teammate's standing inside its transaction, so this is the coarse gate and the
 * menu is only a hint. A repeat (or concurrent duplicate) is a quiet
 * `{ success: true, assigned: false }`. The call teardown, document copy, notification and
 * analytics run after the commit and never fail the action.
 */
export async function assignAwaitingProposal(input: {
  agencyId: string;
  proposalId: string;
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
    log.warn('Proposal handover refused — impersonated session', {
      userId: session.id,
      impersonatorUserId: session.impersonatorUserId,
    });
    return fail(IMPERSONATION_ERROR);
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return fail('Invalid request.');
  }
  const { agencyId, proposalId, toUserId } = parsed.data;

  try {
    if (!(await hasCapability(session, CAPABILITIES.MANAGE_MEMBERS, { agencyId }))) {
      return fail(NO_PERMISSION_ERROR);
    }

    const outcome = await proposalHandoversRepository.handOverOpenProposal({
      proposalId,
      agencyId,
      toUserId,
      actorUserId: session.id,
    });

    if (outcome.outcome === 'already_handed_over') return { success: true, assigned: false };
    if (outcome.outcome !== 'handed_over') return fail(REFUSAL_ERRORS[outcome.outcome]);

    await runProposalHandoverEffects({
      agencyId,
      toUserId,
      actorUserId: session.id,
      handedOver: outcome,
    });
    log.info('Proposal handed over', {
      proposalId,
      toProposalId: outcome.toProposalId,
      projectRequestId: outcome.projectRequestId,
      fromExpertProfileId: outcome.fromExpertProfileId,
      toExpertProfileId: outcome.toExpertProfileId,
      actorUserId: session.id,
      cancelledMeetingCount: outcome.cancelledMeetings.length,
      revokedShareLinkCount: outcome.revokedShareLinkCount,
      copiedGrantCount: outcome.copiedGrantCount,
      repointedDirectRequest: outcome.repointedDirectRequest,
    });
    revalidateTeamSurface('agency');
    revalidatePath(`/projects/${outcome.projectRequestId}`);
    return { success: true, assigned: true };
  } catch (error) {
    log.error('Failed to hand over proposal', {
      proposalId,
      agencyId,
      toUserId,
      actorUserId: session.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return fail(HANDOVER_FAILED_ERROR);
  }
}
