import { EmailShell, Greeting, Notice, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * BAL-631 — a project one of the agency's experts was delivering was cancelled; the agency's
 * owners and admins are notified. Same structure as `engagement-cancelled.tsx`, but written for
 * the agency (names the delivering expert and client, makes no billing or milestone claim) and
 * its CTA deep-links to the delivery workspace with `?from=agency` so the back link returns to
 * the Agency lens. The optional names drop their clauses, and the recorded reason its block, when the publisher omitted them.
 */
export interface EngagementCancelledAgencyEmailProps {
  readonly firstName: string;
  readonly projectTitle: string;
  readonly cancelledOn: string;
  readonly engagementId: string;
  readonly baseUrl: string;
  readonly deliveringExpertName?: string;
  readonly deliveringAgencyName?: string;
  readonly clientCompanyName?: string;
  readonly actorLabel?: string;
  readonly reason?: string;
}

/** The email's preheader: who was delivering, and at which agency when both are known. */
function buildPreheader(
  projectTitle: string,
  expert: string | undefined,
  agency: string | undefined
): string {
  if (expert && agency) return `Delivered by ${expert} at ${agency}.`;
  if (expert) return `Delivered by ${expert}.`;
  return `${projectTitle} has been cancelled`;
}

/**
 * Line 2 of the body. The deliverer and client clauses are joined into one optional phrase, so no
 * combination leaves a stray comma: "'X' was cancelled", "'X' for C was cancelled",
 * "'X', the project P was delivering, was cancelled" or "... delivering for C, was cancelled".
 */
function buildBodyLine(props: Readonly<EngagementCancelledAgencyEmailProps>): string {
  const { projectTitle, cancelledOn, deliveringExpertName, clientCompanyName, actorLabel } = props;
  const forClient = clientCompanyName ? ` for ${clientCompanyName}` : '';
  const leadIn = deliveringExpertName
    ? `, the project ${deliveringExpertName} was delivering${forClient},`
    : forClient;
  const cancelledBy = actorLabel ? ` It was cancelled by ${actorLabel}.` : '';
  return `'${projectTitle}'${leadIn} was cancelled on ${cancelledOn}.${cancelledBy}`;
}

export function EngagementCancelledAgencyEmail(
  props: Readonly<EngagementCancelledAgencyEmailProps>
): React.JSX.Element {
  const { firstName, projectTitle, engagementId, baseUrl, deliveringAgencyName, reason } = props;
  const agencyLabel = deliveringAgencyName ?? 'your agency';
  return (
    <EmailShell
      previewText={buildPreheader(projectTitle, props.deliveringExpertName, deliveringAgencyName)}
      baseUrl={baseUrl}
      supportPrefix="Questions about this cancellation?"
    >
      <Title>This project has been cancelled.</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{buildBodyLine(props)}</Paragraph>
      {reason && <Notice heading="Reason">{reason}</Notice>}
      <Paragraph>
        {`Nothing more is needed from ${agencyLabel} unless you'd like to follow up with the team.`}
      </Paragraph>
      <PrimaryButton href={`${baseUrl}/engagements/${engagementId}?from=agency`}>
        View the project
      </PrimaryButton>
    </EmailShell>
  );
}
