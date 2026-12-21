import 'server-only';

import { personWithOrgLabel } from '@balo/shared/parties';
import {
  FALLBACK_EXPERT_PARTY_LABEL,
  resolveBookingExpertDisplay,
} from '@/lib/booking/load-booking-context';
import { companyAwaitsClaim } from '@/lib/client-setup/company-awaiting-claim';
import { log } from '@/lib/logging';

/**
 * The submitting expert as Balo's staff alert names them (BAL-720): "{first} @ {agency}", or the
 * first name alone for an independent expert (their party IS their own name) and when the party
 * cannot be read. Falls back to the full display name, then "An expert", when no first name is on
 * file. Mirrors the client-facing `resubmittingExpertName` pattern, with the first name in place
 * of the full one.
 *
 * Only the Balo alert reads the label, and it fires only while nobody has joined the client
 * company, so the party lookup runs just then; otherwise the first name stands in. Runs AFTER the
 * submit has committed, so it never throws: any read failure degrades to the first name.
 */
export async function proposalSubmitterLabel(
  user: { firstName: string | null; lastName: string | null },
  expertProfileId: string,
  companyId: string
): Promise<string> {
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  const first = user.firstName?.trim() || fullName || 'An expert';

  try {
    if (!(await companyAwaitsClaim(companyId))) return first;
    const { partyLabel } = await resolveBookingExpertDisplay(expertProfileId, {
      from: 'expert_profile',
    });
    const isIndependent = partyLabel.trim().toLowerCase() === fullName.toLowerCase();
    if (partyLabel === FALLBACK_EXPERT_PARTY_LABEL || isIndependent) return first;
    return personWithOrgLabel(first, partyLabel);
  } catch (error) {
    log.warn('Proposal submitter label fell back to the first name', {
      expertProfileId,
      companyId,
      error: error instanceof Error ? error.message : String(error),
    });
    return first;
  }
}
