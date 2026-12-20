'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  projectRequestsRepository,
  InvalidKickoffStateError,
  TaxLockBeforeBillingError,
} from '@balo/db';
import { formatRatePercent } from '@balo/shared/tax';
import { PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { log } from '@/lib/logging';
import { reportKickoffTaxLock } from '@/lib/tax/report-kickoff-tax-lock';
import { requireRequestStaffCapability } from './_shared/require-request-staff-capability';

const inputSchema = z.object({ requestId: z.uuid() });

export type RetryTaxLockInput = z.infer<typeof inputSchema>;

export type RetryTaxLockResult =
  | { success: true; message: string }
  | { success: false; error: string };

const INVALID_REQUEST = 'Invalid request.';
const STALE = 'This request is no longer awaiting kickoff.';
const BILLING_FIRST = 'The client needs to add billing details first.';
const NO_RULE = 'No tax rule applies yet. Fix the rule in Tax and billing, then try again.';
const ALREADY_LOCKED = 'The tax is already locked.';
const GENERIC_FAILURE = 'Could not lock the tax. Please try again.';

/** "Tax locked: GST 10%." — the percentage is dropped for a zero-rated lock. */
function lockedMessage(label: string, rateBps: number): string {
  return rateBps > 0
    ? `Tax locked: ${label} ${formatRatePercent(rateBps)}.`
    : `Tax locked: ${label}.`;
}

/**
 * Staff re-run the tax lock for a request whose billing is confirmed but whose tax could not
 * lock (the `billing.no_tax_rule` admin alert), typically after fixing the rule in Tax and
 * billing. The lock is written by the repository in one transaction, so a request another
 * writer already locked reports `already locked` and nothing changes.
 *
 * Control flow: requireRequestStaffCapability(MANAGE_ANY_KICKOFF_GATE) → validate input →
 * `retryTaxLock` (typed refusals → friendly copy) → report the outcome → revalidate → return.
 */
export async function retryTaxLockAction(input: RetryTaxLockInput): Promise<RetryTaxLockResult> {
  const auth = await requireRequestStaffCapability(PLATFORM_CAPABILITIES.MANAGE_ANY_KICKOFF_GATE);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const admin = auth.user;

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: INVALID_REQUEST };
  }
  const { requestId } = parsed.data;

  try {
    const { taxLock } = await projectRequestsRepository.retryTaxLock({
      requestId,
      actorUserId: admin.id,
    });
    reportKickoffTaxLock(requestId, taxLock, admin.id, 'staff_retry');

    if (taxLock.outcome === 'no_rule') {
      return { success: false, error: NO_RULE };
    }

    revalidatePath(`/projects/${requestId}`);

    if (taxLock.outcome === 'already_locked') {
      return { success: true, message: ALREADY_LOCKED };
    }
    return { success: true, message: lockedMessage(taxLock.label, taxLock.rateBps) };
  } catch (error) {
    if (error instanceof InvalidKickoffStateError) {
      return { success: false, error: STALE };
    }
    if (error instanceof TaxLockBeforeBillingError) {
      return { success: false, error: BILLING_FIRST };
    }
    log.error('Failed to retry the tax lock', {
      requestId,
      userId: admin.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: GENERIC_FAILURE };
  }
}
