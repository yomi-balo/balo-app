import { EmailShell, Greeting, Lead, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * Props for the balance-expired email (BAL-380). `expiryDate` is a pre-formatted display
 * string (the factory formats the ISO `expiresAt` via `credit-format`); the recipient's
 * own first name arrives as `firstName` (email adapter `recipientName`). NO balance
 * figure — it is 0 post-expiry, so the design shows only the date.
 */
export interface CreditBalanceExpiredEmailProps {
  readonly firstName: string;
  readonly expiryDate: string;
  readonly ctaUrl: string;
  readonly baseUrl: string;
}

/**
 * Balance-expired email (BAL-380 / ADR-1040 Lane 3) — the wallet reached its rolling
 * expiry date. Deliberately SOFT and provisional (no red, no alarm icon, no urgency):
 * it states the fact plainly, offers a warm way back (add credit + book a consultation),
 * and offers a human ("just reply to this email — a real person will help"). Shows NO
 * balance figure (0 post-expiry). Gender-neutral throughout. The copy is provisional
 * pending the counsel review flagged in ADR-1040 on monetary-balance expiry — keep it
 * gentle.
 */
export function CreditBalanceExpiredEmail({
  firstName = 'there',
  expiryDate,
  ctaUrl,
  baseUrl,
}: Readonly<CreditBalanceExpiredEmailProps>) {
  const previewText = 'About your Balo balance — you can pick back up anytime.';

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about your balance?"
    >
      <Title>Your balance reached its expiry date</Title>
      <Lead>You can pick back up whenever it suits you.</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>Your Balo balance reached its expiry date on {expiryDate}.</Paragraph>
      <Paragraph>
        If you&apos;d like to pick back up, you can add credit and book a consultation anytime. And
        if you have any questions about your balance, just reply to this email — a real person will
        help.
      </Paragraph>
      <PrimaryButton href={ctaUrl}>Add credit</PrimaryButton>
    </EmailShell>
  );
}
