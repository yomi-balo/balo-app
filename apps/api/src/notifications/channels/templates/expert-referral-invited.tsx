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

interface ExpertReferralInvitedEmailProps {
  readonly inviterName: string;
  readonly applyUrl: string;
  readonly baseUrl: string;
}

/**
 * BAL-325 — sent to an EXTERNAL (non-Balo-user) address a Balo expert referred
 * on the /expert/apply/success page. There is no user row to hydrate, so the
 * greeting is generic ("Hi there,") and never relies on `recipientName`. Only
 * `inviterName` (from the event payload) and the apply CTA vary.
 */
export function ExpertReferralInvitedEmail({
  inviterName = 'A colleague',
  applyUrl,
  baseUrl,
}: Readonly<ExpertReferralInvitedEmailProps>) {
  const previewText = `${inviterName} thinks you'd be a great fit for Balo's expert network.`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about this invite?"
    >
      <Title>Join Balo as an expert</Title>
      <Lead>{inviterName} thinks you&apos;d be a great fit.</Lead>
      <Greeting firstName="there" />
      <Paragraph>
        {inviterName} thinks you&apos;d be a great fit for Balo — a marketplace that connects
        Salesforce experts with businesses that need their help. They invited you to apply and join
        the network.
      </Paragraph>
      <Paragraph>
        Set your own rates, choose the work you take on, and get matched with clients who need your
        expertise. Applying takes just a few minutes.
      </Paragraph>

      <Notice tone="neutral" heading="Why join Balo">
        Curated client requests, flexible engagements (per-minute cases, custom projects, and
        productized packages), and fast payouts — all in one place.
      </Notice>

      <PrimaryButton href={applyUrl}>Apply to Balo</PrimaryButton>
    </EmailShell>
  );
}
