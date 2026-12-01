import {
  EmailShell,
  Greeting,
  Lead,
  MeetingBlock,
  Paragraph,
  PrimaryButton,
  SecondaryButton,
  SmallNote,
  Title,
} from './email-kit.js';
import { formatMeetingDateParts, recipientDisplayZone } from './meeting-guest-emails.js';
import { CALENDAR_INVITE_GUEST_JOIN_NOTE } from '../../calendar-invite-copy.js';
import {
  isCalendarInviteWithdrawal,
  type CalendarInviteTransition,
} from '../../calendar-invite-spec.js';
import type { CalendarInviteAudience } from '../../../services/calendar-invites/resolve-calendar-invite-facts.js';

/**
 * BAL-475 / BAL-476 — the Balo-organised CALENDAR email. Rendered ONCE PER RECIPIENT by
 * `channels/calendar-invite-delivery.ts`, alongside the ICS attachment. This body is the
 * fallback for a client that ignores `text/calendar` entirely; the message itself is the ICS.
 *
 * ⚠ IT IS NOT ONLY AN "INVITE". BAL-476 put the two WITHDRAWALS (`cancelled`, `guest_removed`)
 * on this same template, so every transition-dependent string — heading, note, subject
 * prefix — comes off ONE table, {@link TRANSITION_CHROME}, and the member CTA and the guest join
 * note are SUPPRESSED on a withdrawal. Offering a way into a call that is cancelled, or that the
 * reader is no longer on, is the one thing this copy must never do.
 *
 * ⚠ NO BILLING LINE, NO ADDRESS, EVER — this template renders no counterparty contact
 * information of any kind (ADR-1044 §4 concealment applies to email bodies too).
 * ⚠ WARM, HELPFUL-FACT FRAMING, NO COUNTDOWN (CLAUDE.md copy rules).
 */

// F12 (fix round 1, R11) — re-exported under the template's own established names (so
// `templates/index.ts` and this file's test need no rename), but backed by the ONE canonical
// declaration instead of a second, independent union that could silently drift from it.
export type CalendarInviteEmailTransition = CalendarInviteTransition;
export type CalendarInviteEmailAudience = CalendarInviteAudience;

interface MeetingCalendarInviteEmailBaseProps {
  readonly recipientName: string;
  readonly summary: string;
  readonly startIso: string;
  readonly endIso: string;
  readonly transition: CalendarInviteEmailTransition;
  readonly baseUrl: string;
  /**
   * Balo's "Add to calendar" page for this call (`/add-to-calendar/{token}`) — one click into the
   * web calendars, plus a `.ics` download. Offered as a secondary button because a calendar may
   * not add the emailed invite on its own (e.g. a "known senders only" setting). Absent → no button.
   */
  readonly addToCalendarUrl?: string;
  /**
   * The member's stored IANA zone. The date tile renders in it, labelled "{city} time". A guest
   * always reads UTC, as does a member whose zone is missing, invalid or UTC itself, labelled
   * "UTC". The worker's own zone is never read.
   */
  readonly recipientTimezone?: string | null;
}

/**
 * F29 (fix round 1, UX5) — a discriminated union on `audience`, not an independently-optional
 * `memberJoinUrl`. `resolveCalendarInviteFacts` ALREADY guarantees a `memberJoinUrl` for every
 * `audience: 'member'` fact (`memberJoinUrl: audience === 'member' ? joinUrl : undefined`), so
 * the old flat shape (`audience` × optional `memberJoinUrl`, independently) admitted a state
 * — a member with no join URL — that could never legitimately occur but that nothing stopped a
 * future regression from constructing, silently rendering the GUEST-only copy
 * ("…invitation email Balo sent you…") to a logged-in platform member. Making the mismatch a
 * compile error is cheaper than a runtime guard.
 */
export type MeetingCalendarInviteEmailProps = MeetingCalendarInviteEmailBaseProps &
  (
    | { readonly audience: 'member'; readonly memberJoinUrl: string }
    | { readonly audience: 'guest' }
  );

const ISSUE_ICS_NOTE =
  'This short email carries the calendar file (.ics) attached below, so this call lands ' +
  "correctly in your own calendar app — it isn't a duplicate of anything else Balo has sent you.";

const WITHDRAWAL_ICS_NOTE =
  'This short email carries the calendar file (.ics) attached below, so this call comes off ' +
  "your own calendar app — it isn't a duplicate of anything else Balo has sent you.";

/** Draft copy, pending MJ approval. Provider-neutral by rule (ADR-1021 Scan B). */
export const ADD_TO_CALENDAR_LEAD_IN =
  'Not seeing this call in your calendar? Accept the invite in your email app so the entry ' +
  'follows any changes — or add it yourself:';

