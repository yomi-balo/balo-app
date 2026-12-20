'use server';
import 'server-only';

import { z } from 'zod';
import { billingConfigRepository } from '@balo/db';
import type { TaxConfigActionResult } from '../_lib/tax-config-types';
import { ruleSavedMessage } from '../_lib/tax-config-view';
import { requireBillingConfigManager } from './_shared/require-billing-config-manager';
import {
  INVALID_REQUEST,
  NOT_FOUND_ERROR,
  NO_CHANGE_MESSAGE,
  afterBillingConfigChange,
  denied,
  failure,
  reasonRequired,
  reasonSchema,
  saveFailed,
} from './_shared/tax-config-action';

const inputSchema = z
  .object({
    ruleId: z.uuid(),
    enabled: z.boolean(),
    reason: reasonSchema,
  })
  .strict();

/** Balo staff switch one tax rule on or off. A switched-off rule holds invoices; it never falls back. */
export async function setTaxRuleEnabledAction(
  input: z.infer<typeof inputSchema>
): Promise<TaxConfigActionResult> {
  const auth = await requireBillingConfigManager();
  if (!auth.ok) return denied(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { ruleId, enabled } = parsed.data;

  const reason = parsed.data.reason.trim();
  if (reason === '') return reasonRequired();

  let outcome: Awaited<ReturnType<typeof billingConfigRepository.setRuleEnabled>>;
  try {
    outcome = await billingConfigRepository.setRuleEnabled({
      ruleId,
      enabled,
      actorUserId: auth.user.id,
      reason,
    });
  } catch (error) {
    return saveFailed(
      'Failed to switch a tax rule on or off',
      { ruleId, enabled, actorUserId: auth.user.id },
      error
    );
  }

  switch (outcome.outcome) {
    case 'not_found':
      return failure(NOT_FOUND_ERROR, 'not_found');
    case 'unchanged':
      return { success: true, message: NO_CHANGE_MESSAGE };
    case 'changed': {
      afterBillingConfigChange({
        change: outcome.after.enabled ? 'rule_enabled' : 'rule_disabled',
        billingEntityCode: outcome.after.billingEntityCode,
        actorUserId: auth.user.id,
        subjectId: ruleId,
      });
      return { success: true, message: ruleSavedMessage(outcome.after) };
    }
    default:
      return outcome satisfies never;
  }
}
