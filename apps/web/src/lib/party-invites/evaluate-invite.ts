import 'server-only';

import {
  companiesRepository,
  partyInvitesRepository,
  partyMembershipsRepository,
  usersRepository,
  type PartyInviteWithInviter,
} from '@balo/db';
import { extractEmailDomain } from '@balo/shared/domains';
import { loadInviteEligibility } from './eligibility';

export type InviteState = 'closed' | 'other' | 'unverified' | 'already' | 'expired' | 'ready';

export interface InviteEvaluation {
  state: InviteState;
  invite?: PartyInviteWithInviter;
  companyName?: string;
  joinMode?: 'auto' | 'request' | 'off';
  /** The signed-in user's stored address; empty when the account row is gone. */
  user: { email: string };
}

interface InviteContext {
  invite: PartyInviteWithInviter;
  companyName: string;
  joinMode: 'auto' | 'request' | 'off';
}

/**
 * The invite plus its company, or null when it cannot be acted on at all: no live row, an agency
 * invite (agencies join by applying), a staged invite that has not been sent yet (`sendCount` 0),
 * a party that may no longer invite, or an address whose domain the party no longer holds. Every one of those reads as `closed`.
 */
async function loadInviteContext(inviteId: string): Promise<InviteContext | null> {
  const invite = await partyInvitesRepository.findById(inviteId);
  if (invite?.partyType !== 'company') return null;
  if (invite.sendCount === 0) return null;

  const [eligibility, company] = await Promise.all([
    loadInviteEligibility('company', invite.partyId),
    companiesRepository.findNameById(invite.partyId),
  ]);
  if (!eligibility.eligible || company === undefined) return null;

  const domain = extractEmailDomain(invite.email);
  if (domain === null || !eligibility.domains.includes(domain)) return null;

  return { invite, companyName: company.name, joinMode: eligibility.joinMode };
}

/**
 * Decide which screen an invite link shows `userId`, in a fixed order: closed, other account,
 * unverified, already a member, accepted, expired, ready. The user is read from the database,
 * never from the session cookie, so a stale cookie cannot match an invite it no longer owns.
 */
export async function evaluateInvite(
  userId: string,
  inviteId: string,
  now: Date = new Date()
): Promise<InviteEvaluation> {
  const [context, user] = await Promise.all([
    loadInviteContext(inviteId),
    usersRepository.findById(userId),
  ]);
  const userView = { email: user?.email ?? '' };
  if (context === null) return { state: 'closed', user: userView };

  const base = { ...context, user: userView };
  if (user?.email.toLowerCase() !== context.invite.email) return { state: 'other', ...base };
  if (!user.emailVerified) return { state: 'unverified', ...base };

  const role = await partyMembershipsRepository.getMemberRole(
    'company',
    context.invite.partyId,
    userId
  );
  if (role !== undefined) return { state: 'already', ...base };
  if (context.invite.acceptedAt !== null) return { state: 'closed', ...base };
  if (context.invite.expiresAt <= now) return { state: 'expired', ...base };
  return { state: 'ready', ...base };
}
