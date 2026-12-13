import type { ReactElement } from 'react';
import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';
import {
  reassignedClientBody,
  reassignedClientHeadline,
  reassignedExpertBody,
  reassignedExpertHeadline,
  type ReassignedFields,
} from './engagement-expert-reassigned-copy.js';

/**
 * Emails for an agency handing an engagement to a different expert. `…ClientEmail` goes to the
 * client side (the company's owners and admins plus the live bookers); `…ExpertEmail` goes to the
 * expert who takes over, and is skipped when they assigned themselves.
 */

export interface EngagementExpertReassignedEmailProps extends ReassignedFields {
  readonly firstName: string;
  readonly workUrl: string;
  readonly baseUrl: string;
}

export function EngagementExpertReassignedClientEmail({
  firstName = 'there',
  workUrl,
  baseUrl,
  ...fields
}: Readonly<EngagementExpertReassignedEmailProps>): ReactElement {
  const headline = reassignedClientHeadline(fields);
  return (
    <EmailShell previewText={headline} baseUrl={baseUrl}>
      <Title>{headline}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{reassignedClientBody(fields)}</Paragraph>
      <PrimaryButton href={workUrl}>{`Open ${fields.title}`}</PrimaryButton>
    </EmailShell>
  );
}

export function EngagementExpertReassignedExpertEmail({
  firstName = 'there',
  workUrl,
  baseUrl,
  ...fields
}: Readonly<EngagementExpertReassignedEmailProps>): ReactElement {
  const headline = reassignedExpertHeadline(fields);
  return (
    <EmailShell previewText={headline} baseUrl={baseUrl}>
      <Title>{headline}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{reassignedExpertBody(fields)}</Paragraph>
      <PrimaryButton href={workUrl}>{`Open ${fields.title}`}</PrimaryButton>
    </EmailShell>
  );
}
