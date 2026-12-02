import {
  EmailShell,
  Greeting,
  Lead,
  Notice,
  Paragraph,
  PrimaryButton,
  Title,
} from './email-kit.js';

// ── Template ─────────────────────────────────────────────────────

interface ExpertApprovedEmailProps {
  readonly firstName: string;
  readonly baseUrl: string;
}

export function ExpertApprovedEmail({
  firstName = 'there',
  baseUrl,
}: Readonly<ExpertApprovedEmailProps>) {
  const previewText = `You're approved, ${firstName}! Complete your profile and start accepting bookings on Balo.`;

  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl}>
      <Title>You're in, {firstName}!</Title>
      <Lead>Your expert application has been approved. Welcome to the network.</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>
        Great news — our team has reviewed your application and you've been approved as an expert on
        Balo. You're now part of a curated network of Salesforce specialists.
      </Paragraph>
      <Paragraph>
        To start receiving bookings, complete your profile setup: add a profile photo, set your
        hourly rate, connect your calendar, and configure your payout method. It takes about 5
        minutes.
      </Paragraph>

      <Notice tone="success" heading="Get started">
        Complete your profile and you'll appear in the expert marketplace. Clients can then browse
        your profile, book consultations, and request projects.
      </Notice>

      <PrimaryButton href={`${baseUrl}/expert/settings`}>Complete Your Profile</PrimaryButton>
    </EmailShell>
  );
}
