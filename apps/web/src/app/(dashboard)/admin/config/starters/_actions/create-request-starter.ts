'use server';
import 'server-only';

import { z } from 'zod';
import { referenceDataRepository, requestStartersRepository } from '@balo/db';
import type { StarterActionResult } from '../_lib/starters-admin-types';
import { requireRequestStartersManager } from './_shared/require-request-starters-manager';
import {
  INVALID_REQUEST,
  afterStarterChange,
  denied,
  failure,
  labelSchema,
  labelTaken,
  pinSchema,
  saveFailed,
  textSchema,
} from './_shared/starter-action';

const inputSchema = z.object({ label: labelSchema, text: textSchema, pin: pinSchema }).strict();

/** Balo staff add a starter option. It goes live at the end of the order. */
export async function createRequestStarterAction(
  input: z.input<typeof inputSchema>
): Promise<StarterActionResult> {
  const auth = await requireRequestStartersManager();
  if (!auth.ok) return denied(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { label, text, pin } = parsed.data;

  let outcome: Awaited<ReturnType<typeof requestStartersRepository.create>>;
  try {
    const vertical = await referenceDataRepository.getSalesforceVertical();
    outcome = await requestStartersRepository.create({
      verticalId: vertical.id,
      label,
      text,
      pin,
      actorUserId: auth.user.id,
    });
  } catch (error) {
    return saveFailed('Failed to create a request starter', { actorUserId: auth.user.id }, error);
  }

  switch (outcome.outcome) {
    case 'label_taken':
      return labelTaken();
    case 'created': {
      afterStarterChange({
        change: 'created',
        starterId: outcome.row.id,
        actorUserId: auth.user.id,
      });
      return { success: true, message: `Added “${outcome.row.label}”.` };
    }
    default:
      return outcome satisfies never;
  }
}
