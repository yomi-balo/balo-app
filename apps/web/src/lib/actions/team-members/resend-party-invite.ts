'use server';

import 'server-only';

import { z } from 'zod';
import { partyInvitesRepository, type PartyInviteWithInviter } from '@balo/db';
import { extractEmailDomain } from '@balo/shared/domains';
import { inviteRefusalMessage, personDisplayName, wholeDaysBetween } from '@balo/shared/parties';
import { emitInviteResent } from '@/lib/analytics/party-invites';
import { requireOnboardedUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { loadInviteEligibility } from '@/lib/party-invites/eligibility';
import {
  INVITE_CLOSED_ERROR,
  NOT_ELIGIBLE_ERROR,
  loadInviteForManage,
  publishInviteEmails,
} from './party-invite-shared';
import { partyNameOf, revalidateTeamSurface } from './party-scope';

export type ResendPartyInviteResult =
  | { success: true; email: string }
  | { success: false; error: string };

const inputSchema = z.object({ inviteId: z.uuid() });
const INVITER_FALLBACK = 'A teammate';

function fail(error: string): ResendPartyInviteResult {
  return { success: false, error };
}

/**
 * The refusal copy when the invite can no longer be sent, or null when it still can: the party
 * must still be eligible and still hold the address's domain.
 */
async function stillSendableError(invite: PartyInviteWithInviter): Promise<string | null> {
  const eligibility = await loadInviteEligibility(invite.partyType, invite.partyId);
  if (!eligibility.eligible) return NOT_ELIGIBLE_ERROR;
  const domain = extractEmailDomain(invite.email);
  if (domain !== null && eligibility.domains.includes(domain)) return null;
  return inviteRefusalMessage(
    { reason: 'outside_domain', addresses: [invite.email] },
    eligibility.domains
  );
}

interface ResendEffectsContext {
  invite: PartyInviteWithInviter;
  expiresAt: Date;
  auditEventId: string;
  previousSentAt: Date;
  actorUserId: string;
}

/**
 * After the resend committed: the email and in-app copy, the analytics event, the log line and
 * the cache bust. A failure is logged and swallowed — the invite was already sent again.
 */
async function runResendEffects(ctx: ResendEffectsContext): Promise<void> {
  const { invite } = ctx;
  try {
    const partyName = await partyNameOf(invite.partyType, invite.partyId);
    await publishInviteEmails(
      [
        {
          email: invite.email,
          expiresAt: ctx.expiresAt,
          auditEventId: ctx.auditEventId,
          inviteId: invite.id,
        },
      ],
      {
        partyType: invite.partyType,
        partyId: invite.partyId,
        partyName: partyName ?? 'your team',
        inviterName: personDisplayName(
          invite.inviterFirstName,
          invite.inviterLastName,
          INVITER_FALLBACK
        ),
      }
    );
    emitInviteResent({
      partyType: invite.partyType,
      daysWaiting: wholeDaysBetween(ctx.previousSentAt, new Date()),
      actorUserId: ctx.actorUserId,
    });
    log.info('Party invite resent', {
      inviteId: invite.id,
      partyType: invite.partyType,
      partyId: invite.partyId,
      actorUserId: ctx.actorUserId,
    });
  } catch (error) {
    log.warn('Party invite resend side effects failed', {
      inviteId: invite.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  revalidateTeamSurface(invite.partyType);
}

/**
 * Send a waiting invite again (BAL-689). Needs `manage_members` on the invite's own party, and a
 * party that still holds the address's domain. The invite's clock restarts and its inviter of
 * record is unchanged.
 */
export async function resendPartyInvite(input: {
  inviteId: string;
}): Promise<ResendPartyInviteResult> {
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

    const blocked = await stillSendableError(loaded.invite);
    if (blocked !== null) return fail(blocked);

    const outcome = await partyInvitesRepository.resend({ inviteId, actorUserId: actor.id });
    if (outcome.outcome === 'not_found') return fail(INVITE_CLOSED_ERROR);

    await runResendEffects({
      invite: loaded.invite,
      expiresAt: outcome.invite.expiresAt,
      auditEventId: outcome.auditEventId,
      previousSentAt: outcome.previousSentAt,
      actorUserId: actor.id,
    });
    return { success: true, email: loaded.invite.email };
  } catch (error) {
    log.error('Failed to resend party invite', {
      inviteId,
      actorUserId: actor.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return fail("We couldn't resend that invite. Nothing went out, so try again.");
  }
}
