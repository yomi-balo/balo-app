'use server';

import 'server-only';

import { expertAgencyLinkRepository, usersRepository } from '@balo/db';
import { extractEmailDomain } from '@balo/shared/domains';
import { soloAgencyName } from '@balo/shared/parties';
import { getSession } from '@/lib/auth/session';
import { accountRefusalFor } from '@/lib/auth/account-liveness';
import type { AgencySetupPreview } from '@/lib/expert-agency/types';
import { log } from '@/lib/logging';

const FAILED: AgencySetupPreview = { kind: 'error' };

/**
 * BAL-699 — READ-ONLY, authenticated Server Action behind the profile-less agency set-up step. It
 * resolves what the step will do for the signed-in user's VERIFIED email, so the person sees the
 * agency they are about to create or join, or why they cannot, before anything is written.
 * `setUpAgencyAndCompleteAction` re-resolves on submit; this preview is never trusted.
 *
 * The email and its verified flag come from the persisted `users` row, never a client argument.
 *
 * FAILS CLOSED, unlike `resolveExpertAgencyAction`: that read falls open to solo because the
 * independent path is a safe default for an applicant. There is no safe default here. A set-up
 * that fell back to "solo" would tell someone with a corporate email their domain is a personal
 * address, so every failure is `{ kind: 'error' }` and the step offers a retry.
 */
export async function resolveAgencySetupAction(): Promise<AgencySetupPreview> {
  const session = await getSession();
  const userId = session?.user?.id;
  if (!userId) return FAILED;

  // BAL-568 — account liveness against the LIVE row, above the `try` so a refusal is not
  // swallowed by the catch. A refused account learns nothing.
  if ((await accountRefusalFor(userId, { path: 'action', emit: true })) !== null) return FAILED;

  try {
    const dbUser = await usersRepository.findById(userId);
    // Set-up belongs to onboarding. Once it is complete the preview reveals nothing.
    if (dbUser === undefined || dbUser.onboardingCompleted) return FAILED;

    const resolved = await expertAgencyLinkRepository.resolve(dbUser.email, dbUser.emailVerified);
    const domain = extractEmailDomain(dbUser.email);

    switch (resolved.kind) {
      case 'solo':
        return { kind: 'refused', reason: resolved.reason, email: dbUser.email, domain };
      case 'join':
        return {
          kind: 'join',
          agencyName: resolved.agency.name,
          memberCount: resolved.agency.memberCount,
        };
      case 'provision':
        if (domain === null) return FAILED;
        return {
          kind: 'provision',
          agencyName: resolved.name || soloAgencyName(dbUser.firstName, dbUser.lastName),
          domain,
        };
    }
  } catch (error) {
    log.warn('Agency set-up preview failed', {
      userId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return FAILED;
  }
}
