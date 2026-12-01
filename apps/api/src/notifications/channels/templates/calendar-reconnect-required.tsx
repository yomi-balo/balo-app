import { EmailShell, Greeting, Notice, Paragraph, PrimaryButton, Title } from './email-kit.js';

interface CalendarReconnectRequiredEmailProps {
  readonly firstName: string;
  readonly providerLabel: string;
  readonly ctaUrl: string;
  readonly baseUrl: string;
  /**
   * BAL-414 (D10, addendum) — the SAME derived value `flipToReconnectRequired` used to decide
   * the DB de-list, passed straight through the payload — never recomputed here. Under D4
   * (ANY-ACTIVE) an expert with a second healthy connected calendar stays fully searchable
   * even while THIS one is broken, so the two arms below say materially different things
   * rather than one unconditional (and sometimes false) search-pause claim.
   */
  readonly stillSearchable: boolean;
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
 */
export function CalendarReconnectRequiredEmail({
  firstName = 'there',
  providerLabel,
  ctaUrl,
  baseUrl,
  stillSearchable,
}: Readonly<CalendarReconnectRequiredEmailProps>) {
  const previewText = stillSearchable
    ? 'Your calendar disconnected — reconnect so clients can book you again.'
    : 'Your calendar disconnected — reconnect to appear in search again.';

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Need a hand reconnecting?"
    >
      <Title>Your calendar disconnected</Title>
      <Notice tone="attention">
        {stillSearchable
          ? "You're still appearing in Balo search, but bookings are paused until you reconnect."
          : 'Your profile, rate and past bookings are all safe — reconnecting brings everything straight back.'}
      </Notice>
      <Greeting firstName={firstName} />
      {stillSearchable ? (
        <Paragraph>
          Balo lost access to your {providerLabel}. We can&apos;t check it for busy time, so
          we&apos;ve paused bookings with you until it&apos;s reconnected — that way nothing gets
          booked over time you&apos;ve already committed. Your Balo search listing, profile, rate
          and past bookings are untouched. Reconnecting opens your availability straight back up.
        </Paragraph>
      ) : (
        <Paragraph>
          Balo lost access to your {providerLabel}, so your availability is paused. While it&apos;s
          paused you won&apos;t appear in Balo search and your public profile link is on hold too.
          Your profile, rate and past bookings are untouched — reconnecting brings it all straight
          back.
        </Paragraph>
      )}
      <Paragraph>
        If you turned Balo&apos;s access off at your calendar provider, you may need to remove it
        there first before reconnecting — the consent screen won&apos;t ask again otherwise.
      </Paragraph>
      <PrimaryButton href={ctaUrl}>Reconnect calendar</PrimaryButton>
    </EmailShell>
  );
}
