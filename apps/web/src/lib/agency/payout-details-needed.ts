import 'server-only';

import { payoutsRepository } from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';
import { CAPABILITIES, hasCapability } from '@/lib/authz';
import { log } from '@/lib/logging';
import { getAgencyExpertStanding } from './expert-standing';
import { resolveViewerAgencyId } from './viewer-agency';

/**
 * BAL-699 — should the Agency settings nav entry nudge this viewer to add the agency's payout
 * details? True when ALL of: the viewer can manage the agency's billing, the agency has at least
 * one approved expert (until then there is nothing to pay out, so the Payouts tab is a note and a
 * nudge would point at a form they cannot use), and no payout details exist yet.
 *
 * It is UX scoping for a badge, never authorization: the Payouts tab and its save action gate
 * for themselves. A failed read hides the badge and warns rather than failing the shell.
 */
export async function resolveAgencyPayoutDetailsNeeded(user: SessionUser): Promise<boolean> {
  try {
    const agencyId = await resolveViewerAgencyId(user);
    if (agencyId === null) return false;

    const [canManageBilling, standing, hasDetails] = await Promise.all([
      hasCapability(user, CAPABILITIES.MANAGE_BILLING, { agencyId }),
      getAgencyExpertStanding(agencyId),
      payoutsRepository.hasPayoutDetails(agencyId),
    ]);
    return canManageBilling && standing.approvedCount > 0 && !hasDetails;
  } catch (error) {
    log.warn('Failed to resolve agency payout-details nudge for nav', {
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
