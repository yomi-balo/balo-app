import {
  EmailShell,
  FactRows,
  Greeting,
  Lead,
  Notice,
  Paragraph,
  PrimaryButton,
  SmallNote,
  Title,
} from './email-kit.js';

// ── Template ─────────────────────────────────────────────────────

export interface PartyMemberInvitedEmailProps {
  readonly party: 'company' | 'agency';
  readonly partyName: string;
  readonly inviterName: string;
  readonly email: string;
  readonly firstName: string;
  readonly openUntil: string;
  readonly hasAccount: boolean;
  readonly ctaUrl: string;
  readonly baseUrl: string;
}

const IGNORE_LINE = "If you weren't expecting it, you can ignore this email.";

function companySmallNote(hasAccount: boolean, openUntil: string): string {
  const open = `This invite stays open until ${openUntil}. ${IGNORE_LINE}`;
  return hasAccount
    ? open
    : `New to Balo? The button takes you through a quick sign-up first. ${open}`;
}

/**
 * BAL-689 — sent to an address on a team's own domain when an owner or admin invites it. The
 * address may have no Balo account, so the greeting falls back to "Hi there,". A company invite
 * opens the accept screen; an agency invite opens the expert application, because an agency
 * member joins by applying, so it carries no expiry line.
 */
export function PartyMemberInvitedEmail({
  party,
  partyName,
  inviterName,
  email,
  firstName,
  openUntil,
  hasAccount,
  ctaUrl,
  baseUrl,
}: Readonly<PartyMemberInvitedEmailProps>) {
  const isAgency = party === 'agency';
  const previewText = isAgency
    ? `Apply as an expert with your ${partyName} email address.`
    : `Join the ${partyName} team to see its cases and projects.`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about this invite?"
    >
      <Title>{`Join ${partyName} on Balo`}</Title>
      <Lead>{`${inviterName} @ ${partyName} invited you.`}</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>
        {isAgency
          ? `${partyName} delivers Salesforce work to clients through Balo. To join the team, you apply as an expert with your ${partyName} email address.`
          : `${partyName} uses Balo to get help from vetted Salesforce experts. Join the team and you can see its cases and projects, book consultations and use the team's credits.`}
      </Paragraph>
      <FactRows
        layout="stacked"
        rows={[
          {
            label: isAgency ? 'Apply with this email address' : 'Join with this email address',
            value: email,
          },
        ]}
      />
      {isAgency ? (
        <Notice tone="neutral" heading="What happens next">
          {`Balo reviews every expert's application, yours included. You join ${partyName}'s team as part of applying, and work you deliver on Balo is paid to ${partyName}.`}
        </Notice>
      ) : null}
      <PrimaryButton href={ctaUrl}>
        {isAgency ? 'Start your application' : `Join ${partyName}`}
      </PrimaryButton>
      <SmallNote>
        {isAgency
          ? "If you weren't expecting this, you can ignore this email."
          : companySmallNote(hasAccount, openUntil)}
      </SmallNote>
    </EmailShell>
  );
}
