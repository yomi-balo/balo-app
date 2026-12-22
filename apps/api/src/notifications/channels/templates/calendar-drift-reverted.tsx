import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';
import { formatCallTimeForRecipient } from './call-missed.js';

interface CalendarDriftRevertedEmailProps {
  readonly firstName: string;
  readonly change: 'moved' | 'deleted';
  readonly scheduledStartIso: string;
  readonly recipientTimezone: string | null;
  readonly ctaUrl: string;
  readonly baseUrl: string;
}

/** The one subject for both variants: the call is still on, at its booked time. */
export function buildDriftRevertedSubject(
  scheduledStartIso: string,
  recipientTimezone: string | null
): string {
  const time = formatCallTimeForRecipient(scheduledStartIso, recipientTimezone);
  return time === '' ? 'Your Balo call is still on' : `Your Balo call is still on for ${time}`;
}

/**
 * BAL-656 — sent to the calendar owner after the drift check put a call back because its
 * calendar event was moved or deleted. Only sent once the restore succeeded, so "we've put it
 * back" is always true. A helpful fact, never adversarial: the call is still booked, and the way
 * to change it is to propose a new time in Balo. Second person is correct (the party is the
 * recipient). Gender-neutral; no calendar-provider wording.
 */
export function CalendarDriftRevertedEmail({
  firstName = 'there',
  change,
  scheduledStartIso,
  recipientTimezone,
  ctaUrl,
  baseUrl,
}: Readonly<CalendarDriftRevertedEmailProps>) {
  const time = formatCallTimeForRecipient(scheduledStartIso, recipientTimezone);
  const when = time === '' ? 'its booked time' : time;
  const lead =
    change === 'deleted'
      ? 'You removed this call from your calendar.'
      : 'You moved this call in your calendar.';
  const restored = change === 'deleted' ? "we've added it back" : "we've put it back";
  return (
    <EmailShell
      previewText={`Your Balo call is still booked for ${when} — ${restored}.`}
      baseUrl={baseUrl}
      supportPrefix="Need a hand?"
    >
      <Title>This call is still booked</Title>
      <Greeting firstName={firstName} />
      <Paragraph>
        {lead} It&apos;s still booked for {when}, so {restored}. To change it, propose a new time in
        Balo.
      </Paragraph>
      <PrimaryButton href={ctaUrl}>Open in Balo</PrimaryButton>
    </EmailShell>
  );
}
