import { personWithOrgLabel } from '@balo/shared/parties';
import { canonicalTimezone, extractCityFromTimezone } from '@balo/shared/timezone';
import {
  EmailShell,
  FactRows,
  Greeting,
  Lead,
  Notice,
  Paragraph,
  PrimaryButton,
  Title,
} from './email-kit.js';
import type { MeetingDateParts } from './email-kit.js';

/**
 * BAL-408 / ADR-1044 (+ BAL-436) — the THREE GUEST-FACING emails, in ONE file.
 *
 * ⚠ CO-LOCATED DELIBERATELY (the `case-billing-emails.tsx` / `engagement-accepted-emails.tsx`
 * precedent). They share an audience (a non-Balo-user external person), a greeting and the
 * whole meeting-window block; as separate files they were ~40 duplicated lines
 * each and would trip SonarCloud's >3% new-code duplication gate. The shared parts are
 * extracted below and used by all three.
 *
 * ⚠⚠ NEITHER EMAIL CARRIES A BILLING LINE — NO RATE, NO DURATION PRICE, NO BALANCE, NO
 * CURRENCY, EVER. "Billing unaffected — per-minute of expert time, never per-seat" is an
 * acceptance criterion, and this is the surface where a stray figure would leak it to an
 * outsider who is not the payer. If you add a field to either template, check it against
 * that sentence first.
 *
 * ⚠ COUNTERPARTY CONCEALMENT: names cross the party boundary, EMAIL ADDRESSES NEVER. Neither
 * template receives, renders or links any address other than the recipient's own (which is
 * the envelope, not the body).
 *
 * ⚠ THE MAGIC-LINK CTA IS THE ONLY LINK IN THE INVITE, and the raw token NEVER appears as
 * copyable text — the `proposal-shared` rule verbatim.
 *
 * ⚠⚠ AND THAT IS WHY BOTH TEMPLATES TAKE A SEPARATE `baseUrl`, RATHER THAN HANDING THE JOIN
 * URL TO `EmailShell`. `EmailShell` builds its footer as `${baseUrl}/legal/privacy` and
 * `${baseUrl}/legal/terms`. Passing `joinUrl` as the shell's base therefore produced
 * `…/join/{RAW_TOKEN}/legal/privacy` — two DEAD links, and two EXTRA copies of the
 * credential in a message that is forwarded more often than any other on the platform
 * (its whole audience is people outside both parties). `baseUrl` is the site origin;
 * `joinUrl` is the CTA and appears exactly once. Pinned by
 * `meeting-guest-emails.test.ts`'s href sweep. The shell also builds the wordmark URL from
 * `baseUrl`.
 */

/**
 * The shared "what and when" fact row. Title + UTC window; never a price.
 *
 * ⚠ THE LABEL IS ENGAGEMENT-TYPE-AGNOSTIC, AND IT HAS TO BE. `meetingTitle` is resolved from
 * the meeting's PRIMARY CONTEXT and falls back to `MEETING_LABEL_FOR_CONTEXT`, which yields
 * 'a project kickoff', 'a discovery call' or 'an intro call' as readily as 'a consultation'.
 * A hardcoded "The consultation" label would contradict the value it introduces. Every Balo
 * meeting is a Daily video call, so "The video call" is neutral across all six context types
 * and the only place the invite states the VENUE.
 *
 * The window is a detail line, present only when it is non-empty.
 */
function MeetingWhenFacts({
  meetingTitle,
  window,
}: Readonly<{ meetingTitle: string; window: string }>): React.JSX.Element {
  return (
    <FactRows
      layout="stacked"
      rows={[
        {
          label: 'The video call',
          value: meetingTitle,
          details: window.length > 0 ? [window] : undefined,
        },
      ]}
    />
  );
}

/**
 * Render the scheduled window as a single UTC line:
 *   with an end  → `Tue, 1 Sep 2026 · 10:00–11:00 (UTC)`
 *   without one  → `Tue, 1 Sep 2026 · 10:00 (UTC)`
 *
 * The end is OPTIONAL because the removal payload carries only `scheduledStartIso` — the
 * start alone identifies the call in that copy, and widening the payload for one line would
 * be the wrong trade. It renders a point in time rather than a degenerate `10:00–10:00`.
 *
 * ⚠ EXPLICIT `timeZone: 'UTC'`, NEVER THE HOST'S ZONE. A worker's `TZ` is an accident of
 * deployment, so an implicit zone would render a different instant on Railway than in CI —
 * and the reader would have no way to tell which. Stating UTC is honest and deterministic
 * (it is also why these tests pass on a non-UTC shell). A guest has no Balo profile and so
 * no stored timezone preference to localise to; per-recipient rendering needs a zone we do
 * not have.
 *
 * Degrades to the empty string on an unparseable instant rather than rendering
 * `Invalid Date` into somebody's inbox.
 */
