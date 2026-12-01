import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * BAL-626 — someone other than a time entry's author edited or removed it; the author is
 * told. Facts only, no blame. The CTA deep-links to the delivery workspace `/engagements/{id}`.
 */
export interface EngagementTimeEntryChangedEmailProps {
  readonly firstName: string;
  readonly actorExpertLabel: string;
  readonly change: 'edited' | 'removed';
  readonly projectTitle: string;
  readonly workedOnLabel: string;
  readonly hoursLabel: string;
  readonly engagementId: string;
  readonly baseUrl: string;
}

/** "3 hrs" → "3-hour" so the label reads as an adjective; any other shape passes through. */
export function hoursAsAdjective(hoursLabel: string): string {
  return hoursLabel.replace(/\s*(?:hrs?|hours?)$/i, '-hour');
}

/** The one-sentence account of the change, shared by the email body and the in-app body. */
export function timeEntryChangedSentence(args: {
  readonly actor: string;
  readonly change: 'edited' | 'removed';
  readonly workedOnLabel: string;
  readonly hoursLabel: string;
  readonly projectTitle: string;
}): string {
  const { actor, change, workedOnLabel, hoursLabel, projectTitle } = args;
  return change === 'removed'
    ? `${actor} removed your ${hoursAsAdjective(hoursLabel)} entry for ${workedOnLabel} on ${projectTitle}.`
    : `${actor} changed your entry for ${workedOnLabel} to ${hoursLabel} on ${projectTitle}.`;
}

export function EngagementTimeEntryChangedEmail({
  firstName = 'there',
  actorExpertLabel = 'Someone on your team',
  change,
  projectTitle = 'your project',
  workedOnLabel,
  hoursLabel,
  engagementId,
  baseUrl,
}: Readonly<EngagementTimeEntryChangedEmailProps>) {
  const removed = change === 'removed';
  return (
    <EmailShell
      previewText={`${actorExpertLabel} ${removed ? 'removed' : 'changed'} one of your time entries`}
      baseUrl={baseUrl}
      supportPrefix="Questions about your hours?"
    >
      <Title>{removed ? 'A time entry was removed.' : 'A time entry was changed.'}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>
        {timeEntryChangedSentence({
          actor: actorExpertLabel,
          change,
          workedOnLabel,
          hoursLabel,
          projectTitle,
        })}
      </Paragraph>
      <PrimaryButton href={`${baseUrl}/engagements/${engagementId}`}>
        View the time log
      </PrimaryButton>
    </EmailShell>
  );
}
