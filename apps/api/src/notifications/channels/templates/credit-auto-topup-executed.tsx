import {
  EmailShell,
  Greeting,
  Lead,
  Paragraph,
  PrimaryButton,
  SecondaryButton,
  Title,
} from './email-kit.js';

/**
 * Props for the auto-top-up executed email (BAL-379). `reloaded` / `balanceAfter` are
 * pre-formatted display strings (the factory formats the raw minor units + ISO expiry via
 * `credit-format`); the recipient's own first name arrives as `firstName` (email adapter
 * `recipientName`). Every amount is the AUD reload FACE value — NO fee/margin/overdraft
 * figure anywhere (BAL-357 fee-concealment; a reload buys AUD at face value).
 */
export interface CreditAutoTopupExecutedEmailProps {
  readonly firstName: string;
  readonly reloaded: string;
  readonly balanceAfter: string;
  readonly expiryDate: string;
  readonly ctaUrl: string;
  readonly baseUrl: string;
  /** BAL-714: tax label (e.g. "GST") and the formatted tax on top of the reload. Null when untaxed. */
  readonly taxLabel?: string | null;
  readonly tax?: string | null;
  /** BAL-714: the formatted total charged (reload + tax), shown with `tax`. */
  readonly totalCharged?: string | null;
  /** BAL-714: link to the tax invoice PDF; null while no invoice exists. */
  readonly invoiceUrl?: string | null;
}

/**
 * Auto-top-up executed email (BAL-379 / ADR-1040) — a warm, factual confirmation that the team's
 * balance dipped low and was topped up automatically on the saved card, so nothing was
 * interrupted. Voice matches the top-up-receipt / dormancy family: first-name greeting, plain
 * verbs, gender-neutral, and the rolling expiry framed as REASSURANCE ("stays active until
 * {date} — any activity keeps it going"), never a countdown. No fee, no Stripe references, no
 * "overdraft".
 */
export function CreditAutoTopupExecutedEmail({
  firstName = 'there',
  reloaded,
  balanceAfter,
  expiryDate,
  ctaUrl,
  baseUrl,
  taxLabel = null,
  tax = null,
  totalCharged = null,
  invoiceUrl = null,
}: Readonly<CreditAutoTopupExecutedEmailProps>) {
  const previewText = `Auto-top-up added ${reloaded} — your balance is now ${balanceAfter}.`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about your balance?"
    >
      <Title>We topped up your balance</Title>
      <Lead>{balanceAfter} is ready, nothing interrupted.</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>
        Your team&apos;s balance was running low, so auto-top-up added {reloaded} on your saved card
        to keep things moving — no action needed.
      </Paragraph>
      {tax && totalCharged && (
        <Paragraph>
          {`${taxLabel ?? 'Tax'} of ${tax} was added on top, so ${totalCharged} was charged in total.`}
        </Paragraph>
      )}
      <Paragraph>
        Your balance is now {balanceAfter}.
        {expiryDate
          ? ` It stays active until ${expiryDate} — any consultation or top-up keeps it going, so nothing is left hanging.`
          : ''}
      </Paragraph>
      <PrimaryButton href={ctaUrl}>View billing</PrimaryButton>
      {invoiceUrl && <SecondaryButton href={invoiceUrl}>Download your tax invoice</SecondaryButton>}
    </EmailShell>
  );
}
