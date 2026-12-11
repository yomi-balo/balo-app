import type { ReactElement } from 'react';
import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * Agency-payout-details-needed email (BAL-688 / ADR-1034). An expert was approved while their
 * agency has no payout details, so they cannot appear in search until the agency adds them. Sent
 * to the agency's owners and admins (the billing holders), never to the approved expert.
 *
 * Warm and factual: it names the approved expert with their agency, says why the agency is the one
 * to act (Balo pays the agency for all work its experts deliver), and links to the Payouts tab.
 * A recipient whose own expert application is still under review cannot reach the Payouts tab yet,
 * so a closing line says they can add the details once they are approved. Carries no figure.
 *
 * `firstName` is the recipient admin's own name (the email adapter's `recipientName`).
 * `memberLabel` is the approved expert as "Name @ Agency" (`personWithOrgLabel`); `memberName` and
 * `agencyName` are the bare names for the second line.
 */

export interface AgencyPayoutDetailsNeededEmailProps {
  readonly firstName: string;
  readonly memberName: string;
  readonly memberLabel: string;
  readonly agencyName: string;
  readonly payoutsUrl: string;
  readonly baseUrl: string;
}

export function AgencyPayoutDetailsNeededEmail({
  firstName = 'there',
  memberName,
  memberLabel,
  agencyName,
  payoutsUrl,
  baseUrl,
}: Readonly<AgencyPayoutDetailsNeededEmailProps>): ReactElement {
  return (
    <EmailShell
      previewText={`${memberName} is approved — add ${agencyName}'s payout details`}
      baseUrl={baseUrl}
      supportPrefix="Questions about payout details?"
    >
      <Title>{`${memberName} is approved`}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>{`Good news: ${memberLabel} was approved as an expert on Balo.`}</Paragraph>
      <Paragraph>
        {`Balo pays ${agencyName} for all work its experts deliver, so ${memberName} can appear in search once ${agencyName}'s payout details are added. It only takes a few minutes.`}
      </Paragraph>
      <Paragraph>
        {
          "If your own expert application is still being reviewed, you can add them as soon as it's approved."
        }
      </Paragraph>
      <PrimaryButton href={payoutsUrl}>Add payout details</PrimaryButton>
    </EmailShell>
  );
}
