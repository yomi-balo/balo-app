import 'server-only';

import { randomUUID } from 'node:crypto';
import { caseMissedCallsRepository } from '@balo/db';
import { mapWithConcurrency } from '@balo/shared/async';
import { planBookableNotices } from '@balo/shared/experts';
import { log } from '@/lib/logging';
import { trackServerAndFlush, EXPERT_SETUP_SERVER_EVENTS } from '@/lib/analytics/server';
import { publishNotificationEventNow } from '@/lib/notifications/publish';
import { runAfterResponse } from '@/lib/after-response';

const PUBLISH_CONCURRENCY = 5;

async function notifyClientsExpertBookable(expertProfileId: string): Promise<void> {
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
      publishNotificationEventNow('expert.bookable_on_case', payload)
    );

    for (const row of analytics) {
      trackServerAndFlush(EXPERT_SETUP_SERVER_EVENTS.BOOKABLE_NOTICE_SENT, {
        expert_id: expertProfileId,
        case_count: row.case_count,
        reason: row.reason,
        distinct_id: expertProfileId,
      });
    }
  } catch (error: unknown) {
    log.error('Failed to notify clients that an expert is bookable', {
      expertProfileId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
}

/**
 * Tells each client waiting on a case with this expert that a call can now be booked. Runs after
 * the response (the flip happens during the dashboard render) and never throws.
 */
export function notifyClientsExpertBookableAfterResponse(expertProfileId: string): void {
  runAfterResponse('bookable notice', () => notifyClientsExpertBookable(expertProfileId));
}
