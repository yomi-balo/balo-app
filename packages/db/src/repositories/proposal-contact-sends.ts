import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { mapWithConcurrency } from '@balo/shared/async';
import { isLookupUuid } from '@balo/shared/lookup';
import { db } from '../client';
import {
  projectRequests,
  proposalShareLinks,
  requestExpertRelationships,
  type ProposalShareLink,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { auditEventsRepository } from './audit-events';
import {
  issueInviteInTx,
  lockPendingOwnerInviteInTx,
  retargetOwnerInviteInTx,
} from './party-invites';

/**
 * proposal-contact-sends (BAL-694) — staff send (or resend) a submitted proposal to the pending
 * owner contact of a company nobody has joined. One transaction issues the staged owner invite
 * and mints the contact's share link, revoking the one it replaces. `@balo/db` NEVER emits
 * analytics or notifications: the web action publishes `proposal.sent_to_contact` after commit.
 * Capability checks (`send_proposal_to_client`), the proposal's state and the note's
 * sanitisation are the caller's.
 */

const SHARE_LINK_ENTITY_TYPE = 'proposal_share_link';

export interface SendProposalToContactInput {
  relationshipId: string;
  companyId: string;
  /** The company's pending owner invite as the caller read it (`findPendingOwnerInvite`). */
  pendingInviteId: string;
  /** The contact as confirmed by staff. The email is trimmed and lowercased here as a belt. */
  contact: { email: string; firstName: string; lastName: string };
  /** SHA-256 hex of the raw token; the raw token is NEVER passed here or persisted. */
  tokenHash: string;
  /** The note as sanitised HTML (the caller sanitises), or null for no note. */
  noteHtml: string | null;
  pdfAttached: boolean;
  /** The staff sender: the invite's actor and the link's `created_by_user_id`. */
  actorUserId: string;
}

export type SendProposalToContactResult =
  | {
      outcome: 'sent';
      link: ProposalShareLink;
      /** The owner invite that was issued — a new one when the contact's email changed. */
      inviteId: string;
      /** `true` ⇒ a live contact link was revoked, so this send replaced an earlier one. */
      isResend: boolean;
    }
  /** The pending owner invite was cancelled, accepted or replaced since the caller read it. */
  | { outcome: 'invite_gone' }
  /** The new address already holds a live invite to the company that does not grant owner. */
  | { outcome: 'address_taken' };

/**
 * Raised inside the send's transaction when the new address is taken by a non-owner invite, so
 * the cancel of the old invite rolls back with everything else. Never escapes the repository.
 */
class AddressTakenError extends Error {
  constructor() {
    super('contact address holds a live non-owner invite');
    this.name = 'AddressTakenError';
  }
}

/**
 * Revoke every live link on the relationship that is a contact link or is addressed to the
 * contact's address, auditing each `proposal_share_link.revoked`: `superseded_by_reshare` for
 * the same address, `contact_changed` for a contact link to a different one. This vacates both
 * partial-unique slots the new link takes. Returns whether a contact link was revoked.
 */
async function revokeSupersededLinks(
  tx: DbExecutor,
  input: SendProposalToContactInput,
  email: string
): Promise<boolean> {
  const revoked = await tx
    .update(proposalShareLinks)
    .set({
      revokedAt: sql`now()`,
      revokedByUserId: input.actorUserId,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(proposalShareLinks.relationshipId, input.relationshipId),
        isNull(proposalShareLinks.deletedAt),
        isNull(proposalShareLinks.revokedAt),
        or(
          eq(proposalShareLinks.isContactLink, true),
          sql`lower(${proposalShareLinks.recipientEmail}) = ${email}`
        )
      )
    )
    .returning({
      id: proposalShareLinks.id,
      recipientEmail: proposalShareLinks.recipientEmail,
      isContactLink: proposalShareLinks.isContactLink,
    });

  await mapWithConcurrency(revoked, 1, (row) =>
    auditEventsRepository.record(
      {
        actorUserId: input.actorUserId,
        action: 'proposal_share_link.revoked',
        entityType: SHARE_LINK_ENTITY_TYPE,
        entityId: row.id,
        metadata: {
          relationshipId: input.relationshipId,
          reason:
            row.recipientEmail.toLowerCase() === email
              ? 'superseded_by_reshare'
              : 'contact_changed',
        },
      },
      tx
    )
  );
  return revoked.some((row) => row.isContactLink);
}

/**
 * A changed contact address orphans every live link minted for the OLD one — on this
 * relationship and on every other relationship of the company (a typo'd address may have been
 * sent several proposals). Revoke them all, auditing `contact_changed`, so the old address's
 * holder can no longer open the proposals.
 */
async function revokeLinksToOldAddress(
  tx: DbExecutor,
  input: SendProposalToContactInput,
  oldEmail: string
): Promise<void> {
  const companyRelationshipIds = tx
    .select({ id: requestExpertRelationships.id })
    .from(requestExpertRelationships)
    .innerJoin(projectRequests, eq(projectRequests.id, requestExpertRelationships.projectRequestId))
    .where(eq(projectRequests.companyId, input.companyId));

  const revoked = await tx
    .update(proposalShareLinks)
    .set({
      revokedAt: sql`now()`,
      revokedByUserId: input.actorUserId,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        inArray(proposalShareLinks.relationshipId, companyRelationshipIds),
        isNull(proposalShareLinks.deletedAt),
        isNull(proposalShareLinks.revokedAt),
        sql`lower(${proposalShareLinks.recipientEmail}) = ${oldEmail}`
      )
    )
    .returning({
      id: proposalShareLinks.id,
      relationshipId: proposalShareLinks.relationshipId,
    });

  await mapWithConcurrency(revoked, 1, (row) =>
    auditEventsRepository.record(
      {
        actorUserId: input.actorUserId,
        action: 'proposal_share_link.revoked',
        entityType: SHARE_LINK_ENTITY_TYPE,
        entityId: row.id,
        metadata: { relationshipId: row.relationshipId, reason: 'contact_changed' },
      },
      tx
    )
  );
}

/** Insert the contact's link and audit its creation (the `create` audit plus `contactLink`). */
async function insertContactLink(
  tx: DbExecutor,
  input: SendProposalToContactInput,
  email: string
): Promise<ProposalShareLink> {
  const [link] = await tx
    .insert(proposalShareLinks)
    .values({
      relationshipId: input.relationshipId,
      recipientEmail: email,
      tokenHash: input.tokenHash,
      note: null,
      noteHtml: input.noteHtml,
      pdfAttached: input.pdfAttached,
      isContactLink: true,
      recipientFirstName: input.contact.firstName,
      createdByUserId: input.actorUserId,
    })
    .returning();
  if (link === undefined) {
    throw new Error('proposal_share_links insert returned no row');
  }

  await auditEventsRepository.record(
    {
      actorUserId: input.actorUserId,
      action: 'proposal_share_link.created',
      entityType: SHARE_LINK_ENTITY_TYPE,
      entityId: link.id,
      metadata: {
        relationshipId: input.relationshipId,
        recipientEmail: email,
        contactLink: true,
      },
    },
    tx
  );
  return link;
}

export const proposalContactSendsRepository = {
  /**
   * Send the proposal to the company's pending owner contact, in ONE transaction:
   *
   * 1. Lock the pending owner invite ({@link lockPendingOwnerInviteInTx}: `pendingInviteId`,
   *    live, unaccepted, granting owner, a company invite for `companyId`); none ⇒
   *    `invite_gone`, nothing written.
   * 2. Point it at the contact ({@link retargetOwnerInviteInTx}): a changed email cancels it and
   *    stages a new owner invite (`address_taken`, all rolled back, when the address holds a
   *    live non-owner invite); a changed name updates it.
   * 3. Issue the invite ({@link issueInviteInTx}: `send_count + 1`, revived if expired,
   *    audited `party_invite.sent` on first send, else `.resent`).
   * 4. Revoke the relationship's live contact link and any live link to the same address; when
   *    the email changed, also every live link to the old address across the company's
   *    relationships.
   * 5. Insert the new contact link (`note` NULL; the note lives in `note_html`) and audit it.
   *
   * Concurrent sends serialise on the invite lock; one that waited on a send which changed the
   * email finds the invite cancelled and is `invite_gone`.
   */
  sendToContact: async (
    input: SendProposalToContactInput,
    now: Date = new Date()
  ): Promise<SendProposalToContactResult> => {
    if (!isLookupUuid(input.pendingInviteId)) return { outcome: 'invite_gone' };
    const email = input.contact.email.trim().toLowerCase();
    try {
      return await db.transaction(async (tx): Promise<SendProposalToContactResult> => {
        const invite = await lockPendingOwnerInviteInTx(tx, {
          inviteId: input.pendingInviteId,
          companyId: input.companyId,
        });
        if (invite === undefined) return { outcome: 'invite_gone' };

        const target = await retargetOwnerInviteInTx(
          tx,
          invite,
          { contact: { ...input.contact, email }, actorUserId: input.actorUserId },
          now
        );
        if (target.outcome === 'address_taken') throw new AddressTakenError();

        const { inviteId } = target;
        const issued = await issueInviteInTx(tx, { inviteId, actorUserId: input.actorUserId }, now);
        if (issued.outcome !== 'issued') {
          throw new Error(`Failed to issue the contact's owner invite: ${inviteId}`);
        }

        const isResend = await revokeSupersededLinks(tx, input, email);
        if (invite.email.toLowerCase() !== email) {
          await revokeLinksToOldAddress(tx, input, invite.email.toLowerCase());
        }
        const link = await insertContactLink(tx, input, email);
        return { outcome: 'sent', link, inviteId, isResend };
      });
    } catch (error) {
      if (error instanceof AddressTakenError) return { outcome: 'address_taken' };
      throw error;
    }
  },
};
