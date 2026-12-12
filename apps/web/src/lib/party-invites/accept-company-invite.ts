import 'server-only';

import {
  partyInvitesRepository,
  type AcceptPartyInviteRefusal,
  type PartyInviteWithInviter,
} from '@balo/db';
import { personDisplayName, wholeDaysBetween } from '@balo/shared/parties';
import { emitInviteAccepted } from '@/lib/analytics/party-invites';
import { trackServerAndFlush, PROPOSAL_SHARING_SERVER_EVENTS } from '@/lib/analytics/server';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { evaluateInvite, type InviteState } from './evaluate-invite';

export type AcceptCompanyInvitePath = 'accept_screen' | 'onboarding' | 'account_creation';

export type AcceptCompanyInviteResult =
  | { ok: true; joined: boolean; companyId: string; companyName: string }
  | { ok: false; error: string };

type RefusedState = Exclude<InviteState, 'ready' | 'already'>;

const REFUSAL_COPY: Record<RefusedState, string> = {
  closed: 'This invite is no longer open. Ask an admin on your team to send a new one.',
  other: 'This invite is for a different account. Sign in with the address it was sent to.',
  unverified:
    "Confirm your email address first. Write to support@getbalo.com from that address and we'll confirm it.",
  expired: 'This invite has expired. Ask an admin on your team to send a new one.',
};

const REPOSITORY_REFUSAL_STATE: Record<AcceptPartyInviteRefusal, RefusedState | 'already'> = {
  not_found: 'closed',
  email_mismatch: 'other',
  already_member: 'already',
  expired: 'expired',
};

const INVITER_FALLBACK = 'A teammate';

function refusal(state: RefusedState): AcceptCompanyInviteResult {
  return { ok: false, error: REFUSAL_COPY[state] };
}

function failureCopy(companyName: string): string {
  return `We couldn't add you to ${companyName}. Check your connection and try again.`;
}

export interface AcceptEffectsContext {
  invite: PartyInviteWithInviter;
  companyName: string;
  joinMode: 'auto' | 'request' | 'off';
  userId: string;
  auditEventId: string;
  hadPendingRequest: boolean;
  path: AcceptCompanyInvitePath;
  now: Date;
}

/**
 * Everything that runs AFTER the accept transaction committed: tell the team's admins, count the
 * join, log it. A failure is logged and swallowed (the `change-member-role.ts` shape) — the
 * person already joined, so the accept must still report success.
 */
export async function runInviteAcceptedEffects(ctx: AcceptEffectsContext): Promise<void> {
  try {
    await publishNotificationEvent('party.invite_accepted', {
      correlationId: ctx.auditEventId,
      partyType: 'company',
      partyId: ctx.invite.partyId,
      partyName: ctx.companyName,
      userId: ctx.userId,
      inviterName: personDisplayName(
        ctx.invite.inviterFirstName,
        ctx.invite.inviterLastName,
        INVITER_FALLBACK
      ),
    });
    emitInviteAccepted({
      partyType: 'company',
      joinMode: ctx.joinMode,
      daysWaiting: wholeDaysBetween(ctx.invite.lastSentAt, ctx.now),
      hadAccount: ctx.path === 'accept_screen',
      hadPendingRequest: ctx.hadPendingRequest,
      joinerUserId: ctx.userId,
    });
    if (partyInvitesRepository.joinRoleOf(ctx.invite) === 'owner') {
      trackServerAndFlush(PROPOSAL_SHARING_SERVER_EVENTS.COMPANY_CLAIMED, {
        days_since_setup: wholeDaysBetween(ctx.invite.createdAt, ctx.now),
        distinct_id: ctx.userId,
      });
      log.info('Company claimed', { companyId: ctx.invite.partyId, userId: ctx.userId });
    }
    log.info('Party invite accepted', {
      inviteId: ctx.invite.id,
      partyId: ctx.invite.partyId,
      userId: ctx.userId,
      hadPendingRequest: ctx.hadPendingRequest,
      path: ctx.path,
    });
  } catch (error) {
    log.warn('Party invite accept side effects failed', {
      inviteId: ctx.invite.id,
      partyId: ctx.invite.partyId,
      userId: ctx.userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function alreadyOn(invite: PartyInviteWithInviter, companyName: string): AcceptCompanyInviteResult {
  return { ok: true, joined: false, companyId: invite.partyId, companyName };
}

/**
 * The shared accept core, called by the accept-screen action and the onboarding action. It
 * re-evaluates the invite first, so the repository write runs only for a `ready` invite, and the
 * repository re-checks everything under a row lock. A person who is already on the team gets an
 * ok with `joined: false` and nothing is written, so a double click is safe.
 */
export async function acceptCompanyInvite(
  actor: { id: string },
  inviteId: string,
  path: AcceptCompanyInvitePath
): Promise<AcceptCompanyInviteResult> {
  const now = new Date();
  let companyName = 'that team';
  try {
    const evaluation = await evaluateInvite(actor.id, inviteId, now);
    const { invite } = evaluation;
    companyName = evaluation.companyName ?? companyName;
    if (evaluation.state === 'other') {
      log.warn('Party invite refused: signed-in account does not match', {
        inviteId,
        userId: actor.id,
      });
    }
    if (invite === undefined) return refusal('closed');
    if (evaluation.state === 'already') return alreadyOn(invite, companyName);
    if (evaluation.state !== 'ready') return refusal(evaluation.state);

    const outcome = await partyInvitesRepository.acceptForCompany(
      { inviteId, userId: actor.id, email: evaluation.user.email },
      now
    );
    if (outcome.outcome !== 'joined') {
      const state = REPOSITORY_REFUSAL_STATE[outcome.outcome];
      return state === 'already' ? alreadyOn(invite, companyName) : refusal(state);
    }

    await runInviteAcceptedEffects({
      invite,
      companyName,
      joinMode: evaluation.joinMode ?? 'off',
      userId: actor.id,
      auditEventId: outcome.auditEventId,
      hadPendingRequest: outcome.resolvedJoinRequestId !== null,
      path,
      now,
    });
    return { ok: true, joined: true, companyId: invite.partyId, companyName };
  } catch (error) {
    log.error('Failed to accept party invite', {
      inviteId,
      userId: actor.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: failureCopy(companyName) };
  }
}
