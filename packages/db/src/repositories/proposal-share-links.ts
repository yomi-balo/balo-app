import { and, asc, desc, eq, gt, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import {
  isRefreshableContactLink,
  type ContactLinkUnopenedRow,
} from '@balo/shared/project-requests';
import { isLookupUuid } from '@balo/shared/lookup';
import { db } from '../client';
import {
  projectRequests,
  proposals,
  proposalShareLinks,
  requestExpertRelationships,
  type ProposalShareLink,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { relationshipIsLive } from './_shared/relationship-live';
import { auditEventsRepository } from './audit-events';
import { pendingOwnerInviteExists } from './party-invites';

const ENTITY_TYPE = 'proposal_share_link';

/** A link that is live: not soft-deleted and not revoked (expiry is a separate question). */
function liveLink(): SQL | undefined {
  return and(isNull(proposalShareLinks.deletedAt), isNull(proposalShareLinks.revokedAt));
}

/**
 * The relationship's live contact link (not revoked, not soft-deleted, any expiry) on `exec`,
 * locked FOR UPDATE when `lock` is set. At most one exists (`proposal_share_link_contact_live_idx`,
 * which serves this read).
 */
export async function selectLiveContactLink(
  exec: DbExecutor,
  relationshipId: string,
  lock: boolean
): Promise<ProposalShareLink | undefined> {
  const query = exec
    .select()
    .from(proposalShareLinks)
    .where(
      and(
        eq(proposalShareLinks.relationshipId, relationshipId),
        eq(proposalShareLinks.isContactLink, true),
        liveLink()
      )
    )
    .limit(1);
  const [row] = lock ? await query.for('update') : await query;
  return row;
}

/**
 * A lapsed contact link the contact may refresh to their bound address (BAL-695), with the facts
 * the refresh needs. `presentedLinkId` is the link the visitor presented, which a refresh records
 * as `refreshed_from_link_id` on the new link.
 */
export interface RefreshableContactLink {
  presentedLinkId: string;
  relationshipId: string;
  /** The bound address, lowercased at mint. The only address a fresh link may go to. */
  recipientEmail: string;
  recipientFirstName: string | null;
  /** The staff sender: the refreshed link's `created_by_user_id`. */
  createdByUserId: string;
  pdfAttached: boolean | null;
}

export interface CreateShareLinkInput {
  relationshipId: string;
  /** Stored as-is — the CALLER lowercases (mirrors expert_referral_invites). */
  recipientEmail: string;
  /** SHA-256 hex of the raw token; the raw token is NEVER passed here or persisted. */
  tokenHash: string;
  note: string | null;
  createdByUserId: string;
  /** Optional explicit expiry; DB default (now() + 30 days) applies when omitted. */
  expiresAt?: Date;
}

export interface CreateShareLinkResult {
  link: ProposalShareLink;
  /** The prior LIVE link that was revoked to vacate the unique slot, if any. */
  revokedPriorId: string | null;
}

export interface RevokeShareLinkInput {
  id: string;
  actorUserId: string;
}

export interface ListActiveShareLinksOptions {
  /**
   * Whether staff-sent contact links (`is_contact_link`) are listed. The colleague-sharing
   * surfaces pass `false`: staff manage the contact link from their own card. Required, so
   * no caller drops or includes contact links by accident.
   */
  includeContactLinks: boolean;
}

/**
 * One live, unopened, unexpired contact link with the facts the unopened-contact reminder
 * (BAL-694) needs. The {@link ContactLinkUnopenedRow} fields feed the shared
 * `contactLinkUnopenedWait` rule, which decides whether the wait is still on.
 */
export interface ContactUnopenedCandidateRow extends ContactLinkUnopenedRow {
  linkId: string;
  relationshipId: string;
  projectRequestId: string;
  companyId: string;
  /** The request's title — the proposal's display title. */
  proposalTitle: string;
  /** `recipient_first_name`; null only on a row written outside the send path. */
  contactFirstName: string | null;
  /** Null only on a row written outside the send path. */
  pdfAttached: boolean | null;
}

/** One link revoked by {@link revokeLiveForRelationshipTx}. */
export interface RevokedRelationshipLink {
  linkId: string;
  /** Stored lowercased by the sender. */
  recipientEmail: string;
  /** Set on contact links only. */
  recipientFirstName: string | null;
  /** True ⇔ staff sent it to the company's pending owner contact (BAL-694). */
  isContactLink: boolean;
  /** Who minted it: the staff sender on a contact link, the client-side sharer otherwise. */
  createdByUserId: string;
}

/**
 * Revoke every live link of ONE relationship inside the caller's transaction, contact links
 * included (BAL-694), and return the revoked links. Used when a relationship is retired
 * (BAL-702): a link points at the retired relationship's proposal, so it must stop working. A
 * revoked contact link has no live successor, so `findRefreshableContactLink` never refreshes
 * it; the caller tells whoever sent it to send it again from the new track. Mirrors the
 * single-link revoke: `revoked_at` is now, `revoked_by_user_id` the actor. Writes no per-link
 * audit row; the caller's own audit row carries the count.
 */
export async function revokeLiveForRelationshipTx(
  tx: DbExecutor,
  input: { relationshipId: string; revokedByUserId: string }
): Promise<RevokedRelationshipLink[]> {
  return tx
    .update(proposalShareLinks)
    .set({
      revokedAt: sql`now()`,
      revokedByUserId: input.revokedByUserId,
      updatedAt: sql`now()`,
    })
    .where(and(eq(proposalShareLinks.relationshipId, input.relationshipId), liveLink()))
    .returning({
      linkId: proposalShareLinks.id,
      recipientEmail: proposalShareLinks.recipientEmail,
      recipientFirstName: proposalShareLinks.recipientFirstName,
      isContactLink: proposalShareLinks.isContactLink,
      createdByUserId: proposalShareLinks.createdByUserId,
    });
}

export const proposalShareLinksRepository = {
  /**
   * Mint a share link for (relationship, recipient). In ONE transaction: revoke any
   * prior LIVE link for the same (relationship, lower(recipient)) — which vacates the
   * partial-unique slot BEFORE the insert so there is no collision (mirrors the
   * proposals resubmit pattern) — audit that supersession, insert the new link, and
   * audit the creation. Both audit rows commit or roll back with the link.
   */
  create: async (input: CreateShareLinkInput): Promise<CreateShareLinkResult> => {
    return db.transaction(async (tx) => {
      // a. Revoke the prior LIVE link (if any), vacating the partial-unique slot.
      const [prior] = await tx
        .update(proposalShareLinks)
        .set({
          revokedAt: sql`now()`,
          revokedByUserId: input.createdByUserId,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(proposalShareLinks.relationshipId, input.relationshipId),
            sql`lower(${proposalShareLinks.recipientEmail}) = lower(${input.recipientEmail})`,
            isNull(proposalShareLinks.deletedAt),
            isNull(proposalShareLinks.revokedAt)
          )
        )
        .returning({ id: proposalShareLinks.id });

      const revokedPriorId = prior?.id ?? null;

      // b. Audit the supersession of the prior live link.
      if (revokedPriorId !== null) {
        await auditEventsRepository.record(
          {
            actorUserId: input.createdByUserId,
            action: 'proposal_share_link.revoked',
            entityType: ENTITY_TYPE,
            entityId: revokedPriorId,
            metadata: { relationshipId: input.relationshipId, reason: 'superseded_by_reshare' },
          },
          tx
        );
      }

      // c. Insert the new link.
      const [link] = await tx
        .insert(proposalShareLinks)
        .values({
          relationshipId: input.relationshipId,
          recipientEmail: input.recipientEmail,
          tokenHash: input.tokenHash,
          note: input.note,
          createdByUserId: input.createdByUserId,
          ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
        })
        .returning();
      if (link === undefined) {
        throw new Error('proposal_share_links insert returned no row');
      }

      // d. Audit the creation.
      await auditEventsRepository.record(
        {
          actorUserId: input.createdByUserId,
          action: 'proposal_share_link.created',
          entityType: ENTITY_TYPE,
          entityId: link.id,
          metadata: {
            relationshipId: input.relationshipId,
            recipientEmail: input.recipientEmail,
          },
        },
        tx
      );

      return { link, revokedPriorId };
    });
  },

  /**
   * Resolve a link by its token hash — but ONLY if it is currently usable: live
   * (not soft-deleted), not revoked, and not past its expiry. Rides the unique
   * `proposal_share_link_token_hash_idx`. Returns undefined for a wrong / revoked /
   * expired / deleted token (the caller cannot distinguish the reasons — by design).
   */
  findLiveByTokenHash: async (tokenHash: string): Promise<ProposalShareLink | undefined> => {
    const [row] = await db
      .select()
      .from(proposalShareLinks)
      .where(
        and(
          eq(proposalShareLinks.tokenHash, tokenHash),
          isNull(proposalShareLinks.deletedAt),
          isNull(proposalShareLinks.revokedAt),
          gt(proposalShareLinks.expiresAt, sql`now()`)
        )
      );
    return row;
  },

  /**
   * Stamp an access: bump `access_count` and set `last_accessed_at`, returning the NEW
   * `access_count` (undefined for an unknown id). The increment is one atomic UPDATE, so
   * of two concurrent first opens exactly one sees `1` — the caller's "first open" test.
   * Runs through Drizzle so the `updated_at` $onUpdate also fires; `updated_at` is set
   * explicitly too for parity with the other mutating methods.
   */
  recordAccess: async (id: string): Promise<number | undefined> => {
    const [row] = await db
      .update(proposalShareLinks)
      .set({
        lastAccessedAt: sql`now()`,
        accessCount: sql`${proposalShareLinks.accessCount} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(proposalShareLinks.id, id))
      .returning({ accessCount: proposalShareLinks.accessCount });
    return row?.accessCount;
  },

  /**
   * List the LIVE (not revoked, not soft-deleted) links for a relationship, newest
   * first — powers the sharer's "who has access" list. `includeContactLinks: false`
   * drops the staff-sent contact link (BAL-694).
   */
  listActiveByRelationship: async (
    relationshipId: string,
    options: ListActiveShareLinksOptions
  ): Promise<ProposalShareLink[]> => {
    return db
      .select()
      .from(proposalShareLinks)
      .where(
        and(
          eq(proposalShareLinks.relationshipId, relationshipId),
          liveLink(),
          options.includeContactLinks ? undefined : eq(proposalShareLinks.isContactLink, false)
        )
      )
      .orderBy(desc(proposalShareLinks.createdAt));
  },

  /**
   * The relationship's LIVE contact link (BAL-694) — not revoked, not soft-deleted, in any
   * expiry state — or undefined. At most one exists (`proposal_share_link_contact_live_idx`,
   * which serves this read).
   */
  findLiveContactLink: async (relationshipId: string): Promise<ProposalShareLink | undefined> => {
    return selectLiveContactLink(db, relationshipId, false);
  },

  /**
   * Resolve a token whose link is NOT live to the lapsed contact link it names, when the
   * contact may refresh it (BAL-695). Reads the row by `token_hash` in any revoked or expired
   * state (a soft-deleted row is never found), then the relationship's live contact link, and
   * applies the shared `isRefreshableContactLink` rule at `now`. Undefined for an unknown token,
   * a colleague link, a live unexpired link, and a link revoked by anything other than the
   * contact's own refresh — the caller cannot tell these apart, by design.
   *
   * Also undefined when the link's relationship is no longer live: soft-deleted, or handed over
   * to a teammate (BAL-702). A handed-over track's proposal is retired, so a fresh link there
   * would show nothing; staff send a new one from the teammate's track instead.
   */
  findRefreshableContactLink: async (
    tokenHash: string,
    now: Date = new Date()
  ): Promise<RefreshableContactLink | undefined> => {
    const [presented] = await db
      .select()
      .from(proposalShareLinks)
      .where(
        and(eq(proposalShareLinks.tokenHash, tokenHash), isNull(proposalShareLinks.deletedAt))
      );
    if (presented?.isContactLink !== true) return undefined;

    const [liveRelationship] = await db
      .select({ id: requestExpertRelationships.id })
      .from(requestExpertRelationships)
      .where(and(eq(requestExpertRelationships.id, presented.relationshipId), relationshipIsLive()))
      .limit(1);
    if (liveRelationship === undefined) return undefined;

    const live = await selectLiveContactLink(db, presented.relationshipId, false);
    if (!isRefreshableContactLink(presented, live ?? null, now)) return undefined;

    return {
      presentedLinkId: presented.id,
      relationshipId: presented.relationshipId,
      recipientEmail: presented.recipientEmail,
      recipientFirstName: presented.recipientFirstName,
      createdByUserId: presented.createdByUserId,
      pdfAttached: presented.pdfAttached,
    };
  },

  /**
   * Candidates for the unopened-contact reminder (BAL-694): every live contact link that is
   * unopened (`access_count = 0`) and unexpired, on a live relationship of a live request,
   * with the relationship's current live proposal status (null when it has none), the
   * request's Balo owner, and `ownerInvitePending` ({@link pendingOwnerInviteExists} for the
   * request's company and the link's recipient). The SQL only narrows the rows;
   * whether the wait is still on is decided by the shared `contactLinkUnopenedWait` rule, not
   * here. Ordered by link creation, then id. Uncapped, like the other reminder candidate reads.
   * `relationshipIds` narrows to those relationships (empty, or no uuid-shaped id, makes no
   * query).
   */
  listContactUnopenedCandidates: async (
    input: { relationshipIds?: readonly string[] } = {}
  ): Promise<ContactUnopenedCandidateRow[]> => {
    const relationshipIds = input.relationshipIds?.filter(isLookupUuid);
    if (relationshipIds?.length === 0) {
      return [];
    }
    return db
      .select({
        linkId: proposalShareLinks.id,
        relationshipId: requestExpertRelationships.id,
        projectRequestId: projectRequests.id,
        companyId: projectRequests.companyId,
        proposalTitle: projectRequests.title,
        contactFirstName: proposalShareLinks.recipientFirstName,
        pdfAttached: proposalShareLinks.pdfAttached,
        accessCount: proposalShareLinks.accessCount,
        expiresAt: proposalShareLinks.expiresAt,
        linkCreatedAt: proposalShareLinks.createdAt,
        proposalStatus: proposals.status,
        baloOwnerUserId: projectRequests.baloOwnerUserId,
        ownerInvitePending: sql<boolean>`${pendingOwnerInviteExists(
          projectRequests.companyId,
          proposalShareLinks.recipientEmail
        )}`,
      })
      .from(proposalShareLinks)
      .innerJoin(
        requestExpertRelationships,
        and(
          eq(requestExpertRelationships.id, proposalShareLinks.relationshipId),
          relationshipIsLive()
        )
      )
      .innerJoin(
        projectRequests,
        and(
          eq(projectRequests.id, requestExpertRelationships.projectRequestId),
          isNull(projectRequests.deletedAt)
        )
      )
      .leftJoin(
        proposals,
        and(
          eq(proposals.relationshipId, requestExpertRelationships.id),
          eq(proposals.isCurrent, true),
          isNull(proposals.deletedAt)
        )
      )
      .where(
        and(
          eq(proposalShareLinks.isContactLink, true),
          liveLink(),
          eq(proposalShareLinks.accessCount, 0),
          gt(proposalShareLinks.expiresAt, sql`now()`),
          relationshipIds === undefined
            ? undefined
            : inArray(proposalShareLinks.relationshipId, relationshipIds)
        )
      )
      .orderBy(asc(proposalShareLinks.createdAt), asc(proposalShareLinks.id));
  },

  /**
   * Manually revoke a live link. In ONE transaction: flip revoked_at/revoked_by (only
   * if still live), and — when a row was actually revoked — audit it. Returns the
   * revoked row, or undefined when the link was missing / already revoked / deleted
   * (idempotent no-op → no audit row).
   */
  revoke: async (input: RevokeShareLinkInput): Promise<ProposalShareLink | undefined> => {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .update(proposalShareLinks)
        .set({
          revokedAt: sql`now()`,
          revokedByUserId: input.actorUserId,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(proposalShareLinks.id, input.id),
            isNull(proposalShareLinks.deletedAt),
            isNull(proposalShareLinks.revokedAt)
          )
        )
        .returning();

      if (row === undefined) {
        return undefined;
      }

      await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'proposal_share_link.revoked',
          entityType: ENTITY_TYPE,
          entityId: row.id,
          metadata: { relationshipId: row.relationshipId, reason: 'manual' },
        },
        tx
      );

      return row;
    });
  },
};
