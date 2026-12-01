import { Section } from '@react-email/components';
import type { CSSProperties } from 'react';
import {
  EmailShell,
  emailColors,
  Greeting,
  Lead,
  noticeTones,
  Notice,
  Paragraph,
  PrimaryButton,
  Title,
} from './email-kit.js';

// ── Application-submitted-specific styles ────────────────────────
const timelineStyles = {
  wrapper: {
    margin: '28px 0',
    borderRadius: '12px',
    border: `1px solid ${emailColors.border}`,
    overflow: 'hidden' as const,
  },
  header: {
    padding: '12px 18px',
    background: noticeTones.neutral.bg,
    borderBottom: `1px solid ${emailColors.border}`,
    fontSize: '11px',
    fontWeight: '700',
    color: emailColors.textMuted,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.07em',
  },
  row: {
    padding: '14px 18px',
    borderBottom: `1px solid ${emailColors.border}`,
    display: 'flex' as const,
    alignItems: 'flex-start',
    gap: '12px',
  },
  rowLast: {
    padding: '14px 18px',
    display: 'flex' as const,
    alignItems: 'flex-start',
    gap: '12px',
  },
  sub: {
    fontSize: '12px',
    color: emailColors.textMuted,
    margin: 0,
  } as const,
};

function stepDotStyle(active: boolean): CSSProperties {
  return {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    background: active ? noticeTones.success.heading : emailColors.border,
    flexShrink: 0,
    marginTop: '5px',
  };
}

function stepLabelStyle(active: boolean): CSSProperties {
  return {
    fontSize: '13px',
    fontWeight: '600',
    color: active ? emailColors.text : emailColors.textMuted,
    margin: '0 0 2px',
  };
}

const TIMELINE_STEPS = [
  { label: 'Application submitted', sub: 'Done — we have your details', active: true, last: false },
  { label: 'Admin review', sub: 'Typically within 2–3 business days', active: false, last: false },
  {
    label: 'Interview',
    sub: 'A short call with our team to verify your expertise',
    active: false,
    last: false,
  },
  {
    label: 'Decision & onboarding',
    sub: 'Approval email with next steps, or feedback if not approved',
    active: false,
    last: false,
  },
  {
    label: 'Go live on the marketplace',
    sub: 'Complete your profile and start accepting bookings',
    active: false,
    last: true,
  },
] as const;

// ── Template ─────────────────────────────────────────────────────

interface ApplicationSubmittedEmailProps {
  readonly firstName: string;
  readonly baseUrl: string;
}

export function ApplicationSubmittedEmail({
  firstName = 'there',
  baseUrl,
}: Readonly<ApplicationSubmittedEmailProps>) {
  const previewText = `Application received, ${firstName}. Our team will review it within 2–3 business days.`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about your application?"
    >
      <Title>Application received, {firstName}.</Title>
      <Lead>We'll be in touch within 2–3 business days.</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>
        Thanks for applying to join Balo as an expert. We review every application personally to
        maintain the quality of our network — here's what happens next.
      </Paragraph>

      {/* Timeline */}
      <Section style={timelineStyles.wrapper}>
        <div style={timelineStyles.header}>What to expect</div>
        {TIMELINE_STEPS.map((step) => (
          <div key={step.label} style={step.last ? timelineStyles.rowLast : timelineStyles.row}>
            <div style={stepDotStyle(step.active)} />
            <div>
              <p style={stepLabelStyle(step.active)}>{step.label}</p>
              <p style={timelineStyles.sub}>{step.sub}</p>
            </div>
          </div>
        ))}
      </Section>

      <Notice tone="neutral" heading="While you wait">
        Your Balo account is fully active. You can browse and book consultations with other experts
        on the platform right now — no approval required.
      </Notice>

      <PrimaryButton href={`${baseUrl}/experts`}>Browse Experts</PrimaryButton>
    </EmailShell>
  );
}
