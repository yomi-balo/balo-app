import { caseAwaitingReplyTags } from '@balo/shared/admin-alerts';
import { EmailShell, Paragraph, PrimaryButton, Title } from './email-kit.js';
import { formatCallTimeForRecipient } from './call-missed.js';

/** "{Client} @ {Company} tried to call {Expert} @ {Agency}": the subject and heading. */
export function callNoAnswerAdminHeading(input: {
  readonly callerPersonLabel: string;
  readonly calleeExpertLabel: string;
}): string {
  return `${input.callerPersonLabel} tried to call ${input.calleeExpertLabel}`;
}

export interface CallNoAnswerAdminEmailProps {
  readonly callerPersonLabel: string;
  readonly calleeExpertLabel: string;
  readonly caseTitle: string;
  /** ISO instant the ring started; shown in UTC, Balo staff being spread across zones. */
  readonly startedAtIso: string;
  readonly expertSignedIn: boolean;
  readonly expertHasCalendar: boolean;
  readonly expertHasVerifiedMobile: boolean;
  readonly caseUrl: string;
  readonly baseUrl: string;
}

/**
 * TO BALO STAFF on every client call to an expert that goes unanswered. It is sent at ring end, so
 * it cannot quote a message the client writes afterwards. The tags are the reasons the expert may
 * not have heard the call; only a tag that holds is shown.
 */
export function CallNoAnswerAdminEmail({
  callerPersonLabel,
  calleeExpertLabel,
  caseTitle,
  startedAtIso,
  expertSignedIn,
  expertHasCalendar,
  expertHasVerifiedMobile,
  caseUrl,
  baseUrl,
}: Readonly<CallNoAnswerAdminEmailProps>) {
  const heading = callNoAnswerAdminHeading({ callerPersonLabel, calleeExpertLabel });
  const time = formatCallTimeForRecipient(startedAtIso, null);
  const tags = caseAwaitingReplyTags({
    expertSignedIn,
    expertHasCalendar,
    expertHasVerifiedMobile,
  });
  const when =
    time.length > 0 ? `No answer at ${time} on ${caseTitle}.` : `No answer on ${caseTitle}.`;

  return (
    <EmailShell previewText={heading} baseUrl={baseUrl} supportPrefix="Something look wrong?">
      <Title>{heading}</Title>
      <Paragraph>{when}</Paragraph>
      {tags.length > 0 ? <Paragraph>{`Worth a look: ${tags.join(' · ')}`}</Paragraph> : null}
      <PrimaryButton href={caseUrl}>Open the case</PrimaryButton>
    </EmailShell>
  );
}
