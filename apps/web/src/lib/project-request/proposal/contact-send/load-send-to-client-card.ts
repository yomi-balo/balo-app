import 'server-only';

import {
  partyInvitesRepository,
  proposalChangeRequestsRepository,
  proposalsRepository,
  proposalShareLinksRepository,
  usersRepository,
  type ProjectRequestWithRelations,
} from '@balo/db';
import type { ProposalReviewDoc } from '@/components/balo/project-request/proposal/proposal-review-types';
import { pricingMethodLabel } from '@/components/balo/project-request/proposal/proposal-summary-cells';
import {
  sessionMaySendProposals,
  userMayReceiveContactAlerts,
} from '@/lib/authz/send-proposal-to-client';
import { loadInviteEligibility } from '@/lib/party-invites/eligibility';
import { companyAwaitsClaim } from '@/lib/client-setup/company-awaiting-claim';
import { resolveChangeRequester } from '@/lib/project-request/change-request-requester';
import { PROPOSAL_CHANGE_SECTIONS } from '@balo/shared/project-requests';
import type { SessionUser } from '@/lib/auth/session';
import { formatWholeCurrency } from '@/lib/utils/currency';
import { buildContactEmailSummary } from './email-summary';
import { loadClientReviewDoc } from './load-client-doc';
import { firstWordOf } from './first-word-of';
import { ownerIdentityOf } from './owner-identity';
import { inboundReplyDomain } from './reply-route';
import type { SendToClientCardView } from './types';

type Relationship = ProjectRequestWithRelations['relationships'][number];

interface LoadSendToClientCardInput {
  request: ProjectRequestWithRelations;
  relationship: Relationship;
  /** The admin-audience doc the staff page already loaded; only identity and version are read. */
  adminDoc: ProposalReviewDoc;
  actor: SessionUser;
}

/** `A$78,000 · Fixed price` — the CLIENT price (`adminPricing.clientPriceCents`), never the quote. */
function totalLineOf(doc: ProposalReviewDoc, clientPriceCents: number): string {
  const estimate = doc.pricingMethod === 'tm' ? ' est.' : '';
  return `${formatWholeCurrency(clientPriceCents, doc.currency)}${estimate} · ${pricingMethodLabel(doc.pricingMethod)}`;
}

/** The expert's first name from their profile, else the first word of the display name. */
function expertFirstNameOf(relationship: Relationship, displayName: string): string {
  const first = relationship.expertProfile.user.firstName?.trim() ?? '';
  return first === '' ? firstWordOf(displayName) : first;
}

type ContactLink = Awaited<ReturnType<typeof proposalShareLinksRepository.findLiveContactLink>>;

/** The card's `sent` block from the live contact link, or null before the first send. */
function sentViewOf(link: ContactLink): SendToClientCardView['sent'] {
  if (link === undefined) return null;
  const opened = link.accessCount > 0 && link.lastAccessedAt !== null;
  return {
    sentAtIso: link.createdAt.toISOString(),
    recipientEmail: link.recipientEmail,
    pdfAttached: link.pdfAttached ?? false,
    expiresAtIso: link.expiresAt.toISOString(),
    openedAtIso: opened ? (link.lastAccessedAt?.toISOString() ?? null) : null,
  };
}

/** Statuses at which the card has something to say: ready to send, or the expert is revising. */
const CARD_STATUSES: ReadonlySet<string> = new Set(['submitted', 'changes_requested']);

/** The change request still open on the proposal, shaped for the card, or null when none exists. */
async function loadChangesRequested(
  request: ProjectRequestWithRelations,
  proposal: { id: string; version: number },
  actor: SessionUser
): Promise<SendToClientCardView['changesRequested']> {
  const [latest] = await proposalChangeRequestsRepository.listByProposal(proposal.id);
  if (latest === undefined) return null;
  const requester = await resolveChangeRequester({
    requestedByUserId: latest.requestedByUserId,
    companyId: request.companyId,
    companyName: request.company?.name ?? '',
  });
  return {
    requesterName: requester.firstName === '' ? 'Balo' : requester.firstName,
    requestedByViewer: latest.requestedByUserId === actor.id,
    section: PROPOSAL_CHANGE_SECTIONS.find((s) => s === latest.section) ?? 'general',
    askedAtIso: latest.createdAt.toISOString(),
    nextVersion: proposal.version + 1,
  };
}

