import 'server-only';

import type { ProjectRequestWithRelations, ProposalShareLink } from '@balo/db';
import { runAfterResponse } from '@/lib/after-response';
import { userMayReceiveContactAlerts } from '@/lib/authz/send-proposal-to-client';
import { log } from '@/lib/logging';
import { publishNotificationEventNow } from '@/lib/notifications/publish';
import { PROPOSAL_SHARING_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';

const MS_PER_HOUR = 3_600_000;

interface ReportContactLinkOpenInput {
  link: Pick<
    ProposalShareLink,
    'id' | 'relationshipId' | 'isContactLink' | 'recipientFirstName' | 'createdAt'
  >;
  /** The NEW `access_count` that `recordAccess` returned for this open. */
  accessCount: number | undefined;
  request: Pick<ProjectRequestWithRelations, 'id' | 'title' | 'baloOwnerUserId'>;
}

/**
 * Tell the Balo owner that the contact opened their proposal link on Balo (BAL-694): the
 * in-app `proposal.contact_opened` alert plus the `proposal_contact_link_opened` analytics event.
 *
 * Fires ONLY for the first open (`accessCount === 1`, from the atomic `recordAccess` increment,
 * so exactly one of two concurrent opens sees it) of a link flagged `is_contact_link`. A
 * colleague link, a repeat open, or a request with no Balo owner does nothing, and an owner who
 * is deleted or no longer holds staff access is not alerted (the open is still tracked).
 *
 * ⚠ ONLY THE DECISION IS SYNCHRONOUS. The staff-liveness read, the publish and the analytics run
 * in `runAfterResponse`, after the contact's page has flushed, so a slow owner lookup never holds
 * the render. Never throws: a failure there must not break the page the contact is looking at.
 */
export function reportContactLinkOpen({
  link,
  accessCount,
  request,
}: Readonly<ReportContactLinkOpenInput>): void {
  const ownerId = request.baloOwnerUserId;
  if (!link.isContactLink || accessCount !== 1 || ownerId === null) return;

  runAfterResponse('contact link open report', () => announceFirstOpen(link, ownerId, request));
}

async function announceFirstOpen(
  link: ReportContactLinkOpenInput['link'],
  ownerId: string,
  request: ReportContactLinkOpenInput['request']
): Promise<void> {
  try {
    if (await userMayReceiveContactAlerts(ownerId)) {
      await publishNotificationEventNow('proposal.contact_opened', {
        correlationId: link.id,
        recipientUserId: ownerId,
        contactFirstName: link.recipientFirstName ?? 'Your contact',
        proposalTitle: request.title,
        projectRequestId: request.id,
        relationshipId: link.relationshipId,
      });
    }

    trackServerAndFlush(PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_LINK_OPENED, {
      hours_since_sent: Math.max(
        0,
        Math.floor((Date.now() - link.createdAt.getTime()) / MS_PER_HOUR)
      ),
      open_count: 1,
      distinct_id: `share_${link.id}`,
    });

    log.info('Contact proposal link first opened', { shareLinkId: link.id });
  } catch (error) {
    log.error('Contact open alert failed', {
      shareLinkId: link.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
}
