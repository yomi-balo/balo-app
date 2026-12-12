import 'server-only';

import { agenciesRepository } from '@balo/db';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { resolveViewerAgencyId } from '@/lib/agency/viewer-agency';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { log } from '@/lib/logging';
import type { SessionUser } from '@/lib/auth/session';
import { getAgencyExpertStanding } from '@/lib/agency/expert-standing';

export type PayoutManagerRefusalCode =
  | 'no_approved_expert'
  | 'impersonation_refused'
  | 'no_agency'
  | 'not_payout_manager';

export type PayoutManagerResolution =
  | { ok: true; agencyId: string; agencyName: string }
  | { ok: false; code: PayoutManagerRefusalCode };

const AGENCY_NAME_FALLBACK = 'Your agency';

/**
 * The refusal copy for `no_agency`, shared by both payout actions. A retry cannot fix it: the
 * viewer belongs to no agency (a legacy profile stays unlinked until the expert-agency backfill
 * runs), so it points them to support.
 */
export const NO_AGENCY_PAYOUT_ERROR =
  "Your profile isn't linked to an agency yet, so payout details can't be added. Contact support and we'll sort it out.";

/** The refusal copy for `no_approved_expert`, shared by both payout actions. */
export const NO_APPROVED_EXPERT_PAYOUT_ERROR =
  "Payout details open once one of your agency's experts is approved.";

/** The session fields the gate reads. The impersonation flag is read through its one predicate. */
type PayoutManagerActor = Pick<SessionUser, 'id' | 'impersonatorUserId'> & {
  expertProfileId?: string;
} & Parameters<typeof isImpersonatedSession>[0];

/**
 * The gate both payout actions share (ADR-1034, ADR-1029): payout details belong to the
 * viewer's agency, and only a `manage_billing` holder on it may read the bank-details form or
 * change them, once the agency has an approved expert. In order: the session is not impersonated,
 * the viewer belongs to an agency, the viewer holds `manage_billing` on it, and at least one of
 * its experts is approved.
 *
 * The viewer need not be an expert themself: an owner or admin who does not consult manages the
 * agency's payout details like any other `manage_billing` holder. A solo expert owns their agency
 * of one, so they pass once their own profile is approved. A viewer with no agency (a legacy
 * profile) is refused with `no_agency`. Never reads `activeMode` or a role: the membership axis
 * alone decides.
 */
export async function resolvePayoutManagerAgency(
  user: PayoutManagerActor
): Promise<PayoutManagerResolution> {
  if (isImpersonatedSession(user)) {
    log.warn('Payout details refused — impersonated session', {
      userId: user.id,
      impersonatorUserId: user.impersonatorUserId,
    });
    return { ok: false, code: 'impersonation_refused' };
  }

  const agencyId = await resolveViewerAgencyId(user);
  if (agencyId === null) {
    log.warn('Payout details refused — viewer has no agency', { userId: user.id });
    return { ok: false, code: 'no_agency' };
  }

  const canManage = await hasCapability(user, CAPABILITIES.MANAGE_BILLING, { agencyId });
  if (!canManage) {
    log.warn('Payout details refused — not a payout manager', { userId: user.id, agencyId });
    return { ok: false, code: 'not_payout_manager' };
  }

  const standing = await getAgencyExpertStanding(agencyId);
  if (standing.approvedCount === 0) {
    log.warn('Payout details refused — agency has no approved expert', {
      userId: user.id,
      agencyId,
    });
    return { ok: false, code: 'no_approved_expert' };
  }

  const summary = await agenciesRepository.getSummaryById(agencyId);
  return { ok: true, agencyId, agencyName: summary?.name ?? AGENCY_NAME_FALLBACK };
}
