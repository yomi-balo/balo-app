import type { ReactElement } from 'react';
import { PARTY_ADMIN_SCOPE } from '@balo/shared/parties';
import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * Ownership transfers (BAL-691). Balo staff moved ownership of a company or agency: the previous
 * owner became an admin and the chosen member became owner. Two emails: one for the new owner and
 * one for the previous owner. Copy names the party and the person; the scope phrase comes from
 * `PARTY_ADMIN_SCOPE` so the email and the staff confirmation screen say the same thing.
 *
 * Owner assignments (BAL-703): Balo staff made a live member the owner of a company that had no
 * owner. One email, for the new owner; there is no previous owner to tell or to name.
 */

/** What an admin of this party manages, as a phrase that follows "manage" / "manages". */
export function ownershipScope(partyType: unknown): string {
  return PARTY_ADMIN_SCOPE[partyType === 'agency' ? 'agency' : 'company'];
}

/**
 * What the new owner gains. A target who already managed the team has nothing to gain beyond
 * managing admins, so the copy says they already manage the scope instead of promising it.
 */
export function newOwnerGainsLine(partyType: unknown, wasAdmin: boolean): string {
  const scope = ownershipScope(partyType);
  return wasAdmin
    ? `You can now change and remove admins. You already manage ${scope}.`
    : `You can now manage ${scope}, and change or remove admins.`;
}

/** What the previous owner keeps after moving to admin. */
export function previousOwnerKeepsLine(partyType: unknown): string {
  return `You’re now an admin, so you still manage ${ownershipScope(partyType)}.`;
}

export interface PartyOwnershipNewOwnerEmailProps {
  readonly firstName: string;
  readonly partyName: string;
  readonly partyType?: unknown;
  readonly previousOwnerName: string;
  readonly newOwnerWasAdmin: boolean;
  /** Absolute URL of the party's team page. */
  readonly teamUrl: string;
  readonly baseUrl: string;
}

export function PartyOwnershipNewOwnerEmail({
  firstName = 'there',
  partyName,
  partyType,
  previousOwnerName,
  newOwnerWasAdmin,
  teamUrl,
  baseUrl,
}: Readonly<PartyOwnershipNewOwnerEmailProps>): ReactElement {
  return (
    <EmailShell
      previewText={`You’re now the owner of ${partyName}`}
      baseUrl={baseUrl}
      supportPrefix="Questions about your access?"
    >
      <Title>{`You’re now the owner of ${partyName}`}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{`Balo moved ownership of ${partyName} to you.`}</Paragraph>
      <Paragraph>{newOwnerGainsLine(partyType, newOwnerWasAdmin)}</Paragraph>
      <Paragraph>{`${previousOwnerName} stays on as an admin.`}</Paragraph>
      <PrimaryButton href={teamUrl}>Open your team</PrimaryButton>
    </EmailShell>
  );
}

export interface PartyOwnershipPreviousOwnerEmailProps {
  readonly firstName: string;
  readonly partyName: string;
  readonly partyType?: unknown;
  readonly newOwnerName: string;
  readonly baseUrl: string;
}

export function PartyOwnershipPreviousOwnerEmail({
  firstName = 'there',
  partyName,
  partyType,
  newOwnerName,
  baseUrl,
}: Readonly<PartyOwnershipPreviousOwnerEmailProps>): ReactElement {
  return (
    <EmailShell
      previewText={`${newOwnerName} is now the owner of ${partyName}`}
      baseUrl={baseUrl}
      supportPrefix="If you weren’t expecting this, contact Balo support."
    >
      <Title>{`${newOwnerName} is now the owner of ${partyName}`}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{`Balo moved ownership of ${partyName} to ${newOwnerName}.`}</Paragraph>
      <Paragraph>{previousOwnerKeepsLine(partyType)}</Paragraph>
    </EmailShell>
  );
}

export interface PartyOwnerAssignedEmailProps {
  readonly firstName: string;
  readonly partyName: string;
  readonly partyType?: unknown;
  readonly newOwnerWasAdmin: boolean;
  /** Absolute URL of the party's team page. */
  readonly teamUrl: string;
  readonly baseUrl: string;
}

export function PartyOwnerAssignedEmail({
  firstName = 'there',
  partyName,
  partyType,
  newOwnerWasAdmin,
  teamUrl,
  baseUrl,
}: Readonly<PartyOwnerAssignedEmailProps>): ReactElement {
  return (
    <EmailShell
      previewText={`You’re now the owner of ${partyName}`}
      baseUrl={baseUrl}
      supportPrefix="Questions about your access?"
    >
      <Title>{`You’re now the owner of ${partyName}`}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{`Balo has made you the owner of ${partyName}.`}</Paragraph>
      <Paragraph>{newOwnerGainsLine(partyType, newOwnerWasAdmin)}</Paragraph>
      <PrimaryButton href={teamUrl}>Open your team</PrimaryButton>
    </EmailShell>
  );
}
