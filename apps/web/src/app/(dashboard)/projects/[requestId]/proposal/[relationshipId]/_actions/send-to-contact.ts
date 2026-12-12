'use server';
import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  partyInvitesRepository,
  projectRequestsRepository,
  proposalContactSendsRepository,
  proposalShareLinksRepository,
  proposalsRepository,
  usersRepository,
  type PendingOwnerInvite,
  type Proposal,
  type ProjectRequestWithRelations,
  type User,
} from '@balo/db';
import { htmlToPlainText } from '@balo/shared/rich-text';
import type { EmailAttachmentSpec } from '@balo/shared/notifications';
import { requireOnboardedUser, type SessionUser } from '@/lib/auth/session';
import { extractEmailDomain } from '@balo/shared/domains';
import {
  canChangeContactEmail,
  canSendProposalToClient,
  userMayReceiveContactAlerts,
} from '@/lib/authz/send-proposal-to-client';
import { loadInviteEligibility } from '@/lib/party-invites/eligibility';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { PROPOSAL_SHARING_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { sanitizeContactNoteHtml } from '@/lib/sanitize/contact-note-html';
import { proposalPdfFileName } from '@/lib/project-request/proposal/pdf/ensure-client-pdf';
import { prepareProposalAttachmentKey } from '@/lib/project-request/proposal/pdf/attachment-key';
import {
  CONTACT_NOTE_MAX_HTML_CHARS,
  CONTACT_NOTE_MAX_TEXT_CHARS,
} from '@/lib/project-request/proposal/contact-send/note-limit';
import { buildContactEmailSummary } from '@/lib/project-request/proposal/contact-send/email-summary';
import { loadClientReviewDoc } from '@/lib/project-request/proposal/contact-send/load-client-doc';
import { ownerIdentityOf } from '@/lib/project-request/proposal/contact-send/owner-identity';

type Relationship = ProjectRequestWithRelations['relationships'][number];

export type SendProposalToContactError =
  | 'validation'
  | 'not_found'
  | 'forbidden'
  | 'email_change_forbidden'
  | 'note_too_long'
  | 'no_owner'
  | 'no_domain'
  | 'domain_mismatch'
  | 'no_pending_contact'
  | 'address_taken'
  | 'send_failed';

export type SendProposalToContactResult =
  | { ok: true; contactFirstName: string }
  | { ok: false; error: SendProposalToContactError };

/** The From display name is `{owner} via Balo`; the payload schema caps it at 120 characters. */
const OWNER_NAME_MAX_CHARS = 100;

const nameSchema = z.string().trim().min(1).max(80);

const inputSchema = z.object({
  requestId: z.string().uuid(),
  relationshipId: z.string().uuid(),
  contact: z.object({
    firstName: nameSchema,
    lastName: nameSchema,
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  }),
  noteHtml: z.string().max(20000).optional(),
  attachPdf: z.boolean(),
});

type SendInput = z.infer<typeof inputSchema>;

interface SendContext {
  request: ProjectRequestWithRelations;
  relationship: Relationship;
  proposal: Proposal;
  owner: User;
  pendingInvite: PendingOwnerInvite;
  /** The company's live domains a contact address must be on; never empty in a loaded context. */
  companyDomains: string[];
}

type ContextResult =
  | { ok: true; context: SendContext }
  | { ok: false; error: SendProposalToContactError };

/**
 * The staff gate: a signed-in, onboarded session that LIVE-holds `SEND_PROPOSAL_TO_CLIENT`.
 * `requireOnboardedUser` throws for no session or an unfinished onboarding; both read as
 * `forbidden`, exactly like a revoked capability.
 */
async function authorizeSender(): Promise<SessionUser | null> {
  let user: SessionUser;
  try {
    user = await requireOnboardedUser();
  } catch {
    return null;
  }
  return (await canSendProposalToClient(user)) ? user : null;
}

/**
 * Load what a send needs and refuse when any of it is gone: the request, a relationship on it,
 * its current `submitted` proposal, a Balo owner who is still live staff (the From, Reply-To,
 * reminder and open alert all need one), the company's pending owner invite, and at least one
 * live company domain (without one the contact's owner invite can never be accepted). The action
 * compares no lens or role (`action-authz-no-view-gate`); the capability gate is the authority.
 */
async function loadSendContext(input: SendInput): Promise<ContextResult> {
  const request = await projectRequestsRepository.findByIdWithRelations(input.requestId);
  const relationship = request?.relationships.find((r) => r.id === input.relationshipId);
  if (request === undefined || relationship === undefined) {
    return { ok: false, error: 'not_found' };
  }

  const proposal = await proposalsRepository.findCurrentByRelationship(relationship.id);
  if (proposal?.status !== 'submitted') return { ok: false, error: 'not_found' };

  const ownerId = request.baloOwnerUserId;
  const [owner, ownerIsLive] =
    ownerId === null
      ? [undefined, false]
      : await Promise.all([
          usersRepository.findById(ownerId),
          userMayReceiveContactAlerts(ownerId),
        ]);
  if (owner === undefined || !ownerIsLive) return { ok: false, error: 'no_owner' };

  const [pendingInvite, eligibility] = await Promise.all([
    partyInvitesRepository.findPendingOwnerInvite(request.companyId),
    loadInviteEligibility('company', request.companyId),
  ]);
  if (pendingInvite === undefined) return { ok: false, error: 'no_pending_contact' };
  if (!eligibility.eligible) return { ok: false, error: 'no_domain' };

  return {
    ok: true,
    context: {
      request,
      relationship,
      proposal,
      owner,
      pendingInvite,
      companyDomains: eligibility.domains,
    },
  };
}

/**
 * The sanitised note (null when empty), or `null` result when its text, or its markup, is over
 * the limit. The markup limit is the event schema's: a note past it would save and then never
 * send.
 */
function prepareNote(noteHtml: string | undefined): { noteHtml: string | null } | null {
  const sanitised = sanitizeContactNoteHtml(noteHtml ?? '');
  if (sanitised === '') return { noteHtml: null };
  if (sanitised.length > CONTACT_NOTE_MAX_HTML_CHARS) return null;
  if (htmlToPlainText(sanitised).length > CONTACT_NOTE_MAX_TEXT_CHARS) return null;
  return { noteHtml: sanitised };
}

/**
 * Whether the address a sender typed may replace the staged contact's: only an address on one of
 * the company's live domains can accept the owner invite (the accept path's own rule).
 */
function isOnCompanyDomain(email: string, domains: readonly string[]): boolean {
  const domain = extractEmailDomain(email);
  return domain !== null && domains.includes(domain);
}

/** Revoke the link a failed publish left behind. Best effort: a failure is logged, not thrown. */
async function revokeUnsentLink(linkId: string, actorUserId: string): Promise<void> {
  try {
    await proposalShareLinksRepository.revoke({ id: linkId, actorUserId });
  } catch (error) {
    log.error('Revoking the contact link after a failed publish failed', {
      shareLinkId: linkId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
}

/** `${owner} via Balo`: control characters dropped and the name bounded so the payload parses. */
function senderDisplayName(ownerName: string): string {
  const safe = ownerName
    .replaceAll(/[\p{Cc}\p{Cf}]/gu, '')
    .slice(0, OWNER_NAME_MAX_CHARS)
    .trim();
  return `${safe} via Balo`;
}

/**
 * Email the submitted proposal to the pending owner contact of a company nobody has joined
 * (BAL-694), or resend it. One call issues the staged owner invite, mints the contact's share
 * link (revoking the one it replaces) and publishes `proposal.sent_to_contact`.
 *
 * ORDER IS LOAD-BEARING: the capability gate runs before the input is parsed; the PDF render and
 * the client-price read both happen BEFORE the write, so a failure there persists nothing; the
 * email is published only after the transaction commits. The raw token rides ONLY in the emailed
 * URL (only its SHA-256 is stored). The contact's address is never logged or tracked.
 */
export async function sendProposalToContact(input: {
  requestId: string;
  relationshipId: string;
  contact: { firstName: string; lastName: string; email: string };
  noteHtml?: string;
  attachPdf: boolean;
}): Promise<SendProposalToContactResult> {
  const user = await authorizeSender();
  if (user === null) return { ok: false, error: 'forbidden' };

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'validation' };
  const data = parsed.data;

  const loaded = await loadSendContext(data);
  if (!loaded.ok) return loaded;
  const note = prepareNote(data.noteHtml);
  if (note === null) return { ok: false, error: 'note_too_long' };

  const { pendingInvite, request, companyDomains } = loaded.context;
  if (pendingInvite.email.trim().toLowerCase() !== data.contact.email) {
    if (!(await canChangeContactEmail(user, request.companyId))) {
      return { ok: false, error: 'email_change_forbidden' };
    }
    if (!isOnCompanyDomain(data.contact.email, companyDomains)) {
      return { ok: false, error: 'domain_mismatch' };
    }
  }

  try {
    return await sendAndPublish(user, data, loaded.context, note.noteHtml);
  } catch (error) {
    log.error('Proposal send to contact failed', {
      relationshipId: data.relationshipId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: 'send_failed' };
  }
}

async function sendAndPublish(
  user: SessionUser,
  data: SendInput,
  context: SendContext,
  noteHtml: string | null
): Promise<SendProposalToContactResult> {
  const { request, relationship, proposal, owner, pendingInvite } = context;
  const { contact } = data;

  const attachments: EmailAttachmentSpec[] = [];
  if (data.attachPdf) {
    const key = await prepareProposalAttachmentKey({ request, relationship, proposal });
    attachments.push({
      source: 'r2',
      key,
      filename: proposalPdfFileName(request.title, proposal.version),
    });
  }

  // Client price only: the summary comes from the `'client'`-audience doc, read before the write.
  const [clientDoc, expertOrgName] = await Promise.all([
    loadClientReviewDoc(proposal, relationship, request.company?.name ?? 'the client'),
    proposalsRepository.findExpertOrgName(proposal.id),
  ]);

  const rawToken = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(rawToken).digest('hex');

  const sent = await proposalContactSendsRepository.sendToContact({
    relationshipId: relationship.id,
    companyId: request.companyId,
    pendingInviteId: pendingInvite.inviteId,
    contact,
    tokenHash,
    noteHtml,
    pdfAttached: data.attachPdf,
    actorUserId: user.id,
  });
  if (sent.outcome === 'invite_gone') return { ok: false, error: 'no_pending_contact' };
  if (sent.outcome === 'address_taken') return { ok: false, error: 'address_taken' };

  try {
    const ownerIdentity = ownerIdentityOf(owner);
    await publishNotificationEvent('proposal.sent_to_contact', {
      correlationId: sent.link.id,
      recipientEmail: contact.email,
      shareToken: rawToken,
      contactFirstName: contact.firstName,
      ownerName: ownerIdentity.name,
      ownerFirstName: ownerIdentity.firstName,
      senderIdentity: {
        displayName: senderDisplayName(ownerIdentity.name),
        replyToUserId: owner.id,
      },
      proposalTitle: request.title,
      expertName: clientDoc.expert.name,
      expertOrgName,
      summary: buildContactEmailSummary(clientDoc),
      noteHtml: noteHtml ?? undefined,
      attachments,
    });
  } catch (error) {
    // The save committed but the email never left: take the link back so the card reads
    // "Ready to send" again instead of claiming a send that did not happen.
    await revokeUnsentLink(sent.link.id, user.id);
    throw error;
  }

  trackServerAndFlush(PROPOSAL_SHARING_SERVER_EVENTS.SENT_TO_CONTACT, {
    has_note: noteHtml !== null,
    pdf_attached: data.attachPdf,
    is_resend: sent.isResend,
    distinct_id: user.id,
  });

  log.info('Proposal sent to contact', {
    relationshipId: relationship.id,
    shareLinkId: sent.link.id,
    isResend: sent.isResend,
    pdfAttached: data.attachPdf,
  });

  revalidatePath(`/projects/${request.id}/proposal/${relationship.id}`);
  return { ok: true, contactFirstName: contact.firstName };
}
