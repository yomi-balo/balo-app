import type { TaxConfigActionResult } from '../config/tax/_lib/tax-config-types';

/** Copy shared by Balo-staff mutations that ask for an audit reason (tax, domains, companies). */
export const REASON_REQUIRED_ERROR = 'Add a reason so the audit log shows why this changed.';
export const SAVE_FAILED_ERROR = "Couldn't save that change. Nothing was changed — try again.";

export const MAX_REASON_LENGTH = 500;

/** The field error for a blank or over-long `reason` on a raw action input, else `null`. */
export function reasonFieldError(input: unknown): TaxConfigActionResult | null {
  const reason =
    typeof input === 'object' && input !== null && 'reason' in input ? input.reason : undefined;
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  if (trimmed.length === 0) {
    return { success: false, error: REASON_REQUIRED_ERROR, field: 'reason' };
  }
  if (trimmed.length > MAX_REASON_LENGTH) {
    return {
      success: false,
      error: `Keep the reason under ${MAX_REASON_LENGTH} characters.`,
      field: 'reason',
    };
  }
  return null;
}