export function formatMeetingWindowUtc(startIso: string, endIso?: string): string {
  return formatMeetingWindowIn(startIso, endIso, 'UTC', 'UTC');
}

/**
 * The same window as `formatMeetingWindowIn`, split into the five strings `MeetingBlock`
 * renders. Every part is formatted in the explicit `timeZone`, never the host's, and `zone` is
 * `zoneLabel` verbatim. An unparseable start returns `null`; an absent or unparseable end
 * leaves the start time alone.
 */
export function formatMeetingDateParts(
  startIso: string,
  endIso: string | undefined,
  timeZone: string,
  zoneLabel: string
): MeetingDateParts | null {
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) {
    return null;
  }
  const formatPart = (options: Intl.DateTimeFormatOptions, date: Date): string =>
    new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(date);
  const formatTime = (date: Date): string =>
    formatPart({ hour: '2-digit', minute: '2-digit', hour12: false }, date);

  const end = endIso === undefined ? undefined : new Date(endIso);
  const time =
    end === undefined || Number.isNaN(end.getTime())
      ? formatTime(start)
      : `${formatTime(start)}–${formatTime(end)}`;

  return {
    monthYear: formatPart({ month: 'short', year: 'numeric' }, start),
    day: formatPart({ day: 'numeric' }, start),
    weekday: formatPart({ weekday: 'long' }, start),
    time,
    zone: zoneLabel,
  };
}

function formatMeetingWindowIn(
  startIso: string,
  endIso: string | undefined,
  timeZone: string,
  label: string
): string {
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) {
    return '';
  }
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(start);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const end = endIso === undefined ? undefined : new Date(endIso);
  if (end === undefined || Number.isNaN(end.getTime())) {
    return `${day} · ${time.format(start)} (${label})`;
  }
  return `${day} · ${time.format(start)}–${time.format(end)} (${label})`;
}

/**
 * The display zone for a member recipient, or `null` when the email should stay on UTC:
 * nullish or empty, unrecognised, UTC itself, or a zone with no city to name.
 */
export function recipientDisplayZone(
  tz: string | null | undefined
): { readonly zone: string; readonly city: string } | null {
  if (tz === null || tz === undefined || tz === '') {
    return null;
  }
  const canonical = canonicalTimezone(tz);
  if (canonical === null || canonical === 'UTC') {
    return null;
  }
  const city = extractCityFromTimezone(canonical);
  return city === null ? null : { zone: canonical, city };
}

/**
 * Render the scheduled window in a MEMBER recipient's own zone:
 * `Tue, 1 Sep 2026 · 10:00–11:00 (Melbourne time)`. A guest has no profile and so stays on
 * {@link formatMeetingWindowUtc}; members use this one.
 *
 * A missing, invalid or UTC zone returns exactly `formatMeetingWindowUtc(startIso)` (start
 * only), so the UTC output is byte-identical to what these emails rendered before. A zero
 * duration renders a single instant rather than `10:00–10:00`. Unparseable start → `''`.
 */
export function formatMeetingWindowForRecipient(
  startIso: string,
  durationMinutes: number,
  recipientTimezone: string | null | undefined
): string {
  const display = recipientDisplayZone(recipientTimezone);
  if (display === null) {
    return formatMeetingWindowUtc(startIso);
  }
  const start = new Date(startIso).getTime();
  if (Number.isNaN(start)) {
    return '';
  }
  const end = durationMinutes > 0 ? new Date(start + durationMinutes * 60_000) : undefined;
  // An out-of-range end (absurd duration) drops to the start-only line rather than throwing.
  const endIso = end !== undefined && !Number.isNaN(end.getTime()) ? end.toISOString() : undefined;
  return formatMeetingWindowIn(startIso, endIso, display.zone, `${display.city} time`);
}

