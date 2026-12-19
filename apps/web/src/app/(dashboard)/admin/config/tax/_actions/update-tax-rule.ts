'use server';
import 'server-only';

import { z } from 'zod';
import { billingConfigRepository } from '@balo/db';
import { parseRatePercent } from '@balo/shared/tax';
import type { TaxConfigActionResult } from '../_lib/tax-config-types';
import {
  INVOICE_NOTE_MAX,
  LABEL_REQUIRED_ERROR,
  RATE_ERROR,
  RATE_INPUT_MAX,
  TAX_LABEL_MAX,
  ruleSavedMessage,
} from '../_lib/tax-config-view';
import { requireBillingConfigManager } from './_shared/require-billing-config-manager';
import {
  INVALID_REQUEST,
  NOT_FOUND_ERROR,
  NO_CHANGE_MESSAGE,
  afterBillingConfigChange,
  denied,
  failure,
  fieldError,
  reasonRequired,
  reasonSchema,
  saveFailed,
} from './_shared/tax-config-action';

const inputSchema = z
  .object({
    ruleId: z.uuid(),
    taxLabel: z.string().max(TAX_LABEL_MAX),
    ratePercent: z.string().max(RATE_INPUT_MAX),
    invoiceNote: z.string().max(INVOICE_NOTE_MAX),
    reason: reasonSchema,
  })
  .strict();

/**
 * Balo staff change one tax rule's name, rate and invoice note. The repository locks the row,
 * skips an identical write, and records the audit row in the same transaction.
 */
export async function updateTaxRuleAction(
  input: z.infer<typeof inputSchema>
): Promise<TaxConfigActionResult> {
  const auth = await requireBillingConfigManager();
  if (!auth.ok) return denied(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { ruleId } = parsed.data;

  const reason = parsed.data.reason.trim();
  if (reason === '') return reasonRequired();

  const rateBps = parseRatePercent(parsed.data.ratePercent);
  if (rateBps === null) return fieldError('ratePercent', RATE_ERROR);
  const taxLabel = parsed.data.taxLabel.trim();
  if (rateBps > 0 && taxLabel === '') return fieldError('taxLabel', LABEL_REQUIRED_ERROR);
  const invoiceNote = parsed.data.invoiceNote.trim() === '' ? null : parsed.data.invoiceNote.trim();

  let outcome: Awaited<ReturnType<typeof billingConfigRepository.updateRule>>;
  try {
    outcome = await billingConfigRepository.updateRule({
      ruleId,
      taxLabel,
      rateBps,
      invoiceNote,
      actorUserId: auth.user.id,
      reason,
    });
  } catch (error) {
    return saveFailed('Failed to update tax rule', { ruleId, actorUserId: auth.user.id }, error);
  }

  switch (outcome.outcome) {
    case 'not_found':
      return failure(NOT_FOUND_ERROR, 'not_found');
    case 'unchanged':
      return { success: true, message: NO_CHANGE_MESSAGE };
    case 'updated': {
      afterBillingConfigChange({
        change: 'rule_updated',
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
