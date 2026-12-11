import 'server-only';

import { revalidatePath } from 'next/cache';
import { agenciesRepository, companiesRepository, type PartyType } from '@balo/db';
import type { CapabilityScope } from '@/lib/authz';

/** The capability scope for a party, branched on its own `partyType`. */
export function scopeOf(partyType: PartyType, partyId: string): CapabilityScope {
  return partyType === 'company' ? { companyId: partyId } : { agencyId: partyId };
}

/** The party's display name, or undefined when the row is gone. */
export async function partyNameOf(
  partyType: PartyType,
  partyId: string
): Promise<string | undefined> {
  if (partyType === 'company') {
    return (await companiesRepository.findNameById(partyId))?.name;
  }
  return (await agenciesRepository.getSummaryById(partyId))?.name;
}

/** Bust the cache of the surface that lists the party's team. */
export function revalidateTeamSurface(partyType: PartyType): void {
  revalidatePath(partyType === 'company' ? '/settings/team' : '/expert/settings');
}
