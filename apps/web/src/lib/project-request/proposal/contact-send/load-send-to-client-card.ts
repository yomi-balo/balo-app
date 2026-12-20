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
import {
  sessionMaySendProposals,
  userMayReceiveContactAlerts,
} from '@/lib/authz/send-proposal-to-client';
import { loadInviteEligibility } from '@/lib/party-invites/eligibility';
import type { SessionUser } from '@/lib/auth/session';
import { formatWholeCurrency } from '@/lib/utils/currency';
import { buildContactEmailSummary } from './email-summary';
import { loadClientReviewDoc } from './load-client-doc';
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

/**
 * The staff "Send to client" card (BAL-694), or `null` when it has no business on the page: the
 * company must still have a pending owner invite (nobody has joined) and the relationship's
 * current proposal must be `submitted`. `sent` comes from the live contact link; `openedAtIso`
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
  if (adminDoc.status !== 'submitted') return null;

  const [pending, proposal] = await Promise.all([
    partyInvitesRepository.findPendingOwnerInvite(request.companyId),
    proposalsRepository.findCurrentByRelationship(relationship.id),
  ]);
  if (pending === undefined || proposal?.status !== 'submitted') return null;

  const ownerId = request.baloOwnerUserId;
  const [owner, ownerIsLive, contactLink, expertOrgName, clientDoc, eligibility] =
    await Promise.all([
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
    owner: owner === undefined || !ownerIsLive ? null : ownerIdentityOf(owner),
    viewerIsOwner: ownerId !== null && ownerId === actor.id,
    companyName: request.company?.name ?? 'the client',
    companyDomains: eligibility.eligible ? eligibility.domains : [],
    repliesFiled: inboundReplyDomain() !== null,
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
