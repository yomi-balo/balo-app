import 'server-only';

import { partyDomainsStaffRepository, partyInvitesRepository } from '@balo/db';
import {
  classifyDomainOwner,
  classifyEmailDomain,
  type ClientSetupDomainCheck,
} from './classify-domain';

function contactName(invite: { firstName: string | null; lastName: string | null }): string {
  return [invite.firstName, invite.lastName]
    .filter((part) => part !== null && part !== '')
    .join(' ');
}

/**
 * BAL-693 — the staff domain check, shared by the check action and the raised submit (which re-runs
 * it: the browser's earlier answer is never trusted). `null` means the email is not a usable address.
 */
export async function loadClientSetupDomainCheck(
  email: string
): Promise<ClientSetupDomainCheck | null> {
  const classified = classifyEmailDomain(email);
  if (classified === null) return null;
  const { domain, personal } = classified;
  if (personal) return { state: 'personal', domain };

  const owner = await partyDomainsStaffRepository.findLiveOwnerForStaff(domain);
  if (owner === undefined) return classifyDomainOwner(domain, undefined, null);

  const facts = {
    partyType: owner.partyType,
    partyId: owner.partyId,
    partyName: owner.partyName,
    memberCount: owner.memberCount,
  };
  if (owner.partyType !== 'company' || owner.memberCount > 0) {
    return classifyDomainOwner(domain, facts, null);
  }

  const pending = await partyInvitesRepository.findPendingOwnerInvite(owner.partyId);
  const contact =
    pending === undefined
      ? null
      : { name: contactName(pending), setUpOnIso: pending.createdAt.toISOString() };
  return classifyDomainOwner(domain, facts, contact);
}
