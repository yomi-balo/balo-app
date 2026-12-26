'use server';
import 'server-only';

import { z } from 'zod';
import { requestStartersRepository } from '@balo/db';
import type { StarterActionResult } from '../_lib/starters-admin-types';
import { requireRequestStartersManager } from './_shared/require-request-starters-manager';
import {
  INVALID_REQUEST,
  MOVED_MESSAGE,
  NO_CHANGE_MESSAGE,
  afterStarterChange,
  denied,
  failure,
  saveFailed,
  stale,
} from './_shared/starter-action';

const inputSchema = z.object({ starterId: z.uuid(), direction: z.enum(['up', 'down']) }).strict();

/** Balo staff move a live starter one place up or down the order. */
export async function moveRequestStarterAction(
  input: z.input<typeof inputSchema>
): Promise<StarterActionResult> {
  const auth = await requireRequestStartersManager();
  if (!auth.ok) return denied(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { starterId, direction } = parsed.data;

  let outcome: Awaited<ReturnType<typeof requestStartersRepository.move>>;
  try {
    outcome = await requestStartersRepository.move({
      starterId,
      direction,
      actorUserId: auth.user.id,
    });
  } catch (error) {
    return saveFailed(
      'Failed to move a request starter',
      { starterId, direction, actorUserId: auth.user.id },
      error
    );
  }

  switch (outcome.outcome) {
    case 'not_found':
      return stale();
    case 'at_edge':
      return { success: true, message: NO_CHANGE_MESSAGE };
    case 'changed': {
      afterStarterChange({ change: 'moved', starterId, actorUserId: auth.user.id });
      return { success: true, message: MOVED_MESSAGE };
    }
    default:
      return outcome satisfies never;
  }
}
