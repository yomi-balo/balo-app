import 'server-only';

import {
  companiesRepository,
  partyInvitesRepository,
  partyMembershipsRepository,
  type PartyInviteWithInviter,
} from '@balo/db';

export interface ClaimableInvite {
  invite: PartyInviteWithInviter;
  companyName: string;
  joinMode: 'auto' | 'request' | 'off';
}

/**
 * The company owner invite `email` may claim, or null. Claimable means a live, sent, unaccepted,
 * unexpired company invite that makes its acceptor the company's owner, whose company still exists.
 * The newest send wins. With `opts.companyId` only that company's invite is considered, so a
 * contact staged by several companies claims the one whose proposal they opened. A member or admin invite is never returned: those are accepted from the
 * invite screen, not claimed at sign-up.
 *
 * An owner invite is staged by staff for the company's contact, who may use a personal address on
 * a company that holds no domain, so there is no eligibility or domain check.
 */
export async function findClaimableContactInvite(
  email: string,
  now: Date,
  opts: { companyId?: string } = {}
): Promise<ClaimableInvite | null> {
  const waiting = await partyInvitesRepository.listWaitingCompanyInvitesForEmail(email, now);
  const invite = waiting.find(
    (row) =>
      partyInvitesRepository.joinRoleOf(row) === 'owner' &&
      (opts.companyId === undefined || row.partyId === opts.companyId)
  );
  if (invite === undefined) return null;

  const [company, settings] = await Promise.all([
    companiesRepository.findNameById(invite.partyId),
    partyMembershipsRepository.getPartyJoinSettings('company', invite.partyId),
  ]);
  if (company === undefined) return null;

  return { invite, companyName: company.name, joinMode: settings?.domainJoinMode ?? 'off' };
}
