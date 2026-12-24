'use server';
import 'server-only';

import { z } from 'zod';
import { requestStartersRepository } from '@balo/db';
import type { StarterActionResult } from '../_lib/starters-admin-types';
import { requireRequestStartersManager } from './_shared/require-request-starters-manager';
import {
  INVALID_REQUEST,
  afterStarterChange,
  belowMinimum,
  denied,
  failure,
  saveFailed,
  stale,
} from './_shared/starter-action';

const inputSchema = z
  .object({ starterId: z.uuid(), action: z.enum(['approve', 'hide', 'restore']) })
  .strict();

const DONE = { approve: 'Approved', hide: 'Hid', restore: 'Restored' } as const;
const CHANGE = { approve: 'approved', hide: 'hidden', restore: 'restored' } as const;

/**
 * Balo staff approve a suggestion, hide an option, or restore a hidden or merged one. Restoring
 * is also how a hide or a merge is undone. Hiding a live option at four live is refused.
 */
export async function setRequestStarterStatusAction(
  input: z.input<typeof inputSchema>
): Promise<StarterActionResult> {
  const auth = await requireRequestStartersManager();
  if (!auth.ok) return denied(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { starterId, action } = parsed.data;

  let outcome: Awaited<ReturnType<typeof requestStartersRepository.setStatus>>;
  try {
    outcome = await requestStartersRepository.setStatus({
      starterId,
      action,
      actorUserId: auth.user.id,
    });
  } catch (error) {
    return saveFailed(
      'Failed to change a request starter status',
      { starterId, action, actorUserId: auth.user.id },
      error
    );
  }

  switch (outcome.outcome) {
    case 'not_found':
    case 'invalid_transition':
      return stale();
    case 'below_minimum':
      return belowMinimum();
    case 'changed': {
      afterStarterChange({ change: CHANGE[action], starterId, actorUserId: auth.user.id });
      return { success: true, message: `${DONE[action]} “${outcome.row.label}”.` };
    }
    default:
      return outcome satisfies never;
  }
}
