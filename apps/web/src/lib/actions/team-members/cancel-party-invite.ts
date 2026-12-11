'use server';

import 'server-only';

import { z } from 'zod';
import { partyInvitesRepository } from '@balo/db';
import { wholeDaysBetween } from '@balo/shared/parties';
import { emitInviteCancelled } from '@/lib/analytics/party-invites';
import { requireOnboardedUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { INVITE_CLOSED_ERROR, loadInviteForManage } from './party-invite-shared';
import { revalidateTeamSurface } from './party-scope';

export type CancelPartyInviteResult = { success: true } | { success: false; error: string };

const inputSchema = z.object({ inviteId: z.uuid() });

function fail(error: string): CancelPartyInviteResult {
  return { success: false, error };
}

/**
 * Cancel a waiting invite (BAL-689). Needs `manage_members` on the invite's own party. Nothing is
 * sent: the person simply cannot use the link any more.
 */
export async function cancelPartyInvite(input: {
  inviteId: string;
}): Promise<CancelPartyInviteResult> {
  let actor;
  try {
    actor = await requireOnboardedUser();
  } catch {
    return fail('You must be signed in to do this.');
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return fail('Invalid request.');
  const { inviteId } = parsed.data;

  try {
    const loaded = await loadInviteForManage(inviteId, actor);
    if (!loaded.ok) return fail(loaded.error);

    const outcome = await partyInvitesRepository.cancel({ inviteId, actorUserId: actor.id });
    if (outcome.outcome === 'not_found') return fail(INVITE_CLOSED_ERROR);

    const { invite } = loaded;
    emitInviteCancelled({
      partyType: invite.partyType,
      daysWaiting: wholeDaysBetween(invite.lastSentAt, new Date()),
      actorUserId: actor.id,
    });
    log.info('Party invite cancelled', {
      inviteId,
      partyType: invite.partyType,
      partyId: invite.partyId,
      actorUserId: actor.id,
    });
    revalidateTeamSurface(invite.partyType);
    return { success: true };
  } catch (error) {
    log.error('Failed to cancel party invite', {
      inviteId,
      actorUserId: actor.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return fail("We couldn't cancel that invite. Try again.");
  }
}
