'use server';
import 'server-only';

import { z } from 'zod';
import { expertAgencyLinkRepository, expertIdentityRepository, usersRepository } from '@balo/db';
import { expertIdentityState } from '@balo/shared/experts';
import { log } from '@/lib/logging';
import { SAVE_FAILED_ERROR } from '../../domains/_actions/_shared/staff-domain-action';
import type { FinishCarryOverActionResult } from '../_lib/expert-identity-types';
import { NOT_CARRIED_NOTE, stopMessage, ownerFirstName } from '../_lib/expert-identity-view';
import { deniedFailure, invalidRequest, saveFailed, staleFailure } from './_shared/action-results';
import { finishAgencyLink } from './_shared/finish-agency-link';
import { requireExpertIdentityManager } from './_shared/require-expert-identity-manager';

const inputSchema = z.object({ expertProfileId: z.uuid() }).strict();

/**
 * "Finish setting up": runs carry-over step 2 again for a profile that moved but has no agency.
 * Nothing is asked of the staff member again (step 1 wrote the audit row), and any holder of the
 * capability can finish, not only the one who carried it. The state is re-read from the data, so
 * a profile that is not unfinished (finished meanwhile, or never carried) reads as stale. A
 * profile this tool did not carry to its current owner is refused, and the agency step is
 * checked again against the agency the profile departed before it runs.
 */
export async function finishCarryOverAction(input: {
  expertProfileId: string;
}): Promise<FinishCarryOverActionResult> {
  const auth = await requireExpertIdentityManager();
  if (!auth.ok) return deniedFailure(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return invalidRequest();
  const { expertProfileId } = parsed.data;
  const actorUserId = auth.user.id;
  const context = { expertProfileId, actorUserId };

  try {
    const snapshot = await expertIdentityRepository.getForStaff(expertProfileId);
    if (snapshot === undefined) return staleFailure();
    const { profile, owner } = snapshot;
    const state = expertIdentityState({
      agencyId: profile.agencyId,
      agencyDepartedAt: profile.agencyDepartedAt,
      approvedAt: profile.approvedAt,
      ownerStatus: owner.status,
    });
    if (state !== 'unfinished') {
      log.warn('Finish carry-over refused: profile is not unfinished', { ...context, state });
      return staleFailure();
    }
    const { lastReattach } = snapshot;
    if (lastReattach?.toUserId !== owner.userId) {
      log.warn('Finish carry-over refused: not carried to the current owner', context);
      return { success: false, error: NOT_CARRIED_NOTE, code: 'refused' };
    }
    const account = await usersRepository.findById(owner.userId);
    if (account === undefined) return staleFailure();

    const preview = await expertAgencyLinkRepository.previewLink({
      userId: owner.userId,
      email: account.email,
      emailVerified: account.emailVerified,
    });
    const previewedAgencyId =
      preview.kind === 'existing_membership' || preview.kind === 'join'
        ? preview.agency.id
        : undefined;
    if (previewedAgencyId !== undefined && previewedAgencyId === lastReattach.departureAgencyId) {
      log.warn('Finish carry-over refused: step 2 would rejoin the departed agency', context);
      return {
        success: false,
        error: stopMessage('same_agency', {
          first: ownerFirstName(owner),
          agency: snapshot.departure?.agencyName ?? 'the old agency',
          email: account.email,
          putBackAvailable: false,
        }),
        code: 'refused',
        stop: 'same_agency',
      };
    }

    const link = await finishAgencyLink({
      expertProfileId,
      actorUserId,
      departedAt: lastReattach.departedAt,
      owner: {
        userId: owner.userId,
        email: account.email,
        emailVerified: account.emailVerified,
        firstName: account.firstName,
        lastName: account.lastName,
      },
    });
    if (!link.ok) return { success: false, error: SAVE_FAILED_ERROR };
    return { success: true, landing: link.landing };
  } catch (error) {
    return saveFailed('Failed to finish a carry-over', context, error);
  }
}
