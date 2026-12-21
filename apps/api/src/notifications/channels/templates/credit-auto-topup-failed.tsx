import { EmailShell, Greeting, Lead, Paragraph, PrimaryButton, Title } from './email-kit.js';

/** Why the auto-top-up couldn't complete (BAL-379). */
export type AutoTopupFailureReason = 'declined' | 'requires_action';

/**
 * Props for the auto-top-up failed email (BAL-379). `attempted` is a pre-formatted AUD reload
 * face value; `reason` switches between the SCA "confirm your card" copy and the hard-decline
 * "update your card" copy. Calm and non-adversarial — an auto-top-up failure is NOT money owed
 * (no receivable, no dunning); the team can keep spending its existing balance. No "overdraft",
 * no countdown, no fee.
 */
export interface CreditAutoTopupFailedEmailProps {
  readonly firstName: string;
  readonly attempted: string;
  readonly reason: AutoTopupFailureReason;
  readonly ctaUrl: string;
  readonly baseUrl: string;
  /** BAL-714: tax label and formatted tax we tried to charge on top of `attempted`. Null when none. */
  readonly taxLabel?: string | null;
  readonly attemptedTax?: string | null;
  /** BAL-714: the formatted total we tried to charge (credit + tax), shown with `attemptedTax`. */
  readonly attemptedTotal?: string | null;
}

/**
 * Auto-top-up failed email (BAL-379 / ADR-1040) — a calm heads-up to the billing admins that an
 * automatic top-up couldn't go through on the saved card. Deliberately gentle: nothing is owed
 * and nothing is on hold (the team keeps spending its existing balance); the only ask is to
 * refresh the card so auto-top-up keeps working. Gender-neutral, no "overdraft", no dunning.
 */
export function CreditAutoTopupFailedEmail({
  firstName = 'there',
  attempted,
  reason,
  ctaUrl,
  baseUrl,
  taxLabel = null,
  attemptedTax = null,
  attemptedTotal = null,
}: Readonly<CreditAutoTopupFailedEmailProps>) {
  const needsConfirmation = reason === 'requires_action';
  // Only the credit ever lands in the balance; the tax rides on the card charge. Say so plainly.
  const attemptedWithTax =
    attemptedTax && attemptedTotal
      ? `${attempted} to your balance automatically (${attemptedTax} ${taxLabel ?? 'tax'} on top, ${attemptedTotal} charged in total)`
      : `${attempted} to your balance automatically`;
  const heroHeading = needsConfirmation
    ? 'Confirm your card to keep auto-top-up on'
    : 'A quick card update keeps auto-top-up on';
  const previewText = needsConfirmation
    ? 'Your card needs a quick confirmation to keep auto-top-up working.'
    : "We couldn't auto-top-up — a quick card update keeps it working.";
  const ctaLabel = needsConfirmation ? 'Confirm your card' : 'Update payment';
  const bodyLines = needsConfirmation
    ? [
        `We tried to add ${attemptedWithTax}, but the card needs a quick confirmation first.`,
        'Nothing is on hold — your team can keep using its current balance. Confirming the card just keeps auto-top-up ready for next time.',
      ]
    : [
        `We tried to add ${attemptedWithTax}, but the payment didn't go through.`,
        'Nothing is owed and nothing is on hold — your team can keep using its current balance. A quick card update keeps auto-top-up ready for next time.',
      ];

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about your balance?"
    >
      <Title>{heroHeading}</Title>
      <Lead>Nothing&apos;s on hold — this just keeps it going.</Lead>
      <Greeting firstName={firstName} />
      {bodyLines.map((line) => (
        <Paragraph key={line}>{line}</Paragraph>
      ))}
      <PrimaryButton href={ctaUrl}>{ctaLabel}</PrimaryButton>
    </EmailShell>
  );
}
