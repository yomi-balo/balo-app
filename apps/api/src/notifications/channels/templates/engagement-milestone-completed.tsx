import { EmailShell, Greeting, Notice, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * BAL-332 (D2) — the delivering expert marked a milestone complete on a live
 * engagement; the client company owner is notified. Bespoke on `EmailShell` (NOT
 * `ProjectStatusEmail`, whose CTA href is hardwired to `/projects/{id}`): this email's
 * CTA deep-links to the delivery workspace `/engagements/{id}`. When the expert
 * captured a delivery note it renders VERBATIM in a success-tinted `Callout` (an
 * escaped React text node) — the trust artifact the client reviews against.
 */
export interface EngagementMilestoneCompletedClientEmailProps {
  readonly firstName: string;
  readonly actorExpertLabel: string;
  readonly milestoneTitle: string;
  readonly completedOn: string;
  readonly completionNote?: string;
  readonly completedCount: number;
  readonly totalCount: number;
  readonly engagementId: string;
  readonly baseUrl: string;
}

export function EngagementMilestoneCompletedClientEmail({
  firstName = 'there',
  actorExpertLabel = 'Your expert',
  milestoneTitle = 'a milestone',
  completedOn,
  completionNote,
  completedCount,
  totalCount,
  engagementId,
  baseUrl,
}: Readonly<EngagementMilestoneCompletedClientEmailProps>) {
  const hasNote = typeof completionNote === 'string' && completionNote.trim() !== '';
  const progressLine = `${completedCount} of ${totalCount} milestones are now complete.`;
  return (
    <EmailShell
      previewText={`${actorExpertLabel} marked '${milestoneTitle}' complete`}
      baseUrl={baseUrl}
      supportPrefix="Questions about this delivery?"
    >
      <Title>A milestone is delivered.</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{`${actorExpertLabel} marked '${milestoneTitle}' complete on ${completedOn}.`}</Paragraph>
      {hasNote && (
        <Notice tone="success" heading="Delivered">
          {completionNote as string}
        </Notice>
      )}
      <Paragraph>{progressLine}</Paragraph>
      <PrimaryButton href={`${baseUrl}/engagements/${engagementId}`}>
        View the delivery plan
      </PrimaryButton>
    </EmailShell>
  );
}
