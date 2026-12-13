'use server';
import 'server-only';

import { z } from 'zod';
import {
  agenciesRepository,
  companiesRepository,
  type PartyType,
  type TransferOwnershipRefusal,
  type TransferOwnershipResult,
} from '@balo/db';
import { log } from '@/lib/logging';
import {
  INVALID_REQUEST,
  REASON_REQUIRED_ERROR,
  SAVE_FAILED_ERROR,
  loadPartyTarget,
  partyIdSchema,
  partyTypeSchema,
  reasonSchema,
} from '../../domains/_actions/_shared/staff-domain-action';
import { personName } from '../../domains/_lib/staff-domain-view';
import type { TransferOwnershipActionResult } from '../_lib/ownership-types';
import { FOOTER_COPY, staleTeamError, successStatus, successToast } from '../_lib/ownership-view';
import { requirePartyOwnershipTransferrer } from './_shared/require-party-ownership-transferrer';
import {
  UNNAMED_PERSON,
  afterOwnershipTransfer,
  type OwnershipChange,
} from './_shared/after-ownership-transfer';

const inputSchema = z
  .object({
    partyType: partyTypeSchema,
    partyId: partyIdSchema,
    fromUserId: z.uuid(),
    toUserId: z.uuid(),
    reason: reasonSchema,
  })
  .strict();

type TransferInput = z.infer<typeof inputSchema>;
interface TransferRequest {
  partyId: string;
  fromUserId: string;
  toUserId: string;
  actorUserId: string;
  reason: string;
}

const failure = (error: string): TransferOwnershipActionResult => ({ success: false, error });

function saveFailed(
  context: Record<string, unknown>,
  error: unknown
): TransferOwnershipActionResult {
  log.error('Failed to transfer party ownership', {
    ...context,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  return failure(SAVE_FAILED_ERROR);
}

const TRANSFER: Record<PartyType, (input: TransferRequest) => Promise<TransferOwnershipResult>> = {
  company: ({ partyId, ...rest }) =>
    companiesRepository.transferOwnership({ companyId: partyId, ...rest }),
  agency: ({ partyId, ...rest }) =>
    agenciesRepository.transferOwnership({ agencyId: partyId, ...rest }),
};

const SELF_APPOINTMENT_ERROR = "Balo staff can't make themselves the owner of a customer team.";

// Personal-workspace and agency-of-one copy reads only partyName, so the blank names are safe.
const REFUSAL_COPY: Record<TransferOwnershipRefusal, (partyName: string) => string> = {
  stale_owner: staleTeamError,
  target_not_member: staleTeamError,
  personal_workspace: (partyName) =>
    FOOTER_COPY.personal({ partyName, ownerFirstName: '', permissionName: '' }),
  solo_agency: (partyName) =>
    FOOTER_COPY.agency_of_one({ partyName, ownerFirstName: '', permissionName: '' }),
};

const STALE_REFUSALS: ReadonlySet<TransferOwnershipRefusal> = new Set([
  'stale_owner',
  'target_not_member',
]);

function refusalResult(
  reason: TransferOwnershipRefusal,
  partyName: string
): TransferOwnershipActionResult {
  return {
    success: false,
    error: REFUSAL_COPY[reason](partyName),
    code: STALE_REFUSALS.has(reason) ? 'stale' : 'refused',
  };
}

/**
 * Balo staff move a party's ownership to a teammate. The repository swaps the two roles and
 * writes the audit row in one transaction; this action authenticates, validates, maps the typed
 * refusals to copy, and runs the post-commit steps. A reason is required.
 */
export async function transferPartyOwnershipAction(
  input: TransferInput
): Promise<TransferOwnershipActionResult> {
  const auth = await requirePartyOwnershipTransferrer();
  if (!auth.ok) return { success: false, error: auth.error, code: 'denied' };

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success || parsed.data.fromUserId === parsed.data.toUserId) {
    return failure(INVALID_REQUEST);
  }
  const { partyType, partyId, fromUserId, toUserId, reason } = parsed.data;
  if (toUserId === auth.user.id) {
    log.warn('Party ownership transfer refused: staff self-appointment', {
      partyType,
      partyId,
      fromUserId,
      actorUserId: auth.user.id,
    });
    return { success: false, error: SELF_APPOINTMENT_ERROR, code: 'refused' };
  }
  if (reason === '') return { success: false, error: REASON_REQUIRED_ERROR, field: 'reason' };

  const actorUserId = auth.user.id;
  const logContext = { partyType, partyId, fromUserId, toUserId, actorUserId };
  try {
    const party = await loadPartyTarget(partyType, partyId);
    if (party === undefined) {
      log.warn('Ownership transfer party not found', logContext);
      return failure(SAVE_FAILED_ERROR);
    }

    const result = await TRANSFER[partyType]({
      partyId,
      fromUserId,
      toUserId,
      reason,
      actorUserId,
    });
    if (!result.ok) {
      log.warn('Party ownership transfer refused', { ...logContext, reason: result.reason });
      return refusalResult(result.reason, party.partyName);
    }

    const change: OwnershipChange = {
      actorUserId,
      partyType,
      partyId,
      partyName: party.partyName,
      auditEventId: result.auditEventId,
      memberCount: result.memberCount,
      fromUserId,
      toUserId,
      fromName: personName(result.from),
      toName: personName(result.to),
      targetPreviousRole: result.targetPreviousRole,
    };
    afterOwnershipTransfer(change);
    const from = { name: change.fromName ?? UNNAMED_PERSON };
    const to = { name: change.toName ?? UNNAMED_PERSON };
    return {
      success: true,
      message: successToast(to),
      statusMessage: successStatus(party.partyName, from, to),
    };
  } catch (error) {
    return saveFailed(logContext, error);
  }
}
