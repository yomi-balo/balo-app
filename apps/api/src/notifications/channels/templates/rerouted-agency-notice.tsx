import type { ReactElement } from 'react';
import { EmailShell, Greeting, Notice, Paragraph, PrimaryButton, Title } from './email-kit.js';
import { reroutedCopyFor, reroutedExplanation, type ReroutedCopy } from './rerouted-notice.js';

interface ReroutedAgencyNoticeEmailProps {
  readonly firstName: string;
  readonly subject: string;
  readonly copy: ReroutedCopy;
  readonly explanation: string;
  readonly baseUrl: string;
}

/**
 * BAL-700 — the one email layout for every notice rerouted from a departed delivering expert to
 * the pinned agency's owners and admins. The words come from `REROUTED_NOTICE_COPY`.
 */
export function ReroutedAgencyNoticeEmail({
  firstName,
  subject,
  copy,
  explanation,
  baseUrl,
}: Readonly<ReroutedAgencyNoticeEmailProps>): ReactElement {
  return (
    <EmailShell previewText={subject} baseUrl={baseUrl} supportPrefix="Questions about this?">
      <Title>{copy.title}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{copy.body}</Paragraph>
      {(copy.details ?? []).map((line) => (
        <Paragraph key={line}>{line}</Paragraph>
      ))}
      {copy.callout ? (
        <Notice tone="neutral" heading={copy.callout.heading}>
          {copy.callout.text}
        </Notice>
      ) : null}
      <Notice tone="neutral" heading="Why this came to you">
        {explanation}
      </Notice>
      <PrimaryButton href={`${baseUrl}${copy.ctaPath}`}>{copy.ctaLabel}</PrimaryButton>
    </EmailShell>
  );
}

interface RenderedEmail {
  component: ReactElement;
  subject: string;
}

/** The agency-voiced email for a rerouted recipient, or `undefined` when the expert's applies. */
export function renderReroutedEmail(
  name: string,
  data: Record<string, unknown>,
  baseUrl: string
): RenderedEmail | undefined {
  const rerouted = reroutedCopyFor(name, data);
  if (rerouted === undefined) return undefined;
  const { copy, labels } = rerouted;
  const subject = copy.subject ?? copy.title;
  const recipientName = data.recipientName;
  return {
    component: (
      <ReroutedAgencyNoticeEmail
        firstName={typeof recipientName === 'string' ? recipientName : 'there'}
        subject={subject}
        copy={copy}
        explanation={reroutedExplanation(copy.state, labels)}
        baseUrl={baseUrl}
      />
    ),
    subject,
  };
}
