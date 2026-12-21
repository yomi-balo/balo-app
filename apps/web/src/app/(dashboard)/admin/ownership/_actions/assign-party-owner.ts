'use server';
import 'server-only';

import { z } from 'zod';
import { companiesRepository, type AssignOwnerRefusal } from '@balo/db';
import { log } from '@/lib/logging';
import {
  INVALID_REQUEST,
  REASON_REQUIRED_ERROR,
  SAVE_FAILED_ERROR,
  loadPartyTarget,
  partyIdSchema,
  reasonSchema,
} from '../../domains/_actions/_shared/staff-domain-action';
import { personName } from '../../domains/_lib/staff-domain-view';
import type { AssignOwnerActionResult } from '../_lib/ownership-types';
import {
  FOOTER_COPY,
  SELF_APPOINTMENT_ERROR,
  assignSuccessStatus,
  assignSuccessToast,
  staleTeamError,
} from '../_lib/ownership-view';
import { requirePartyOwnershipTransferrer } from './_shared/require-party-ownership-transferrer';
import { UNNAMED_PERSON, afterOwnerAssignment } from './_shared/after-ownership-transfer';

const inputSchema = z
  .object({
    partyId: partyIdSchema,
    toUserId: z.uuid(),
    reason: reasonSchema,
  })
  .strict();

type AssignInput = z.infer<typeof inputSchema>;

const failure = (error: string): AssignOwnerActionResult => ({ success: false, error });

// The personal-workspace copy reads only partyName, so the blank names are safe.
const REFUSAL_COPY: Record<AssignOwnerRefusal, (partyName: string) => string> = {
  has_owner: staleTeamError,
  target_not_member: staleTeamError,
  personal_workspace: (partyName) =>
    FOOTER_COPY.personal({ partyName, ownerFirstName: '', permissionName: '' }),
};

const STALE_REFUSALS: ReadonlySet<AssignOwnerRefusal> = new Set(['has_owner', 'target_not_member']);

function refusalResult(reason: AssignOwnerRefusal, partyName: string): AssignOwnerActionResult {
  return {
    success: false,
    error: REFUSAL_COPY[reason](partyName),
    code: STALE_REFUSALS.has(reason) ? 'stale' : 'refused',
  };
}

/**
 * Balo staff make a live member the owner of a company that has none. The repository promotes the
 * member, downgrades any pending owner invite and writes the audit row in one transaction; this
 * action authenticates, validates, maps the typed refusals to copy, and runs the post-commit
 * steps. A reason is required.
 */
export async function assignPartyOwnerAction(input: AssignInput): Promise<AssignOwnerActionResult> {
  const auth = await requirePartyOwnershipTransferrer();
  if (!auth.ok) return { success: false, error: auth.error, code: 'denied' };

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { partyId, toUserId, reason } = parsed.data;
  const actorUserId = auth.user.id;
  if (toUserId === actorUserId) {
    log.warn('Company owner assignment refused: staff self-appointment', {
      partyId,
      actorUserId,
    });
    return { success: false, error: SELF_APPOINTMENT_ERROR, code: 'refused' };
  }
  if (reason === '') return { success: false, error: REASON_REQUIRED_ERROR, field: 'reason' };

  const logContext = { partyId, toUserId, actorUserId };
  try {
    const party = await loadPartyTarget('company', partyId);
    if (party === undefined) {
      log.warn('Owner assignment party not found', logContext);
      return failure(SAVE_FAILED_ERROR);
    }

    const result = await companiesRepository.assignOwner({
      companyId: partyId,
      toUserId,
      actorUserId,
      reason,
    });
    if (!result.ok) {
      log.warn('Company owner assignment refused', { ...logContext, reason: result.reason });
      return refusalResult(result.reason, party.partyName);
    }

    const toName = personName(result.to);
    afterOwnerAssignment({
      actorUserId,
      partyId,
      partyName: party.partyName,
      auditEventId: result.auditEventId,
      memberCount: result.memberCount,
      toUserId,
      toName,
      targetPreviousRole: result.targetPreviousRole,
      downgradedOwnerInviteCount: result.downgradedOwnerInviteIds.length,
    });
    const to = { name: toName ?? UNNAMED_PERSON };
    return {
      success: true,
      message: assignSuccessToast(party.partyName, to),
      statusMessage: assignSuccessStatus(party.partyName, to),
    };
  } catch (error) {
    log.error('Failed to assign company owner', {
      ...logContext,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return failure(SAVE_FAILED_ERROR);
  }
}
