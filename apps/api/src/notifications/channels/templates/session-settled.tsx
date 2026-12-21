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
 * Props for the session-settled receipt email (BAL-378). `amount` is pre-formatted (the factory
 * formats `overdraftSettledMinor` via `credit-format`); `hadOverdraft` switches between the
 * "we settled the extra time" receipt and the "wrapped up within your balance" note. The word
 * "overdraft" NEVER appears — "extra time" is its warm name.
 *
 * BAL-714: `amount` is the ex-tax credit. When tax was charged on top, `tax` / `taxLabel` /
 * `totalCharged` state what the card was actually billed, and `invoiceUrl` links the tax invoice
 * (null while none exists). All four are null for an untaxed settlement and the copy is unchanged.
 */
export interface SessionSettledEmailProps {
  readonly firstName: string;
  readonly expertName: string;
  readonly amount: string;
  readonly settledOn: string;
  readonly hadOverdraft: boolean;
  readonly ctaUrl: string;
  readonly baseUrl: string;
  readonly taxLabel?: string | null;
  readonly tax?: string | null;
  readonly totalCharged?: string | null;
  readonly invoiceUrl?: string | null;
}

/**
 * Session-settled receipt (BAL-378 / ADR-1040 Lane 2) — a warm, retrospective note to the
 * company's billing admins that a consultation wrapped up and (when relevant) the extra time
 * settled to the card. Gender-neutral throughout; no urgency, no jargon.
 */
export function SessionSettledEmail({
  firstName = 'there',
  expertName,
  amount,
  settledOn,
  hadOverdraft,
  ctaUrl,
  baseUrl,
  taxLabel = null,
  tax = null,
  totalCharged = null,
  invoiceUrl = null,
}: Readonly<SessionSettledEmailProps>) {
  const heroHeading = hadOverdraft ? 'Extra time settled' : 'Your session wrapped up';
  const previewText = hadOverdraft
    ? `We settled ${amount} of extra time from your session with ${expertName}.`
    : `Your session with ${expertName} wrapped up within your balance.`;
  const settledLine =
    tax && totalCharged
      ? `A little extra time ran past your balance, so we settled ${amount} to your card. ${taxLabel ?? 'Tax'} of ${tax} was added on top, so ${totalCharged} was charged in total — nothing further to do.`
      : `A little extra time ran past your balance, so we settled ${amount} to your card — nothing further to do.`;
  const bodyLines = hadOverdraft
    ? [`Your session with ${expertName} on ${settledOn} wrapped up.`, settledLine]
    : [
        `Your session with ${expertName} on ${settledOn} wrapped up.`,
        'It stayed within your balance, so there was nothing extra to settle.',
      ];

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about your balance?"
    >
      <Title>{heroHeading}</Title>
      <Lead>A quick receipt for your records.</Lead>
      <Greeting firstName={firstName} />
      {bodyLines.map((line) => (
        <Paragraph key={line}>{line}</Paragraph>
      ))}
      <PrimaryButton href={ctaUrl}>View billing</PrimaryButton>
      {invoiceUrl && <SecondaryButton href={invoiceUrl}>Download your tax invoice</SecondaryButton>}
    </EmailShell>
  );
}
