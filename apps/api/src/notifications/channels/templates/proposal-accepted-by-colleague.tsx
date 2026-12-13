import { EmailShell, Greeting, Lead, Notice, Paragraph, Title } from './email-kit.js';

interface ProposalAcceptedByColleagueEmailProps {
  readonly contactFirstName: string;
  readonly acceptorName: string;
  readonly expertName: string;
  readonly companyName: string;
  readonly proposalTitle: string;
  readonly baseUrl: string;
}

/**
 * BAL-696 — sent to the proposal's contact while they hold no account in the company, when a
 * colleague accepted it. External `email_address` path, so the greeting uses the contact's own
 * first name from the payload. The acceptor is named as a retrospective person (gender-neutral).
 * There is no link: only the token hash exists server-side, so the email points the contact back
 * to the link in their original proposal email. Once the contact holds the company they are told
 * in-app instead.
 */
export function ProposalAcceptedByColleagueEmail({
  contactFirstName,
  acceptorName,
  expertName,
  companyName,
  proposalTitle,
  baseUrl,
}: Readonly<ProposalAcceptedByColleagueEmailProps>) {
  const previewText = `${acceptorName} accepted ${expertName}'s proposal for ${companyName}.`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about this proposal?"
    >
      <Title>Your proposal was accepted</Title>
      <Lead>{`${acceptorName} accepted it for ${companyName}.`}</Lead>
      <Greeting firstName={contactFirstName} />
      <Paragraph>
        Good news: {acceptorName} accepted <strong>{proposalTitle}</strong> from {expertName} on
        behalf of {companyName}. The work can get started, and there&apos;s nothing you need to do.
      </Paragraph>
      <Notice tone="info" heading="Follow the project">
        Use the link in your proposal email to sign in and follow the project.
      </Notice>
    </EmailShell>
  );
}
