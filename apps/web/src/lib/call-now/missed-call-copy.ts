/**
 * The missed-call path's copy (BAL-707): the client's message box on the call-ended card, the
 * expert's `missed_call` nudge on the case and the expert's missed-call toast action. Verbatim from
 * `.claude/design-references/message-first-experts.jsx` `CALL` and the missed-call banner.
 *
 * Pure and dependency-free, so a server module and a client component can both import it.
 */

export const MISSED_CALL_COPY = {
  /** The client's end card: the label above the message box. */
  leaveLabel: (name: string): string => `Leave ${name} a message`,
  leavePlaceholder: 'What did you want to talk about?',
  emptyError: 'Write a message to send it.',
  send: 'Send',
  sent: (name: string): string => `Message sent to ${name}.`,
  sentToast: 'Message sent',
  /** The nudge title; `clientLabel` is the person with "@ Company". */
  nudgeTitle: (clientLabel: string): string => `You missed a call from ${clientLabel}`,
  /** The nudge body when the expert can be booked; `companyLabel` is the client company or name. */
  nudgeBodyBookable: (companyLabel: string): string =>
    `Reply here, or ask ${companyLabel} to book a time.`,
  nudgeBodyNotBookable: (companyLabel: string): string =>
    `Reply here, or set up bookings so ${companyLabel} can pick a time you’re free.`,
  /** The nudge's primary button and the expert toast's action. */
  reply: 'Reply',
  setUpBookings: 'Set up bookings',
  /** The nudge's "Ask to book" button label. */
  askToBookAction: 'Ask to book',
  /** The editable line "Ask to book" puts in the composer. */
  askToBook: 'Sorry I missed your call. Book a time that suits you and I’ll be there.',
} as const;
