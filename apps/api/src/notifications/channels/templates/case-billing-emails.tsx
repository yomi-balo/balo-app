import type { ReactElement } from 'react';
import { EmailShell, Greeting, Lead, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * BAL-399 (ADR-1040 / ADR-1043) — the shared "small receipt" email used by BOTH Case
 * billing-slice notices (`payment.charged` member receipt, `payout.recorded` expert earnings).
 * ONE parameterized component so the two receipts never duplicate their scaffold (SonarCloud
 * new-code duplication gate). Fee concealment is at the CALL SITE: each template passes only its
 * OWN-side figure in `bodyLines` — the member receipt never carries an expert figure, the expert
 * notice never carries the client charge/markup/margin.
 */

export interface CaseBillingReceiptEmailProps {
  readonly firstName: string;
  readonly previewText: string;
  readonly heading: string;
  readonly subtext: string;
  /** Own-side body lines ONLY — the counterparty figure is never passed here. */
  readonly bodyLines: readonly string[];
  readonly ctaLabel: string;
  readonly ctaUrl: string;
  readonly footerPrefix: string;
  readonly baseUrl: string;
}

/** A warm, retrospective single-figure receipt. Gender-neutral; no urgency, no jargon. */
export function CaseBillingReceiptEmail({
  firstName = 'there',
  previewText,
  heading,
  subtext,
  bodyLines,
  ctaLabel,
  ctaUrl,
  footerPrefix,
  baseUrl,
}: Readonly<CaseBillingReceiptEmailProps>): ReactElement {
  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl} supportPrefix={footerPrefix}>
      <Title>{heading}</Title>
      <Lead>{subtext}</Lead>
      <Greeting firstName={firstName} />
      {bodyLines.map((line) => (
        <Paragraph key={line}>{line}</Paragraph>
      ))}
      <PrimaryButton href={ctaUrl}>{ctaLabel}</PrimaryButton>
    </EmailShell>
  );
}
