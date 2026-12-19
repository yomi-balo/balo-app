'use server';
import 'server-only';

import { z } from 'zod';
import { billingConfigRepository } from '@balo/db';
import { BILLING_ENTITY_CODES, BILLING_REGIONS } from '@balo/shared/tax';
import type { TaxConfigActionResult } from '../_lib/tax-config-types';
import { ENTITY_NAME, REGION_COPY } from '../_lib/tax-config-view';
import { requireBillingConfigManager } from './_shared/require-billing-config-manager';
import {
  INVALID_REQUEST,
  NOT_FOUND_ERROR,
  NO_CHANGE_MESSAGE,
  REGION_LOCKED_ERROR,
  afterBillingConfigChange,
  denied,
  entityInactiveError,
  failure,
  reasonRequired,
  reasonSchema,
  saveFailed,
} from './_shared/tax-config-action';

const inputSchema = z
  .object({
    region: z.enum(BILLING_REGIONS),
    billingEntityCode: z.enum(BILLING_ENTITY_CODES),
    reason: reasonSchema,
  })
  .strict();

/**
 * Balo staff point a client region at a billing company. Australia is locked, and a company that
 * is switched off cannot be routed to; the repository enforces both under a row lock.
 */
export async function setBillingRoutingAction(
  input: z.infer<typeof inputSchema>
): Promise<TaxConfigActionResult> {
  const auth = await requireBillingConfigManager();
  if (!auth.ok) return denied(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { region, billingEntityCode } = parsed.data;

  const reason = parsed.data.reason.trim();
  if (reason === '') return reasonRequired();

  let outcome: Awaited<ReturnType<typeof billingConfigRepository.setRouting>>;
  try {
    outcome = await billingConfigRepository.setRouting({
      region,
      billingEntityCode,
      actorUserId: auth.user.id,
      reason,
    });
  } catch (error) {
    return saveFailed(
      'Failed to change billing routing',
      { region, billingEntityCode, actorUserId: auth.user.id },
      error
    );
  }

  switch (outcome.outcome) {
    case 'region_locked':
      return failure(REGION_LOCKED_ERROR, 'region_locked');
    case 'not_found':
      return failure(NOT_FOUND_ERROR, 'not_found');
    case 'entity_inactive':
      return failure(entityInactiveError(outcome.billingEntityCode), 'entity_inactive');
    case 'unchanged':
      return { success: true, message: NO_CHANGE_MESSAGE };
    case 'changed': {
      afterBillingConfigChange({
        change: 'routing_changed',
        billingEntityCode: outcome.toCode,
        actorUserId: auth.user.id,
        subjectId: outcome.routingId,
      });
      return {
        success: true,
        message: `${REGION_COPY[outcome.region].label} is now billed by ${ENTITY_NAME[outcome.toCode]}.`,
      };
    }
    default:
      return outcome satisfies never;
  }
}
