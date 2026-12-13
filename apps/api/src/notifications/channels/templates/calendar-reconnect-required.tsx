import { EmailShell, Greeting, Notice, Paragraph, PrimaryButton, Title } from './email-kit.js';

interface CalendarReconnectRequiredEmailProps {
  readonly firstName: string;
  readonly providerLabel: string;
  readonly ctaUrl: string;
  readonly baseUrl: string;
}

/**
 * BAL-396 §7 (Objection 5) — the reconnect email `calendar.auth_error` already fired but had
 * no template (no rule either — see `engine/rules.ts`). Sent to the DELIVERING EXPERT whose
 * Apiroc credential broke, at most once per breakage (`credential-status.ts` owns the
 * notify-once suppression; the engine itself provides none).
 *
 * Gender-neutral, warm, and NEVER adversarial (CLAUDE.md copy rules): this is a quiet fact —
 * "your availability is paused" — not a countdown or a threat. Second person is correct here
 * (prospective copy would normally name the PARTY, but the party IS the recipient).
 *
 * There is one message for every recipient. Any RECONNECT_REQUIRED connection makes the busy
 * read fail closed, so bookings with the expert are paused even when a second healthy
 * connection keeps the DB `bookable` flag true. The copy makes no claim about search.
 */
export function CalendarReconnectRequiredEmail({
  firstName = 'there',
  providerLabel,
  ctaUrl,
  baseUrl,
}: Readonly<CalendarReconnectRequiredEmailProps>) {
  return (
    <EmailShell
      previewText="Your calendar disconnected — reconnect so clients can book you again."
      baseUrl={baseUrl}
      supportPrefix="Need a hand reconnecting?"
    >
      <Title>Your calendar disconnected</Title>
      <Notice tone="attention">Bookings with you are paused until you reconnect.</Notice>
      <Greeting firstName={firstName} />
      <Paragraph>
        Balo lost access to your {providerLabel}. We can&apos;t check it for busy time, so
        we&apos;ve paused bookings with you until it&apos;s reconnected — that way nothing gets
        booked over time you&apos;ve already committed. Your Balo search listing, profile, rate and
        past bookings are untouched. Reconnecting opens your availability straight back up.
      </Paragraph>
      <Paragraph>
        If you turned Balo&apos;s access off at your calendar provider, you may need to remove it
        there first before reconnecting — the consent screen won&apos;t ask again otherwise.
      </Paragraph>
      <PrimaryButton href={ctaUrl}>Reconnect calendar</PrimaryButton>
    </EmailShell>
  );
}
