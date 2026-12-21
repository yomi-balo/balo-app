import { ProjectStatusEmail, type ProjectEmailRecipientProps } from './project-status-email.js';

/** BAL-720: `invitedByBalo` swaps the client-asked copy for Balo's invite-to-propose copy. */
export interface ProjectProposalRequestedEmailProps extends ProjectEmailRecipientProps {
  readonly invitedByBalo?: boolean;
}

/**
 * Expert email — the client requested this expert's formal proposal (BAL-272 /
 * A5). A commit moment in the conversation, so it is email-worthy. CTA links to
 * the request-detail page where the proposal builder (A6) lives. Layout lives in
 * the shared `ProjectStatusEmail`; only copy varies. No client contact name in
 * the payload or template — contact gating stays server-side.
 */
export function ProjectProposalRequestedEmail({
  firstName = 'there',
  projectTitle = 'a project',
  projectRequestId,
  baseUrl,
  invitedByBalo = false,
}: Readonly<ProjectProposalRequestedEmailProps>) {
  if (invitedByBalo) {
    // pending-MJ
    return (
      <ProjectStatusEmail
        previewText={`${firstName}, Balo invited you to send a proposal: ${projectTitle}`}
        baseUrl={baseUrl}
        projectRequestId={projectRequestId}
        firstName={firstName}
        heroHeading="Balo invited you to send a proposal."
        heroSubtext="This one is open to you now."
        bodyText="Balo thinks you're a strong fit for this request and asked you to put together a formal proposal: scope, deliverables, and price. Open the request to build it."
        summaryLabel="Project request"
        projectTitle={projectTitle}
        calloutText="A sharp, specific proposal makes the next step easy. Lay out deliverables, assumptions, exclusions, terms and your payment schedule. Balo reviews it before it goes to the client."
        ctaLabel="Build your proposal"
        supportPrefix="Questions about proposals?"
      />
    );
  }
  return (
    <ProjectStatusEmail
      previewText={`${firstName}, the client wants your proposal: ${projectTitle}`}
      baseUrl={baseUrl}
      projectRequestId={projectRequestId}
      firstName={firstName}
      heroHeading="The client wants your proposal."
      heroSubtext="The conversation is turning into a commitment."
      bodyText="Good news — the client you've been talking with asked you to put together a formal proposal: scope, deliverables, and price. Open the conversation to build it."
      summaryLabel="Project request"
      projectTitle={projectTitle}
      calloutText="A sharp, specific proposal keeps the momentum you've built. Lay out deliverables, assumptions, exclusions, terms and your payment schedule — you can keep messaging and meeting while you build it."
      ctaLabel="Build your proposal"
      supportPrefix="Questions about proposals?"
    />
  );
}
