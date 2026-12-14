import { caseAwaitingReplyTags } from '@balo/shared/admin-alerts';
import { personWithOrgLabel } from '@balo/shared/parties';
import { EmailShell, Lead, Notice, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * "{client}[ @ {company}] messaged {expert}[ @ {agency}]": the email subject and heading. A null
 * company (a personal workspace) leaves the client's name alone.
 */
export function caseOpenedByMessageAdminHeading(input: {
  readonly clientName: string;
  readonly clientCompanyName: string | null;
  readonly expertName: string;
  readonly expertAgencyName: string | null;
}): string {
  const clientWho = personWithOrgLabel(input.clientName, input.clientCompanyName);
  const expertWho = personWithOrgLabel(input.expertName, input.expertAgencyName);
  return `${clientWho} messaged ${expertWho}`;
}

export interface CaseOpenedByMessageAdminEmailProps {
  readonly clientName: string;
  readonly clientCompanyName: string | null;
  readonly expertName: string;
  readonly expertAgencyName: string | null;
  readonly caseTitle: string;
  readonly messagePreview: string;
  readonly expertSignedIn: boolean;
  readonly expertHasCalendar: boolean;
  readonly caseUrl: string;
  readonly baseUrl: string;
}

/**
 * TO BALO STAFF when a client opens a case by messaging an expert. The tags are the two reasons
 * the expert may not see or answer it soon; only a tag that holds is shown.
 */
export function CaseOpenedByMessageAdminEmail({
  clientName,
  clientCompanyName,
  expertName,
  expertAgencyName,
  caseTitle,
  messagePreview,
  expertSignedIn,
  expertHasCalendar,
  caseUrl,
  baseUrl,
}: Readonly<CaseOpenedByMessageAdminEmailProps>) {
  const heading = caseOpenedByMessageAdminHeading({
    clientName,
    clientCompanyName,
    expertName,
    expertAgencyName,
  });
  const tags = caseAwaitingReplyTags({ expertSignedIn, expertHasCalendar });

  return (
    <EmailShell previewText={heading} baseUrl={baseUrl} supportPrefix="Something look wrong?">
      <Title>{heading}</Title>
      <Lead>A new case opened with a message and no call booked.</Lead>
      <Notice tone="neutral" heading={caseTitle}>
        {messagePreview}
      </Notice>
      {tags.length > 0 ? <Paragraph>{`Worth a look: ${tags.join(' · ')}`}</Paragraph> : null}
      <PrimaryButton href={caseUrl}>Open case</PrimaryButton>
    </EmailShell>
  );
}