/**
 * ONE DATA TABLE for every transition's chrome — heading, the one explanatory line, and the
 * subject/preview prefix.
 *
 * ⚠ A `Record` KEYED ON THE TRANSITION UNION, so a sixth transition is a compile error here
 * rather than a silently invite-shaped email for a withdrawal.
 *
 * BAL-476 copy rules: gender-neutral, factual, never adversarial, never countdown-led. It says
 * what happened and what is now TRUE — and it never says WHY, because Balo does not know.
 */
export const TRANSITION_CHROME: Record<
  CalendarInviteEmailTransition,
  {
    readonly heading: string;
    readonly note: string | null;
    readonly previewPrefix: string;
  }
> = {
  booked: {
    heading: 'Your calendar invite',
    note: null,
    previewPrefix: 'Calendar invite',
  },
  guest_added: {
    heading: 'Your calendar invite',
    note: null,
    previewPrefix: 'Calendar invite',
  },
  rescheduled: {
    heading: 'Your calendar invite has been updated',
    note: 'This call has moved — an entry from an earlier invite updates to the new time. If you added the call to your calendar yourself, move that entry.',
    previewPrefix: 'Updated calendar invite',
  },
  cancelled: {
    heading: 'This call has been cancelled',
    note: 'This call is no longer happening — an entry from an earlier invite comes off your calendar. If you added the call yourself, remove that entry.',
    previewPrefix: 'Cancelled',
  },
  guest_removed: {
    heading: 'Your invitation has been withdrawn',
    note: 'You are no longer on this call, and the invite link no longer works. An entry from an earlier invite comes off your calendar; if you added the call yourself, remove that entry.',
    previewPrefix: 'Invitation withdrawn',
  },
};

export function MeetingCalendarInviteEmail(props: Readonly<MeetingCalendarInviteEmailProps>) {
  const {
    recipientName,
    summary,
    startIso,
    endIso,
    transition,
    baseUrl,
    addToCalendarUrl,
    recipientTimezone,
  } = props;
  const display = props.audience === 'member' ? recipientDisplayZone(recipientTimezone) : null;
  const dateParts = display
    ? formatMeetingDateParts(startIso, endIso, display.zone, `${display.city} time`)
    : formatMeetingDateParts(startIso, endIso, 'UTC', 'UTC');
  const chrome = TRANSITION_CHROME[transition];
  // ⚠ ONE definition of "is this a withdrawal" — never a second
  // `=== 'cancelled' || === 'guest_removed'`.
  const isWithdrawal = isCalendarInviteWithdrawal(transition);
  const previewText = `${chrome.previewPrefix}: ${summary}`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about this call?"
    >
      <Title>{chrome.heading}</Title>
      {/* ⚠ The reader still needs to know WHICH call — kept on every transition. */}
      <Lead>{summary}</Lead>
      {dateParts === null ? null : <MeetingBlock {...dateParts} venue="The video call" />}
      <Greeting firstName={recipientName} />

      {/*
       * F26 (fix round 1, UX1/UX6) — ONE factual sentence, true for every (transition ×
       * audience) combination: it never claims a SPECIFIC other email exists (a rescheduled
       * intro call has no reschedule email; a guest's other email is their invitation, not a
       * "booking confirmation"). Included in the plain-text render for free — react-email
       * derives plain text from this same JSX tree.
       *
       * BAL-476 — on a WITHDRAWAL the same file takes the entry OFF the reader's calendar, so
       * the sentence says so rather than claiming the call "lands correctly".
       */}
      <Paragraph>{isWithdrawal ? WITHDRAWAL_ICS_NOTE : ISSUE_ICS_NOTE}</Paragraph>
      {chrome.note === null ? null : <Paragraph>{chrome.note}</Paragraph>}

      {/*
       * ⚠⚠ BAL-476 — THE JOIN AFFORDANCE IS SUPPRESSED ON A WITHDRAWAL, for members AND for
       * guests. Offering a way into a call that is cancelled (or that this person is no longer
       * on) is the one thing this copy must not do.
       */}
      {isWithdrawal ? null : (
        <>
          {props.audience === 'member' ? (
            <PrimaryButton href={props.memberJoinUrl}>Open in Balo</PrimaryButton>
          ) : (
            <Paragraph>{CALENDAR_INVITE_GUEST_JOIN_NOTE}</Paragraph>
          )}
          {addToCalendarUrl === undefined ? null : (
            <>
              {/*
               * Accepting is the better path, said first: an accepted invite keeps Balo's UID,
               * so later reschedules and cancellations reach it, and the reader's calendar then
               * treats Balo as a known sender. The button is the fallback, and its entry is the
               * reader's own copy.
               */}
              <SmallNote>{ADD_TO_CALENDAR_LEAD_IN}</SmallNote>
              <SecondaryButton href={addToCalendarUrl}>Add to calendar</SecondaryButton>
            </>
          )}
        </>
      )}

      <SmallNote>
        Rescheduling and cancelling happen in Balo. Replying to this invite does not change
        anything.
      </SmallNote>
    </EmailShell>
  );
}
