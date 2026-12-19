import { Fragment, type ReactElement, type ReactNode } from 'react';
import { EmailShell, FactRows, Paragraph, SmallNote, Title } from './email-kit.js';

interface ContactMessageSubmittedEmailProps {
  readonly previewText: string;
  readonly topicLabel: string;
  readonly senderName: string;
  readonly senderEmail: string;
  readonly company: string | null;
  readonly message: string;
  readonly baseUrl: string;
}

/**
 * Renders the message with its line breaks intact: an HTML paragraph collapses a bare `\n`, so the
 * lines are joined with `<br />`. Keyed by the line's character offset, which is unique even for
 * repeated or blank lines. The text goes in as a React child, so it is escaped, never injected.
 */
function messageLines(message: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const line of message.split(/\r\n|\r|\n/)) {
    if (offset > 0) {
      nodes.push(<br key={`br-${offset}`} />);
    }
    nodes.push(<Fragment key={`line-${offset}`}>{line}</Fragment>);
    offset += line.length + 1;
  }
  return nodes;
}

/**
 * BAL-717 — the internal "someone used the contact form" email, sent to the contact inbox. The
 * adapter sets the From display name to the sender and Reply-To to their address, so a reply goes
 * straight back to them.
 */
export function ContactMessageSubmittedEmail({
  previewText,
  topicLabel,
  senderName,
  senderEmail,
  company,
  message,
  baseUrl,
}: Readonly<ContactMessageSubmittedEmailProps>): ReactElement {
  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportLine={`Reply to this email to answer ${senderName} directly.`}
    >
      <Title>New contact message</Title>
      <FactRows
        rows={[
          { label: 'Topic', value: topicLabel },
          { label: 'Name', value: senderName },
          { label: 'Email', value: senderEmail },
          { label: 'Company', value: company ?? 'Not given' },
        ]}
      />
      <SmallNote>Message</SmallNote>
      <Paragraph>{messageLines(message)}</Paragraph>
    </EmailShell>
  );
}