/**
 * The window as it reads inside a member email's sentence. In the recipient's zone the end time
 * already gives the length: `Tue, 1 Sep 2026 · 10:00–11:00 (Melbourne time)`. On the UTC
 * fallback it stays exactly the pre-zone wording, `Tue, 1 Sep 2026 · 10:00 (UTC) (60 min)`, with
 * `fallback` standing in for an unparseable start.
 */
export function formatMeetingWindowWithDuration(
  startIso: string,
  durationMinutes: number,
  recipientTimezone: string | null | undefined,
  fallback: string
): string {
  const window = formatMeetingWindowForRecipient(startIso, durationMinutes, recipientTimezone);
  if (window !== '' && recipientDisplayZone(recipientTimezone) !== null) {
    return window;
  }
  return `${window || fallback} (${durationMinutes} min)`;
}

/**
 * The greeting name. Uses the guest's name when the inviter supplied one, and "there"
 * otherwise.
 *
 * ⚠ NEVER FALLS BACK TO THE EMAIL LOCAL PART. It would be the obvious convenience and it is
 * the same leak `projectGuestForViewer` refuses — and here it would additionally imply Balo
 * knows more about the reader than it does.
 */
function guestFirstName(guestName?: string): string {
  const trimmed = guestName?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : 'there';
}

// ── meeting.guest_invited ────────────────────────────────────────────────────────────

interface MeetingGuestInvitedEmailProps {
  readonly guestName?: string;
  readonly inviterName: string;
  readonly inviterOrgLabel: string;
  readonly meetingTitle: string;
  readonly scheduledStartIso: string;
  readonly scheduledEndIso: string;
  readonly accessScope: 'meeting' | 'engagement';
  readonly expiresOn: string;
  /** The CTA, and the ONLY credential-bearing string in the message. */
  readonly joinUrl: string;
  /** The SITE ORIGIN, for the shell's legal footer. ⚠ Never `joinUrl` — see the file docblock. */
  readonly baseUrl: string;
}

/**
 * Sent to an EXTERNAL person invited to a consultation. No Balo user row exists, so the
 * greeting degrades generically.
 *
 * The inviter is named as a RETROSPECTIVE PERSON "@ {org}" on first mention, bare name
 * after (CLAUDE.md's attribution rule), and gender-neutrally throughout.
 *
 * ⚠ THE ACCESS-SCOPE DISCLOSURE IS THE POINT OF THE `engagement` BRANCH, not decoration. An
 * `engagement`-scoped guest can read every consultation in the engagement — INCLUDING ONES
 * HELD BEFORE THEY WERE INVITED — and the whole mitigation for that retrospective grant is
 * that both the inviter and the guest are told so in plain language. Do not soften it.
 */
export function MeetingGuestInvitedEmail({
  guestName,
  inviterName,
  inviterOrgLabel,
  meetingTitle,
  scheduledStartIso,
  scheduledEndIso,
  accessScope,
  expiresOn,
  joinUrl,
  baseUrl,
}: Readonly<MeetingGuestInvitedEmailProps>) {
  // ⚠ NOT A BARE CONCATENATION. An INDEPENDENT expert has no agency, so the publisher sets
  // `inviterOrgLabel` to the person ("the person IS the party") — and `${name} @ ${org}`
  // then rendered "Dana Okoro @ Dana Okoro" in the inbox preview, the lead and the
  // opening line. CLAUDE.md: "independent experts keep their own name."
  const inviterLabel = personWithOrgLabel(inviterName, inviterOrgLabel);
  const previewText = `${inviterLabel} invited you to "${meetingTitle}" on Balo.`;
  const window = formatMeetingWindowUtc(scheduledStartIso, scheduledEndIso);

  // ⚠ "this piece of work", NEVER "this case". The `engagement` grant is identical on a
  // `project_kickoff`, a `package_session` and a `retainer_checkin`; `case` is one of four
  // `engagement_type` values, and naming it would be wrong for three of them.
  const scopeText =
    accessScope === 'engagement'
      ? `You'll be able to read every call in this piece of work — recaps, transcripts and action items — including ones held before you were invited.`
      : `You'll be able to see this call and its recap. Nothing else from ${inviterOrgLabel} is shared with you.`;

  /**
   * ⚠ TWO FIXES LIVE IN THIS ONE STRING.
   *
   * (1) `expiresOn` DEFAULTS TO `''` at the template factory, and interpolating it
   *     unconditionally rendered "…works until . If…" — a sentence with a hole in it, in
   *     the most-forwarded message on the platform. The clause is guarded the same way
   *     `MeetingWhenFacts` guards `window`: present it or omit it, never render a stub.
   *
   * (2) THE WITHDRAWAL CLAUSE NAMES NO PERSON. It is PROSPECTIVE copy (what MAY happen),
   *     and CLAUDE.md's attribution rule puts prospective copy on the PARTY: the right to
   *     withdraw an invitation sits on company/agency membership (ADR-1029) and survives
   *     the individual inviter's departure, so "If {inviterName} removes you" was both
   *     factually narrow and faintly adversarial. The passive names nobody and stays true
   *     when someone else on that side does it.
   */
  const expiryClause = expiresOn.trim().length > 0 ? ` and works until ${expiresOn}` : '';
  const linkText = `This link is just for you${expiryClause}. If your invitation is withdrawn, the link stops working straight away.`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about this call?"
    >
      <Title>Join a video call</Title>
      <Lead>{inviterLabel} invited you.</Lead>
      <Greeting firstName={guestFirstName(guestName)} />
      <Paragraph>
        {inviterLabel} invited you to join a video call on Balo. Open the link below when
        you&apos;re ready — it&apos;s yours, and it works before and during the call.
      </Paragraph>

      <MeetingWhenFacts meetingTitle={meetingTitle} window={window} />

      <Notice tone="info" heading="What you'll be able to see">
        {scopeText}
      </Notice>

      <Notice tone="neutral" heading="About this link">
        {linkText}
      </Notice>

      <PrimaryButton href={joinUrl}>Open your invitation</PrimaryButton>
    </EmailShell>
  );
}

