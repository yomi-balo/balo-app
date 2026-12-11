import 'server-only';

import { partyInvitesRepository, type PartyInviteWithInviter, type PartyType } from '@balo/db';
import { CAPABILITIES, hasCapability } from '@/lib/authz';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { scopeOf } from './party-scope';

/**
 * Non-action helpers shared by the BAL-689 invite Server Actions (send, resend, cancel). This
 * file has NO `'use server'` directive — the thin action files import it, so the capability gate
 * and the invite notification fan-out are written once.
 */

export const NO_PERMISSION_ERROR = 'You do not have permission to do this.';
export const INVITE_CLOSED_ERROR = 'This invite is no longer open.';
export const NOT_ELIGIBLE_ERROR =
  'Invites need an email domain your team holds. Contact Balo support to add one.';

export type LoadInviteResult =
  | { ok: true; invite: PartyInviteWithInviter }
  | { ok: false; error: string };

/**
 * Load an invite and gate the actor on `MANAGE_MEMBERS` for the invite's OWN party — its
 * `partyType` and `partyId`, never the caller's session company. An unknown id and an invite
 * the actor may not manage get the same refusal, so the response never says whether an id exists.
 */
export async function loadInviteForManage(
  inviteId: string,
  actor: { id: string }
): Promise<LoadInviteResult> {
  const invite = await partyInvitesRepository.findById(inviteId);
  if (invite === undefined) return { ok: false, error: INVITE_CLOSED_ERROR };
  const allowed = await hasCapability(
    actor,
    CAPABILITIES.MANAGE_MEMBERS,
    scopeOf(invite.partyType, invite.partyId)
  );
  if (!allowed) return { ok: false, error: INVITE_CLOSED_ERROR };
  return { ok: true, invite };
}

export interface InviteEmailRow {
  email: string;
  expiresAt: Date;
  /** The `party_invite.sent` / `.resent` audit row — this send's correlation id. */
  auditEventId: string;
  inviteId: string;
}

export interface InviteEmailContext {
  partyType: PartyType;
  partyId: string;
  partyName: string;
  inviterName: string;
}

/**
 * Publish `party.member_invited` for each row: one `findAccountsByEmails` read, then a
 * fire-and-forget publish per address. `userId` is set only when the address already has an
 * account, which is what adds the in-app copy to the email.
 */
export async function publishInviteEmails(
  rows: readonly InviteEmailRow[],
  ctx: InviteEmailContext
): Promise<void> {
  const accounts = await partyInvitesRepository.findAccountsByEmails(rows.map((row) => row.email));
  const userIdByEmail = new Map(accounts.map((account) => [account.email, account.userId]));

  for (const row of rows) {
    const userId = userIdByEmail.get(row.email.toLowerCase());
    publishNotificationEvent('party.member_invited', {
      correlationId: row.auditEventId,
      inviteId: row.inviteId,
      partyType: ctx.partyType,
      partyId: ctx.partyId,
      partyName: ctx.partyName,
      recipientEmail: row.email,
      inviterName: ctx.inviterName,
      expiresAt: row.expiresAt.toISOString(),
      ...(userId === undefined ? {} : { userId }),
    }).catch(() => {
      // publishNotificationEvent logs internally.
    });
  }
}
