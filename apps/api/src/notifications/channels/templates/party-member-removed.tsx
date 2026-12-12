import type { ReactElement } from 'react';
import { EmailShell, Greeting, Paragraph, Title } from './email-kit.js';

/**
 * BAL-690 — the removed person's email. Retrospective attribution: the person who acted is named
 * with "@ party" on first mention. The account stays open, so the copy says so plainly.
 */

export interface PartyMemberRemovedEmailProps {
  readonly firstName: string;
  readonly actorName: string;
  readonly partyName: string;
  readonly baseUrl: string;
}

export function PartyMemberRemovedEmail({
  firstName = 'there',
  actorName,
  partyName,
  baseUrl,
}: Readonly<PartyMemberRemovedEmailProps>): ReactElement {
  return (
    <EmailShell
      previewText={`You've been removed from ${partyName} on Balo`}
      baseUrl={baseUrl}
      supportPrefix="Questions about your access?"
    >
      <Title>{`You've been removed from ${partyName}`}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{`${actorName} @ ${partyName} removed you from the team.`}</Paragraph>
      <Paragraph>
        {`You no longer have access to ${partyName}'s cases, projects and credits. Your Balo account stays open and you can sign in as usual.`}
      </Paragraph>
      <Paragraph>
        {`If you think this is a mistake, ask ${actorName} or another admin at ${partyName} to invite you again.`}
      </Paragraph>
    </EmailShell>
  );
}
