'use server';
import 'server-only';

import { z } from 'zod';
import { requestStartersRepository } from '@balo/db';
import type { StarterActionResult } from '../_lib/starters-admin-types';
import { requireRequestStartersManager } from './_shared/require-request-starters-manager';
import {
  INVALID_REQUEST,
  NO_CHANGE_MESSAGE,
  afterStarterChange,
  denied,
  failure,
  labelSchema,
  labelTaken,
  pinSchema,
  saveFailed,
  stale,
  textSchema,
} from './_shared/starter-action';

const inputSchema = z
  .object({
    starterId: z.uuid(),
    label: labelSchema,
    text: textSchema,
    pin: pinSchema,
    approve: z.boolean(),
  })
  .strict();

/** Balo staff edit a starter's label, text and pin; `approve` also approves a suggestion. */
export async function updateRequestStarterAction(
  input: z.input<typeof inputSchema>
): Promise<StarterActionResult> {
  const auth = await requireRequestStartersManager();
  if (!auth.ok) return denied(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { starterId, label, text, pin, approve } = parsed.data;

  let outcome: Awaited<ReturnType<typeof requestStartersRepository.update>>;
  try {
    outcome = await requestStartersRepository.update({
      starterId,
      label,
      text,
      pin,
      approve,
      actorUserId: auth.user.id,
    });
  } catch (error) {
    return saveFailed(
      'Failed to update a request starter',
      { starterId, actorUserId: auth.user.id },
      error
    );
  }

  switch (outcome.outcome) {
    case 'not_found':
    case 'invalid_status':
      return stale();
    case 'label_taken':
      return labelTaken();
    case 'unchanged':
      return { success: true, message: NO_CHANGE_MESSAGE };
    case 'changed': {
      afterStarterChange({
        change: approve ? 'approved' : 'updated',
        starterId,
        actorUserId: auth.user.id,
      });
      const verb = approve ? 'Approved' : 'Saved';
      return { success: true, message: `${verb} “${outcome.row.label}”.` };
    }
    default:
      return outcome satisfies never;
  }
}
