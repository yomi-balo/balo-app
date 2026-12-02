import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * BAL-624 — logged time took a milestone past its estimate on a time-and-materials project;
 * the client company owner is notified. Hours only: this email never states a rate or an
 * amount. The CTA deep-links to the delivery workspace `/engagements/{id}`.
 */
export interface EngagementMilestoneEstimateExceededClientEmailProps {
  readonly firstName: string;
  readonly actorExpertLabel: string;
  readonly milestoneTitle: string;
  readonly loggedHoursLabel: string;
  readonly estimatedHoursLabel: string;
  readonly engagementId: string;
  readonly baseUrl: string;
}

export function EngagementMilestoneEstimateExceededClientEmail({
  firstName = 'there',
  actorExpertLabel = 'Your expert',
  milestoneTitle = 'a milestone',
  loggedHoursLabel,
  estimatedHoursLabel,
  engagementId,
  baseUrl,
}: Readonly<EngagementMilestoneEstimateExceededClientEmailProps>) {
  return (
    <EmailShell
      previewText={`'${milestoneTitle}' has gone over its estimate`}
      baseUrl={baseUrl}
      supportPrefix="Questions about the hours?"
    >
      <Title>A milestone has gone over its estimate.</Title>
      <Greeting firstName={firstName} />
      <Paragraph>
        {`${actorExpertLabel} has logged ${loggedHoursLabel} against '${milestoneTitle}', over its ${estimatedHoursLabel} estimate. The time log on the milestone shows what the hours went on.`}
      </Paragraph>
      <PrimaryButton href={`${baseUrl}/engagements/${engagementId}`}>
        View the time log
      </PrimaryButton>
    </EmailShell>
  );
}
