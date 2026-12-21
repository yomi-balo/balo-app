import type {
  ContactAction,
  ContactLanding,
  ProposalChangeSection,
} from '@balo/shared/project-requests';

// Proposals sent to a client's contact who has not joined Balo (BAL-694, BAL-695). No address,
// domain, name, token or code goes in the properties.
//
// Client: the contact clicking an action on their proposal link (BAL-695).
//
// Server: the send fires from a staff Server Action after the transaction commits, and the first
// open from the public `/shared/proposals/[token]` page (BAL-694). The contact's sign-in, the
// company claim and the lapsed-link refresh fire after their own writes commit (BAL-695).
// `distinct_id` is the sending staff user for the send, `share_{linkId}` for the open and the
// refresh (the contact has no Balo identity yet), and the signed-in user for the sign-in and the
// claim. A colleague joining from the link and an outsider being refused fire after their own
// write or check, with the signed-in viewer as `distinct_id` (BAL-696). Balo staff inviting an
// expert straight to a proposal, and asking an expert to revise before anything is sent, fire
// after their own writes commit, with the staff user as `distinct_id` (BAL-720).
export const PROPOSAL_SHARING_EVENTS = {
  CONTACT_ACTION_CLICKED: 'proposal_contact_action_clicked',
} as const;

export const PROPOSAL_SHARING_SERVER_EVENTS = {
  SENT_TO_CONTACT: 'proposal_sent_to_contact',
  CONTACT_LINK_OPENED: 'proposal_contact_link_opened',
  CONTACT_SIGNED_IN: 'proposal_contact_signed_in',
  COMPANY_CLAIMED: 'company_claimed',
  CONTACT_LINK_REFRESHED: 'proposal_contact_link_refreshed',
  COLLEAGUE_JOINED: 'proposal_colleague_joined',
  OUTSIDER_BLOCKED: 'proposal_outsider_blocked',
  // The literal name the ticket gave this event, so it does not carry the `proposal_` prefix.
  EXPERT_INVITED_TO_PROPOSE: 'expert_invited_to_propose',
  REVISION_REQUESTED_BY_STAFF: 'proposal_revision_requested_by_staff',
} as const;

/** How the contact signed in from their proposal link. */
export type ProposalContactSignInMethod = 'google' | 'microsoft' | 'email_code';

export interface ProposalSharingEventMap {
  [PROPOSAL_SHARING_EVENTS.CONTACT_ACTION_CLICKED]: {
    action: ContactAction;
    /** Whether the contact already had a Balo session when they clicked. */
    signed_in: boolean;
  };
}

export interface ProposalSharingServerEventMap {
  [PROPOSAL_SHARING_SERVER_EVENTS.SENT_TO_CONTACT]: {
    has_note: boolean;
    pdf_attached: boolean;
    is_resend: boolean;
    /** Milliseconds between the current version's submission and this send (BAL-720). */
    review_ms: number;
    distinct_id: string;
  };
  [PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_LINK_OPENED]: {
    /** Whole hours between the send and the first open, floored. */
    hours_since_sent: number;
    /** Always 1: only the first open is tracked. */
    open_count: number;
    distinct_id: string;
  };
  [PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_SIGNED_IN]: {
    method: ProposalContactSignInMethod;
    /** The landing the sign-in returns to: one of the four actions, `share`, or `project`. */
    action: ContactLanding;
    /** `true` ⇒ the sign-in created the contact's Balo account. */
    first_time: boolean;
    distinct_id: string;
  };
  [PROPOSAL_SHARING_SERVER_EVENTS.COMPANY_CLAIMED]: {
    /** Whole days between staff setting up the company (the owner invite) and the claim. */
    days_since_setup: number;
    distinct_id: string;
  };
  [PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_LINK_REFRESHED]: {
    distinct_id: string;
  };
  [PROPOSAL_SHARING_SERVER_EVENTS.COLLEAGUE_JOINED]: {
    /** `auto` ⇒ a membership was written; `request` ⇒ a pending join request was filed. */
    join_mode: 'auto' | 'request';
    /** Whether the same click also accepted the proposal. */
    then_accepted: boolean;
    distinct_id: string;
  };
  [PROPOSAL_SHARING_SERVER_EVENTS.OUTSIDER_BLOCKED]: {
    /** The landing the outsider tried to act on from the emailed link. */
    action: ContactLanding;
    distinct_id: string;
  };
  [PROPOSAL_SHARING_SERVER_EVENTS.EXPERT_INVITED_TO_PROPOSE]: {
    /** How many experts the same invite action asked for a proposal. */
    batch_size: number;
    request_id: string;
    relationship_id: string;
    distinct_id: string;
  };
  [PROPOSAL_SHARING_SERVER_EVENTS.REVISION_REQUESTED_BY_STAFF]: {
    section: ProposalChangeSection;
    /** The version of the proposal Balo asked the expert to revise. */
    proposal_version: number;
    distinct_id: string;
  };
}
