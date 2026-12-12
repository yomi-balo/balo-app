import 'server-only';

import { isImpersonatedSession } from '@/lib/auth/impersonation';
import type { SessionUser } from '@/lib/auth/session';
import { actorHoldsPlatformCapability } from './live-platform-capability';
import { canRaiseRequestForCompany } from './raise-request-for-company';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from './platform';

/**
 * BAL-694 — **THE ONE PLACE `apps/web` DECIDES "MAY THIS STAFF MEMBER EMAIL A PROPOSAL TO A
 * CLIENT WHO ISN'T ON BALO".** The send and resend Server Action calls
 * {@link canSendProposalToClient}; nothing else resolves `SEND_PROPOSAL_TO_CLIENT`.
 * `invariants/send-proposal-single-gate.test.ts` pins that.
 *
 * ⚠ THE LIVE READ IS THE REVOCATION BOUNDARY. The session check is free and fails closed first;
 * `actorHoldsPlatformCapability` re-reads the user row because a Server Action never runs
 * `checkSessionDrift` (see that module).
 *
 * ⚠ AN IMPERSONATED SESSION IS REFUSED. `getCurrentUser()` is then the impersonated account, so
 * the capability check would be answering about the wrong person.
 */
export async function canSendProposalToClient(actor: SessionUser): Promise<boolean> {
  if (isImpersonatedSession(actor)) return false;
  if (!hasPlatformCapability(actor, PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT)) return false;
  return actorHoldsPlatformCapability(actor.id, PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT);
}

/**
 * Whether this user is still a live staff member holding `SEND_PROPOSAL_TO_CLIENT`: the same
 * liveness test the unopened reminder applies to its recipient. The contact-opened alert asks it
 * so a departed or demoted Balo owner is not pinged. No session is involved (the contact's open
 * has none), hence the live row read.
 */
export async function userMayReceiveContactAlerts(userId: string): Promise<boolean> {
  return actorHoldsPlatformCapability(userId, PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT);
}

/**
 * Whether the sender may point the send at a DIFFERENT address than the staged contact's. Re-routing
 * the owner invite and the contact's link is the same power as setting the client up, so it also
 * needs {@link canRaiseRequestForCompany}: `PROVISION_CLIENT_COMPANY` on a company nobody has
 * joined. Callers ask it only when the address changes; an unchanged address needs
 * {@link canSendProposalToClient} alone.
 */
export async function canChangeContactEmail(
  actor: SessionUser,
  companyId: string
): Promise<boolean> {
  return canRaiseRequestForCompany(actor, companyId);
}

/**
 * Session-only render hint (whether the card shows its Send buttons). Grants nothing: the
 * action re-resolves through {@link canSendProposalToClient}.
 */
export function sessionMaySendProposals(actor: SessionUser): boolean {
  return (
    !isImpersonatedSession(actor) &&
    hasPlatformCapability(actor, PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT)
  );
}
