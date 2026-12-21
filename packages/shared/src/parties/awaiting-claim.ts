/**
 * BAL-720 (D3) — **THE ONE "NO ONE HAS JOINED THIS COMPANY YET" PREDICATE.** A client company that
 * Balo staff set up on someone's behalf is *awaiting claim* until the first member joins
 * (ADR-1063): it is not a personal workspace and has no live members. The web raise-a-request gate,
 * the invite-to-propose action, the Ask-to-revise action, the Send-to-client card loader and the
 * api notification rules all answer the question through this function, so they cannot disagree.
 *
 * Pure and primitive-typed: feed it the `isPersonal` / `memberCount` facts of
 * `partyDomainsStaffRepository.getPartyForStaff('company', id)`. An unknown party is the caller's
 * `false`, not this function's concern.
 */
export function isCompanyAwaitingClaim(party: {
  isPersonal: boolean;
  memberCount: number;
}): boolean {
  return !party.isPersonal && party.memberCount === 0;
}
