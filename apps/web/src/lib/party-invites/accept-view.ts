import 'server-only';

import { partyMembershipsRepository } from '@balo/db';
import { maskInviteEmail, personDisplayName } from '@balo/shared/parties';
import { companyWorkspaceKey } from '@balo/shared/workspaces';
import type { SessionUser } from '@/lib/auth/session';
import { evaluateInvite, type InviteEvaluation } from './evaluate-invite';
import type { InvitedCompanyView, InviteAcceptView } from './types';

const INVITER_FALLBACK = 'A teammate';
/** Where a sentence needs the inviter's first name and none is on file. */
const INVITER_FIRST_NAME_FALLBACK = 'a teammate';

/**
 * The invitee-facing company card for an evaluation that carries an invite, or null when it does
 * not (a `closed` evaluation with no row). The teammate count is the live member-id list's length,
 * never `companiesRepository.findWithMembers`, which counts soft-deleted rows and hydrates `users`.
 */
export async function toInvitedCompanyView(
  evaluation: InviteEvaluation
): Promise<InvitedCompanyView | null> {
  const { invite, companyName } = evaluation;
  if (invite === undefined || companyName === undefined) return null;
  const memberIds = await partyMembershipsRepository.listMemberUserIds('company', invite.partyId);
  return {
    inviteId: invite.id,
    companyName,
    inviterName: personDisplayName(
      invite.inviterFirstName,
      invite.inviterLastName,
      INVITER_FALLBACK
    ),
    teammateCount: memberIds.length,
    expiresAt: invite.expiresAt.toISOString(),
  };
}

/**
 * What the accept route renders for `user` and `inviteId`. Does not catch: a failed read reaches
 * the route's `error.tsx` rather than reading as a closed invite.
 */
export async function loadInviteAcceptView(
  user: Pick<SessionUser, 'id'>,
  inviteId: string
): Promise<InviteAcceptView> {
  const evaluation = await evaluateInvite(user.id, inviteId);
  const { invite, companyName } = evaluation;
  if (invite === undefined || companyName === undefined) return { state: 'closed' };

  switch (evaluation.state) {
    case 'other':
      return {
        state: 'other',
        maskedEmail: maskInviteEmail(invite.email),
        signedInAs: evaluation.user.email,
        inviteId: invite.id,
      };
    case 'unverified':
      return {
        state: 'unverified',
        email: invite.email,
        expiresAt: invite.expiresAt.toISOString(),
      };
    case 'already':
      return {
        state: 'already',
        companyName,
        workspaceKey: companyWorkspaceKey(invite.partyId),
      };
    case 'expired':
      return {
        state: 'expired',
        companyName,
        inviterName: personDisplayName(
          invite.inviterFirstName,
          invite.inviterLastName,
          INVITER_FALLBACK
        ),
        inviterFirstName: personDisplayName(
          invite.inviterFirstName,
          null,
          INVITER_FIRST_NAME_FALLBACK
        ),
        sentAt: invite.lastSentAt.toISOString(),
      };
    case 'ready': {
      const view = await toInvitedCompanyView(evaluation);
      return view === null ? { state: 'closed' } : { state: 'ready', email: invite.email, ...view };
    }
    default:
      return { state: 'closed' };
  }
}
