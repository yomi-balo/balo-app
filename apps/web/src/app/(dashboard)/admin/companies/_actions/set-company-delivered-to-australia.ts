'use server';
import 'server-only';

import { z } from 'zod';
import { companiesRepository } from '@balo/db';
import { PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { log } from '@/lib/logging';
import { REASON_REQUIRED_ERROR } from '../../_lib/staff-action-copy';
import type { TaxConfigActionResult } from '../../config/tax/_lib/tax-config-types';
import { requireCompanyDetailsManager } from './_shared/require-company-details-manager';
import {
  COMPANY_GONE_ERROR,
  INVALID_REQUEST,
  SAVE_FAILED_ERROR,
  afterCompanyDetailsChange,
} from './_shared/company-details-action';

const MAX_REASON_LENGTH = 500;

const inputSchema = z
  .object({
    companyId: z.uuid(),
    deliveredToAustralia: z.boolean(),
    reason: z.string().trim().min(1).max(MAX_REASON_LENGTH),
  })
  .strict();

/**
 * Balo staff mark a whole company as buying work for a team in Australia (or take the mark off),
 * so every project whose tax has not locked yet adds GST when it does. It changes tax, so it takes
 * `MANAGE_ANY_KICKOFF_GATE`, as the per-request flag does. The repository writes the audit row, with
 * the reason, in the same transaction.
 *
 * Returns the tax-config result shape so `InlineChangePanel` renders it.
 */
export async function setCompanyDeliveredToAustraliaAction(
  input: z.infer<typeof inputSchema>
): Promise<TaxConfigActionResult> {
  const auth = await requireCompanyDetailsManager(PLATFORM_CAPABILITIES.MANAGE_ANY_KICKOFF_GATE);
  if (!auth.ok) return { success: false, error: auth.error, code: 'denied' };

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.some((issue) => issue.path[0] === 'reason')
      ? { success: false, error: REASON_REQUIRED_ERROR, field: 'reason' }
      : { success: false, error: INVALID_REQUEST };
  }
  const { companyId, deliveredToAustralia, reason } = parsed.data;

  let outcome: Awaited<ReturnType<typeof companiesRepository.setDeliveredToAustralia>>;
  try {
    outcome = await companiesRepository.setDeliveredToAustralia({
      companyId,
      deliveredToAustralia,
      actorUserId: auth.user.id,
      reason,
    });
  } catch (error) {
    log.error('Failed to set the company team-in-Australia flag', {
      companyId,
      actorUserId: auth.user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: SAVE_FAILED_ERROR };
  }

  switch (outcome.outcome) {
    case 'company_not_found':
      return { success: false, error: COMPANY_GONE_ERROR, code: 'not_found' };
    case 'unchanged':
      return {
        success: true,
        message: `Nothing changed — that's already set for ${outcome.companyName}.`,
      };
    case 'changed':
      afterCompanyDetailsChange({
        kind: 'delivered_to_australia',
        actorUserId: auth.user.id,
        companyId,
        deliveredToAustralia: outcome.deliveredToAustralia,
      });
      return {
        success: true,
        message: outcome.deliveredToAustralia
          ? `${outcome.companyName}: team in Australia set. Projects whose tax hasn't locked yet will add GST.`
          : `${outcome.companyName}: team in Australia removed. Projects whose tax hasn't locked yet follow their own setting.`,
      };
    default:
      return outcome satisfies never;
  }
}
