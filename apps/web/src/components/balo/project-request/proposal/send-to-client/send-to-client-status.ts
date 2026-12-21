import { PROPOSAL_CHANGE_SECTION_PHRASE } from '@balo/shared/project-requests';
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
 * Who the reminder and the open alert go to, as the card words it: "you" for the request's Balo
 * owner looking at their own card, else the owner's first name. A card whose owner has gone
 * (nobody is live to remind) says "the Balo owner".
 */
export function ownerReferenceOf(
  view: Pick<SendToClientCardView, 'viewerIsOwner' | 'owner'>
): string {
  if (view.viewerIsOwner) return 'you';
  return view.owner?.firstName ?? 'the Balo owner';
}

/**
 * The no-domain block: a company set up from a personal address has no domain its contact's
 * address can be on, so the owner invite could never be accepted.
 */
export function noDomainMessageOf(
  view: Pick<SendToClientCardView, 'companyName' | 'contact'>
): string {
  const contact = contactNameOf(view.contact.firstName, 'the contact');
  return `${view.companyName} was set up with a personal address, so ${contact} couldn't join it. Set the client up with their work address before sending.`;
}

/** `acme.com`, `acme.com or acme.io`, `a.com, b.com or c.com`. */
export function formatDomainList(domains: readonly string[]): string {
  const last = domains.at(-1);
  if (last === undefined) return '';
  if (domains.length === 1) return last;
  return `${domains.slice(0, -1).join(', ')} or ${last}`;
}

/**
 * The status line before the browser has a zone to format in. Dates and the expiry test both
 * depend on the viewer's clock, so the server pass (and the first client pass, which must match
 * it) says neither; the real line replaces this one after mount.
 */
function untimedStatusOf(sent: SentView, name: string): SentStatus {
  const sentLine = `Sent to ${sent.recipientEmail}.`;
  if (sent.openedAtIso !== null) {
    return {
      pill: { label: 'Opened', tone: 'success' },
      line: `${sentLine} ${name} opened it on Balo.`,
    };
  }
  return { pill: { label: 'Sent', tone: 'info' }, line: `${sentLine} Not opened on Balo yet.` };
}

/**
 * The staff card's status once a proposal has gone to the contact. Not opened:
 * "Sent to {email} on {d Month}. Not opened on Balo yet. … If it stays unopened for 3 days, Balo
 * reminds {you|owner}." Opened: "Sent to {email} on {d Month}. {First} opened it on Balo {when}."
 * A link past its expiry reads Expired instead (no reminder is promised; Resend mints a fresh
 * one). Pure: the caller passes `now` so the "today" branch is testable, or `null` before mount
 * (the server render has no viewer zone), which yields the untimed line.
 */
export function sentStatusOf(
  sent: SentView,
  contactFirstName: string,
  now: Date | null,
  reminderAudience: string
): SentStatus {
  const name = contactNameOf(contactFirstName, 'The contact');
  if (now === null) return untimedStatusOf(sent, name);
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
    line: `${sentLine} Not opened on Balo yet.${pdfNote} If it stays unopened for 3 days, Balo reminds ${reminderAudience}.`,
  };
}

/** The line under the title before anything has been sent. */
export function readyLineOf(view: Pick<SendToClientCardView, 'totalLine'>): string {
  return `${view.totalLine} · Ready to send`;
}

/**
 * The card's line while the expert revises (BAL-720): "{You|{requester}} asked {expert} to revise
 * the pricing today at 11:05 am. Balo tells you when version 3 is in." The viewer who asked reads
 * "You". `now` is null before mount (the server pass has no viewer zone), which yields the
 * untimed form, like `openedWhen`.
 */
export function changesRequestedLineOf(
  changes: NonNullable<SendToClientCardView['changesRequested']>,
  expertFirstName: string,
  now: Date | null
): string {
  const who = changes.requestedByViewer ? 'You' : changes.requesterName;
  const phrase = PROPOSAL_CHANGE_SECTION_PHRASE[changes.section];
  const when = now === null ? '' : ` ${openedWhen(new Date(changes.askedAtIso), now)}`;
  return `${who} asked ${expertFirstName} to revise ${phrase}${when}. Balo tells you when version ${changes.nextVersion} is in.`;
}

export { firstWordOf } from '@/lib/project-request/proposal/contact-send/first-word-of';
