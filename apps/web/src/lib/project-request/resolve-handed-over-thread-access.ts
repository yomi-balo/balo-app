import 'server-only';

import { conversationsRepository, projectRequestsRepository } from '@balo/db';
import type { ProjectRequestWithRelations } from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { findReadableHandedOverTrack, loadRetiredExpert } from './handed-over-threads';
import { resolveRequestLens } from './resolve-request-lens-server';

const DENIED = 'You do not have access to this conversation.';

function denied(
  user: SessionUser,
  requestId: string,
  relationshipId: string,
  lens: string | null
): { ok: false; error: string } {
  log.warn('Conversation access denied', { requestId, relationshipId, userId: user.id, lens });
  return { ok: false, error: DENIED };
}

/**
 * {@link readHandedOverThreadAccess}'s answer: everything a READ of a handed-over thread needs, and
 * nothing a write could use.
 */
export type HandedOverThreadAccess =
  | {
      ok: true;
      request: ProjectRequestWithRelations;
      /** `undefined` when the thread was never provisioned ⇒ read as empty. */
      conversationId: string | undefined;
      /** The retired expert, for attributing their messages and files. */
      expert: { userId: string; name: string };
    }
  | { ok: false; error: string };

/**
 * BAL-702 — READ access to the client's old thread with an expert an agency handed over.
 *
 * The handover marks the relationship `handed_over_at`, so the live reads in
 * `readConversationAccess` no longer find it; this is the one gate that does. It admits the
 * CLIENT lens only: the teammate who took the proposal over holds an expert lens on their own new
 * relationship and is denied here, as is every other viewer, with the same copy as any denial. A
 * participant is required, so an admin observer is denied just as on the live gate.
 *
 * It performs no write on any path and cannot name a thread for a message, share or call: those
 * all go through `resolveConversationAccess`, which never admits a handed-over track.
 */
export async function readHandedOverThreadAccess(
  user: SessionUser,
  requestId: string,
  relationshipId: string
): Promise<HandedOverThreadAccess> {
  const request = await projectRequestsRepository.findByIdWithRelations(requestId);
  if (request === undefined) {
    return denied(user, requestId, relationshipId, null);
  }
  const ctx = await resolveRequestLens(user, request);
  if (ctx?.archetype !== 'participant' || ctx.lens !== 'client') {
    return denied(user, requestId, relationshipId, ctx?.lens ?? null);
  }
  const track = await findReadableHandedOverTrack(requestId, relationshipId);
  if (track === undefined) {
    return denied(user, requestId, relationshipId, ctx.lens);
  }
  const [conversation, expert] = await Promise.all([
    conversationsRepository.findByContext({ contextType: 'relationship', contextId: track.id }),
    loadRetiredExpert(track.expertProfileId),
  ]);
  return {
    ok: true,
    request,
    conversationId: conversation?.id,
    expert: expert ?? { userId: '', name: 'Former expert' },
  };
}
