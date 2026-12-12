export interface ContactLinkUnopenedRow {
  /** `proposal_share_links.access_count` of the live contact link. */
  accessCount: number;
  expiresAt: Date;
  /** The relationship's current proposal status, or null when it has none. */
  proposalStatus: string | null;
  /** A live, unaccepted owner invite for the company still names the link's recipient. */
  ownerInvitePending: boolean;
  baloOwnerUserId: string | null;
  /** `created_at` of the live contact link: the wait's anchor, moved by a resend. */
  linkCreatedAt: Date;
}

/**
 * The one definition of "the contact has not opened their proposal link": the link is unopened
 * and unexpired, the proposal is still submitted, the owner invite is still pending and a Balo
 * owner exists to be reminded. The anchor is the link's creation, so a resend moves it.
 */
export function contactLinkUnopenedWait(
  row: ContactLinkUnopenedRow,
  now: Date
): { anchor: Date } | null {
  if (row.accessCount > 0) return null;
  if (row.expiresAt.getTime() <= now.getTime()) return null;
  if (row.proposalStatus !== 'submitted') return null;
  if (!row.ownerInvitePending) return null;
  if (row.baloOwnerUserId === null) return null;
  return { anchor: row.linkCreatedAt };
}
