'use server';
import 'server-only';

import { z } from 'zod';
import {
  expertIdentityRepository,
  type ReattachProfileResult,
  usersRepository,
  type ReattachRefusal,
} from '@balo/db';
import { disconnectAllCalendarsNow } from '@/lib/api/calendar-disconnect';
import { log } from '@/lib/logging';
import {
  REASON_REQUIRED_ERROR,
  reasonSchema,
} from '../../domains/_actions/_shared/staff-domain-action';
import type {
  CarryProfileOverActionResult,
  ExpertIdentityActionFailure,
} from '../_lib/expert-identity-types';
import {
  STALE_STOPS,
  ownerFirstName,
  stopMessage,
  toExpertIdentityPageDto,
} from '../_lib/expert-identity-view';
import { deniedFailure, invalidRequest, saveFailed, staleFailure } from './_shared/action-results';
import { afterReattach } from './_shared/after-expert-identity-change';
import { finishAgencyLink } from './_shared/finish-agency-link';
import { requireExpertIdentityManager } from './_shared/require-expert-identity-manager';

const inputSchema = z
  .object({ expertProfileId: z.uuid(), toUserId: z.uuid(), reason: reasonSchema })
  .strict();

type CarryInput = z.input<typeof inputSchema>;

const SELF_TARGET_ERROR = 'Balo staff can’t carry a profile to their own account.';

interface CarryRequest {
  expertProfileId: string;
  toUserId: string;
  actorUserId: string;
  reason: string;
}

/**
 * Step 1, with one calendar retry: a connection still on the profile is disconnected once and
 * the move tried again, because the post-departure disconnect is best-effort.
 */
async function reattachWithCalendarRetry(request: CarryRequest): Promise<ReattachProfileResult> {
  const first = await expertIdentityRepository.reattachProfile(request);
  if (first.ok || first.reason !== 'calendar_connected') return first;
  try {
    await disconnectAllCalendarsNow(request.expertProfileId);
  } catch (error) {
    log.warn('Calendar disconnect failed before a carry-over retry', {
      expertProfileId: request.expertProfileId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return expertIdentityRepository.reattachProfile(request);
}

/** The chosen account's address, for the stop that names it. */
async function targetEmail(toUserId: string): Promise<string> {
  const account = await usersRepository.findById(toUserId);
  return account?.email ?? 'that address';
}

/** Maps a typed refusal to copy and a code; loads the profile's names only for the plain-copy arms. */
async function refusalFailure(
  reason: ReattachRefusal,
  expertProfileId: string,
  toUserId: string
): Promise<ExpertIdentityActionFailure> {
  if (STALE_STOPS.has(reason) || reason === 'no_account')
    return { ...staleFailure(), stop: reason };
  const snapshot = await expertIdentityRepository.getForStaff(expertProfileId);
  if (snapshot === undefined) return staleFailure();
  const error = stopMessage(reason, {
    first: ownerFirstName(snapshot.owner),
    agency: snapshot.departure?.agencyName ?? 'the old agency',
    email: reason === 'unverified' ? await targetEmail(toUserId) : '',
    putBackAvailable: toExpertIdentityPageDto(snapshot).putBack === 'available',
  });
  return { success: false, error, code: 'refused', stop: reason };
}

/**
 * Carry over: moves an approved dormant profile to the person's own live account (step 1, one
 * transaction), then works out its agency from that email (step 2). The repository owns every
 * refusal and the audit row; this action authenticates, validates, maps refusals to copy, and
 * runs the post-commit steps. A reason is required. A step-2 failure is not a failure of the
 * write: the profile moved, so the result is `phase: 'unfinished'` and the page offers a retry.
 */
export async function carryProfileOverAction(
  input: CarryInput
): Promise<CarryProfileOverActionResult> {
  const auth = await requireExpertIdentityManager();
  if (!auth.ok) return deniedFailure(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return invalidRequest();
  const { expertProfileId, toUserId, reason } = parsed.data;
  const actorUserId = auth.user.id;
  const context = { expertProfileId, toUserId, actorUserId };

  if (toUserId === actorUserId) {
    log.warn('Expert carry-over refused: staff self-target', context);
    return { success: false, error: SELF_TARGET_ERROR, code: 'refused' };
  }
  if (reason === '') return { success: false, error: REASON_REQUIRED_ERROR, field: 'reason' };

  try {
    const result = await reattachWithCalendarRetry({
      expertProfileId,
      toUserId,
      actorUserId,
      reason,
    });
    if (!result.ok) {
      log.warn('Expert carry-over refused', { ...context, reason: result.reason });
      return await refusalFailure(result.reason, expertProfileId, toUserId);
    }

    afterReattach({ actorUserId, expertProfileId, auditEventId: result.auditEventId, toUserId });
    const link = await finishAgencyLink({
      expertProfileId,
      actorUserId,
      departedAt: result.departedAt,
      owner: { userId: toUserId, ...result.target },
    });
    const { email } = result.target;
    return link.ok
      ? { success: true, phase: 'carried', email, landing: link.landing }
      : { success: true, phase: 'unfinished', email };
  } catch (error) {
    return saveFailed('Failed to carry an expert profile over', context, error);
  }
}
