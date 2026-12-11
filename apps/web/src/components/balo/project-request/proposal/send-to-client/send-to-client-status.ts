import type { SendToClientCardView } from '@/lib/project-request/proposal/contact-send/types';

type SentView = NonNullable<SendToClientCardView['sent']>;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The contact's name as copy uses it. The invite may have been staged without a first name. */
export function contactNameOf(firstName: string, fallback: string): string {
  const trimmed = firstName.trim();
  return trimmed === '' ? fallback : trimmed;
}

/** `10 December`, in the viewer's own time zone. */
export function formatDayMonth(date: Date): string {
  return `${date.getDate()} ${MONTHS[date.getMonth()] ?? ''}`;
}

/** `2:14 pm`, in the viewer's own time zone. */
export function formatClockTime(date: Date): string {
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const meridiem = hours >= 12 ? 'pm' : 'am';
  return `${hours % 12 === 0 ? 12 : hours % 12}:${minutes} ${meridiem}`;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** `today at 2:14 pm`, or `on 10 December at 2:14 pm` once the day has passed. */
function openedWhen(opened: Date, now: Date): string {
  const time = formatClockTime(opened);
  return isSameDay(opened, now) ? `today at ${time}` : `on ${formatDayMonth(opened)} at ${time}`;
}

export interface SentStatus {
  /** The pill beside the Resend button. */
  pill: { label: 'Sent' | 'Opened' | 'Expired'; tone: 'info' | 'success' | 'warning' };
  /** One sentence pair under the title. "Opened" always means opened on Balo, never the email. */
  line: string;
}

/**
 * The staff card's status once a proposal has gone to the contact. Not opened:
 * "Sent to {email} on {d Month}. Not opened on Balo yet. … If it stays unopened for 3 days, Balo
 * reminds you." Opened: "Sent to {email} on {d Month}. {First} opened it on Balo {when}."
 * A link past its expiry reads Expired instead (no reminder is promised; Resend mints a fresh
 * one). Pure: the caller passes `now` so the "today" branch is testable.
 */
export function sentStatusOf(sent: SentView, contactFirstName: string, now: Date): SentStatus {
  const name = contactNameOf(contactFirstName, 'The contact');
  const sentLine = `Sent to ${sent.recipientEmail} on ${formatDayMonth(new Date(sent.sentAtIso))}.`;

  if (new Date(sent.expiresAtIso).getTime() <= now.getTime()) {
    const history =
      sent.openedAtIso === null
        ? `The link expired before ${name} opened it on Balo.`
        : `${name} opened it on Balo ${openedWhen(new Date(sent.openedAtIso), now)}. The link has since expired.`;
    return {
      pill: { label: 'Expired', tone: 'warning' },
      line: `${sentLine} ${history} Resend to send a fresh link.`,
    };
  }

  if (sent.openedAtIso !== null) {
    const when = openedWhen(new Date(sent.openedAtIso), now);
    return {
      pill: { label: 'Opened', tone: 'success' },
      line: `${sentLine} ${name} opened it on Balo ${when}.`,
    };
  }

  const pdfNote = sent.pdfAttached ? ` ${name} may have read the attached PDF.` : '';
  return {
    pill: { label: 'Sent', tone: 'info' },
    line: `${sentLine} Not opened on Balo yet.${pdfNote} If it stays unopened for 3 days, Balo reminds you.`,
  };
}

/** The line under the title before anything has been sent. */
export function readyLineOf(view: Pick<SendToClientCardView, 'totalLine'>): string {
  return `${view.totalLine} · Ready to send`;
}

/** The first word of a display name, for "Send {expert first}'s proposal to {first}". */
export function firstWordOf(name: string): string {
  return name.trim().split(/\s+/, 1)[0] ?? name;
}
