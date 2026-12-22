import { randomUUID } from 'node:crypto';
import { caseMissedCallsRepository } from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { planBookableNotices } from '@balo/shared/experts';
import { trackServer, EXPERT_SETUP_SERVER_EVENTS } from '@balo/analytics/server';
import { mapWithConcurrency } from '../../lib/map-with-concurrency.js';
import { notificationEvents } from '../../notifications/publisher.js';

const log = createLogger('expert-bookable-notice');

const PUBLISH_CONCURRENCY = 5;

/**
 * Tells each client waiting on a case with this expert that a call can now be booked. Runs after
 * the bookable false→true flip has committed. Never throws: a failed notice must not fail the
 * flip's caller.
 */
export async function notifyClientsExpertBookable(expertProfileId: string): Promise<void> {
  try {
    const { expertFirstName, candidates } =
      await caseMissedCallsRepository.listBookableNoticeCandidates(expertProfileId);

    const { payloads, analytics } = planBookableNotices({
      expertFirstName,
      candidates: candidates.map((candidate) => ({
        engagementId: candidate.engagementId,
        recipientId: candidate.recipientUserId,
        caseTitle: candidate.caseTitle,
        reason: candidate.reason,
      })),
      mintId: randomUUID,
    });

    await mapWithConcurrency(payloads, PUBLISH_CONCURRENCY, (payload) =>
      notificationEvents.publish('expert.bookable_on_case', payload)
    );

    for (const row of analytics) {
      trackServer(EXPERT_SETUP_SERVER_EVENTS.BOOKABLE_NOTICE_SENT, {
        expert_id: expertProfileId,
        case_count: row.case_count,
        reason: row.reason,
        distinct_id: expertProfileId,
      });
    }
  } catch (error: unknown) {
    log.error(
      {
        expertProfileId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'Failed to notify clients that an expert is bookable'
    );
  }
}