// ── meeting.guest_rescheduled ────────────────────────────────────────────────────────

interface MeetingGuestRescheduledEmailProps {
  readonly guestName?: string;
  readonly meetingTitle: string;
  readonly previousScheduledStartIso: string;
  readonly scheduledStartIso: string;
  readonly scheduledEndIso: string;
  readonly expiresOn: string;
  /** The SITE ORIGIN, for the shell's legal footer. There is no CTA — see the docblock below. */
  readonly baseUrl: string;
}

/**
 * BAL-409 — a booked consultation this guest was invited to was MOVED by the client.
 *
 * ⚠⚠ NO `joinUrl`, AND THEREFORE NO CTA BUTTON. Balo stores only a hash of the guest token;
 * the raw token is unrecoverable, and re-minting one would be a `rotateToken` — a revocation
 * nobody asked for. The copy says their EXISTING link still works, which is true because the
 * reschedule transaction extended its expiry (`extendGuestExpiryForMeetingTx`) rather than
 * rotating it. This is the one guest email in the file with no button.
 *
 * ⚠ WARM, HELPFUL-FACT FRAMING — the new time is stated plainly, never as a countdown, and
 * the copy names no person: this is PROSPECTIVE (what the new time is), and CLAUDE.md's
 * attribution rule puts prospective copy on the PARTY, not an individual.
 *
 * ⚠ NO BILLING LINE, NO CALENDAR CLAIM — see the file docblock (the same rule every guest
 * email in this file follows).
 */
export function MeetingGuestRescheduledEmail({
  guestName,
  meetingTitle,
  previousScheduledStartIso,
  scheduledStartIso,
  scheduledEndIso,
  expiresOn,
  baseUrl,
}: Readonly<MeetingGuestRescheduledEmailProps>) {
  const previewText = `The call "${meetingTitle}" has moved.`;
  const previousWindow = formatMeetingWindowUtc(previousScheduledStartIso);
  const newWindow = formatMeetingWindowUtc(scheduledStartIso, scheduledEndIso);

  const expiryClause =
    expiresOn.trim().length > 0 ? ` and is good until ${expiresOn} — no rush.` : '.';
  const linkText = `Your original link still works${expiryClause}`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about this call?"
    >
      <Title>This call moved</Title>
      <Greeting firstName={guestFirstName(guestName)} />
      <Paragraph>
        The call below has been moved to a new time. Nothing else has changed — same length, same
        link.
      </Paragraph>

      {previousWindow.length > 0 ? <Paragraph>Previously: {previousWindow}</Paragraph> : null}

      <MeetingWhenFacts meetingTitle={meetingTitle} window={newWindow} />

      <Notice tone="neutral" heading="About your link">
        {linkText}
      </Notice>
    </EmailShell>
  );
}

// ── meeting.guest_removed ────────────────────────────────────────────────────────────

