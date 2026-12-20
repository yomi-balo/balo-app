import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { BillingEntityCode } from '@balo/shared/tax';
import { log } from '@/lib/logging';
import { trackServerAndFlush, BILLING_SERVER_EVENTS } from '@/lib/analytics/server';
import { REASON_REQUIRED_ERROR, SAVE_FAILED_ERROR } from '../../../../_lib/staff-action-copy';
import { ENTITY_NAME } from '../../_lib/tax-config-view';
import type {
  TaxConfigActionResult,
  TaxConfigField,
  TaxConfigFailureCode,
} from '../../_lib/tax-config-types';

// ── Input schemas ──────────────────────────────────────────────────────────────────────

/**
 * The raw reason field. Blank is allowed through the schema so a missing reason surfaces as a
 * field error (`reasonRequired`) rather than a generic invalid request; callers trim it.
 */
export const reasonSchema = z.string().max(1000);

// ── Copy ───────────────────────────────────────────────────────────────────────────────

export const INVALID_REQUEST = "That request wasn't valid. Refresh and try again.";
export const NOT_FOUND_ERROR =
  'That setting changed while you were looking. Refresh and try again.';
export const NO_CHANGE_MESSAGE = "Nothing changed — that's already the current setting.";
export const REGION_LOCKED_ERROR = 'Australia is always billed by Balo AU.';

export const entityInactiveError = (code: BillingEntityCode): string =>
  `Switch on ${ENTITY_NAME[code]} before pointing a region to it.`;
export const incompleteError = (code: BillingEntityCode): string =>
  `Finish ${ENTITY_NAME[code]}'s details and set a rate on every tax rule before switching it on.`;

export { REASON_REQUIRED_ERROR, SAVE_FAILED_ERROR };

// ── Result builders ────────────────────────────────────────────────────────────────────

export function denied(error: string): TaxConfigActionResult {
  return { success: false, error, code: 'denied' };
}

export function failure(
  error: string,
  code?: Exclude<TaxConfigFailureCode, 'denied'>
): TaxConfigActionResult {
  return code === undefined ? { success: false, error } : { success: false, error, code };
}

export function fieldError(field: TaxConfigField, error: string): TaxConfigActionResult {
  return { success: false, error, field };
}

export function reasonRequired(): TaxConfigActionResult {
  return fieldError('reason', REASON_REQUIRED_ERROR);
}

export function saveFailed(
  message: string,
  context: Record<string, unknown>,
  error: unknown
): TaxConfigActionResult {
  log.error(message, {
    ...context,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  return failure(SAVE_FAILED_ERROR);
}

// ── Post-commit side effects ───────────────────────────────────────────────────────────

export type BillingConfigChange =
  | 'rule_updated'
  | 'rule_enabled'
  | 'rule_disabled'
  | 'routing_changed'
  | 'entity_updated'
  | 'entity_activated';

interface AfterBillingConfigChangeInput {
  change: BillingConfigChange;
  billingEntityCode: BillingEntityCode;
  actorUserId: string;
  /** The rule, routing row or entity the change applied to. */
  subjectId: string;
}

/**
 * Everything that follows a COMMITTED staff write: business log, analytics, revalidation. Never
 * throws — the write already happened, so a failure here must not be reported back as "nothing
 * was changed".
 */
export function afterBillingConfigChange(input: AfterBillingConfigChangeInput): void {
  const { change, billingEntityCode, actorUserId, subjectId } = input;
  const steps: Array<[string, () => void]> = [
    [
      'log',
      () =>
        log.info('Billing config changed by staff', {
          change,
          billingEntityCode,
          subjectId,
          actorUserId,
        }),
    ],
    [
      'analytics',
      () =>
        trackServerAndFlush(BILLING_SERVER_EVENTS.CONFIG_CHANGED, {
          change,
          billing_entity: billingEntityCode,
          distinct_id: actorUserId,
        }),
    ],
    ['revalidate', () => revalidatePath('/admin/config/tax')],
  ];
  for (const [step, run] of steps) {
    try {
      run();
    } catch (error) {
      log.error('A post-commit step failed after a staff billing-config change', {
        change,
        step,
        actorUserId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }
}
