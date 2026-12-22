import { EXPERT_MOVED_NOTE } from './case-opened-by-message-expert.js';
import { EmailShell, Greeting, Notice, Paragraph, PrimaryButton, Title } from './email-kit.js';
import { recipientDisplayZone } from './meeting-guest-emails.js';

/**
 * BAL-652 (copy sheet §2) — THE MISSED-CALL EMAIL, ONE COMPONENT FOR BOTH CALLEE SIDES.
 *
 * ⚠ THE SIDES DIFFER ONLY IN COPY, so they share one shell (two near-identical scaffolds would
 * be the duplication shape SonarCloud flags). The subject and body are composed by
 * {@link buildCallMissedCopy}, which the template registry calls, so the wording lives in one
 * place.
 *
 * ⚠ NAMING: the client is told the expert's first name; the expert is told the client company in
 * the subject and the person with their company in the body. Gender-neutral throughout.
 */

/**
 * `10:41 (Melbourne time)` — the call's local time in the RECIPIENT's zone, or `10:41 (UTC)` when
 * the zone is missing, invalid, UTC itself or has no city to name. Unparseable instant → `''`.
 *
 * ⚠ EXPLICIT ZONE, NEVER THE HOST'S: a worker's `TZ` is an accident of deployment.
 */
export function formatCallTimeForRecipient(
  iso: string,
  recipientTimezone: string | null | undefined
): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return '';
  }
  const display = recipientDisplayZone(recipientTimezone);
  const timeZone = display === null ? 'UTC' : display.zone;
  const label = display === null ? 'UTC' : `${display.city} time`;
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(at);
  return `${time} (${label})`;
}

export interface CallMissedCopyInput {
  readonly calleeSide: 'client' | 'expert';
  readonly callerFirstName: string;
  readonly callerCompanyName: string;
  readonly callerPersonLabel: string;
  readonly caseTitle: string;
  readonly time: string;
  /** Expert arm only: whether the expert can already be booked, which picks the next-step line. */
  readonly expertBookable?: boolean;
}

export interface CallMissedCopy {
  readonly subject: string;
  readonly body: string;
  /** Expert arm only: what the expert can do about it. */
  readonly nextStep?: string;
}

/** The email's subject and body for either callee side (copy sheet §2, verbatim). */
export function buildCallMissedCopy(input: Readonly<CallMissedCopyInput>): CallMissedCopy {
  const when = input.time.length > 0 ? ` at ${input.time}` : '';
  if (input.calleeSide === 'client') {
    return {
      subject: `You missed a call from ${input.callerFirstName}`,
      body: `${input.callerFirstName} tried to call you${when} about ${input.caseTitle}. Open the case to call back or book a time.`,
    };
  }
  const nextStep =
    input.expertBookable === true
      ? `Reply on Balo, or ask ${input.callerCompanyName} to book a time.`
      : `Reply on Balo, or connect your calendar so ${input.callerCompanyName} can book a time with you.`;
  return {
    subject: `You missed a call from ${input.callerPersonLabel}`,
    body: `${input.callerFirstName} tried to call you${when} about ${input.caseTitle}.`,
    nextStep,
  };
}

export interface CallMissedEmailProps {
  readonly firstName: string;
  readonly heading: string;
  readonly body: string;
  readonly caseUrl: string;
  readonly baseUrl: string;
  /** The button's label. */
  readonly buttonLabel: string;
  /** The client's message, quoted under {@link leftMessageHeading}. Absent when none was left. */
  readonly leftMessage?: string;
  readonly leftMessageHeading?: string;
  readonly nextStep?: string;
  /** True adds the "Balo has moved" note for an expert who has not signed in to the new platform. */
  readonly showMovedNote?: boolean;
}

export function CallMissedEmail({
  firstName,
  heading,
  body,
  caseUrl,
  baseUrl,
  buttonLabel,
  leftMessage,
  leftMessageHeading,
  nextStep,
  showMovedNote = false,
}: Readonly<CallMissedEmailProps>) {
  return (
    <EmailShell previewText={heading} baseUrl={baseUrl}>
      <Title>{heading}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{body}</Paragraph>
      {leftMessage === undefined ? null : (
        <Notice tone="neutral" heading={leftMessageHeading}>
          {leftMessage}
        </Notice>
      )}
      {nextStep === undefined ? null : <Paragraph>{nextStep}</Paragraph>}
      <PrimaryButton href={caseUrl}>{buttonLabel}</PrimaryButton>
      {showMovedNote ? <Notice tone="info">{EXPERT_MOVED_NOTE}</Notice> : null}
    </EmailShell>
  );
}
