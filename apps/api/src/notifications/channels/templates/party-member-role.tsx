import { PartyJoinEmail } from './party-domain-join.js';

/**
 * Member role changes (BAL-684). The email COMPOSES the `PartyJoinEmail` shell, so only the copy
 * differs. Copy follows the retrospective-attribution rule: the person who acted is named with
 * "@ party" on first mention (`actorLabel`, hydrated by the resolver).
 */

/** Where the team list lives, per party type. */
export function partyMemberRolePath(partyType: unknown): string {
  return partyType === 'agency' ? '/expert/settings?tab=team' : '/settings/team';
}

/** What an admin can do, in the party's own terms. */
export function adminCapabilityLine(partyType: unknown): string {
  return partyType === 'agency'
    ? 'Manage the team and open all of its engagements.'
    : 'Manage the team, billing and how people join.';
}

/** The base-role noun with its article, for the demotion notice. */
export function baseRoleWithArticle(partyType: unknown): string {
  return partyType === 'agency' ? 'an expert' : 'a member';
}

export interface PartyMemberMadeAdminEmailProps {
  readonly firstName: string;
  readonly actorLabel: string;
  readonly partyName: string;
  readonly partyType?: unknown;
  /** Absolute URL of the party's team page. */
  readonly teamUrl: string;
  readonly baseUrl: string;
}

export function PartyMemberMadeAdminEmail({
  firstName = 'there',
  actorLabel,
  partyName,
  partyType,
  teamUrl,
  baseUrl,
}: Readonly<PartyMemberMadeAdminEmailProps>): ReturnType<typeof PartyJoinEmail> {
  return (
    <PartyJoinEmail
      firstName={firstName}
      previewText={`You're now an admin of ${partyName}`}
      heroHeading={`You're now an admin of ${partyName}`}
      heroSubtext="Your access has been upgraded."
      bodyText={`${actorLabel} made you an admin of ${partyName}.`}
      calloutHeading="What you can do now"
      calloutText={adminCapabilityLine(partyType)}
      supportPrefix="Questions about your access?"
      baseUrl={baseUrl}
      ctaLabel="Open your team"
      ctaHref={teamUrl}
    />
  );
}
