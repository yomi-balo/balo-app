import 'server-only';

import { partyDomainsStaffRepository } from '@balo/db';
import { isCompanyAwaitingClaim } from '@balo/shared/parties';

/**
 * BAL-720 (D3) — whether nobody has joined this client company yet (ADR-1063): it exists, is not a
 * personal workspace and has no live members. **The only place `apps/web` reads that fact**; the
 * raise-a-request gate, the invite-to-propose action, Ask-to-revise and the Send-to-client card
 * all call it, and the answer itself is `isCompanyAwaitingClaim` in `@balo/shared/parties`, which
 * the api's notification rules share. An unknown company is `false`.
 *
 * A read, not a grant: callers pair it with their own capability gate.
 */
export async function companyAwaitsClaim(companyId: string): Promise<boolean> {
  const party = await partyDomainsStaffRepository.getPartyForStaff('company', companyId);
  return party !== undefined && isCompanyAwaitingClaim(party);
}
