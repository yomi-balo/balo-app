import { EmailShell, Greeting, Notice, Paragraph, Title } from './email-kit.js';

/**
 * BAL-334 (D4) — Balo cancelled the engagement; BOTH the client company owner and
 * the delivering expert are notified (one component serves both rules — the name
 * greeting differs via the per-recipient `firstName`). Bespoke on `EmailShell` (like
 * `engagement-milestone-completed`): a calm, factual notice — the cancellation date
 * plus the recorded reason in its own styled block. Copy is verbatim ticket copy; no
 * decision CTA (the workspace deep-link lives on the in-app notice).
 */
export interface EngagementCancelledEmailProps {
  readonly firstName: string;
  readonly projectTitle: string;
  readonly cancelledOn: string;
  readonly reason: string;
  readonly baseUrl: string;
}

export function EngagementCancelledEmail({
  firstName = 'there',
  projectTitle = 'your project',
  cancelledOn,
  reason,
  baseUrl,
}: Readonly<EngagementCancelledEmailProps>) {
  return (
    <EmailShell previewText={`${projectTitle} has been cancelled`} baseUrl={baseUrl}>
      <Title>This engagement has been cancelled.</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{`Balo cancelled the engagement on ${cancelledOn}.`}</Paragraph>

      <Notice heading="Reason">{reason}</Notice>

      <Paragraph>Reply to this email or message Balo with any questions.</Paragraph>
    </EmailShell>
  );
}
