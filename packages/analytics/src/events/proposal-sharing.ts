// Proposals sent to a client's contact who has not joined Balo (BAL-694). Server-only: the send
// fires from a staff Server Action after the transaction commits, and the first open from the
// public `/shared/proposals/[token]` page. No address, domain or name goes in the properties.
// `distinct_id` is the sending staff user for the send, and `share_{linkId}` for the open (the
// contact has no Balo identity).
export const PROPOSAL_SHARING_SERVER_EVENTS = {
  SENT_TO_CONTACT: 'proposal_sent_to_contact',
  CONTACT_LINK_OPENED: 'proposal_contact_link_opened',
} as const;

export interface ProposalSharingServerEventMap {
  [PROPOSAL_SHARING_SERVER_EVENTS.SENT_TO_CONTACT]: {
    has_note: boolean;
    pdf_attached: boolean;
    is_resend: boolean;
    distinct_id: string;
  };
  [PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_LINK_OPENED]: {
    /** Whole hours between the send and the first open, floored. */
    hours_since_sent: number;
    /** Always 1: only the first open is tracked. */
    open_count: number;
    distinct_id: string;
  };
}
