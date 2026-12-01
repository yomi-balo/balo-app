import {
  EmailShell,
  Greeting,
  Lead,
  Notice,
  Paragraph,
  PrimaryButton,
  Title,
} from './email-kit.js';

/**
 * BAL-387 (ADR-1013 + ADR-1043) — a transcript recap is ready; the client company owner OR the
 * delivering expert is notified. ONE component serves both rules — the greeting differs via the
 * per-recipient `firstName`. Bespoke on `EmailShell` (like `action-item-assigned`, NOT
 * `ProjectStatusEmail`): the CTA deep-links to the MEETING RECAP `/meetings/{meetingId}`
 * (BAL-388 — re-pointed from `/engagements/{id}`, which was the closest thing that existed
 * before the recap page did; `meetingId` was already REQUIRED on the payload). Copy
 * is gender-neutral and carries NO money (fee-safe by construction). `summaryHeadline`, when
 * present, is a short plain-text one-liner of shared meeting context; `actionItemCount` reads as
 * a helpful fact, never a countdown.
 */
export interface RecapReadyEmailProps {
  readonly firstName: string;
  readonly summaryHeadline?: string;
  readonly actionItemCount: number;
  readonly meetingId: string;
  readonly baseUrl: string;
}

/** "1 action item" / "3 action items" / "" when there are none. */
function actionItemLine(count: number): string {
  if (count <= 0) {
    return '';
  }
  return count === 1
    ? '1 action item is ready to review.'
    : `${count} action items are ready to review.`;
}

export function RecapReadyEmail({
  firstName = 'there',
  summaryHeadline,
  actionItemCount,
  meetingId,
  baseUrl,
}: Readonly<RecapReadyEmailProps>) {
  const itemsLine = actionItemLine(actionItemCount);
  const itemsSuffix = itemsLine ? ` ${itemsLine}` : '';
  return (
    <EmailShell
      previewText="Your session recap is ready"
      baseUrl={baseUrl}
      supportPrefix="Questions about this?"
    >
      <Title>Your session recap is ready.</Title>
      <Lead>A summary and any follow-ups are waiting for you.</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>{`Your session summary is ready to read.${itemsSuffix}`}</Paragraph>
      {summaryHeadline ? <Notice heading="Summary">{summaryHeadline}</Notice> : null}
      <PrimaryButton href={`${baseUrl}/meetings/${meetingId}?from=notification`}>
        View the recap
      </PrimaryButton>
    </EmailShell>
  );
}
