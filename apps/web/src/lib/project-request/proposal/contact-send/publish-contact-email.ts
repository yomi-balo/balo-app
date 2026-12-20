import 'server-only';

import {
  proposalsRepository,
  type Proposal,
  type ProjectRequestWithRelations,
  type User,
} from '@balo/db';
import type { EmailAttachmentSpec } from '@balo/shared/notifications';
import type { ProposalReviewDoc } from '@/components/balo/project-request/proposal/proposal-review-types';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { proposalPdfFileName } from '@/lib/project-request/proposal/pdf/ensure-client-pdf';
import { prepareProposalAttachmentKey } from '@/lib/project-request/proposal/pdf/attachment-key';
import { buildContactEmailSummary } from './email-summary';
import { loadClientReviewDoc } from './load-client-doc';
import { ownerIdentityOf } from './owner-identity';
import { mintReplyAddress } from './reply-route';

type Relationship = ProjectRequestWithRelations['relationships'][number];

/** The From display name is `{owner} via Balo`; the payload schema caps it at 120 characters. */
const OWNER_NAME_MAX_CHARS = 100;

/** `${owner} via Balo`: control characters dropped and the name bounded so the payload parses. */
function senderDisplayName(ownerName: string): string {
  const safe = ownerName
    .replaceAll(/[\p{Cc}\p{Cf}]/gu, '')
    .slice(0, OWNER_NAME_MAX_CHARS)
    .trim();
  return `${safe} via Balo`;
}

/** What the proposal email needs that is read or rendered before any write. */
export interface PreparedContactEmail {
  attachments: EmailAttachmentSpec[];
  /** The proposal as the CLIENT sees it: every figure is the client price. */
  clientDoc: ProposalReviewDoc;
  expertOrgName: string | null;
}

/**
 * Render the PDF attachment (when asked) and read the client-price document and the expert's
 * organisation. Run BEFORE the write that mints the link, so a failure here persists nothing.
 */
export async function prepareContactProposalEmail(input: {
  request: ProjectRequestWithRelations;
  relationship: Relationship;
  proposal: Proposal;
  attachPdf: boolean;
}): Promise<PreparedContactEmail> {
  const { request, relationship, proposal } = input;

  const attachments: EmailAttachmentSpec[] = [];
  if (input.attachPdf) {
    const key = await prepareProposalAttachmentKey({ request, relationship, proposal });
    attachments.push({
      source: 'r2',
      key,
      filename: proposalPdfFileName(request.title, proposal.version),
    });
  }

  const [clientDoc, expertOrgName] = await Promise.all([
    loadClientReviewDoc(
      proposal,
      relationship,
      request.company?.name ?? 'the client',
      request.companyId
    ),
    proposalsRepository.findExpertOrgName(proposal.id),
  ]);
  return { attachments, clientDoc, expertOrgName };
}

/**
 * Publish `proposal.sent_to_contact` for a contact link that has just been committed. The raw
 * token rides only in the emailed URL. Mints a fresh reply route for this email, so a reply is
 * filed on the request; when none can be minted the Reply-To stays the owner's address. Throws
 * when the publish fails, so the caller decides what happens to the unsent link: the staff send
 * takes it back, a contact's refresh leaves it live.
 */
export async function publishContactProposalEmail(input: {
  prepared: PreparedContactEmail;
  request: ProjectRequestWithRelations;
  owner: Pick<User, 'id' | 'firstName' | 'lastName' | 'email'>;
  linkId: string;
  recipientEmail: string;
  contactFirstName: string;
  rawToken: string;
  noteHtml: string | null;
  /** The staff sender recorded on the reply route; `null` when the contact refreshed their link. */
  routeCreatedByUserId: string | null;
}): Promise<void> {
  const { prepared, request, owner } = input;
  const ownerIdentity = ownerIdentityOf(owner);
  const displayName = senderDisplayName(ownerIdentity.name);
  const replyToAddress = await mintReplyAddress({
    projectRequestId: request.id,
    proposalShareLinkId: input.linkId,
    createdByUserId: input.routeCreatedByUserId,
  });
  await publishNotificationEvent('proposal.sent_to_contact', {
    correlationId: input.linkId,
    recipientEmail: input.recipientEmail,
    shareToken: input.rawToken,
    contactFirstName: input.contactFirstName,
    ownerName: ownerIdentity.name,
    ownerFirstName: ownerIdentity.firstName,
    senderIdentity:
      replyToAddress === null
        ? { displayName, replyToUserId: owner.id }
        : { displayName, replyToAddress },
    repliesFiled: replyToAddress !== null,
    proposalTitle: request.title,
    expertName: prepared.clientDoc.expert.name,
    expertOrgName: prepared.expertOrgName,
    summary: buildContactEmailSummary(prepared.clientDoc),
    noteHtml: input.noteHtml ?? undefined,
    attachments: prepared.attachments,
  });
}
