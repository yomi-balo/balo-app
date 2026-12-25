'use server';

import 'server-only';

import { companiesRepository } from '@balo/db';
import { requireOnboardedUser } from '@/lib/auth/session';
import { CAPABILITIES, hasCapability } from '@/lib/authz';
import { log } from '@/lib/logging';
import { loadTeamInvites } from '@/lib/team-members/load-team-invites';
import { loadTeamMembers } from '@/lib/team-members/load-team-members';
import type { InviteComposerData } from '@/lib/team-members/types';

/**
 * What the invite composer needs for the signed-in user's company, for the request-sent screen.
 * The company comes from the session, never from the caller. Returns null — so the screen simply
 * omits the card — for a signed-out caller, anyone without `manage_members`, a company that may
 * not invite (personal workspace, no live domain, directory authority) and any failed read.
 * Nothing is read before the capability check.
 */
export async function loadCompanyInviteComposer(): Promise<InviteComposerData | null> {
  let companyId: string;
  let user: Awaited<ReturnType<typeof requireOnboardedUser>>;
  try {
    user = await requireOnboardedUser();
    companyId = user.companyId;
  } catch {
    return null;
  }

  try {
    if (!(await hasCapability(user, CAPABILITIES.MANAGE_MEMBERS, { companyId }))) return null;

    const [invites, company, members] = await Promise.all([
      loadTeamInvites('company', companyId, true),
      companiesRepository.findById(companyId),
      loadTeamMembers('company', companyId),
    ]);
    if (invites === null || company === undefined) return null;

    return {
      partyId: companyId,
      partyName: company.name,
      joinMode: company.domainJoinMode,
      domains: invites.domains,
      members: (members ?? []).map(({ email, name }) => ({ email, name })),
      waitingEmails: (invites.waiting ?? []).map((invite) => invite.email),
    };
  } catch (error) {
    log.error('Failed to load invite composer data', {
      companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return null;
  }
}
