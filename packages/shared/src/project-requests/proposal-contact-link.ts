/**
 * The contact's proposal link (BAL-695): the actions a contact can take from it, and the one
 * definition of "this lapsed contact link may be refreshed".
 *
 * Plain structural input types rather than `@balo/db`'s `ProposalShareLink`: `@balo/shared` must
 * not import `@balo/db` (a client island that value-imports it drags the `postgres` driver into
 * the browser bundle). `proposal-share-links.ts` and `proposal-contact-sends.ts` pass their rows
 * straight in.
 *
 * PURE. No I/O, no clock, no `server-only`.
 */

/** The four actions the contact view offers, in display order. */
export const CONTACT_ACTIONS = ['accept', 'changes', 'message', 'call'] as const;

/** One of {@link CONTACT_ACTIONS}. */
export type ContactAction = (typeof CONTACT_ACTIONS)[number];

/**
 * Every in-app landing a contact sign-in can return to: the four actions, plus `share` (reached
 * from the header's "Share with a colleague") and `project` (the plain "Open the project" entry
 * once a proposal is accepted).
 */
export const CONTACT_LANDINGS = [...CONTACT_ACTIONS, 'share', 'project'] as const;

/** One of {@link CONTACT_LANDINGS}. */
export type ContactLanding = (typeof CONTACT_LANDINGS)[number];

/**
 * How long after a contact's refresh revoked the link they presented they may use that same link
 * to ask again ("Send it again"). After it, the presented link reads as no longer active and the
 * contact follows the newest email instead.
 */
export const CONTACT_RESEND_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The facts of the link the visitor presented, in any live, revoked, expired or deleted state. */
export interface PresentedContactLink {
  id: string;
  isContactLink: boolean;
  revokedAt: Date | null;
  deletedAt: Date | null;
  expiresAt: Date;
}

/** The relationship's live contact link (not revoked, not deleted, any expiry), if one exists. */
export interface LiveContactLinkRef {
  id: string;
  refreshedFromLinkId: string | null;
}

/**
 * Whether the presented link is a lapsed contact link the contact may refresh to their own bound
 * address. It must be a contact link that is not soft-deleted, and either
 *
 * - not revoked but expired (at or before `now`), or
 * - revoked by the contact's own refresh at most {@link CONTACT_RESEND_WINDOW_MS} before `now`,
 *   with the relationship's live contact link minted by refreshing this very link
 *   (`refreshedFromLinkId === presented.id`) — "Send it again" from the same lapsed page.
 *
 * A refresh revokes the link it replaces, so an expired link is refreshable once; the window
 * closes the resend path behind it, and the contact carries on from the newest link, which is
 * refreshable in turn once it lapses. A link revoked for any other reason (a staff resend, a
 * contact change, a manual revoke) has no such child and is not refreshable. A live, unexpired
 * link is not lapsed, so it is not refreshable either.
 */
export function isRefreshableContactLink(
  presented: PresentedContactLink,
  liveContact: LiveContactLinkRef | null,
  now: Date
): boolean {
  if (!presented.isContactLink || presented.deletedAt !== null) return false;
  if (presented.revokedAt === null) {
    return presented.expiresAt.getTime() <= now.getTime();
  }
  return (
    liveContact !== null &&
    liveContact.refreshedFromLinkId === presented.id &&
    now.getTime() - presented.revokedAt.getTime() <= CONTACT_RESEND_WINDOW_MS
  );
}
