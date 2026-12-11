import 'server-only';

import {
  partyInvitesRepository,
  proposalsRepository,
  proposalShareLinksRepository,
  usersRepository,
  type ProjectRequestWithRelations,
} from '@balo/db';
import type { ProposalReviewDoc } from '@/components/balo/project-request/proposal/proposal-review-types';
import { pricingMethodLabel } from '@/components/balo/project-request/proposal/proposal-summary-cells';
import { sessionMaySendProposals } from '@/lib/authz/send-proposal-to-client';
import type { SessionUser } from '@/lib/auth/session';
import { formatWholeCurrency } from '@/lib/utils/currency';
import { buildContactEmailSummary } from './email-summary';
import { loadClientReviewDoc } from './load-client-doc';
import { ownerIdentityOf } from './owner-identity';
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

/**
 * The staff "Send to client" card (BAL-694), or `null` when it has no business on the page: the
 * company must still have a pending owner invite (nobody has joined) and the relationship's
 * current proposal must be `submitted`. `sent` comes from the live contact link; `openedAtIso`
 * is `lastAccessedAt` once the contact has opened it on Balo. `canSend` is only a render hint.
 */
export async function loadSendToClientCard({
  request,
  relationship,
  adminDoc,
  actor,
}: Readonly<LoadSendToClientCardInput>): Promise<SendToClientCardView | null> {
  if (adminDoc.status !== 'submitted') return null;

  const [pending, proposal] = await Promise.all([
    partyInvitesRepository.findPendingOwnerInvite(request.companyId),
    proposalsRepository.findCurrentByRelationship(relationship.id),
  ]);
  if (pending === undefined || proposal?.status !== 'submitted') return null;

  const ownerId = request.baloOwnerUserId;
  const [owner, contactLink, expertOrgName, clientDoc] = await Promise.all([
    ownerId === null ? Promise.resolve(undefined) : usersRepository.findById(ownerId),
    proposalShareLinksRepository.findLiveContactLink(relationship.id),
    proposalsRepository.findExpertOrgName(proposal.id),
    loadClientReviewDoc(proposal, relationship, request.company?.name ?? 'the client'),
  ]);

  const opened = contactLink !== undefined && contactLink.accessCount > 0;
  return {
    requestId: request.id,
    relationshipId: relationship.id,
    proposalTitle: request.title,
    proposalVersion: adminDoc.version,
    expertName: adminDoc.expert.name,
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
    owner: owner === undefined ? null : ownerIdentityOf(owner),
    canSend: sessionMaySendProposals(actor),
    sent:
      contactLink === undefined
        ? null
        : {
            sentAtIso: contactLink.createdAt.toISOString(),
            recipientEmail: contactLink.recipientEmail,
            pdfAttached: contactLink.pdfAttached ?? false,
            expiresAtIso: contactLink.expiresAt.toISOString(),
            openedAtIso:
              opened && contactLink.lastAccessedAt !== null
                ? contactLink.lastAccessedAt.toISOString()
                : null,
          },
    previewSummary: buildContactEmailSummary(clientDoc),
  };
}
