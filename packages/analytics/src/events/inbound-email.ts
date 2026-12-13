// Client replies to proposal emails, filed on the request. Server-only (apps/api): the reply is
// received and classified in the webhook, never in the browser. `distinct_id` is the request id;
// a drop that cannot be tied to a request uses the literal `brevo_inbound`.
export const INBOUND_EMAIL_SERVER_EVENTS = {
  // REPLY_RECEIVED fires once per reply row filed (not on a replayed delivery).
  REPLY_RECEIVED: 'inbound_reply_received',
  // REPLY_DROPPED fires when a delivery is discarded before anything is filed.
  REPLY_DROPPED: 'inbound_reply_dropped',
} as const;

export type InboundReplySenderClass = 'contact' | 'member' | 'domain' | 'outside';
export type InboundReplyStatus = 'filed' | 'held';
export type InboundReplyDropReason = 'auto_reply' | 'spam' | 'unknown_route';

export interface InboundEmailServerEventMap {
  [INBOUND_EMAIL_SERVER_EVENTS.REPLY_RECEIVED]: {
    sender_class: InboundReplySenderClass;
    status: InboundReplyStatus;
    attachment_count: number;
    distinct_id: string;
  };
  [INBOUND_EMAIL_SERVER_EVENTS.REPLY_DROPPED]: {
    reason: InboundReplyDropReason;
    distinct_id: string;
  };
}