interface MeetingGuestRemovedEmailProps {
  readonly guestName?: string;
  readonly meetingTitle: string;
  readonly scheduledStartIso: string;
  /**
   * The SITE ORIGIN, for the shell's legal footer. There is no CTA in this message, but the
   * footer's Privacy / Terms links still need an absolute origin: an empty base rendered
   * them as `/legal/privacy`, which resolves to nothing at all inside a mail client.
   */
  readonly baseUrl: string;
}

/**
 * Sent to a guest whose access was revoked — to THAT PERSON ONLY.
 *
 * ⚠ BLAMELESS AND NON-ADVERSARIAL. The copy states the fact and offers a real next step
 * (talk to whoever invited you); it does not speculate about why, does not name who removed
 * them, and does not imply wrongdoing. Removal is routine — a call rescheduled, the wrong
 * address typed, a colleague going instead.
 *
 * ⚠ NO CTA LINK. Their link is dead by definition, and there is nothing else on Balo an
 * external non-user may open — a "sign in" button would be a dead end that implies an
 * account they do not have.
 */
export function MeetingGuestRemovedEmail({
  guestName,
  meetingTitle,
  scheduledStartIso,
  baseUrl,
}: Readonly<MeetingGuestRemovedEmailProps>) {
  const previewText = `Your invitation to "${meetingTitle}" has been withdrawn.`;
  // No end instant in this payload — see `formatMeetingWindowUtc`.
  const window = formatMeetingWindowUtc(scheduledStartIso);

  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl} supportPrefix="Need a hand?">
      <Title>You&apos;re no longer on this call</Title>
      <Greeting firstName={guestFirstName(guestName)} />
      <Paragraph>
        Your invitation to the call below has been withdrawn, so your join link won&apos;t work any
        more. If you think that&apos;s a mistake, the person who invited you can send a fresh
        invitation.
      </Paragraph>

      <MeetingWhenFacts meetingTitle={meetingTitle} window={window} />
    </EmailShell>
  );
}

// ── meeting.guest_link_resent ────────────────────────────────────────────────────────

interface MeetingGuestLinkResentEmailProps {
  readonly guestName?: string;
  readonly meetingTitle: string;
  readonly scheduledStartIso: string;
  readonly scheduledEndIso: string;
  readonly expiresOn: string;
  /** The CTA, and the ONLY credential-bearing string in the message. */
  readonly joinUrl: string;
  /** The SITE ORIGIN, for the shell's legal footer. ⚠ Never `joinUrl` — see the file docblock. */
  readonly baseUrl: string;
}

/**
 * BAL-436 — sent when a host re-sends the join link to a guest who was let in and never
 * arrived. The previous link has been ROTATED and no longer works.
 *
 * ⚠⚠ **NO INVITER IS NAMED, AND THAT IS NOT AN OMISSION.** This row was created by the
 * RECIPIENT themselves — they arrived holding the meeting link and asked to be let in — so
 * there is no inviter relationship to attribute. Naming the host who admitted them would
 * invent one, and CLAUDE.md's attribution rule puts prospective copy on the party anyway.
 *
 * ⚠ WARM, NOT ADVERSARIAL, AND NO COUNTDOWN. The expiry is stated as a helpful fact ("good
 * until {date}, no rush"), never as a deadline — the same framing the invite uses.
 *
 * ⚠ IT SAYS PLAINLY THAT THE OLD LINK IS DEAD. Rotation is invisible to the reader otherwise,
 * and somebody who keeps clicking a link that silently stopped working has a worse time than
 * somebody who was told.
 *
 * ⚠ NO BILLING LINE — see the file docblock. ⚠ Gender-neutral throughout.
 */
