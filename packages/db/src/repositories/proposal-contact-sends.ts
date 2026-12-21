import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { mapWithConcurrency } from '@balo/shared/async';
import { isLookupUuid } from '@balo/shared/lookup';
import { isRefreshableContactLink } from '@balo/shared/project-requests';
import { db } from '../client';
import {
  projectRequests,
  proposalShareLinks,
  requestExpertRelationships,
  type ProposalShareLink,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { relationshipIsLive } from './_shared/relationship-live';
import { auditEventsRepository } from './audit-events';
import {
  issueInviteInTx,
  lockPendingOwnerInviteInTx,
  partyInvitesRepository,
  retargetOwnerInviteInTx,
} from './party-invites';
import { selectLiveContactLink } from './proposal-share-links';

/**
 * proposal-contact-sends (BAL-694) — staff send (or resend) a submitted proposal to the pending
 * owner contact of a company nobody has joined. One transaction issues the staged owner invite
 * and mints the contact's share link, revoking the one it replaces. `@balo/db` NEVER emits
 * analytics or notifications: the web action publishes `proposal.sent_to_contact` after commit.
 * Capability checks (`send_proposal_to_client`), the proposal's state and the note's
 * sanitisation are the caller's.
 *
 * The contact's own refresh of a lapsed link (BAL-695) re-issues the same owner invite and
 * mints the replacement link the same way, still attributed to the staff sender.
 */

const SHARE_LINK_ENTITY_TYPE = 'proposal_share_link';

/** Audit `metadata.trigger` on every write a contact's own link refresh makes. */
const CONTACT_REFRESH_TRIGGER = 'contact_refresh';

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

/** A contact link to insert: a staff send's, or a refresh's copy of the link it replaces. */
interface ContactLinkInsert {
  relationshipId: string;
  /** Lowercased by the caller. */
  recipientEmail: string;
  recipientFirstName: string | null;
  tokenHash: string;
  noteHtml: string | null;
  pdfAttached: boolean;
  /** The staff sender: the link's `created_by_user_id` and the audit's actor. */
  createdByUserId: string;
  /** A refresh carries the replaced link's opens forward; a send starts at none. */
  carriedAccess?: { accessCount: number; lastAccessedAt: Date | null };
  /** Set only by the contact's refresh: the lapsed link the contact presented. */
  refreshedFromLinkId?: string;
}

/** Insert the contact's link and audit its creation (the `create` audit plus `contactLink`). */
async function insertContactLink(
  tx: DbExecutor,
  input: ContactLinkInsert
): Promise<ProposalShareLink> {
  const [link] = await tx
    .insert(proposalShareLinks)
    .values({
      relationshipId: input.relationshipId,
      recipientEmail: input.recipientEmail,
      tokenHash: input.tokenHash,
      note: null,
      noteHtml: input.noteHtml,
      pdfAttached: input.pdfAttached,
      isContactLink: true,
      recipientFirstName: input.recipientFirstName,
      createdByUserId: input.createdByUserId,
      ...input.carriedAccess,
      ...(input.refreshedFromLinkId === undefined
        ? {}
        : { refreshedFromLinkId: input.refreshedFromLinkId }),
    })
    .returning();
  if (link === undefined) {
    throw new Error('proposal_share_links insert returned no row');
  }

  await auditEventsRepository.record(
    {
      actorUserId: input.createdByUserId,
      action: 'proposal_share_link.created',
      entityType: SHARE_LINK_ENTITY_TYPE,
      entityId: link.id,
      metadata: {
        relationshipId: input.relationshipId,
        recipientEmail: input.recipientEmail,
        contactLink: true,
        ...(input.refreshedFromLinkId === undefined
          ? {}
          : { refreshedFrom: input.refreshedFromLinkId, trigger: CONTACT_REFRESH_TRIGGER }),
      },
    },
    tx
  );
  return link;
}

export interface RefreshContactLinkInput {
  /** `RefreshableContactLink.presentedLinkId`: the lapsed link the contact presented. */
  presentedLinkId: string;
  /** SHA-256 hex of the NEW link's raw token; the raw token is NEVER passed here or persisted. */
  tokenHash: string;
  /** Whether the fresh email carries the proposal PDF, as the caller decided. */
  pdfAttached: boolean;
}

export type RefreshContactLinkResult =
  | {
      outcome: 'refreshed';
      /** The new live contact link. */
      link: ProposalShareLink;
      projectRequestId: string;
      companyId: string;
    }
  /** The link is no longer refreshable, or its address no longer holds the owner invite or a membership. Nothing was written. */
  | { outcome: 'not_refreshable' };

/** The relationship's live request and company, or undefined when either is gone. */
async function findRelationshipRequest(
  tx: DbExecutor,
  relationshipId: string
): Promise<{ projectRequestId: string; companyId: string } | undefined> {
  const [row] = await tx
    .select({ projectRequestId: projectRequests.id, companyId: projectRequests.companyId })
    .from(requestExpertRelationships)
    .innerJoin(projectRequests, eq(projectRequests.id, requestExpertRelationships.projectRequestId))
    .where(
      and(
        eq(requestExpertRelationships.id, relationshipId),
        relationshipIsLive(),
        isNull(projectRequests.deletedAt)
      )
    );
  return row;
}

/**
 * How the bound address still belongs to the company: `invite` with the locked pending owner
 * invite naming it, `member` when it is already a live member, else undefined. Locks the invite
 * before any link row, the same order as the staff send, so the two never deadlock.
 */
async function lockAddressStanding(
  tx: DbExecutor,
  companyId: string,
  email: string
): Promise<{ kind: 'invite'; inviteId: string } | { kind: 'member' } | undefined> {
  const pending = await partyInvitesRepository.findPendingOwnerInvite(companyId, tx);
  if (pending?.email.toLowerCase() === email) {
    const locked = await lockPendingOwnerInviteInTx(tx, { inviteId: pending.inviteId, companyId });
    if (locked !== undefined) return { kind: 'invite', inviteId: locked.id };
  }
  const members = await partyInvitesRepository.findLiveMemberEmails(
    'company',
    companyId,
    [email],
    tx
  );
  return members.length > 0 ? { kind: 'member' } : undefined;
}

/** Revoke the live contact link a refresh replaces, auditing `contact_refreshed`. */
async function revokeForRefresh(
  tx: DbExecutor,
  live: ProposalShareLink,
  actorUserId: string,
  now: Date
): Promise<void> {
  await tx
    .update(proposalShareLinks)
    .set({ revokedAt: now, revokedByUserId: actorUserId, updatedAt: now })
    .where(eq(proposalShareLinks.id, live.id));
  await auditEventsRepository.record(
    {
      actorUserId,
      action: 'proposal_share_link.revoked',
      entityType: SHARE_LINK_ENTITY_TYPE,
      entityId: live.id,
      metadata: {
        relationshipId: live.relationshipId,
        reason: 'contact_refreshed',
        trigger: CONTACT_REFRESH_TRIGGER,
      },
    },
    tx
  );
}

/**
 * The presented link by id, not soft-deleted, in any revoked or expired state — locked FOR UPDATE
 * when `lock` is set.
 */
async function selectPresentedLink(
  tx: DbExecutor,
  presentedLinkId: string,
  lock: boolean
): Promise<ProposalShareLink | undefined> {
  const query = tx
    .select()
    .from(proposalShareLinks)
    .where(and(eq(proposalShareLinks.id, presentedLinkId), isNull(proposalShareLinks.deletedAt)));
  const [row] = lock ? await query.for('update') : await query;
  return row;
}

/**
 * The refresh's writes, once every check has passed: re-issue the owner invite when the address
 * holds it, revoke the live contact link and insert its replacement.
 */
async function writeRefresh(
  tx: DbExecutor,
  args: {
    input: RefreshContactLinkInput;
    presented: ProposalShareLink;
    live: ProposalShareLink;
    standing: { kind: 'invite'; inviteId: string } | { kind: 'member' };
  },
  now: Date
): Promise<ProposalShareLink> {
  const { input, presented, live, standing } = args;
  const actorUserId = presented.createdByUserId;
  if (standing.kind === 'invite') {
    const issued = await issueInviteInTx(tx, { inviteId: standing.inviteId, actorUserId }, now, {
      trigger: CONTACT_REFRESH_TRIGGER,
    });
    if (issued.outcome !== 'issued') {
      throw new Error(`Failed to re-issue the contact's owner invite: ${standing.inviteId}`);
    }
  }
  await revokeForRefresh(tx, live, actorUserId, now);
  return insertContactLink(tx, {
    relationshipId: live.relationshipId,
    recipientEmail: live.recipientEmail,
    recipientFirstName: live.recipientFirstName,
    tokenHash: input.tokenHash,
    noteHtml: live.noteHtml,
    pdfAttached: input.pdfAttached,
    createdByUserId: actorUserId,
    carriedAccess: { accessCount: live.accessCount, lastAccessedAt: live.lastAccessedAt },
    refreshedFromLinkId: presented.id,
  });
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
        const link = await insertContactLink(tx, {
          relationshipId: input.relationshipId,
          recipientEmail: email,
          recipientFirstName: input.contact.firstName,
          tokenHash: input.tokenHash,
          noteHtml: input.noteHtml,
          pdfAttached: input.pdfAttached,
          createdByUserId: input.actorUserId,
        });
        return { outcome: 'sent', link, inviteId, isResend };
      });
    } catch (error) {
      if (error instanceof AddressTakenError) return { outcome: 'address_taken' };
      throw error;
    }
  },

  /**
   * The contact's own refresh of a lapsed contact link (BAL-695), in ONE transaction. Every
   * refusal is `not_refreshable` and writes nothing:
   *
   * 1. Read the presented link and its relationship's live request and company.
   * 2. Lock the bound address's standing: the company's pending owner invite when it names the
   *    address ({@link lockPendingOwnerInviteInTx}), else a live membership. Neither ⇒ refused.
   *    The invite is locked before any link row, the order the staff send takes.
   * 3. Lock the presented link and the relationship's live contact link FOR UPDATE and re-check
   *    the shared `isRefreshableContactLink` rule at `now`.
   * 4. Re-issue the owner invite when the address holds it ({@link issueInviteInTx}, actor = the
   *    staff sender), since the link and the invite share one 30-day clock.
   * 5. Revoke the live contact link (`revoked_by` = the staff sender), auditing
   *    `proposal_share_link.revoked` with `reason: 'contact_refreshed'`. A relationship has one
   *    live contact link, so an expired link the contact presented IS that link: it is revoked
   *    here and refreshes once. "Send it again" from it works only for
   *    `CONTACT_RESEND_WINDOW_MS` after that revoke.
   *    Every audit of the refresh carries `trigger: 'contact_refresh'`.
   * 6. Insert the new contact link: the revoked link's address, first name, note, access count
   *    and last access are carried over, `pdf_attached` comes from the input, the staff sender
   *    stays `created_by_user_id`, and `refreshed_from_link_id` = the presented link. Audited
   *    `.created` with `refreshedFrom`.
   *
   * Carrying the access count over keeps the owner's "opened" alert and the unopened reminder
   * from firing a second time.
   */
  refreshContactLink: async (
    input: RefreshContactLinkInput,
    now: Date = new Date()
  ): Promise<RefreshContactLinkResult> => {
    const refused: RefreshContactLinkResult = { outcome: 'not_refreshable' };
    if (!isLookupUuid(input.presentedLinkId)) return refused;
    return db.transaction(async (tx): Promise<RefreshContactLinkResult> => {
      const peek = await selectPresentedLink(tx, input.presentedLinkId, false);
      const request =
        peek === undefined ? undefined : await findRelationshipRequest(tx, peek.relationshipId);
      if (peek === undefined || request === undefined) return refused;

      const email = peek.recipientEmail.toLowerCase();
      const standing = await lockAddressStanding(tx, request.companyId, email);
      if (standing === undefined) return refused;

      const presented = await selectPresentedLink(tx, input.presentedLinkId, true);
      const live = await selectLiveContactLink(tx, peek.relationshipId, true);
      if (
        presented === undefined ||
        live === undefined ||
        !isRefreshableContactLink(presented, live, now)
      ) {
        return refused;
      }

      const link = await writeRefresh(tx, { input, presented, live, standing }, now);
      return { outcome: 'refreshed', link, ...request };
    });
  },
};
