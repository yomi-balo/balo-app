import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';

/** The notice's wording, shared by the email and the in-app row so the two cannot drift. */
export function expertBookableOnCaseCopy(input: {
  readonly expertFirstName: string;
  readonly caseTitle: string;
}): { readonly subject: string; readonly emailBody: string; readonly inAppBody: string } {
  return {
    subject: `You can now book a call with ${input.expertFirstName}`,
    emailBody: `${input.expertFirstName} has set up bookings, so you can pick a time that suits you on ${input.caseTitle}.`,
    inAppBody: `Pick a time that suits you on ${input.caseTitle}.`,
  };
}

/** The case, opened at the booking picker, attributed to this notice for booking analytics. */
export function expertBookableOnCasePath(engagementId: string): string {
  return `/cases/${engagementId}?book=1&src=bookable_notice`;
}

export interface ExpertBookableOnCaseEmailProps {
  readonly firstName: string;
  readonly expertFirstName: string;
  readonly caseTitle: string;
  readonly bookUrl: string;
  readonly baseUrl: string;
}

/** TO A WAITING CLIENT when the expert they tried to reach can now be booked. */
export function ExpertBookableOnCaseEmail({
  firstName,
  expertFirstName,
  caseTitle,
  bookUrl,
  baseUrl,
}: Readonly<ExpertBookableOnCaseEmailProps>) {
  const copy = expertBookableOnCaseCopy({ expertFirstName, caseTitle });
  return (
    <EmailShell previewText={copy.subject} baseUrl={baseUrl}>
      <Title>{copy.subject}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{copy.emailBody}</Paragraph>
      <PrimaryButton href={bookUrl}>Book a call</PrimaryButton>
    </EmailShell>
  );
}
