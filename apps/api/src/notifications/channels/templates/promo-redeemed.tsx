import {
  EmailShell,
  FactRows,
  Greeting,
  Lead,
  Paragraph,
  PrimaryButton,
  Title,
} from './email-kit.js';

interface PromoRedeemedEmailProps {
  readonly firstName: string;
  readonly code: string;
  readonly grantedLabel: string;
  readonly companyName: string;
  readonly ctaUrl: string;
  readonly baseUrl: string;
}

/**
 * BAL-383 (ADR-1040) promo-redeemed confirmation. A warm, congratulatory, gender-neutral
 * milestone acknowledgment of an action the recipient personally took ("You redeemed
 * WELCOME50 — A$50.00 added to {companyName}"). It names the granted amount as a calm
 * fact — NO countdown, NO "spend it before it's gone" pressure. The Model-C hand-off
 * ("add a card when the balance runs out — nothing is charged until then") is stated
 * plainly, not urgently. `firstName` falls back to 'there' for a name-less recipient.
 */
export function PromoRedeemedEmail({
  firstName = 'there',
  code,
  grantedLabel,
  companyName,
  ctaUrl,
  baseUrl,
}: Readonly<PromoRedeemedEmailProps>) {
  const previewText = `${grantedLabel} in Balo credit is ready for ${companyName}.`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about your credit?"
    >
      <Title>You&apos;re all set 🎉</Title>
      <Lead>Your promo code is redeemed and the credit is ready.</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>
        Thanks for redeeming <strong>{code}</strong>. Here&apos;s what landed in your Balo balance:
      </Paragraph>
      <FactRows
        layout="stacked"
        rows={[{ label: `Added to ${companyName}`, value: grantedLabel }]}
      />
      <Paragraph>
        This is prepaid credit — there&apos;s no card needed and nothing to pay. Put it towards a
        project, a Quick Start, or a live consultation whenever you&apos;re ready.
      </Paragraph>
      <Paragraph>
        When your promo balance runs out, you can add a card to keep going — no charge until you
        choose to continue.
      </Paragraph>
      <PrimaryButton href={ctaUrl}>Find an expert</PrimaryButton>
    </EmailShell>
  );
}
