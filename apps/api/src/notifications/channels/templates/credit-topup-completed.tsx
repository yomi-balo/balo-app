import {
  EmailShell,
  Greeting,
  Lead,
  Notice,
  Paragraph,
  PrimaryButton,
  SecondaryButton,
  Title,
} from './email-kit.js';

/**
 * Props for the top-up receipt email (BAL-377). `credited` / `charged` / `promoBonus` /
 * `balanceAfter` are pre-formatted display strings (the factory formats the raw minor units +
 * ISO expiry via `credit-format`); the recipient's own first name arrives as `firstName`
 * (email adapter `recipientName`). `charged` is shown ONLY when it differs from `credited`
 * (a non-AUD card), so an AUD-card buyer isn't shown "A$X → A$X". NO fee figure anywhere
 * (BAL-357): a top-up buys AUD at face value — the fee lives in the per-minute consume rate.
 */
export interface CreditTopupCompletedEmailProps {
  readonly firstName: string;
  readonly credited: string;
  readonly charged: string;
  /** True when `charged` is a different currency/amount than `credited` (non-AUD card). */
  readonly showCharged: boolean;
  readonly promoBonus: string | null;
  readonly balanceAfter: string;
  readonly expiryDate: string;
  readonly ctaUrl: string;
  readonly baseUrl: string;
  /** BAL-714: tax label (e.g. "GST") and the formatted tax on top of the credit. Null when untaxed. */
  readonly taxLabel?: string | null;
  readonly tax?: string | null;
  /** BAL-714: the formatted total charged (credit + tax), shown with `tax`. */
  readonly totalCharged?: string | null;
  /** BAL-714: link to the tax invoice PDF; null while no invoice exists. */
  readonly invoiceUrl?: string | null;
}

/**
 * Top-up receipt email (BAL-377 / ADR-1040 Lane 1) — a warm, factual confirmation that a
 * top-up charged successfully and the balance is ready to spend. Voice matches the
 * dormancy-reminder family: first-name greeting, plain verbs, gender-neutral, and the
 * rolling expiry framed as REASSURANCE ("stays active until {date} — any activity keeps it
 * going"), never a countdown. A promo bonus (when present) is celebrated as extra credit.
 * The primary action is to put the balance to use (find an expert). No fee, no Stripe
 * references (fee-concealment posture).
 */
export function CreditTopupCompletedEmail({
  firstName = 'there',
  credited,
  charged,
  showCharged,
  promoBonus,
  balanceAfter,
  expiryDate,
  ctaUrl,
  baseUrl,
  taxLabel = null,
  tax = null,
  totalCharged = null,
  invoiceUrl = null,
}: Readonly<CreditTopupCompletedEmailProps>) {
  const previewText = `You're topped up — ${balanceAfter} is ready to spend.`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about your balance?"
    >
      <Title>You&apos;re topped up</Title>
      <Lead>{balanceAfter} is ready whenever you are.</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>
        Your top-up went through. {credited} of credit has been added to your balance
        {showCharged ? `, charged as ${charged} in your local currency` : ''}.
      </Paragraph>
      {tax && totalCharged && (
        <Paragraph>
          {`${taxLabel ?? 'Tax'} of ${tax} was added on top, so ${totalCharged} was charged in total.`}
        </Paragraph>
      )}
      {promoBonus && (
        <Notice tone="success" heading="Bonus credit applied">
          {`${promoBonus} of promo credit was added on top of your top-up.`}
        </Notice>
      )}
      <Paragraph>
        Your balance is now {balanceAfter}. It stays active until {expiryDate} — any consultation or
        top-up keeps it going, so nothing is left hanging.
      </Paragraph>
      <PrimaryButton href={ctaUrl}>Find an expert</PrimaryButton>
      {invoiceUrl && <SecondaryButton href={invoiceUrl}>Download your tax invoice</SecondaryButton>}
    </EmailShell>
  );
}
