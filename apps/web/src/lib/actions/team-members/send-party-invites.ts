'use server';

import 'server-only';

import { z } from 'zod';
import { PARTY_INVITE_SURFACES, type PartyInviteSurface } from '@balo/analytics/events';
import {
  partyInvitesRepository,
  partyMembershipsRepository,
  type CreatedPartyInvite,
  type PartyType,
} from '@balo/db';
import {
  PARTY_INVITE_MAX_PER_SEND,
  checkInviteAddresses,
  inviteRefusalMessage,
  parseInviteAddresses,
  personDisplayName,
  type InviteRefusalReason,
} from '@balo/shared/parties';
import { emitInvitesSent } from '@/lib/analytics/party-invites';
import { requireOnboardedUser } from '@/lib/auth/session';
import { CAPABILITIES, hasCapability } from '@/lib/authz';
import { log } from '@/lib/logging';
import { loadInviteEligibility } from '@/lib/party-invites/eligibility';
import {
  NOT_ELIGIBLE_ERROR,
  NO_PERMISSION_ERROR,
  publishInviteEmails,
} from './party-invite-shared';
import { partyNameOf, revalidateTeamSurface, scopeOf } from './party-scope';

export type SendPartyInvitesResult =
  | { success: true; sent: string[] }
  | { success: false; error: string; reason?: InviteRefusalReason };

const inputSchema = z.object({
  partyType: z.enum(['company', 'agency']),
  partyId: z.uuid(),
  emails: z.array(z.string().max(254)).min(1).max(PARTY_INVITE_MAX_PER_SEND),
  // Defaults to 'team': a tab that predates the surface prop is always the Team page.
  surface: z.enum(PARTY_INVITE_SURFACES).default('team'),
});

const INVITER_FALLBACK = 'A teammate';

type Actor = Awaited<ReturnType<typeof requireOnboardedUser>>;

type SendGate =
  | { ok: true; emails: string[]; joinMode: 'auto' | 'request' | 'off' }
  | { ok: false; result: SendPartyInvitesResult };

function fail(error: string, reason?: InviteRefusalReason): SendPartyInvitesResult {
  return reason === undefined ? { success: false, error } : { success: false, error, reason };
}

/**
 * Everything that must hold before an invite is written: the capability (checked BEFORE any
 * party read, so a non-manager gets one fixed refusal whatever the party's state), the party's
 * eligibility, and every address against the team's domains, members and waiting invites. Any
 * refusal stops the whole send.
 */
async function gateSend(
  actor: Actor,
  input: { partyType: PartyType; partyId: string; emails: string[] }
): Promise<SendGate> {
  const { partyType, partyId } = input;
  if (!(await hasCapability(actor, CAPABILITIES.MANAGE_MEMBERS, scopeOf(partyType, partyId)))) {
    return { ok: false, result: fail(NO_PERMISSION_ERROR) };
  }

  const eligibility = await loadInviteEligibility(partyType, partyId);
  if (!eligibility.eligible) return { ok: false, result: fail(NOT_ELIGIBLE_ERROR) };

  const emails = parseInviteAddresses(input.emails.join(','));
  const [memberRows, waitingRows] = await Promise.all([
    partyInvitesRepository.findLiveMemberEmails(partyType, partyId, emails),
    partyInvitesRepository.listWaitingForParty(partyType, partyId),
  ]);
  const refusal = checkInviteAddresses({
    emails,
    domains: eligibility.domains,
    members: memberRows.map((row) => ({
      email: row.email,
      name: personDisplayName(row.firstName, row.lastName, row.email),
    })),
    waitingEmails: waitingRows.map((row) => row.email),
  });
  if (refusal !== null) {
    return {
      ok: false,
      result: fail(inviteRefusalMessage(refusal, eligibility.domains), refusal.reason),
    };
  }
  return { ok: true, emails, joinMode: eligibility.joinMode };
}

interface SendEffectsContext {
  actor: Actor;
  partyType: PartyType;
  partyId: string;
  joinMode: 'auto' | 'request' | 'off';
  surface: PartyInviteSurface;
  rows: CreatedPartyInvite[];
}

/**
 * Everything that runs AFTER the send transaction committed: the notifications, the analytics
 * event, the log line and the cache bust. A failure here is logged and swallowed — the invites
 * are already written, so the action must still report success.
 */
async function runSendEffects(ctx: SendEffectsContext): Promise<void> {
  const { actor, partyType, partyId, rows } = ctx;
  try {
    const [partyName, memberIds] = await Promise.all([
      partyNameOf(partyType, partyId),
      partyMembershipsRepository.listMemberUserIds(partyType, partyId),
    ]);
    await publishInviteEmails(
      rows.map((row) => ({
        email: row.email,
        expiresAt: row.expiresAt,
        auditEventId: row.auditEventId,
        inviteId: row.id,
      })),
      {
        partyType,
        partyId,
        partyName: partyName ?? 'your team',
        inviterName: personDisplayName(actor.firstName, actor.lastName, INVITER_FALLBACK),
      }
    );
    emitInvitesSent({
      partyType,
      inviteCount: rows.length,
      joinMode: partyType === 'company' ? ctx.joinMode : null,
      memberCount: memberIds.length,
      surface: ctx.surface,
      actorUserId: actor.id,
    });
    log.info('Party invites sent', {
      partyType,
      partyId,
      count: rows.length,
      actorUserId: actor.id,
    });
  } catch (error) {
    log.warn('Party invite side effects failed', {
      partyType,
      partyId,
      count: rows.length,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  revalidateTeamSurface(partyType);
}

/**
 * Send own-domain invites to a company or agency (BAL-689, ADR-1039). Needs `manage_members` on
 * the party and a team that holds at least one live domain. All or nothing: one refused address
 * sends nothing, and the refusal names it. A send commits the rows and their audits in one
 * transaction; the emails go out only after it commits.
 */
export async function sendPartyInvites(input: {
  partyType: PartyType;
  partyId: string;
  emails: string[];
  surface?: PartyInviteSurface;
}): Promise<SendPartyInvitesResult> {
  let actor: Actor;
  try {
    actor = await requireOnboardedUser();
  } catch {
    return fail('You must be signed in to do this.');
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return fail('Invalid request.');
  const { partyType, partyId, surface } = parsed.data;

  try {
    const gate = await gateSend(actor, parsed.data);
    if (!gate.ok) return gate.result;

    const created = await partyInvitesRepository.createMany({
      partyType,
      partyId,
      emails: gate.emails,
      invitedByUserId: actor.id,
    });
    if (created.outcome === 'already_invited') {
      // The `already_invited` copy names only the address, so it needs no domain list.
      return fail(
        inviteRefusalMessage({ reason: 'already_invited', addresses: [created.email] }, []),
        'already_invited'
      );
    }

    await runSendEffects({
      actor,
      partyType,
      partyId,
      joinMode: gate.joinMode,
      surface,
      rows: created.invites,
    });
    return { success: true, sent: gate.emails };
  } catch (error) {
    log.error('Failed to send party invites', {
      partyType,
      partyId,
      count: parsed.data.emails.length,
      actorUserId: actor.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    const what = parsed.data.emails.length === 1 ? 'that invite' : 'those invites';
    return fail(`We couldn't send ${what}. Nothing went out, so try again.`);
  }
}
