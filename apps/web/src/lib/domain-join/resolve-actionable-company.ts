import 'server-only';

import { extractEmailDomain, isBlockedDomain } from '@balo/shared/domains';
import { partyDomainsRepository, partyMembershipsRepository, usersRepository } from '@balo/db';
import { evaluateMatchStandDown, type MatchStandDown } from './match-stand-down';

export interface ActionableCompany {
  partyId: string;
  mode: 'auto' | 'request';
}

/** The company that owns the session user's verified email domain, and whether joining stands down. */
export interface CompanyDomainStanding extends ActionableCompany {
  /** Why the company does not let this address join, or `null` when the join flow would act. */
  standDown: MatchStandDown | null;
}

/**
 * Re-derive the COMPANY that owns the session user's email domain —
 * the SAME read chain as `resolveOnboardingCompanyAction`, returning only the
 * authoritative party id + mode the write actions need. ZERO client input: the
 * party is never trusted from the browser (IDOR guard). Returns `null` when there
 * is no company match at all (→ callers fail CLOSED).
 *
 * BAL-348 HARD SECURITY GATE: an unverified session must NEVER be able to
 * interstitial join / request-to-join a domain-matched company. `SessionUser` carries
 * no `emailVerified`, so this reads `users.emailVerified` from the DB (keyed by
 * `userId`) and FAILS CLOSED — an unverified or missing user resolves to `null`,
 * mirroring `runDomainJoin`'s step-1 `unverified` stand-down. The DB read is placed
 * AFTER the cheap email/domain/blocked guards (no needless read when there is
 * obviously no usable corporate domain) and BEFORE the owner lookup.
 *
 * Reachable as of BAL-369: `isActionableDomainMatch` stands down for a PERSONAL
 * workspace, but once the owning company is promoted to a shared organization at
 * the onboarding Intent step its `isPersonal` flips false, so a same-domain
 * signup resolves to an actionable company here (same predicate the detect engine
 * reads). Still fails CLOSED to `null` on any non-actionable match.
 */
export async function resolveCompanyDomainStanding(
  userId: string,
  email: string | undefined
): Promise<CompanyDomainStanding | null> {
  if (!email) return null;
  const domain = extractEmailDomain(email);
  if (domain === null || isBlockedDomain(domain)) return null;

  // BAL-348 HARD gate (mirrors runDomainJoin step 1). Fails CLOSED — an unverified or
  // missing session user can never interstitial join / request.
  const user = await usersRepository.findById(userId);
  if (user?.emailVerified !== true) return null;

  const owner = await partyDomainsRepository.findActiveByDomain(domain);
  if (owner?.partyType !== 'company') return null; // company-type gate

  const settings = await partyMembershipsRepository.getPartyJoinSettings(
    owner.partyType,
    owner.partyId
  );
  if (settings === undefined) return null;

  return {
    partyId: owner.partyId,
    mode: settings.domainJoinMode === 'request' ? 'request' : 'auto',
    // isPersonal / directory / mode-off stand-down — same predicate the resolve action and the
    // match engine read.
    standDown: evaluateMatchStandDown(owner.partyType, settings),
  };
}

/**
 * The company a verified address may join or request to join, or `null` when there is none or
 * the match stands down. A thin view over {@link resolveCompanyDomainStanding}, so both read
 * one chain.
 */
export async function resolveActionableCompanyForSession(
  userId: string,
  email: string | undefined
): Promise<ActionableCompany | null> {
  const standing = await resolveCompanyDomainStanding(userId, email);
  if (standing === null) return null;
  if (standing.standDown !== null) return null;
  return { partyId: standing.partyId, mode: standing.mode };
}
