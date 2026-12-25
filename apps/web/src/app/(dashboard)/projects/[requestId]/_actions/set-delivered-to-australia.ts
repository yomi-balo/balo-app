'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  projectRequestsRepository,
  InvalidKickoffStateError,
  TaxAlreadyLockedError,
} from '@balo/db';
import { PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { log } from '@/lib/logging';
import {
  MAX_REASON_LENGTH,
  SAVE_FAILED_ERROR,
  reasonFieldError,
} from '@/app/(dashboard)/admin/_lib/staff-action-copy';
import type { TaxConfigActionResult } from '@/app/(dashboard)/admin/config/tax/_lib/tax-config-types';
import { requireRequestStaffCapability } from './_shared/require-request-staff-capability';

const inputSchema = z.object({
  requestId: z.uuid(),
  deliveredToAustralia: z.boolean(),
  reason: z.string().trim().min(1).max(MAX_REASON_LENGTH),
});

export type SetDeliveredToAustraliaInput = z.infer<typeof inputSchema>;

const INVALID_REQUEST = 'Invalid request.';
const STALE = 'This request is no longer awaiting kickoff.';
const ALREADY_LOCKED = "The tax has already locked, so this can't change now.";
const APPLIED = 'GST applied: team in Australia.';
const REMOVED = 'Team in Australia removed.';

/**
 * Staff mark an overseas client's work as delivered to a team in Australia (or take the mark
 * off), so the tax that locks at kickoff bills GST as a domestic client would be. It can change
 * until the client confirms billing details; once the tax locks it is final.
 *
 * Control flow: requireRequestStaffCapability(MANAGE_ANY_KICKOFF_GATE) → validate input (a blank
 * reason is a field error) → `setDeliveredToAustralia` (typed refusals → friendly copy) → log →
 * revalidate → return. Returns the tax-config result shape so `InlineChangePanel` renders it.
 */
export async function setDeliveredToAustraliaAction(
  input: SetDeliveredToAustraliaInput
): Promise<TaxConfigActionResult> {
  const auth = await requireRequestStaffCapability(PLATFORM_CAPABILITIES.MANAGE_ANY_KICKOFF_GATE);
  if (!auth.ok) {
    return { success: false, error: auth.error, code: 'denied' };
  }
  const admin = auth.user;

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return reasonFieldError(input) ?? { success: false, error: INVALID_REQUEST };
  }
  const { requestId, deliveredToAustralia, reason } = parsed.data;

  try {
    const { changed } = await projectRequestsRepository.setDeliveredToAustralia({
      requestId,
      deliveredToAustralia,
      actorUserId: admin.id,
      reason,
    });

    log.info('Delivered-to-Australia flag set', {
      requestId,
      deliveredToAustralia,
      changed,
      userId: admin.id,
    });

    revalidatePath(`/projects/${requestId}`);
    return { success: true, message: deliveredToAustralia ? APPLIED : REMOVED };
  } catch (error) {
    if (error instanceof InvalidKickoffStateError) {
      return { success: false, error: STALE };
    }
    if (error instanceof TaxAlreadyLockedError) {
      return { success: false, error: ALREADY_LOCKED };
    }
    log.error('Failed to set the delivered-to-Australia flag', {
      requestId,
      userId: admin.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: SAVE_FAILED_ERROR };
  }
}
