import type { ProposalContactEmailSummary } from '@balo/shared/notifications';
import {
  AttachmentTile,
  EmailShell,
  Greeting,
  Lead,
  Paragraph,
  PrimaryButton,
  RichTextNotice,
  SummaryBox,
  Title,
} from './email-kit.js';

interface ProposalSentToContactEmailProps {
  readonly previewText: string;
  readonly contactFirstName: string;
  readonly ownerName: string;
  readonly ownerFirstName: string;
  readonly proposalTitle: string;
  readonly expertName: string;
  readonly expertOrgName: string | null;
  readonly summary: ProposalContactEmailSummary;
  /** Already-sanitised HTML from the publisher. */
  readonly noteHtml?: string;
  /** The attached PDF's file name; the tile shows only when this is set. */
  readonly attachmentFileName?: string;
  /** True when the Reply-To is a per-send address, so replies are saved with the proposal. */
  readonly repliesFiled?: boolean;
  readonly viewUrl: string;
  readonly baseUrl: string;
}

/**
 * BAL-694 — sent to the pending owner contact of a company nobody has joined, by a Balo staffer
 * ("{Owner} via Balo", Reply-To the owner). External `email_address` path, so the greeting uses
 * the contact's own first name from the payload. Every figure is client price. The magic-link
 * button is the only link; the raw token never appears as text. "Opened" is never claimed here.
 */
export function ProposalSentToContactEmail({
  previewText,
  contactFirstName,
  ownerName,
  ownerFirstName,
  proposalTitle,
  expertName,
  expertOrgName,
  summary,
  noteHtml,
  attachmentFileName,
  repliesFiled,
  viewUrl,
  baseUrl,
}: Readonly<ProposalSentToContactEmailProps>) {
  const preparedBy = expertOrgName === null ? expertName : `${expertName} @ ${expertOrgName}`;
  const hasNote = typeof noteHtml === 'string' && noteHtml.trim().length > 0;
  const supportLine =
    repliesFiled === true
      ? `Questions? Reply to this email. It goes to ${ownerFirstName} and is saved with your proposal on Balo.`
      : `Questions? Reply to this email. It goes to ${ownerFirstName}.`;

  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl} supportLine={supportLine}>
      <Title>Your proposal is ready to review</Title>
      <Lead>{ownerName} @ Balo sent it.</Lead>
      <Greeting firstName={contactFirstName} />

      {hasNote ? (
        <RichTextNotice heading={`A note from ${ownerFirstName}`} html={noteHtml} />
      ) : null}

      <Paragraph>Prepared by {preparedBy}, a Salesforce expert vetted by Balo.</Paragraph>

      <SummaryBox
        heading={{ label: 'Proposal summary', value: proposalTitle }}
        rows={[
          { label: 'Total', value: summary.total },
          { label: 'Estimated timeline', value: summary.timeline },
          { label: 'Payment', value: summary.payment },
        ]}
      />

      {attachmentFileName === undefined ? null : (
        <AttachmentTile
          title="The full proposal is attached"
          fileName={attachmentFileName}
          body="For the best experience, and to ask for changes, review it on Balo with the button below."
        />
      )}

      <PrimaryButton href={viewUrl}>Review proposal on Balo</PrimaryButton>
    </EmailShell>
  );
}
