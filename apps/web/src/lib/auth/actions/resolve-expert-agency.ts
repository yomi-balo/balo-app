'use server';

import 'server-only';

import {
  agenciesRepository,
  expertsRepository,
  partyMembershipsRepository,
  usersRepository,
} from '@balo/db';
import { getSession } from '@/lib/auth/session';
import { accountRefusalFor } from '@/lib/auth/account-liveness';
import { resolveExpertAgency } from '@/lib/expert-agency/resolve-expert-agency';
import type { ResolveExpertAgencyResult } from '@/lib/expert-agency/types';
import { log } from '@/lib/logging';

export type { ResolveExpertAgencyResult } from '@/lib/expert-agency/types';

/**
 * The agency the link write will use when the applicant already holds a live membership: the
 * oldest, exactly as `resolveAndLink` picks it. `undefined` when they hold none. A profile that is
 * already linked is not "alone": the step has run before, so the note would only repeat itself.
 */
async function resolveExistingMembershipPreview(
  userId: string,
  expertProfileId: string | undefined
): Promise<ResolveExpertAgencyResult | undefined> {
  const [agencyId] = await partyMembershipsRepository.listLiveAgencyIds(userId);
  if (agencyId === undefined) return undefined;
  const summary = await agenciesRepository.getSummaryById(agencyId);
  if (summary === undefined) return undefined;
  const profile = expertProfileId ? await expertsRepository.findProfileById(expertProfileId) : null;
  const onlyLiveMember = summary.memberCount === 1 && !profile?.agencyId;
  return { kind: 'join', agency: summary, existingMembership: true, onlyLiveMember };
}

/**
 * BAL-356 / ADR-1034 — READ-ONLY, authenticated Server Action that resolves the
 * signed-in expert's determined agency outcome from their VERIFIED signup email.
 * Mirrors `resolveOnboardingCompanyAction`: uses `getSession()` directly — NOT
 * `requireUser()` (which throws on a missing user) — and performs ZERO writes.
 *
 * The email AND its verified flag are sourced from the persisted `users` row (DB is
 * authoritative — never a client arg, and never the session's possibly-stale copy) so
 * the ADR-1034 verified-email gate in the pure resolver reflects the real, in-sync
 * verification state.
 *
 * An applicant who already holds a live agency membership (an owner or admin who set the agency
 * up without a profile) previews THAT agency, because the write links the new profile to it
 * whatever their email resolves to.
 *
 * FAIL-OPEN: no session/user, or any thrown error → `{ kind: 'solo' }` so signup is
 * never blocked on a resolve failure (the independent path is the safe default). The
 * authoritative write re-resolves, so a stale/optimistic `solo` here is corrected at
 * Continue time.
 */
export async function resolveExpertAgencyAction(): Promise<ResolveExpertAgencyResult> {
  const session = await getSession();
  const userId = session?.user?.id;
  if (!userId) return { kind: 'solo' }; // no auth → fail open to the independent path

  // BAL-568 — ACCOUNT LIVENESS against the LIVE row; one of the bounded `getSession()`-only set.
  // ⚠⚠ IT SITS **ABOVE** THE `try`, DELIBERATELY. This action fails OPEN on any throw, so a gate
  // inside the `try` would be swallowed by the catch below and silently do nothing — the exact
  // "a gate nobody noticed had stopped working" shape. A refused account lands on the same safe
  // default an anonymous one does: it learns nothing, and this path writes nothing.
  if ((await accountRefusalFor(userId, { path: 'action', emit: true })) !== null)
    return { kind: 'solo' };

  try {
    // DB is authoritative for email + verification state (never trust the session copy).
    const dbUser = await usersRepository.findById(userId);
    if (dbUser === undefined) return { kind: 'solo' }; // no user row → fail open
    const existing = await resolveExistingMembershipPreview(userId, session?.user?.expertProfileId);
    if (existing !== undefined) return existing;
    return await resolveExpertAgency(dbUser.email, dbUser.emailVerified);
  } catch (error) {
    log.warn('Expert agency resolve failed (failing open to solo)', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { kind: 'solo' }; // fail OPEN — never block signup on a resolve failure
  }
}
