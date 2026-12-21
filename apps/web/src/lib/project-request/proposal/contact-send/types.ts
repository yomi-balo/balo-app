import type { ProposalContactEmailSummary } from '@balo/shared/notifications';
import type { ProposalChangeSection } from '@balo/shared/project-requests';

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
  /** The proposal Ask-to-revise acts on: the relationship's current, submitted one. */
  proposalId: string;
  expertName: string;
  /** The expert's first name for revise copy; the display name's when the profile has none. */
  expertFirstName: string;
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
  /** The viewing staff member's first name: the expert sees a revise note as "{first} @ Balo". */
  viewerFirstName: string;
  /** A session-only render hint; the send action re-resolves the capability server-side. */
  canSend: boolean;
  /**
   * A render hint for "Ask {expert} to revise": the session may send proposals AND nobody has
   * joined the company. The action re-checks both server-side.
   */
  canRevise: boolean;
  /**
   * The open change request while the expert revises (the card then reads "Changes requested"),
   * or null. `requesterName` is the person who raised it, first name only.
   */
  changesRequested: {
    requesterName: string;
    requestedByViewer: boolean;
    section: ProposalChangeSection;
    askedAtIso: string;
    nextVersion: number;
  } | null;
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
