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

const inputSchema = z.object({ starterId: z.uuid(), targetId: z.uuid() }).strict();

/**
 * Balo staff merge a starter into a live one: its requests keep their original match and the
 * count follows. Merging a live option at four live is refused.
 */
export async function mergeRequestStarterAction(
  input: z.input<typeof inputSchema>
): Promise<StarterActionResult> {
  const auth = await requireRequestStartersManager();
  if (!auth.ok) return denied(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { starterId, targetId } = parsed.data;

  let outcome: Awaited<ReturnType<typeof requestStartersRepository.merge>>;
  try {
    outcome = await requestStartersRepository.merge({
      starterId,
      targetId,
      actorUserId: auth.user.id,
    });
  } catch (error) {
    return saveFailed(
      'Failed to merge a request starter',
      { starterId, targetId, actorUserId: auth.user.id },
      error
    );
  }

  switch (outcome.outcome) {
    case 'not_found':
    case 'invalid_target':
    case 'invalid_transition':
      return stale();
    case 'below_minimum':
      return belowMinimum();
    case 'changed': {
      afterStarterChange({ change: 'merged', starterId, actorUserId: auth.user.id });
      return {
        success: true,
        message: `Merged “${outcome.row.label}” into “${outcome.target.label}”.`,
      };
    }
    default:
      return outcome satisfies never;
  }
}
