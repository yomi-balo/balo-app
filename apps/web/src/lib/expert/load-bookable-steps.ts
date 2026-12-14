import 'server-only';

import { expertSearchabilityRepository, usersRepository } from '@balo/db';
import {
  deriveBookableCalendarState,
  deriveBookableSteps,
  deriveExpertChecklist,
} from '@balo/shared/experts';
import type { SessionUser } from '@/lib/auth/session';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { log } from '@/lib/logging';
import { reconcileFromRead } from '@/lib/expert/searchability';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';

/**
 * The viewer's own saved-but-unverified number, for prefilling the inline verify field. A
 * verified number is never returned: the steps block only asks for one that is missing.
 */
export async function loadUnverifiedPhone(userId: string): Promise<string | null> {
  const row = await usersRepository.findById(userId);
  if (!row || row.phoneVerifiedAt) return null;
  return row.phone ?? null;
}

/**
 * BAL-706 — the live "can this expert be booked, and what is still missing" view for one expert
 * profile. Derived from the same inputs as the dashboard checklist, never from the stored
 * `expert_profiles.bookable` column, which an in-place phone verify does not update.
 *
 * When the viewer is the expert, the stored flags are reconciled on the way through (the same
 * best-effort backstop the dashboard runs), so a verify that just happened catches the column up
 * on the refresh that follows it. A covering admin never triggers a write and gets no phone
 * prefill. Returns `null` when the profile or its user no longer exists.
 *
 * The owner's read is scoped to their own `user_id`, like the dashboard checklist's. The
 * non-owner branch is unscoped: it relies on the caller passing an id taken from a row it has
 * already authorized (the request or engagement page's own relationship), never a client value.
 */
export async function loadBookableStepsView(
  user: SessionUser,
  expertProfileId: string
): Promise<BookableStepsView | null> {
  const viewerIsExpert = user.expertProfileId === expertProfileId;
  const snapshot = await expertSearchabilityRepository.loadInputs(
    expertProfileId,
    undefined,
    viewerIsExpert ? { userId: user.id } : undefined
  );
  if (!snapshot) {
    log.warn('Bookable steps: expert profile not found', { expertProfileId, userId: user.id });
    return null;
  }

  const derivation = deriveExpertChecklist(snapshot.inputs);
  const status = deriveBookableSteps(derivation);
  const calendarState = deriveBookableCalendarState(snapshot.inputs.calendarConnections);

  if (!viewerIsExpert) {
    return { ...status, viewerIsExpert, unverifiedPhone: null, calendarState };
  }

  try {
    await reconcileFromRead({
      expertProfileId,
      actorUserId: user.id,
      derivation,
      currentSearchable: snapshot.currentSearchable,
      currentBookable: snapshot.currentBookable,
      actorImpersonating: isImpersonatedSession(user),
      actorImpersonatorUserId: user.impersonatorUserId,
    });
  } catch (error) {
    log.error('Bookable steps: searchability reconcile failed', {
      expertProfileId,
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }

  const unverifiedPhone = status.missing.includes('phone')
    ? await loadUnverifiedPhone(user.id)
    : null;

  return { ...status, viewerIsExpert, unverifiedPhone, calendarState };
}
