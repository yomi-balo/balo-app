import 'server-only';

import { partyDomainsRepository, partyMembershipsRepository, type PartyType } from '@balo/db';
import { evaluateMatchStandDown } from '@/lib/domain-join/match-stand-down';

export type InviteEligibility =
  | { eligible: true; domains: string[]; joinMode: 'auto' | 'request' | 'off' }
  | { eligible: false };

const INELIGIBLE: InviteEligibility = { eligible: false };

/**
 * Whether a party may send, resend or honour own-domain invites: it needs at least one live
 * domain, and must not be a personal workspace or under directory authority. The join mode is
 * ignored — an invite works with the mode Off, because the invitee's consent is the invite itself.
 * Reads `evaluateMatchStandDown` so the stand-down rule keeps one definition.
 */
export async function loadInviteEligibility(
  partyType: PartyType,
  partyId: string
): Promise<InviteEligibility> {
  const [settings, domainRows] = await Promise.all([
    partyMembershipsRepository.getPartyJoinSettings(partyType, partyId),
    partyDomainsRepository.listByParty(partyType, partyId),
  ]);
  if (settings === undefined || domainRows.length === 0) return INELIGIBLE;

  const standDown = evaluateMatchStandDown(partyType, settings);
  if (standDown !== null && standDown !== 'mode_off') return INELIGIBLE;

  return {
    eligible: true,
    domains: domainRows.map((row) => row.domain),
    joinMode: settings.domainJoinMode,
  };
}
