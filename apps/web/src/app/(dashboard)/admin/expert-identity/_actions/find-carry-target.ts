'use server';
import 'server-only';

import { z } from 'zod';
import { expertIdentityRepository, type FindCarryTargetResult } from '@balo/db';
import { log } from '@/lib/logging';
import { personName } from '../../domains/_lib/staff-domain-view';
import type { FindCarryTargetActionResult } from '../_lib/expert-identity-types';
import { STALE_STOPS } from '../_lib/expert-identity-view';
import { deniedFailure, invalidRequest, saveFailed, staleFailure } from './_shared/action-results';
import { requireExpertIdentityManager } from './_shared/require-expert-identity-manager';

const inputSchema = z
  .object({
    expertProfileId: z.uuid(),
    email: z.string().trim().max(254).pipe(z.email()),
  })
  .strict();

type FindInput = z.input<typeof inputSchema>;

function toActionResult(
  result: FindCarryTargetResult,
  context: Record<string, unknown>
): FindCarryTargetActionResult {
  if (result.outcome === 'found') {
    const { target } = result;
    return {
      success: true,
      kind: 'found',
      account: {
        userId: target.userId,
        accountName: personName(target) ?? target.email,
        email: target.email,
        signedUpAt: target.signedUpAt.toISOString(),
        draftWillBeDiscarded: result.draftWillBeDiscarded,
        landing: result.landing,
      },
    };
  }
  const stop = result.outcome === 'not_found' ? 'not_found' : result.reason;
  log.warn('Expert identity Find account stopped', { ...context, stop });
  if (STALE_STOPS.has(stop)) return staleFailure();
  return { success: true, kind: 'stopped', stop };
}

/**
 * Find account (read-only): looks up the live account behind an email and checks it the way the
 * carry-over write would, so staff see where it stops before they write anything. Gated on
 * `MANAGE_EXPERT_IDENTITY` because it reveals an account by email. Changes nothing.
 */
export async function findCarryTargetAction(
  input: FindInput
): Promise<FindCarryTargetActionResult> {
  const auth = await requireExpertIdentityManager();
  if (!auth.ok) return deniedFailure(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return invalidRequest();
  const { expertProfileId, email } = parsed.data;

  const context = { expertProfileId, actorUserId: auth.user.id };
  try {
    const result = await expertIdentityRepository.findCarryTarget({ expertProfileId, email });
    return toActionResult(result, context);
  } catch (error) {
    return saveFailed('Failed to find a carry-over account', context, error);
  }
}
