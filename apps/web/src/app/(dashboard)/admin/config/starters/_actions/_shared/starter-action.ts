import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { REQUEST_STARTER_LABEL_MAX, REQUEST_STARTER_TEXT_MAX } from '@balo/shared/project-requests';
import { log } from '@/lib/logging';
import { SAVE_FAILED_ERROR } from '../../../../_lib/staff-action-copy';
import { AT_MINIMUM_NOTE, LABEL_TAKEN_ERROR } from '../../_lib/starter-copy';
import type {
  StarterActionFailureCode,
  StarterActionResult,
} from '../../_lib/starters-admin-types';

// ── Input schemas ──────────────────────────────────────────────────────────────────────

export const labelSchema = z.string().trim().min(1).max(REQUEST_STARTER_LABEL_MAX);
export const textSchema = z.string().trim().min(1).max(REQUEST_STARTER_TEXT_MAX);

/** Both days are Sydney `YYYY-MM-DD` dates, first ≤ last. `null` means no pin. */
export const pinSchema = z
  .object({ startDate: z.iso.date(), endDate: z.iso.date() })
  .strict()
  .refine((pin) => pin.startDate <= pin.endDate)
  .nullable();

// ── Copy ───────────────────────────────────────────────────────────────────────────────

export const INVALID_REQUEST = "That request wasn't valid. Refresh and try again.";
export const STALE_ERROR = 'That option changed while you were looking. Refresh and try again.';
export const NO_CHANGE_MESSAGE = "Nothing changed — that's already how it is.";
export const MOVED_MESSAGE = 'Order saved.';

export { SAVE_FAILED_ERROR };

// ── Result builders ────────────────────────────────────────────────────────────────────

export function denied(error: string): StarterActionResult {
  return { success: false, error, code: 'denied' };
}

export function failure(
  error: string,
  code?: Exclude<StarterActionFailureCode, 'denied'>
): StarterActionResult {
  return code === undefined ? { success: false, error } : { success: false, error, code };
}

export const stale = (): StarterActionResult => failure(STALE_ERROR, 'stale');
export const belowMinimum = (): StarterActionResult => failure(AT_MINIMUM_NOTE, 'below_minimum');
export const labelTaken = (): StarterActionResult => failure(LABEL_TAKEN_ERROR, 'label_taken');

export function saveFailed(
  message: string,
  context: Record<string, unknown>,
  error: unknown
): StarterActionResult {
  log.error(message, {
    ...context,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  return failure(SAVE_FAILED_ERROR);
}

// ── Post-commit side effects ───────────────────────────────────────────────────────────

export type StarterChange =
  | 'created'
  | 'updated'
  | 'approved'
  | 'hidden'
  | 'merged'
  | 'restored'
  | 'moved';

interface AfterStarterChangeInput {
  change: StarterChange;
  starterId: string;
  actorUserId: string;
}

/**
 * Everything that follows a COMMITTED staff write: business log and revalidation. Never throws:
 * the write already happened, so a failure here must not be reported back as "nothing was
 * changed". Staff changes are audited by the repository, and the ticket adds no staff event.
 */
export function afterStarterChange(input: AfterStarterChangeInput): void {
  const { change, starterId, actorUserId } = input;
  const steps: Array<[string, () => void]> = [
    ['log', () => log.info('Request starter changed by staff', { change, starterId, actorUserId })],
    ['revalidate', () => revalidatePath('/admin/config/starters')],
  ];
  for (const [step, run] of steps) {
    try {
      run();
    } catch (error) {
      log.error('A post-commit step failed after a staff starter change', {
        change,
        step,
        starterId,
        actorUserId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }
}
