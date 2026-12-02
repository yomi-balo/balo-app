import { EmailShell, Greeting, Lead, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * BAL-333 (D3) — the delivering expert changed the delivery plan (added / edited /
 * removed a milestone) on a live engagement; the client company owner is notified.
 * Bespoke on `EmailShell` (like `engagement-milestone-completed`, NOT `ProjectStatusEmail`
 * whose CTA href is hardwired to `/projects/{id}`): this email's CTA deep-links to the
 * delivery workspace `/engagements/{id}`. The client is TOLD, not asked — the body states
 * plainly that the project price is unchanged. `changeSummary` is the pre-computed,
 * change-kind-agnostic phrase ("added 'X'" / "revised 'Y'" / "removed 'Z'").
 */
export interface EngagementScopeChangedClientEmailProps {
  readonly firstName: string;
  readonly actorExpertLabel: string;
  readonly changeSummary: string;
  readonly changeDetail?: string;
  readonly projectTitle: string;
  readonly engagementId: string;
  readonly baseUrl: string;
}

export function EngagementScopeChangedClientEmail({
  firstName = 'there',
  actorExpertLabel = 'Your expert',
  changeSummary = 'updated a milestone',
  changeDetail,
  projectTitle = 'your project',
  engagementId,
  baseUrl,
}: Readonly<EngagementScopeChangedClientEmailProps>) {
  return (
    <EmailShell
      previewText={`${actorExpertLabel} updated the delivery plan`}
      baseUrl={baseUrl}
      supportPrefix="Questions about this change?"
    >
      <Title>The delivery plan changed.</Title>
      <Lead>{projectTitle}</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>
        {`${actorExpertLabel} updated the delivery plan: ${changeSummary}. The project price is unchanged.`}
      </Paragraph>
      {changeDetail !== undefined && <Paragraph>{`What changed: ${changeDetail}`}</Paragraph>}
      <PrimaryButton href={`${baseUrl}/engagements/${engagementId}`}>
        View the delivery plan
      </PrimaryButton>
    </EmailShell>
  );
}
