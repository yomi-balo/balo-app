import type { ReactElement } from 'react';
import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * BAL-692 — Balo staff put a removed expert back on an agency team, on the same login. The email
 * goes to the restored person. The agency's owners and admins get an in-app notice only
 * (`party-member-restored-admins`, in `in-app-templates.ts`).
 *
 * `approved` picks the next step: an approved expert finishes the setup checklist so clients can
 * book them; anyone else carries on with their application, and is never told clients can book
 * them.
 */

export interface PartyMemberRestoredEmailProps {
  readonly firstName: string;
  readonly partyName: string;
  /** Whether the restored person's expert profile is approved. */
  readonly approved: boolean;
  /** Absolute URL of the next step: expert settings when approved, else the application. */
  readonly actionUrl: string;
  readonly baseUrl: string;
}

export function PartyMemberRestoredEmail({
  firstName = 'there',
  partyName,
  approved,
  actionUrl,
  baseUrl,
}: Readonly<PartyMemberRestoredEmailProps>): ReactElement {
  const headline = `You’re back on ${partyName}’s team`;
  const role = approved ? ' as an expert' : '';
  return (
    <EmailShell
      previewText={headline}
      baseUrl={baseUrl}
      supportPrefix="Questions about your access?"
    >
      <Title>{headline}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>
        {`Good news: your login works again, and Balo put you back on ${partyName}’s team${role}.`}
      </Paragraph>
      {approved ? (
        <>
          <Paragraph>
            Finish the setup checklist in expert settings, such as reconnecting your calendar and
            checking your availability, so clients can book you again.
          </Paragraph>
          <PrimaryButton href={actionUrl}>Open expert settings</PrimaryButton>
        </>
      ) : (
        <>
          <Paragraph>Your expert application continues from where it was.</Paragraph>
          <PrimaryButton href={actionUrl}>Open your application</PrimaryButton>
        </>
      )}
    </EmailShell>
  );
}
