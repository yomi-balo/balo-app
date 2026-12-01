import { Section } from '@react-email/components';
import {
  EmailShell,
  Greeting,
  Lead,
  noticeTones,
  Paragraph,
  PrimaryButton,
  Title,
} from './email-kit.js';

// ── Welcome-specific styles ──────────────────────────────────────
const styles = {
  chipRow: {
    margin: '8px 0 24px',
  },
  chip: {
    display: 'inline-block',
    padding: '8px 14px',
    borderRadius: '8px',
    backgroundColor: noticeTones.info.bg,
    border: `1px solid ${noticeTones.info.border}`,
    fontSize: '13px',
    fontWeight: '600',
    color: noticeTones.info.heading,
    marginRight: '8px',
    marginBottom: '8px',
  },
};

// ── Template ─────────────────────────────────────────────────────

interface WelcomeEmailProps {
  readonly firstName: string;
  readonly role: 'client' | 'expert';
  readonly baseUrl: string;
}

export function WelcomeEmail({
  firstName = 'there',
  role = 'client',
  baseUrl,
}: Readonly<WelcomeEmailProps>) {
  const isExpert = role === 'expert';
  const ctaLabel = isExpert ? 'Complete Your Profile' : 'Find an Expert';
  const ctaUrl = isExpert ? `${baseUrl}/onboarding` : `${baseUrl}/experts`;
  const previewText = `Welcome to Balo, ${firstName}! Projects, Quick Starts, and expert consultations — all in one place.`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions? We're happy to help."
    >
      <Title>
        {isExpert ? `Welcome to the network, ${firstName}.` : `Welcome to Balo, ${firstName}.`}
      </Title>
      <Lead>
        {isExpert
          ? "Your expert application is in. Let's get your profile ready."
          : 'Projects, Quick Starts, and expert consultations — all in one place.'}
      </Lead>
      <Greeting firstName={firstName} />

      {isExpert ? (
        <>
          <Paragraph>
            We've received your expert application and our team is reviewing it. In the meantime,
            you can set up your profile so you're ready to go live the moment you're approved.
          </Paragraph>
          <Paragraph>
            Getting started takes about 5 minutes — add your photo, set your rate, connect your
            calendar, and configure payouts.
          </Paragraph>
        </>
      ) : (
        <>
          <Paragraph>
            You now have access to Balo's network of vetted Salesforce specialists. Get a scoped
            project delivered, pick up a packaged Quick Start, or jump on a live consultation —
            whatever fits the problem.
          </Paragraph>
          <Paragraph>
            No procurement overhead. No hourly minimums. Find the right expert and get moving in
            minutes.
          </Paragraph>
        </>
      )}

      {/* Value props — client only */}
      {!isExpert && (
        <Section style={styles.chipRow}>
          <span style={styles.chip}>Projects</span>
          <span style={styles.chip}>Quick Starts</span>
          <span style={styles.chip}>Consultations</span>
        </Section>
      )}

      <PrimaryButton href={ctaUrl}>{ctaLabel}</PrimaryButton>
    </EmailShell>
  );
}
