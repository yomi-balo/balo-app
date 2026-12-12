import type { ReactElement } from 'react';
import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';
import { departureHandoverLine } from './party-agency-departure-copy.js';

/**
 * BAL-685 — emails for an agency member's departure.
 * `PartyAgencyMemberRemovedEmail` goes to the removed person (retrospective attribution: the actor
 * is named with "@ party" on first mention); `PartyMemberLeftEmail` goes to the agency's admins.
 */

export interface PartyAgencyMemberRemovedEmailProps {
  readonly firstName: string;
  readonly actorName: string;
  readonly partyName: string;
  readonly loginRetired: boolean;
  readonly hadExpertProfile: boolean;
  /** The profile linked to this agency moved to the person's own agency-of-one. */
  readonly continuesSolo: boolean;
  readonly baseUrl: string;
}

function removedFollowUp({
  partyName,
  loginRetired,
  hadExpertProfile,
  continuesSolo,
}: Pick<
  PartyAgencyMemberRemovedEmailProps,
  'partyName' | 'loginRetired' | 'hadExpertProfile' | 'continuesSolo'
>): string {
  if (loginRetired && hadExpertProfile) {
    return `The login on this email has stopped working because it belongs to ${partyName}. Your Balo approval, expertise and ratings are still yours: create an account with a personal email, then ask Balo support to move them across.`;
  }
  if (loginRetired) {
    return `The login on this email has stopped working because it belongs to ${partyName}. To keep using Balo, create an account with a personal email.`;
  }
  if (continuesSolo) {
    return 'You can keep signing in as usual and carry on as an independent expert, with your approval, expertise and ratings. Add your payout details in Expert Settings to appear in search again.';
  }
  return 'Your Balo account stays open and you can sign in as usual.';
}

export function PartyAgencyMemberRemovedEmail({
  firstName = 'there',
  actorName,
  partyName,
  loginRetired,
  hadExpertProfile,
  continuesSolo,
  baseUrl,
}: Readonly<PartyAgencyMemberRemovedEmailProps>): ReactElement {
  return (
    <EmailShell
      previewText={`You've been removed from ${partyName} on Balo`}
      baseUrl={baseUrl}
      supportPrefix="Questions about your access?"
    >
      <Title>{`You've been removed from ${partyName}`}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>
        {`${actorName} @ ${partyName} removed you from the team. You no longer have access to ${partyName}'s clients, cases and projects.`}
      </Paragraph>
      <Paragraph>
        {removedFollowUp({ partyName, loginRetired, hadExpertProfile, continuesSolo })}
      </Paragraph>
    </EmailShell>
  );
}

export interface PartyMemberLeftEmailProps {
  readonly firstName: string;
  readonly leaverName: string;
  readonly partyName: string;
  readonly liveWorkCount: number;
  readonly teamUrl: string;
  readonly baseUrl: string;
}

export function PartyMemberLeftEmail({
  firstName = 'there',
  leaverName,
  partyName,
  liveWorkCount,
  teamUrl,
  baseUrl,
}: Readonly<PartyMemberLeftEmailProps>): ReactElement {
  const headline = `${leaverName} left ${partyName}`;
  return (
    <EmailShell previewText={headline} baseUrl={baseUrl}>
      <Title>{headline}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{departureHandoverLine(liveWorkCount)}</Paragraph>
      <PrimaryButton href={teamUrl}>Open the Team tab</PrimaryButton>
    </EmailShell>
  );
}
