import type { ReactElement } from 'react';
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
 * Domain auto-join emails (BAL-345). One parametrised body shared by all four
 * events so the shells stay in lockstep and Sonar's new-code duplication gate
 * (>3%) stays green — only the copy (and the optional CTA) vary. Bespoke on
 * the kit `EmailShell` (NOT `ProjectStatusEmail`, whose CTA is hardwired): the
 * approve/decline/member-joined variants have no project link.
 *
 * `firstName` is the RECIPIENT's own name (the admin for the two admin-facing
 * events; the requester for approve/decline), supplied by the email adapter's
 * `recipientName`. `actorName` is the SUBJECT (joiner/requester), threaded from
 * the resolver-hydrated `data.user`.
 */

export interface PartyJoinEmailProps {
  readonly firstName: string;
  readonly previewText: string;
  readonly heroHeading: string;
  readonly heroSubtext: string;
  readonly bodyText: string;
  readonly calloutHeading: string;
  readonly calloutText: string;
  readonly supportPrefix: string;
  readonly baseUrl: string;
  /** Optional CTA — the two admin-facing variants link to the team page. */
  readonly ctaLabel?: string;
  readonly ctaHref?: string;
}

export function PartyJoinEmail({
  firstName = 'there',
  previewText,
  heroHeading,
  heroSubtext,
  bodyText,
  calloutHeading,
  calloutText,
  supportPrefix,
  baseUrl,
  ctaLabel,
  ctaHref,
}: Readonly<PartyJoinEmailProps>): ReactElement {
  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl} supportPrefix={supportPrefix}>
      <Title>{heroHeading}</Title>
      <Lead>{heroSubtext}</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>{bodyText}</Paragraph>
      <Notice heading={calloutHeading}>{calloutText}</Notice>
      {ctaLabel && ctaHref ? <PrimaryButton href={ctaHref}>{ctaLabel}</PrimaryButton> : null}
    </EmailShell>
  );
}

/** Names of the two "sides" of a domain-join email. */
export interface PartyJoinRecipientProps {
  readonly firstName: string; // recipient's own name
  readonly actorName: string; // joiner / requester
  readonly partyNoun: string; // "company" | "agency" | "organization"
  readonly teamUrl: string; // link to the team/members page
  readonly baseUrl: string;
}

/** Admins-only FYI that a teammate auto-joined via a matched domain (in-app is primary). */
export function PartyMemberJoinedViaDomainEmail({
  firstName = 'there',
  actorName,
  partyNoun,
  teamUrl,
  baseUrl,
}: Readonly<PartyJoinRecipientProps>): ReturnType<typeof PartyJoinEmail> {
  return (
    <PartyJoinEmail
      firstName={firstName}
      previewText={`${actorName} joined your ${partyNoun} via a matched email domain`}
      heroHeading="A teammate just joined"
      heroSubtext="They signed up with your verified email domain."
      bodyText={`${actorName} signed up with an email on your ${partyNoun}'s verified domain and was automatically added as a member. No action is needed — this is a heads-up for your records.`}
      calloutHeading="Manage your team"
      calloutText={`You can review members and adjust who has access from your ${partyNoun}'s team settings at any time.`}
      supportPrefix="Questions about your team?"
      baseUrl={baseUrl}
      ctaLabel="View your team"
      ctaHref={teamUrl}
    />
  );
}

/** Admins must act: a teammate requested to join via a matched domain. */
export function PartyJoinRequestCreatedEmail({
  firstName = 'there',
  actorName,
  partyNoun,
  teamUrl,
  baseUrl,
}: Readonly<PartyJoinRecipientProps>): ReturnType<typeof PartyJoinEmail> {
  return (
    <PartyJoinEmail
      firstName={firstName}
      previewText={`${actorName} has requested to join your ${partyNoun}`}
      heroHeading="A teammate wants to join"
      heroSubtext="Review and approve or decline their request."
      bodyText={`${actorName} signed up with an email on your ${partyNoun}'s verified domain and has requested to join. They won't have access until an admin approves the request.`}
      calloutHeading="What happens next"
      calloutText="Approve to add them as a member, or decline if they shouldn't have access. Either way, they'll be notified of your decision."
      supportPrefix="Questions about this request?"
      baseUrl={baseUrl}
      ctaLabel="Review the request"
      ctaHref={teamUrl}
    />
  );
}

/** Requester (self): their pending request was approved. */
export function PartyJoinRequestApprovedEmail({
  firstName = 'there',
  partyNoun,
  teamUrl,
  baseUrl,
}: Readonly<Omit<PartyJoinRecipientProps, 'actorName'>>): ReturnType<typeof PartyJoinEmail> {
  return (
    <PartyJoinEmail
      firstName={firstName}
      previewText={`Your request to join the ${partyNoun} was approved`}
      heroHeading="You're in"
      heroSubtext="Your request to join has been approved."
      bodyText={`Good news — an admin approved your request to join the ${partyNoun}. You now have member access and can start collaborating with the team.`}
      calloutHeading="Get started"
      calloutText="Head to your workspace to see shared projects and connect with your teammates."
      supportPrefix="Questions?"
      baseUrl={baseUrl}
      ctaLabel="Continue"
      ctaHref={teamUrl}
    />
  );
}

/** Requester (self): their pending request was declined. */
export function PartyJoinRequestDeclinedEmail({
  firstName = 'there',
  partyNoun,
  baseUrl,
}: Readonly<Omit<PartyJoinRecipientProps, 'actorName' | 'teamUrl'>>): ReturnType<
  typeof PartyJoinEmail
> {
  return (
    <PartyJoinEmail
      firstName={firstName}
      previewText={`An update on your request to join the ${partyNoun}`}
      heroHeading="An update on your request"
      heroSubtext="Your request to join was not approved."
      bodyText={`An admin reviewed your request to join the ${partyNoun} and decided not to approve it at this time. You can keep using your own personal workspace as usual.`}
      calloutHeading="What you can do"
      calloutText="If you think this was a mistake, reach out to an admin at your organization — they can add you directly."
      supportPrefix="Questions?"
      baseUrl={baseUrl}
    />
  );
}
