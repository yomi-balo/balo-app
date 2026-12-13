import { EmailShell, Greeting, Lead, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * Join human item labels into a natural "profile, rate and payouts" list. `''` for an empty
 * array (defensive only — `getEmailTemplate` never resolves this template on an empty list,
 * since a genuine transition to `searchable: false` always has ≥1 failing item).
 */
function joinLabels(labels: readonly string[]): string {
  const [firstLabel] = labels;
  if (firstLabel === undefined) return '';
  if (labels.length === 1) return firstLabel;

  const allButLast = labels.slice(0, -1);
  // `noUncheckedIndexedAccess`: destructure + guard, never `!`.
  const [lastLabel] = labels.slice(-1);
  if (lastLabel === undefined) return allButLast.join(', ');
  return `${allButLast.join(', ')} and ${lastLabel}`;
}

// ── Template ─────────────────────────────────────────────────────

interface ExpertSearchabilityLostEmailProps {
  readonly firstName: string;
  readonly failingItemLabels: readonly string[];
  readonly ctaUrl: string;
  readonly baseUrl: string;
}

/**
 * BAL-414 (D1/D2) — the de-list that follows the profile or rate checklist item regressing
 * (ADR-1065: those two are the only causes of a `searchable` flip). Calendar, availability
 * rules, phone and payout changes affect only `bookable`, never search listing, so they never
 * reach this template. A calendar break rides the `calendar-reconnect-required` email instead
 * (one email per underlying cause).
 *
 * Sent to the DELIVERING EXPERT whose checklist regressed. Gender-neutral, warm, and NEVER
 * adversarial (CLAUDE.md copy rules): this states two quiet facts — the search de-list and the
 * public-profile pause — and points at exactly what closes the gap, never a countdown or a
 * threat.
 */
export function ExpertSearchabilityLostEmail({
  firstName = 'there',
  failingItemLabels,
  ctaUrl,
  baseUrl,
}: Readonly<ExpertSearchabilityLostEmailProps>) {
  const previewText = "You've stopped appearing in Balo search — pick up where you left off.";
  const remaining = joinLabels(failingItemLabels);

  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl} supportPrefix="Need a hand?">
      <Title>You&apos;ve stopped appearing in search</Title>
      <Lead>Finish the items below and you&apos;ll be back in front of clients.</Lead>
      <Greeting firstName={firstName} />

      <Paragraph>
        One of the items that keeps you listed on Balo needs attention, so you&apos;ve stopped
        appearing in Balo search and your public profile link is on hold — your account and past
        bookings are untouched.
      </Paragraph>

      {remaining.length > 0 && (
        <Paragraph>
          What&apos;s left: <strong>{remaining}</strong>.
        </Paragraph>
      )}

      <Paragraph>
        Finish these and you&apos;re back in search — no rush, and nothing else is affected in the
        meantime.
      </Paragraph>

      <PrimaryButton href={ctaUrl}>Finish your setup</PrimaryButton>
    </EmailShell>
  );
}
