import 'server-only';

import {
  partyMembershipsRepository,
  proposalShareLinksRepository,
  usersRepository,
  type ProjectRequestWithRelations,
  type Proposal,
} from '@balo/db';
import type { ProposalAcceptedByColleaguePayload } from '@balo/shared/notifications';
import { log } from '@/lib/logging';
import { publishNotificationEventNow } from '@/lib/notifications/publish';
import { findClaimableContactInvite } from '@/lib/party-invites/claimable-contact-invite';
import { expertDisplayName } from '@/app/(dashboard)/projects/[requestId]/_actions/_shared/expert-display-name';

type Relationship = ProjectRequestWithRelations['relationships'][number];

export interface PublishColleagueAcceptInput {
  /** Who accepted: their account id and sign-in address. */
  acceptor: { id: string; email: string };
  /** The acceptor's display name, as the accept notification to the expert names them. */
  acceptorName: string;
  request: ProjectRequestWithRelations;
  relationship: Relationship;
  proposal: Pick<Proposal, 'id'>;
}

/** The one payload field the contact's channel reads: email until they hold the company, then in-app. */
type ContactRecipient = { recipientEmail: string } | { ownerUserId: string };

/**
 * How to reach the contact. An unclaimed owner invite means they have no seat yet, so email. A
 * contact with an account that is a live member of the company is told in-app; anyone else is
 * emailed. The bound address is stored lowercased at mint, which `findByEmail` needs.
 */
async function contactRecipientFor(
  recipientEmail: string,
  companyId: string
): Promise<ContactRecipient> {
  const claimable = await findClaimableContactInvite(recipientEmail, new Date(), { companyId });
  if (claimable !== null) return { recipientEmail };

  const account = await usersRepository.findByEmail(recipientEmail);
  if (account === undefined) return { recipientEmail };

  const role = await partyMembershipsRepository.getMemberRole('company', companyId, account.id);
  return role === undefined ? { recipientEmail } : { ownerUserId: account.id };
}

/**
 * Tell the contact and the request's Balo owner that someone other than the contact accepted the
 * proposal. Called after a fresh accept has committed, so the correlation id (the proposal id)
 * dedups a double publish. Runs inside the caller's deferred callback, so it awaits the POST
 * itself. Does nothing when the relationship has no live contact link or the
 * acceptor is the contact. Best effort: the accept is already committed, so a failure is logged and
 * swallowed.
 */
export async function publishColleagueAcceptBestEffort(
  input: PublishColleagueAcceptInput
): Promise<void> {
  const { acceptor, acceptorName, request, relationship, proposal } = input;
  try {
    const link = await proposalShareLinksRepository.findLiveContactLink(relationship.id);
    if (link === undefined) return;
    if (acceptor.email.toLowerCase() === link.recipientEmail.toLowerCase()) return;

    const contact = await contactRecipientFor(link.recipientEmail, request.companyId);
    const payload: ProposalAcceptedByColleaguePayload = {
      correlationId: proposal.id,
      projectRequestId: request.id,
      relationshipId: relationship.id,
      proposalTitle: request.title,
      companyName: request.company?.name ?? 'their company',
      expertName: expertDisplayName(relationship),
      acceptorName,
      contactFirstName: link.recipientFirstName ?? 'there',
      ...contact,
      ...(request.baloOwnerUserId ? { recipientUserId: request.baloOwnerUserId } : {}),
    };
    await publishNotificationEventNow('proposal.accepted_by_colleague', payload);
  } catch (error) {
    log.warn('Colleague accept notification failed', {
      requestId: request.id,
      relationshipId: relationship.id,
      proposalId: proposal.id,
      acceptorId: acceptor.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
}
