import 'server-only';

import type { SessionUser } from '@/lib/auth/session';
import { holdsRelationshipDelivery } from '@/lib/project-request/relationship-delivery';
import {
  resolveConversationAccess,
  type ConversationAccess,
} from '@/lib/project-request/resolve-conversation-access';

export const ONLY_EXPERT = 'Only the expert can build a proposal.';

/**
 * The gate for writing a relationship's proposal: the viewer must be a participant on the
 * relationship (`resolveConversationAccess`) AND hold delivery on it
 * (`holdsRelationshipDelivery`: the relationship's expert, or an owner/admin of that expert's
 * agency). Anyone else, a client-lens participant included, is refused with {@link ONLY_EXPERT}.
 *
 * The one place that check lives, shared by the autosave core and the AI draft start/poll
 * cores, so it is not re-written inside a `'use server'` module.
 */
export async function resolveProposalAuthorAccess(
  user: SessionUser,
  requestId: string,
  relationshipId: string
): Promise<ConversationAccess> {
  const access = await resolveConversationAccess(user, requestId, relationshipId);
  if (!access.ok) return access;
  if (!(await holdsRelationshipDelivery(user, access.relationship))) {
    return { ok: false, error: ONLY_EXPERT };
  }
  return access;
}
