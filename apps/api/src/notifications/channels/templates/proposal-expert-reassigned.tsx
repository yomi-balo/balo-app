import type { ReactElement } from 'react';
import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';
import {
  proposalReassignedButtonLabel,
  proposalReassignedClientBody,
  proposalReassignedClientHeadline,
  proposalReassignedExpertBody,
  proposalReassignedExpertHeadline,
  proposalReassignedOwnerBody,
  proposalReassignedOwnerHeadline,
  type ProposalReassignedFields,
} from './proposal-expert-reassigned-copy.js';

/**
 * Emails for an agency handing a departed expert's open proposal to a teammate. `…ClientEmail`
 * goes to the client side (the company's owners and admins plus the live bookers); `…ExpertEmail`
 * goes to the expert who takes over, and is skipped when they assigned themselves.
 */

export interface ProposalExpertReassignedEmailProps extends ProposalReassignedFields {
  readonly firstName: string;
  readonly requestUrl: string;
  readonly baseUrl: string;
}

export function ProposalExpertReassignedClientEmail({
  firstName = 'there',
  requestUrl,
  baseUrl,
  ...fields
}: Readonly<ProposalExpertReassignedEmailProps>): ReactElement {
  const headline = proposalReassignedClientHeadline(fields);
  return (
    <EmailShell previewText={headline} baseUrl={baseUrl}>
      <Title>{headline}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{proposalReassignedClientBody(fields)}</Paragraph>
      <PrimaryButton href={requestUrl}>{proposalReassignedButtonLabel(fields)}</PrimaryButton>
    </EmailShell>
  );
}

export function ProposalExpertReassignedExpertEmail({
  firstName = 'there',
  requestUrl,
  baseUrl,
  ...fields
}: Readonly<ProposalExpertReassignedEmailProps>): ReactElement {
  const headline = proposalReassignedExpertHeadline(fields);
  return (
    <EmailShell previewText={headline} baseUrl={baseUrl}>
      <Title>{headline}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{proposalReassignedExpertBody(fields)}</Paragraph>
      <PrimaryButton href={requestUrl}>{proposalReassignedButtonLabel(fields)}</PrimaryButton>
    </EmailShell>
  );
}

/**
 * Goes to the request's Balo owner when the handover revoked a link the Balo team sent, or when
 * nobody has joined the client company yet.
 */
export function ProposalExpertReassignedOwnerEmail({
  firstName = 'there',
  requestUrl,
  baseUrl,
  ...fields
}: Readonly<ProposalExpertReassignedEmailProps>): ReactElement {
  const headline = proposalReassignedOwnerHeadline(fields);
  return (
    <EmailShell previewText={headline} baseUrl={baseUrl}>
      <Title>{headline}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{proposalReassignedOwnerBody(fields)}</Paragraph>
      <PrimaryButton href={requestUrl}>{proposalReassignedButtonLabel(fields)}</PrimaryButton>
    </EmailShell>
  );
}
