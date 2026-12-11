import 'server-only';

import { agenciesRepository, expertsRepository } from '@balo/db';
import { resolveApprovedExpert } from '@/lib/auth/approved-expert';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { log } from '@/lib/logging';
import type { SessionUser } from '@/lib/auth/session';

export type PayoutManagerRefusalCode =
  | 'not_approved_expert'
  | 'impersonation_refused'
  | 'no_agency'
  | 'not_payout_manager';

export type PayoutManagerResolution =
  | { ok: true; expertProfileId: string; agencyId: string; agencyName: string }
  | { ok: false; code: PayoutManagerRefusalCode };

const AGENCY_NAME_FALLBACK = 'Your agency';

/**
 * The refusal copy for `no_agency`, shared by both payout actions. A retry cannot fix it: the
 * profile stays unlinked until the expert-agency backfill runs, so it points the expert to support.
 */
export const NO_AGENCY_PAYOUT_ERROR =
  "Your profile isn't linked to an agency yet, so payout details can't be added. Contact support and we'll sort it out.";

/** The session fields the gate reads. The impersonation flag is read through its one predicate. */
type PayoutManagerActor = Pick<SessionUser, 'id' | 'expertProfileId' | 'impersonatorUserId'> &
  Parameters<typeof isImpersonatedSession>[0];

/**
 * The gate both payout actions share (ADR-1034, ADR-1029): payout details belong to the
 * actor's agency, and only a `manage_billing` holder on it may read the bank-details form or
 * change them. In order: the actor is an approved expert, the session is not impersonated,
 * the profile names an agency, and the actor holds `manage_billing` on that agency.
 *
 * A solo expert owns their agency of one, so they pass. A profile with no agency (legacy) is
 * refused with `no_agency` until the expert-agency backfill links it. Never reads `activeMode`
 * or a role: the membership axis alone decides.
 */
export async function resolvePayoutManagerAgency(
  user: PayoutManagerActor
): Promise<PayoutManagerResolution> {
  const gate = await resolveApprovedExpert(user);
  if (!gate.ok) return { ok: false, code: 'not_approved_expert' };

  if (isImpersonatedSession(user)) {
    log.warn('Payout details refused — impersonated session', {
      userId: user.id,
      impersonatorUserId: user.impersonatorUserId,
    });
    return { ok: false, code: 'impersonation_refused' };
  }

  const { expertProfileId } = gate;
  const profile = await expertsRepository.findProfileById(expertProfileId);
  const agencyId = profile?.agencyId ?? null;
  if (agencyId === null) {
    log.warn('Payout details refused — profile has no agency', {
      userId: user.id,
      expertProfileId,
    });
    return { ok: false, code: 'no_agency' };
  }

  const canManage = await hasCapability(user, CAPABILITIES.MANAGE_BILLING, { agencyId });
  if (!canManage) {
    log.warn('Payout details refused — not a payout manager', {
      userId: user.id,
      expertProfileId,
      agencyId,
    });
    return { ok: false, code: 'not_payout_manager' };
  }

  const summary = await agenciesRepository.getSummaryById(agencyId);
  return {
    ok: true,
    expertProfileId,
    agencyId,
    agencyName: summary?.name ?? AGENCY_NAME_FALLBACK,
  };
}
