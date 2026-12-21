import { OpsRequestEmail } from './project-status-email.js';

interface ProjectProposalReadyForReviewAdminEmailProps {
  readonly projectTitle: string;
  readonly projectRequestId: string;
  readonly relationshipId: string;
  readonly companyName: string;
  /** "{first} @ {agency}", or the first name alone for an independent expert. */
  readonly submitterLabel: string;
  readonly baseUrl: string;
  /** Set on a resubmission: the new version (≥2). */
  readonly version?: number;
}

/**
 * Balo staff email — a proposal (or an updated version) landed on a company nobody has joined
 * (BAL-720), so Balo reviews it and sends it on. One component for the submit and the resubmit; the
 * `version` prop switches the copy. REGISTER (pending-MJ): factual, gender-neutral; the expert by
 * name, the client by company. CTA opens the Send-to-client card for this proposal.
 */
export function ProjectProposalReadyForReviewAdminEmail({
  projectTitle = 'a project',
  projectRequestId,
  relationshipId,
  companyName = 'the client',
  submitterLabel = 'An expert',
  baseUrl,
  version,
}: Readonly<ProjectProposalReadyForReviewAdminEmailProps>) {
  const isUpdate = version !== undefined;
  const sent = isUpdate ? `an updated proposal (v${version})` : 'a proposal';
  return (
    <OpsRequestEmail
      previewText={`${isUpdate ? 'Updated proposal' : 'Proposal'} ready to review: ${projectTitle}`}
      baseUrl={baseUrl}
      heroHeading={
        isUpdate ? 'An updated proposal is ready to review.' : 'A proposal is ready to review.'
      }
      heroSubtext={`${submitterLabel} sent ${sent} for ${projectTitle}.`}
      bodyText={`Nobody at ${companyName} has joined Balo yet, so this one is waiting on you. Review it and send it to ${companyName}, or ask the expert to revise first.`}
      cardLabel={isUpdate ? 'Updated proposal' : 'Proposal'}
      projectTitle={projectTitle}
      companyName={companyName}
      summary=""
      calloutHeading="Ready to review"
      calloutText="Open the proposal to read it. Sending it is the approval, so check scope and price first."
      ctaLabel="Review the proposal"
      ctaHref={`${baseUrl}/projects/${projectRequestId}/proposal/${relationshipId}`}
      supportPrefix="Questions about this proposal?"
    />
  );
}
