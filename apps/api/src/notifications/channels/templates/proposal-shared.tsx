import {
  EmailShell,
  Greeting,
  Lead,
  Notice,
  Paragraph,
  PrimaryButton,
  Title,
} from './email-kit.js';

const noteTextStyle = {
  whiteSpace: 'pre-wrap' as const,
} as const;

// ── Template ─────────────────────────────────────────────────────

interface ProposalSharedEmailProps {
  readonly sharerName: string;
  readonly sharerOrgLabel: string;
  readonly proposalTitle: string;
  readonly note?: string;
  readonly expiresOn: string;
  readonly viewUrl: string;
  readonly baseUrl: string;
}

/**
 * BAL-386 — sent to an EXTERNAL (non-Balo-user) colleague a client member shared a
 * submitted proposal with. There is no user row to hydrate, so the greeting is
 * generic ("Hi there,"). The sharer is named as a retrospective PERSON "@ {org}"
 * (gender-neutral). Expiry is stated as a helpful fact, never a countdown. The ONLY
 * link is the magic-link CTA button — the raw token never appears as copyable text.
 * The attached PDF is already client-priced, so this email carries no expert-facing
 * figures.
 */
export function ProposalSharedEmail({
  sharerName,
  sharerOrgLabel,
  proposalTitle,
  note,
  expiresOn,
  viewUrl,
  baseUrl,
}: Readonly<ProposalSharedEmailProps>) {
  const sharerLabel = `${sharerName} @ ${sharerOrgLabel}`;
  const previewText = `${sharerLabel} shared the proposal "${proposalTitle}" with you.`;
  const hasNote = typeof note === 'string' && note.trim().length > 0;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix="Questions about this proposal?"
    >
      <Title>A proposal to review</Title>
      <Lead>{sharerLabel} shared it with you.</Lead>
      <Greeting firstName="there" />
      <Paragraph>
        {sharerLabel} shared the proposal <strong>{proposalTitle}</strong> with you so you can take
        a look. You&apos;ll always see the latest version — open it whenever you&apos;re ready.
      </Paragraph>

      {hasNote ? (
        <Notice tone="neutral" heading={`A note from ${sharerName}`}>
          <span style={noteTextStyle}>{note}</span>
        </Notice>
      ) : null}

      <Notice tone="info" heading="About this link">
        {`This link is just for you and works until ${expiresOn}. A copy of the proposal is attached to this email for your records.`}
      </Notice>

      <PrimaryButton href={viewUrl}>View the proposal</PrimaryButton>
    </EmailShell>
  );
}
