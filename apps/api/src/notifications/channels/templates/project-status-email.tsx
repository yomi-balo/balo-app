import type { ReactElement } from 'react';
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

/**
 * ⚠ THE SHARED BODY FOR THE OPS/INTERNAL REQUEST EMAILS (`project-match-requested`,
 * `project-request-submitted-admin`). The two callers differ ONLY in copy and CTA href, and
 * duplicating the layout put SonarCloud's new-code duplication well over its 3% gate.
 *
 * ⚠ COPY IS NOT SHARED, ONLY LAYOUT. The two emails say materially different things — one is an
 * UNROUTED brief needing a match, the other a DIRECT request needing triage — and collapsing
 * them into one message would tell Balo the wrong thing about half its requests. Every string
 * is a prop for exactly that reason.
 *
 * ⚠ `ctaHref` is passed whole, not built from an id: these CTAs point at ops surfaces
 * (`/projects?lens=admin`), not at `/projects/{id}` the way `ProjectStatusEmail` does.
 */
export interface OpsRequestEmailProps {
  readonly previewText: string;
  readonly baseUrl: string;
  readonly heroHeading: string;
  readonly heroSubtext: string;
  readonly bodyText: string;
  readonly cardLabel: string;
  readonly projectTitle: string;
  readonly companyName: string;
  /** `buildSelectionSummary(...)` output, or an empty string to omit the line. */
  readonly summary: string;
  readonly calloutHeading: string;
  readonly calloutText: string;
  readonly ctaLabel: string;
  readonly ctaHref: string;
  readonly supportPrefix: string;
}

export function OpsRequestEmail({
  previewText,
  baseUrl,
  heroHeading,
  heroSubtext,
  bodyText,
  cardLabel,
  projectTitle,
  companyName,
  summary,
  calloutHeading,
  calloutText,
  ctaLabel,
  ctaHref,
  supportPrefix,
}: Readonly<OpsRequestEmailProps>): ReactElement {
  const details = [`From ${companyName}`, ...(summary ? [summary] : [])];
  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl} supportPrefix={supportPrefix}>
      <Title>{heroHeading}</Title>
      <Lead>{heroSubtext}</Lead>
      <Greeting firstName="team" />
      <Paragraph>{bodyText}</Paragraph>
      <FactRows layout="stacked" rows={[{ label: cardLabel, value: projectTitle, details }]} />
      <Notice heading={calloutHeading}>{calloutText}</Notice>
      <PrimaryButton href={ctaHref}>{ctaLabel}</PrimaryButton>
    </EmailShell>
  );
}

/** Recipient/project props shared by the A2 project notification emails. */
export interface ProjectEmailRecipientProps {
  readonly firstName: string;
  readonly projectTitle: string;
  readonly projectRequestId: string;
  readonly baseUrl: string;
}

interface ProjectStatusEmailProps {
  readonly previewText: string;
  readonly baseUrl: string;
  readonly projectRequestId: string;
  readonly firstName: string;
  readonly heroHeading: string;
  readonly heroSubtext: string;
  readonly bodyText: string;
  readonly summaryLabel: string;
  readonly projectTitle: string;
  readonly calloutText: string;
  readonly ctaLabel: string;
  readonly supportPrefix: string;
}

/**
 * Shared body for the A2 project-status notification emails (exploratory requested, expert
 * invited): a title and lead, a labelled project summary, a "what happens next" notice, and a CTA
 * linking to the request-detail page. Only the copy varies between callers.
 */
export function ProjectStatusEmail({
  previewText,
  baseUrl,
  projectRequestId,
  firstName,
  heroHeading,
  heroSubtext,
  bodyText,
  summaryLabel,
  projectTitle,
  calloutText,
  ctaLabel,
  supportPrefix,
}: Readonly<ProjectStatusEmailProps>): ReactElement {
  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl} supportPrefix={supportPrefix}>
      <Title>{heroHeading}</Title>
      <Lead>{heroSubtext}</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>{bodyText}</Paragraph>
      <FactRows layout="stacked" rows={[{ label: summaryLabel, value: projectTitle }]} />
      <Notice heading="What happens next">{calloutText}</Notice>
      <PrimaryButton href={`${baseUrl}/projects/${projectRequestId}`}>{ctaLabel}</PrimaryButton>
    </EmailShell>
  );
}