export function MeetingGuestLinkResentEmail({
  guestName,
  meetingTitle,
  scheduledStartIso,
  scheduledEndIso,
  expiresOn,
  joinUrl,
  baseUrl,
}: Readonly<MeetingGuestLinkResentEmailProps>) {
  const previewText = `Here's a fresh link for "${meetingTitle}".`;
  const window = formatMeetingWindowUtc(scheduledStartIso, scheduledEndIso);

  // ⚠ THE SAME GUARDED-CLAUSE SHAPE AS THE INVITE. `expiresOn` defaults to `''` at the
  // template factory, and interpolating it unconditionally renders "…good until . " — a
  // sentence with a hole in it. Present it or omit it; never render a stub.
  const expiryClause =
    expiresOn.trim().length > 0 ? ` It's good until ${expiresOn} — no rush.` : '';
  const linkText = `This link is just for you, and it replaces the one you had.${expiryClause}`;

  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl} supportPrefix="Trouble getting in?">
      <Title>Here&apos;s a new way in</Title>
      <Greeting firstName={guestFirstName(guestName)} />
      <Paragraph>
        You&apos;ve been let into the call below. The link you had has stopped working, so
        here&apos;s a fresh one — open it whenever you&apos;re ready.
      </Paragraph>

      <MeetingWhenFacts meetingTitle={meetingTitle} window={window} />

      <Notice tone="neutral" heading="About this link">
        {linkText}
      </Notice>

      <PrimaryButton href={joinUrl}>Join the call</PrimaryButton>
    </EmailShell>
  );
}

// ── meeting.guest_reentry_link_sent ──────────────────────────────────────────────────

interface MeetingGuestReentryLinkEmailProps {
  readonly guestName?: string;
  readonly meetingTitle: string;
  readonly scheduledStartIso: string;
  readonly scheduledEndIso: string;
  readonly expiresOn: string;
  /** The CTA, and the ONLY credential-bearing string in the message. */
  readonly joinUrl: string;
  /** The SITE ORIGIN, for the shell's legal footer. ⚠ Never `joinUrl` — see the file docblock. */
  readonly baseUrl: string;
}

/**
 * BAL-442 — sent when a lobby guest asks us to email their own link back after losing the
 * tab that held it. The previous link has been ROTATED and no longer works.
 *
 * ⚠⚠ **NO INVITER IS NAMED, AND THAT IS NOT AN OMISSION.** This row was self-claimed — the
 * reader knocked at the meeting link themselves — so there is no inviter relationship to
 * attribute, the same reasoning as {@link MeetingGuestLinkResentEmail}.
 *
 * ⚠⚠ **IT SAYS PLAINLY THEY ARE STILL WAITING TO BE LET IN.** This restores their PLACE IN
 * THE QUEUE, it does **not** admit them — over-promising here would be a worse surprise than
 * the lockout this email fixes.
 *
 * ⚠ IT SAYS PLAINLY THAT THE OLD LINK IS DEAD. Rotation is invisible to the reader otherwise,
 * and somebody who keeps clicking a link that silently stopped working has a worse time than
 * somebody who was told.
 *
 * ⚠ WARM, NOT ADVERSARIAL, AND NO COUNTDOWN. The expiry is stated as a helpful fact ("good
 * until {date}, no rush"), never as a deadline.
 *
 * ⚠ NO BILLING LINE — see the file docblock. ⚠ Gender-neutral throughout.
 */
export function MeetingGuestReentryLinkEmail({
  guestName,
  meetingTitle,
  scheduledStartIso,
  scheduledEndIso,
  expiresOn,
  joinUrl,
  baseUrl,
}: Readonly<MeetingGuestReentryLinkEmailProps>): React.JSX.Element {
  const previewText = `Here's your link back into "${meetingTitle}".`;
  const window = formatMeetingWindowUtc(scheduledStartIso, scheduledEndIso);

  // ⚠ THE SAME GUARDED-CLAUSE SHAPE AS THE OTHER TWO. `expiresOn` defaults to `''` at the
  // template factory, and interpolating it unconditionally renders "…good until . " — a
  // sentence with a hole in it. Present it or omit it; never render a stub.
  const expiryClause =
    expiresOn.trim().length > 0 ? ` It's good until ${expiresOn} — no rush.` : '';
  const linkText = `This link is just for you, and it replaces the one you had. You'll still wait to be let in — this gets you back to the same place in line.${expiryClause}`;

  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl} supportPrefix="Trouble getting in?">
      <Title>Here&apos;s your way back in</Title>
      <Greeting firstName={guestFirstName(guestName)} />
      <Paragraph>
        You asked to join the call below and we&apos;ve sent a fresh link. The one you had has
        stopped working, so use this one instead — you&apos;ll still wait for the host to let you
        in.
      </Paragraph>

      <MeetingWhenFacts meetingTitle={meetingTitle} window={window} />

      <Notice tone="neutral" heading="About this link">
        {linkText}
      </Notice>

      <PrimaryButton href={joinUrl}>Go back to the call</PrimaryButton>
    </EmailShell>
  );
}
