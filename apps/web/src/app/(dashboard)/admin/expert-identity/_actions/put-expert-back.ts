'use server';
import 'server-only';

import { z } from 'zod';
import { agencyDeparturesRepository, expertIdentityRepository } from '@balo/db';
import { log } from '@/lib/logging';
import {
  REASON_REQUIRED_ERROR,
  reasonSchema,
} from '../../domains/_actions/_shared/staff-domain-action';
import { personName } from '../../domains/_lib/staff-domain-view';
import type { PutExpertBackActionResult } from '../_lib/expert-identity-types';
import { ownerFirstName, suspendedCopy } from '../_lib/expert-identity-view';
import { deniedFailure, invalidRequest, saveFailed, staleFailure } from './_shared/action-results';
import { afterRestore } from './_shared/after-expert-identity-change';
import { requireExpertIdentityManager } from './_shared/require-expert-identity-manager';

const inputSchema = z.object({ expertProfileId: z.uuid(), reason: reasonSchema }).strict();

/**
 * Put back: returns a removed expert to the agency they left, on the same login, as an expert.
 * The repository checks every precondition and writes the audit row in one transaction; this
 * action authenticates, validates, maps its refusals to copy, and runs the post-commit steps.
 * A reason is required. A suspended login is refused with its own copy; every other refusal
 * means the profile changed under the page.
 */
export async function putExpertBackAction(input: {
  expertProfileId: string;
  reason: string;
}): Promise<PutExpertBackActionResult> {
  const auth = await requireExpertIdentityManager();
  if (!auth.ok) return deniedFailure(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return invalidRequest();
  const { expertProfileId, reason } = parsed.data;
  if (reason === '') return { success: false, error: REASON_REQUIRED_ERROR, field: 'reason' };

  const actorUserId = auth.user.id;
  const context = { expertProfileId, actorUserId };
  try {
    const snapshot = await expertIdentityRepository.getForStaff(expertProfileId);
    if (snapshot === undefined) return staleFailure();

    const result = await agencyDeparturesRepository.restoreAgencyMembership({
      expertProfileId,
      actorUserId,
      reason,
    });
    if (!result.ok) {
      log.warn('Put back refused', { ...context, reason: result.reason });
      if (result.reason === 'suspended') {
        return {
          success: false,
          error: suspendedCopy(ownerFirstName(snapshot.owner)),
          code: 'refused',
        };
      }
      return staleFailure();
    }

    afterRestore({
      actorUserId,
      expertProfileId,
      auditEventId: result.auditEventId,
      agencyId: result.agencyId,
      agencyName: result.agencyName,
      userId: result.userId,
      memberName: personName(snapshot.owner),
      approved: snapshot.profile.approvedAt !== null,
      departedAt: result.departedAt,
    });
    return { success: true };
  } catch (error) {
    return saveFailed('Failed to put an expert back', context, error);
  }
}
