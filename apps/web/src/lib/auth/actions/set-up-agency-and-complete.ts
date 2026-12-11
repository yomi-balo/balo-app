'use server';

import 'server-only';

import {
  agenciesRepository,
  AgencyDomainCaptureConflictError,
  expertAgencyLinkRepository,
  usersRepository,
} from '@balo/db';
import { classifyEmailDomain } from '@balo/shared/domains';
import { emitOrgCreatedAtIntent } from '@/lib/analytics/org-intent';
import { accountRefusalFor } from '@/lib/auth/account-liveness';
import { getSession, type SessionUser } from '@/lib/auth/session';
import { publishAgencyResolutionNotifications } from '@/lib/expert-agency/link-expert-agency';
import type { SetUpAgencyActionResult } from '@/lib/expert-agency/types';
import { log } from '@/lib/logging';

type Session = NonNullable<Awaited<ReturnType<typeof getSession>>>;
type SetUp = Awaited<ReturnType<typeof expertAgencyLinkRepository.setUpMembership>>;
type Written = Exclude<SetUp, { outcome: 'refused' }>;

const RETRYABLE_ERROR = "We couldn't finish setting this up just now. Please try again.";

const ALREADY_COMPLETED_ERROR = 'Onboarding already completed';

const AGENCY_NAME_FALLBACK = 'your agency';

/**
 * Completes onboarding in expert mode. Runs only after the set-up write succeeded: an agency
 * member lands on the agency side, and a refused set-up leaves the person's mode untouched.
 */
async function persistCompletion(session: Session, user: SessionUser): Promise<void> {
  await usersRepository.update(user.id, {
    activeMode: 'expert',
    onboardingCompleted: true,
  });
  user.activeMode = 'expert';
  user.onboardingCompleted = true;
  await session.save();
}

/** The agency's name for the confirmation toast. A failed read must not undo a committed write. */
async function readAgencyName(agencyId: string): Promise<string> {
  try {
    const summary = await agenciesRepository.getSummaryById(agencyId);
    return summary?.name ?? AGENCY_NAME_FALLBACK;
  } catch (error) {
    log.warn('Agency name read failed after set-up', {
      agencyId,
      error: error instanceof Error ? error.message : String(error),
    });
    return AGENCY_NAME_FALLBACK;
  }
}

/**
 * Post-commit notices and analytics, only for a write this call made (`fresh`). A resume or double
 * submit (`already_member`, or a re-run join) announces nothing a second time.
 */
async function afterSetUp(result: Written, userId: string, email: string): Promise<void> {
  if (result.outcome === 'already_member' || !result.fresh) return;
  await publishAgencyResolutionNotifications(result, userId);
  if (result.outcome === 'provision') {
    emitOrgCreatedAtIntent('agency', classifyEmailDomain(email), userId);
  }
}

/**
 * BAL-699 — the profile-less agency set-up and the end of onboarding for someone who manages a
 * team without consulting. One authoritative write: `expertAgencyLinkRepository.setUpMembership`
 * re-resolves from the DB-sourced email and verified flag (the client sends nothing), then
 * provisions the agency as owner or joins it with the base role. No expert profile is created.
 *
 * Order matters. The write comes first and `activeMode: 'expert'` only after it succeeds, so a
 * refusal or a failure leaves the user exactly as they were and able to pick another path. The
 * write is idempotent: a resume or double submit finds the existing membership and returns it.
 * Notices and the org-created event follow the write directly, before completion is persisted;
 * if persisting then fails the membership stands and onboarding is retried.
 *
 * Security (workos-auth): one of the bounded onboarding actions that resolves its actor with
 * `getSession()` alone; account liveness is checked above everything else, and the action refuses
 * once onboarding is complete.
 */
export async function setUpAgencyAndCompleteAction(): Promise<SetUpAgencyActionResult> {
  const session = await getSession();
  const sessionUser = session?.user;
  if (!session || !sessionUser?.id) {
    return { success: false, error: 'Unauthorized' };
  }
  const userId = sessionUser.id;
  if ((await accountRefusalFor(userId, { path: 'action', emit: true })) !== null) {
    return { success: false, error: 'Unauthorized' };
  }
  if (sessionUser.onboardingCompleted) {
    return { success: false, error: ALREADY_COMPLETED_ERROR };
  }

  try {
    // DB is authoritative for email, verification state and completion (never the session copy).
    const dbUser = await usersRepository.findById(userId);
    if (dbUser === undefined) {
      return { success: false, error: RETRYABLE_ERROR };
    }
    if (dbUser.onboardingCompleted) {
      return { success: false, error: ALREADY_COMPLETED_ERROR };
    }

    const result = await expertAgencyLinkRepository.setUpMembership({
      userId,
      email: dbUser.email,
      emailVerified: dbUser.emailVerified,
      firstName: dbUser.firstName,
      lastName: dbUser.lastName,
    });
    if (result.outcome === 'refused') {
      return { success: false, refusal: result.reason };
    }

    // The membership is committed, so the notices go out now: a later persist failure leaves the
    // membership in place and the retry (`already_member`) announces nothing a second time.
    await afterSetUp(result, userId, dbUser.email);
    await persistCompletion(session, sessionUser);

    log.info('Agency set up without an expert profile', {
      userId,
      outcome: result.outcome,
      agencyId: result.agencyId,
    });

    return {
      success: true,
      outcome: result.outcome,
      agencyName: await readAgencyName(result.agencyId),
      redirectTo: '/dashboard',
    };
  } catch (error) {
    log.error('Agency set-up failed', {
      userId,
      isCaptureConflict: error instanceof AgencyDomainCaptureConflictError,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    // A lost domain-capture race rolled back; the retry re-resolves to JOIN.
    return { success: false, error: RETRYABLE_ERROR };
  }
}
