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
 * BAL-391 (ADR-1043) — an action item was assigned to a SIDE of the engagement; the
 * assigned side (the client company owner OR the delivering expert) is notified. ONE
 * component serves both rules — the greeting differs via the per-recipient `firstName`.
 * Bespoke on `EmailShell` (like `engagement-scope-changed`, NOT `ProjectStatusEmail`
 * whose CTA is hardwired to `/projects/{id}`): this email's CTA deep-links to the
 * delivery workspace `/engagements/{id}`. Copy is gender-neutral; `actorLabel` is the
 * retrospective person who assigned it; the due date (when set) reads as a helpful fact,
 * never a countdown. `actionItemBody` is PLAIN TEXT — capped for a tidy email body.
 */
export interface ActionItemAssignedEmailProps {
  readonly firstName: string;
  readonly projectTitle: string;
  readonly actorLabel: string;
  readonly actionItemBody: string;
  readonly dueOn?: string;
  readonly engagementId: string;
  readonly baseUrl: string;
}

const BODY_MAX_LENGTH = 280;

/** Cap the plain-text item body for a tidy email; append an ellipsis when truncated. */
function capBody(body: string): string {
  return body.length > BODY_MAX_LENGTH ? `${body.slice(0, BODY_MAX_LENGTH)}…` : body;
}

export function ActionItemAssignedEmail({
  firstName = 'there',
  projectTitle = 'your project',
  actorLabel = 'A teammate',
  actionItemBody = 'an action item',
  dueOn,
  engagementId,
  baseUrl,
}: Readonly<ActionItemAssignedEmailProps>) {
  const dueLine = dueOn ? ` It's noted for ${dueOn} — no rush.` : '';
  return (
    <EmailShell
      previewText={`${actorLabel} assigned you an action item`}
      baseUrl={baseUrl}
      supportPrefix="Questions about this?"
    >
      <Title>You have a new action item.</Title>
      <Lead>{projectTitle}</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>
        {`${actorLabel} assigned you an action item on ${projectTitle}.${dueLine}`}
      </Paragraph>
      <Notice heading="Action item">{capBody(actionItemBody)}</Notice>
      <PrimaryButton href={`${baseUrl}/engagements/${engagementId}`}>
        View the project
      </PrimaryButton>
    </EmailShell>
  );
}
