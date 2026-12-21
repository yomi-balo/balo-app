import 'server-only';

import { partyMembershipsRepository, usersRepository } from '@balo/db';

export interface ChangeRequester {
  /** The requester's first name, trimmed; empty when the profile has none. */
  firstName: string;
  /** True when a Balo staff member raised the request on a company nobody has joined. */
  raisedByBalo: boolean;
  /** "{first} @ Balo", or "{first} @ {company}" for a client; never the other party's name. */
  label: string;
}

/**
 * Who raised a change request, for display (BAL-720). Balo staff raise one only while nobody has
 * joined the client company, and a client raises one only as a live company member, so the
 * requester was staff exactly when they have never held a `company_members` row for the company
 * (soft-deleted rows count: a client who has since left is still a client). That needs no column
 * on the change request and reads the same wherever the request is shown.
 *
 * Labels follow the retrospective attribution rule: the person, with their party.
 */
export async function resolveChangeRequester(input: {
  requestedByUserId: string;
  companyId: string;
  companyName: string;
}): Promise<ChangeRequester> {
  const [user, wasMember] = await Promise.all([
    usersRepository.findById(input.requestedByUserId),
    partyMembershipsRepository.hasEverBeenCompanyMember(input.companyId, input.requestedByUserId),
  ]);
  const firstName = user?.firstName?.trim() ?? '';
  const raisedByBalo = !wasMember;
  const party = raisedByBalo ? 'Balo' : input.companyName.trim();
  const label = [firstName, party].filter((part) => part.length > 0).join(' @ ') || 'The client';
  return { firstName, raisedByBalo, label };
}
