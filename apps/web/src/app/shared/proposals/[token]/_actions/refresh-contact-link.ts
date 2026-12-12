'use server';
import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { headers } from 'next/headers';
import { z } from 'zod';
import {
  projectRequestsRepository,
  proposalContactSendsRepository,
  proposalShareLinksRepository,
  proposalsRepository,
  requestExpertRelationshipsRepository,
  usersRepository,
  type User,
} from '@balo/db';
import { maskInviteEmail } from '@balo/shared/parties';
import { userMayReceiveContactAlerts } from '@/lib/authz/send-proposal-to-client';
import { log } from '@/lib/logging';
import { PROPOSAL_SHARING_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { contactLimitExceeded, contactSubjectId } from '@/lib/proposal-contact/contact-rate-limit';
import { contactRequestIp, hashContactToken } from '@/lib/proposal-contact/resolve-contact-link';
import {
  prepareContactProposalEmail,
  publishContactProposalEmail,
} from '@/lib/project-request/proposal/contact-send/publish-contact-email';

export type RefreshContactLinkError = 'validation' | 'rate_limited' | 'unavailable' | 'send_failed';

export type RequestFreshContactLinkResult =
  | { ok: true; maskedEmail: string }
  | { ok: false; error: RefreshContactLinkError; message: string };

const RATE_LIMITED_MESSAGE =
  "You've asked for a few links already. Check your inbox, or try again in an hour.";
const GENERIC_MESSAGE =
  "We couldn't send a fresh link. Ask whoever sent you the proposal to send it again.";

const inputSchema = z.object({ token: z.string().min(32).max(128) });

function refuse(error: RefreshContactLinkError): RequestFreshContactLinkResult {
  return {
    ok: false,
    error,
    message: error === 'rate_limited' ? RATE_LIMITED_MESSAGE : GENERIC_MESSAGE,
  };
}

/**
 * Who the fresh email names as sender: the request's Balo owner while they are still live staff,
 * else the person who sent the lapsed link.
 */
async function loadSender(
  ownerId: string | null,
  linkCreatorId: string
): Promise<User | undefined> {
  if (ownerId !== null && (await userMayReceiveContactAlerts(ownerId))) {
    const owner = await usersRepository.findById(ownerId);
    if (owner !== undefined) return owner;
  }
  return usersRepository.findById(linkCreatorId);
}

/** Take back a link whose email never left. Best effort: a failure is logged, not thrown. */
async function revokeUnsentLink(linkId: string, actorUserId: string): Promise<void> {
  try {
    await proposalShareLinksRepository.revoke({ id: linkId, actorUserId });
  } catch (error) {
    log.error('Revoking the refreshed contact link after a failed publish failed', {
      shareLinkId: linkId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
}

/**
 * Email a fresh link to the address a lapsed contact link is bound to. The input is the lapsed
 * token alone: there is no address field, so the email can only go to the bound address. The
 * lapsed link's owner invite is re-issued with it (they share a 30-day clock). Every refusal
 * beyond the rate limit reads the same, so the reply says nothing about why.
 */
export async function requestFreshContactLink(input: {
  token: string;
}): Promise<RequestFreshContactLinkResult> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return refuse('validation');

  const presentedHash = hashContactToken(parsed.data.token);
  const ipSubject = contactSubjectId(contactRequestIp(await headers()));
  if (
    await contactLimitExceeded([
      { bucket: 'contact-refresh-link', subject: contactSubjectId(presentedHash) },
      { bucket: 'contact-refresh-ip', subject: ipSubject },
    ])
  ) {
    log.warn('Contact link refresh rate limited', { tokenHashPrefix: presentedHash.slice(0, 8) });
    return refuse('rate_limited');
  }

  try {
    return await refreshAndSend(presentedHash);
  } catch (error) {
    log.error('Contact link refresh failed', {
      tokenHashPrefix: presentedHash.slice(0, 8),
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return refuse('send_failed');
  }
}

async function refreshAndSend(presentedHash: string): Promise<RequestFreshContactLinkResult> {
  const refreshable = await proposalShareLinksRepository.findRefreshableContactLink(presentedHash);
  if (refreshable === undefined) return refuse('unavailable');

  const proposal = await proposalsRepository.findCurrentByRelationship(refreshable.relationshipId);
  if (proposal === undefined || proposal.status === 'draft') return refuse('unavailable');
  const relationshipRow = await requestExpertRelationshipsRepository.findById(
    refreshable.relationshipId
  );
  const request =
    relationshipRow === undefined
      ? undefined
      : await projectRequestsRepository.findByIdWithRelations(relationshipRow.projectRequestId);
  const relationship = request?.relationships.find((r) => r.id === refreshable.relationshipId);
  if (!request || relationship === undefined) return refuse('unavailable');

  const sender = await loadSender(request.baloOwnerUserId, refreshable.createdByUserId);
  if (sender === undefined) return refuse('unavailable');

  // The PDF is re-attached only while the proposal is still open to accept.
  const attachPdf = refreshable.pdfAttached === true && proposal.status === 'submitted';
  const prepared = await prepareContactProposalEmail({
    request,
    relationship,
    proposal,
    attachPdf,
  });

  const rawToken = randomBytes(32).toString('base64url');
  const refreshed = await proposalContactSendsRepository.refreshContactLink({
    presentedLinkId: refreshable.presentedLinkId,
    tokenHash: createHash('sha256').update(rawToken).digest('hex'),
    pdfAttached: attachPdf,
  });
  if (refreshed.outcome !== 'refreshed') return refuse('unavailable');

  try {
    await publishContactProposalEmail({
      prepared,
      request,
      owner: sender,
      linkId: refreshed.link.id,
      recipientEmail: refreshable.recipientEmail,
      contactFirstName: refreshable.recipientFirstName ?? 'there',
      rawToken,
      noteHtml: refreshed.link.noteHtml,
    });
  } catch (error) {
    await revokeUnsentLink(refreshed.link.id, refreshable.createdByUserId);
    throw error;
  }

  trackServerAndFlush(PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_LINK_REFRESHED, {
    distinct_id: `share_${refreshed.link.id}`,
  });
  log.info('Contact link refreshed', {
    presentedLinkId: refreshable.presentedLinkId,
    newLinkId: refreshed.link.id,
  });
  return { ok: true, maskedEmail: maskInviteEmail(refreshable.recipientEmail) };
}
