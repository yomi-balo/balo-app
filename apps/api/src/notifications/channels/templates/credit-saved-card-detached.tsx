import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * Props for the saved-card-detached email (BAL-521 §3). All copy is PRE-BRANCHED by the
 * `credit-saved-card-detached` factory in `index.ts` — this component does no branching logic
 * beyond rendering what it is handed, matching the shipped `CreditTopupRequestedEmail` shape.
 */
export interface CreditSavedCardDetachedEmailProps {
  readonly firstName: string;
  /** Pre-branched on `source` — see DEC-8. */
  readonly headline: string;
  /** Pre-branched on `source` + whether the card label is known. */
  readonly leadSentence: string;
  /** '' is tolerated (the guard below still renders correctly) but the shipped
   *  `buildSavedCardDetachedCopy` factory never sends it — even the "already on Just notify
   *  me, so nothing else changed" branch is a sentence, never an empty string. */
  readonly consequence: string;
  readonly ctaUrl: string;
  readonly baseUrl: string;
}

/**
 * Saved-card-removed notice (BAL-521 §3) — to the company's MANAGE_BILLING holders, from EITHER
 * door: a teammate pressed Remove, or the bank/card provider detached it at Stripe. Warm,
 * factual, gender-neutral, non-adversarial — a card leaving the wallet is a fact to record, not
 * an alarm to raise. No money figure anywhere.
 */
export function CreditSavedCardDetachedEmail({
  firstName = 'there',
  headline,
  leadSentence,
  consequence,
  ctaUrl,
  baseUrl,
}: Readonly<CreditSavedCardDetachedEmailProps>) {
  const previewText = leadSentence;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about billing?"
    >
      <Title>{headline}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{leadSentence}</Paragraph>
      {consequence.length > 0 && <Paragraph>{consequence}</Paragraph>}
      <PrimaryButton href={ctaUrl}>Manage billing settings</PrimaryButton>
    </EmailShell>
  );
}