/**
 * The staff "Send to client" card (BAL-694), or `null` when it has no business on the page: the
 * company must still have a pending owner invite (nobody has joined) and the relationship's
 * current proposal must be `submitted`, or `changes_requested` while the expert revises (BAL-720;
 * the card then shows a status and no buttons). `canRevise` needs the session capability hint AND a
 * company nobody has joined. `sent` comes from the live contact link; `openedAtIso`
 * is `lastAccessedAt` once the contact has opened it on Balo. `canSend` is only a render hint.
 * `owner` is null unless the assignee is still live staff, and `companyDomains` is empty when the
 * company cannot honour an own-domain invite: both block Send.
 */
export async function loadSendToClientCard({
  request,
  relationship,
  adminDoc,
  actor,
}: Readonly<LoadSendToClientCardInput>): Promise<SendToClientCardView | null> {
  if (!CARD_STATUSES.has(adminDoc.status)) return null;

  const [pending, proposal] = await Promise.all([
    partyInvitesRepository.findPendingOwnerInvite(request.companyId),
    proposalsRepository.findCurrentByRelationship(relationship.id),
  ]);
  if (pending === undefined || proposal === undefined || !CARD_STATUSES.has(proposal.status)) {
    return null;
  }

  const ownerId = request.baloOwnerUserId;
  const [
    owner,
    ownerIsLive,
    contactLink,
    expertOrgName,
    clientDoc,
    eligibility,
    awaitsClaim,
    changesRequested,
  ] = await Promise.all([
    ownerId === null ? Promise.resolve(undefined) : usersRepository.findById(ownerId),
    ownerId === null ? Promise.resolve(false) : userMayReceiveContactAlerts(ownerId),
    proposalShareLinksRepository.findLiveContactLink(relationship.id),
    proposalsRepository.findExpertOrgName(proposal.id),
    loadClientReviewDoc(
      proposal,
      relationship,
      request.company?.name ?? 'the client',
      request.companyId
    ),
    loadInviteEligibility('company', request.companyId),
    companyAwaitsClaim(request.companyId),
    proposal.status === 'changes_requested'
      ? loadChangesRequested(request, proposal, actor)
      : Promise.resolve(null),
  ]);
  // The expert is revising but no change request survives to say who asked: nothing true to show.
  if (proposal.status === 'changes_requested' && changesRequested === null) return null;

  return {
    requestId: request.id,
    relationshipId: relationship.id,
    proposalTitle: request.title,
    proposalVersion: adminDoc.version,
    proposalId: proposal.id,
    expertName: adminDoc.expert.name,
    expertFirstName: expertFirstNameOf(relationship, adminDoc.expert.name),
    expertOrgName,
    totalLine: totalLineOf(
      adminDoc,
      adminDoc.adminPricing?.clientPriceCents ?? clientDoc.priceCents
    ),
    contact: {
      firstName: pending.firstName ?? '',
      lastName: pending.lastName ?? '',
      email: pending.email,
    },
    owner: owner === undefined || !ownerIsLive ? null : ownerIdentityOf(owner),
    viewerIsOwner: ownerId !== null && ownerId === actor.id,
    companyName: request.company?.name ?? 'the client',
    companyDomains: eligibility.eligible ? eligibility.domains : [],
    repliesFiled: inboundReplyDomain() !== null,
    viewerFirstName: actor.firstName?.trim() ?? '',
    canSend: sessionMaySendProposals(actor),
    canRevise: sessionMaySendProposals(actor) && awaitsClaim,
    changesRequested,
    sent: sentViewOf(contactLink),
    previewSummary: buildContactEmailSummary(clientDoc),
  };
}
