'use server';
import 'server-only';

import { z } from 'zod';
import { billingConfigRepository } from '@balo/db';
import type { TaxConfigActionResult } from '../_lib/tax-config-types';
import { ENTITY_NAME } from '../_lib/tax-config-view';
import { requireBillingConfigManager } from './_shared/require-billing-config-manager';
import {
  INVALID_REQUEST,
  NOT_FOUND_ERROR,
  afterBillingConfigChange,
  denied,
  failure,
  incompleteError,
  reasonRequired,
  reasonSchema,
  saveFailed,
} from './_shared/tax-config-action';

const inputSchema = z
  .object({
    entityId: z.uuid(),
    reason: reasonSchema,
  })
  .strict();

/**
 * Balo staff switch a billing company on. The repository runs the shared activation predicate
 * under a lock, so a company with missing details or an unset rate is refused, not half-activated.
 */
export async function activateBillingEntityAction(
  input: z.infer<typeof inputSchema>
): Promise<TaxConfigActionResult> {
  const auth = await requireBillingConfigManager();
  if (!auth.ok) return denied(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { entityId } = parsed.data;

  const reason = parsed.data.reason.trim();
  if (reason === '') return reasonRequired();

  let outcome: Awaited<ReturnType<typeof billingConfigRepository.activateEntity>>;
  try {
    outcome = await billingConfigRepository.activateEntity({
      entityId,
      actorUserId: auth.user.id,
      reason,
    });
  } catch (error) {
    return saveFailed(
      'Failed to switch on a billing company',
      { entityId, actorUserId: auth.user.id },
      error
    );
  }

  switch (outcome.outcome) {
    case 'not_found':
      return failure(NOT_FOUND_ERROR, 'not_found');
    case 'already_active':
      return { success: true, message: `${ENTITY_NAME[outcome.entity.code]} is already on.` };
    case 'incomplete':
      return failure(incompleteError(outcome.entity.code), 'incomplete');
    case 'activated': {
      afterBillingConfigChange({
        change: 'entity_activated',
        billingEntityCode: outcome.entity.code,
        actorUserId: auth.user.id,
        subjectId: entityId,
      });
      return {
        success: true,
        message: `${ENTITY_NAME[outcome.entity.code]} is on. Point a region to it to start using it.`,
      };
    }
    default:
      return outcome satisfies never;
  }
}
