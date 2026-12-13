import type { ProposalContactEmailSummary } from '@balo/shared/notifications';

/** The contact as staff see and confirm them on the send dialog. */
export interface SendToClientContact {
  firstName: string;
  lastName: string;
  email: string;
}

/**
 * Everything the staff "Send to client" card and dialog render, serialisable across the RSC
 * boundary (BAL-694). Every figure is CLIENT price: `totalLine` and `previewSummary` never carry
 * the expert quote or the Balo margin.
 */
export interface SendToClientCardView {
  requestId: string;
  relationshipId: string;
  proposalTitle: string;
  proposalVersion: number;
  expertName: string;
  expertOrgName: string | null;
  totalLine: string;
  contact: SendToClientContact;
  /**
   * The request's Balo owner, or null when none is assigned or the assignee is no longer live
   * staff (Send is then blocked).
   */
  owner: { name: string; firstName: string } | null;
  /** True when the viewing staff member IS the owner, so copy can say "you" instead of a name. */
  viewerIsOwner: boolean;
  /** The company's name, for the address-refusal copy. */
  companyName: string;
  /**
   * The company's live domains the contact's address must be on, empty when it has none (a
   * company set up from a personal address): Send is then blocked, since the owner invite can
   * never be accepted.
   */
  companyDomains: string[];
  /**
   * True when the email's Reply-To routes a reply onto this request (the receiving domain is
   * configured), so the copy says replies are saved with the request.
   */
  repliesFiled: boolean;
  /** A session-only render hint; the send action re-resolves the capability server-side. */
  canSend: boolean;
  /** The live contact link, or null before the first send (and after a revoke). */
  sent: {
    sentAtIso: string;
    recipientEmail: string;
    pdfAttached: boolean;
    openedAtIso: string | null;
    /** When the link stops working; past it the card says so and invites a Resend. */
    expiresAtIso: string;
  } | null;
  previewSummary: ProposalContactEmailSummary;
}
