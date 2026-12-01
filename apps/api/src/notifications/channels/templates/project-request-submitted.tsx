import {
  EmailShell,
  FactRows,
  Greeting,
  Lead,
  Notice,
  Paragraph,
  PrimaryButton,
  Title,
} from './email-kit.js';
import { buildSelectionSummary } from './shared.js';

// ── Template ─────────────────────────────────────────────────────

interface ProjectRequestSubmittedEmailProps {
  readonly firstName: string;
  readonly projectTitle: string;
  readonly baseUrl: string;
  readonly tagCount?: number;
  readonly productCount?: number;
  readonly documentCount?: number;
  // BAL-589 — set only when the request was converted from a case. Replaces the generic
  // lead line with "{clientName} wants to turn {sourceCaseTitle} into a project."
  readonly sourceCaseTitle?: string;
  readonly clientName?: string;
}

export function ProjectRequestSubmittedEmail({
  firstName = 'there',
  projectTitle = 'a new project',
  baseUrl,
  tagCount = 0,
  productCount = 0,
  documentCount = 0,
  sourceCaseTitle,
  clientName,
}: Readonly<ProjectRequestSubmittedEmailProps>) {
  const previewText = `${firstName}, you have a new project request: ${projectTitle}`;
  const summary = buildSelectionSummary({ tagCount, productCount, documentCount });
  const leadLine = sourceCaseTitle
    ? `${clientName ?? 'A client'} wants to turn ${sourceCaseTitle} into a project.`
    : 'A client wants to work with you.';

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about this request?"
    >
      <Title>{firstName}, you have a new project request.</Title>
      <Lead>{leadLine}</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>
        A client has sent you a project request through your Balo profile. Review the details and
        reply with a scoped proposal to get the conversation started.
      </Paragraph>

      <FactRows
        layout="stacked"
        rows={[
          {
            label: 'Project request',
            value: projectTitle,
            details: summary ? [summary] : undefined,
          },
        ]}
      />

      <Notice tone="neutral" heading="What happens next">
        Open your dashboard to read the full brief, then reply with a scoped proposal. The faster
        you respond, the more likely the client is to move forward.
      </Notice>

      <PrimaryButton href={`${baseUrl}/dashboard`}>Review request</PrimaryButton>
    </EmailShell>
  );
}
