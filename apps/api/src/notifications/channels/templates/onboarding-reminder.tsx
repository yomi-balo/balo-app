import { EmailShell, Greeting, Lead, Paragraph, PrimaryButton, Title } from './email-kit.js';

// ── Template ─────────────────────────────────────────────────────

interface OnboardingReminderEmailProps {
  readonly firstName: string;
  readonly ctaUrl: string;
  readonly baseUrl: string;
}

/**
 * BAL-374 onboarding-completion reminder. A warm, prospective, gender-neutral
 * nudge sent by the repeatable sweep to users who signed up but didn't finish
 * onboarding. Deliberately names NOTHING beyond the (optional) first name — the
 * recipient may have no org and no name yet (`firstName` falls back to 'there').
 * NO countdown / deadline / "last chance" framing: this is a recovery nudge, not
 * a pressure tactic. One template for all three cadence steps — only the CTA's
 * `?step=N` differs (passed in via `ctaUrl`); the copy never varies by step.
 */
export function OnboardingReminderEmail({
  firstName = 'there',
  ctaUrl,
  baseUrl,
}: Readonly<OnboardingReminderEmailProps>) {
  const previewText = 'Pick up where you left off — no rush.';

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Need a hand getting set up?"
    >
      <Title>Pick up where you left off</Title>
      <Lead>Your Balo account is a couple of minutes from ready — no rush.</Lead>
      <Greeting firstName={firstName} />

      <Paragraph>
        You started setting up your Balo account but didn&apos;t quite finish. It only takes a
        couple of minutes, and there&apos;s no rush — pick up right where you left off whenever it
        suits you.
      </Paragraph>

      <Paragraph>
        Once you&apos;re set up, you can find the right expert and get moving — Projects, Quick
        Starts, and live consultations, all in one place.
      </Paragraph>

      <PrimaryButton href={ctaUrl}>Finish setting up</PrimaryButton>
    </EmailShell>
  );
}
