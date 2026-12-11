import 'server-only';

import { partyDomainsStaffRepository } from '@balo/db';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import type { SessionUser } from '@/lib/auth/session';
import { actorHoldsPlatformCapability } from './live-platform-capability';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from './platform';

/**
 * BAL-693 — **THE ONE PLACE `apps/web` DECIDES "MAY THIS STAFF MEMBER RAISE A REQUEST FOR A
 * COMPANY THAT HASN'T SIGNED UP".** The setup pages, the domain-check action and the raised-submit
 * action all call {@link canRaiseRequestForCompany}; nothing else resolves
 * `PROVISION_CLIENT_COMPANY`. `invariants/raise-request-single-gate.test.ts` pins that. BAL-314
 * (act-on-behalf) will change only this function.
 *
 * ⚠ `companyId === null` means "a company about to be set up", where there is nothing to inspect
 * and the answer is the capability alone. A concrete id additionally requires an existing,
 * non-personal company with NO live members: once anyone has joined, their team raises requests.
 *
 * ⚠ THE LIVE READ IS THE REVOCATION BOUNDARY. The session check is free and fails closed first;
 * `actorHoldsPlatformCapability` re-reads the user row because a Server Action never runs
 * `checkSessionDrift` (see that module). Pages call this too: one indexed read on a rare path.
 *
 * ⚠ AN IMPERSONATED SESSION IS REFUSED. `getCurrentUser()` is then the impersonated account, so
 * the capability check would be answering about the wrong person.
 */
export async function canRaiseRequestForCompany(
  actor: SessionUser,
  companyId: string | null
): Promise<boolean> {
  if (isImpersonatedSession(actor)) return false;
  if (!hasPlatformCapability(actor, PLATFORM_CAPABILITIES.PROVISION_CLIENT_COMPANY)) return false;
  if (
    !(await actorHoldsPlatformCapability(actor.id, PLATFORM_CAPABILITIES.PROVISION_CLIENT_COMPANY))
  ) {
    return false;
  }
  if (companyId === null) return true;

  const party = await partyDomainsStaffRepository.getPartyForStaff('company', companyId);
  return party !== undefined && !party.isPersonal && party.memberCount === 0;
}

/**
 * Session-only render hint (the admin section chip). Grants nothing: every page and action
 * re-resolves through {@link canRaiseRequestForCompany}.
 */
export function sessionMayRaiseRequests(actor: SessionUser): boolean {
  return (
    !isImpersonatedSession(actor) &&
    hasPlatformCapability(actor, PLATFORM_CAPABILITIES.PROVISION_CLIENT_COMPANY)
  );
}
