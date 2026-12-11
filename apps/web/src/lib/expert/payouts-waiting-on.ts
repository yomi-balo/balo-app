import 'server-only';

import { agenciesRepository } from '@balo/db';
import { hasCapability, CAPABILITIES } from '@/lib/authz';

/**
 * The agency a member's open payouts step is waiting on, or `null` when it is not waiting on
 * anyone (ADR-1034). Payout details belong to the agency, so a member who cannot add them
 * cannot finish this step themselves: they are waiting on the agency's owner or an admin.
 *
 * `null` when the step is done, the profile has no agency, or the viewer holds `manage_billing`
 * (a solo expert owns their agency of one, so they never see this and the word "agency" stays
 * out of their checklist). The derivation itself is untouched: this only labels an open item.
 */
export async function resolvePayoutsWaitingOn(
  user: { id: string },
  agencyId: string | null,
  payoutsDone: boolean
): Promise<string | null> {
  if (payoutsDone || agencyId === null) return null;

  const canManage = await hasCapability(user, CAPABILITIES.MANAGE_BILLING, { agencyId });
  if (canManage) return null;

  const summary = await agenciesRepository.getSummaryById(agencyId);
  return summary?.name ?? null;
}
