import { and, eq, isNull } from 'drizzle-orm';
import type { PlatformCapability } from '@balo/shared/authz';
import { db } from '../client';
import { emailReplyRoutes, projectRequests, proposalShareLinks, users } from '../schema';

/** Input for minting one reply route. `tokenHash` is the SHA-256 hex of the raw token. */
export interface CreateEmailReplyRouteInput {
  projectRequestId: string;
  proposalShareLinkId: string;
  /** The staff sender; `null` when the contact's own link refresh re-sent the email. */
  createdByUserId: string | null;
  tokenHash: string;
}

/**
 * A live route resolved for ingest: everything filing and classifying a reply needs, read in one
 * query.
 *
 * `contactEmail` is the contact link's `recipient_email` (stored lowercased), the address the
 * proposal email went to. `baloOwner` is the request's Balo owner as a live user row, `null` when
 * unassigned or when the owner is soft-deleted. It carries the role and the stored capability
 * override raw: this repository does not interpret them, the caller resolves a capability through
 * the platform resolver.
 */
export interface ResolvedReplyRouteOwner {
  userId: string;
  platformRole: string;
  platformCapabilities: PlatformCapability[] | null;
}

export interface ResolvedReplyRoute {
  routeId: string;
  projectRequestId: string;
  companyId: string;
  baloOwner: ResolvedReplyRouteOwner | null;
  requestTitle: string;
  contactEmail: string;
}

/**
 * email_reply_routes (BAL-697 / ADR-1064) — the per-send Reply-To route of a proposal email sent
 * to a contact. See `schema/inbound-email.ts` for the table's rules.
 *
 * ⚠ THE RAW TOKEN NEVER REACHES THIS FILE. Callers hash it (`@balo/shared/inbound-email`) and
 * pass only the hash, on both the mint and the ingest side.
 */
export const emailReplyRoutesRepository = {
  /**
   * Mint one route. Called once per contact proposal email, by both the staff send and the
   * contact's own link refresh, so every email carries a fresh route. A token-hash collision
   * (256-bit random token) surfaces as `23505`; the caller treats any throw as "no route" and
   * falls back to the owner Reply-To.
   */
  create: async (input: CreateEmailReplyRouteInput): Promise<{ id: string }> => {
    const [row] = await db
      .insert(emailReplyRoutes)
      .values({
        projectRequestId: input.projectRequestId,
        proposalShareLinkId: input.proposalShareLinkId,
        createdByUserId: input.createdByUserId,
        tokenHash: input.tokenHash,
      })
      .returning({ id: emailReplyRoutes.id });
    if (row === undefined) {
      throw new Error('email_reply_routes insert returned no row');
    }
    return row;
  },

  /**
   * Resolve a route by its token hash, for ingest. Rides `email_reply_routes_token_hash_idx`.
   *
   * Returns `undefined` unless the route AND its request are live (not soft-deleted). The contact
   * link's state is deliberately NOT checked: a reply to an email whose link was since refreshed,
   * revoked, expired or soft-deleted still files (routes outlive links). A closed request still
   * files too; only a deleted one doesn't.
   *
   * `baloOwner` is the request's owner only while that user row is live; a deleted owner
   * resolves to `null`. Whether a live owner may still open the request is the caller's question,
   * answered by the platform capability resolver over the returned role and override.
   */
  resolveByTokenHash: async (tokenHash: string): Promise<ResolvedReplyRoute | undefined> => {
    const [row] = await db
      .select({
        routeId: emailReplyRoutes.id,
        projectRequestId: emailReplyRoutes.projectRequestId,
        companyId: projectRequests.companyId,
        ownerUserId: users.id,
        ownerPlatformRole: users.platformRole,
        ownerPlatformCapabilities: users.platformCapabilities,
        requestTitle: projectRequests.title,
        contactEmail: proposalShareLinks.recipientEmail,
      })
      .from(emailReplyRoutes)
      .innerJoin(
        projectRequests,
        and(
          eq(projectRequests.id, emailReplyRoutes.projectRequestId),
          isNull(projectRequests.deletedAt)
        )
      )
      .innerJoin(
        proposalShareLinks,
        eq(proposalShareLinks.id, emailReplyRoutes.proposalShareLinkId)
      )
      .leftJoin(users, and(eq(users.id, projectRequests.baloOwnerUserId), isNull(users.deletedAt)))
      .where(and(eq(emailReplyRoutes.tokenHash, tokenHash), isNull(emailReplyRoutes.deletedAt)))
      .limit(1);
    if (row === undefined) return undefined;
    const baloOwner =
      row.ownerUserId !== null && row.ownerPlatformRole !== null
        ? {
            userId: row.ownerUserId,
            platformRole: row.ownerPlatformRole,
            platformCapabilities: row.ownerPlatformCapabilities,
          }
        : null;
    return {
      routeId: row.routeId,
      projectRequestId: row.projectRequestId,
      companyId: row.companyId,
      baloOwner,
      requestTitle: row.requestTitle,
      contactEmail: row.contactEmail,
    };
  },
};
