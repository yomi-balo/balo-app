import { personWithOrgLabel } from '@balo/shared/parties';
import { EmailShell, Greeting, Notice, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * Shown to an expert who has never signed in to the new platform. Verbatim product copy: the
 * sign-in code it promises is the email-code path on the sign-in modal.
 */
export const EXPERT_MOVED_NOTE =
  "Balo has moved to a new platform. Your profile, reviews and history came with you. The first time you sign in, we'll email a sign-in code to this address. No password needed.";

const EXPERT_SUPPORT_LINE =
  "You're getting this because you're an approved expert on Balo. Replies to clients happen on Balo so your conversation and any calls stay in one place.";

/**
 * The email subject and heading: retrospective copy names the person with "@ company". A null
 * company (a personal workspace) leaves the person's name alone.
 */
export function caseOpenedByMessageExpertHeading(
  clientName: string,
  clientCompanyName: string | null
): string {
  return `${personWithOrgLabel(clientName, clientCompanyName)} sent you a message`;
}

export interface CaseOpenedByMessageExpertEmailProps {
  readonly firstName: string;
  readonly clientName: string;
  readonly clientCompanyName: string | null;
  readonly caseTitle: string;
  /** Plain text, at most 160 characters; the publisher has already cut it. */
  readonly messagePreview: string;
  /** False adds the "Balo has moved" note. */
  readonly expertSignedIn: boolean;
  readonly caseUrl: string;
  readonly baseUrl: string;
}

/**
 * TO THE EXPERT when a client opens a case by messaging them. This is the only notice of that
 * message: the opening message publishes no ordinary new-message event.
 *
 * ⚠ NO FEES, NO RATES. The CTA is the case URL, so a first sign-in lands in the case rather than
 * on the dashboard.
 */
export function CaseOpenedByMessageExpertEmail({
  firstName = 'there',
  clientName,
  clientCompanyName,
  caseTitle,
  messagePreview,
  expertSignedIn,
  caseUrl,
  baseUrl,
}: Readonly<CaseOpenedByMessageExpertEmailProps>) {
  const heading = caseOpenedByMessageExpertHeading(clientName, clientCompanyName);

  return (
    <EmailShell previewText={heading} baseUrl={baseUrl} supportLine={EXPERT_SUPPORT_LINE}>
      <Title>{heading}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>A client found you on Balo and wants to talk.</Paragraph>
      <Notice tone="neutral" heading={caseTitle}>
        {messagePreview}
      </Notice>
      <PrimaryButton href={caseUrl}>Reply on Balo</PrimaryButton>
      {expertSignedIn ? null : <Notice tone="info">{EXPERT_MOVED_NOTE}</Notice>}
    </EmailShell>
  );
}
