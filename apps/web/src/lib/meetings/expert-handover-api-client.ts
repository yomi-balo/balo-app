import 'server-only';

import { loggedFetch } from '@/lib/logging/fetch-wrapper';
import { log } from '@/lib/logging';
import { mapWithConcurrency } from '@balo/shared/async';
import { getApiUrl } from '@/lib/api/balo-api-client';

/**
 * The web→api hop for the post-commit calendar half of an expert handover:
 * `POST /meetings/expert-handover`. It carries the system key (`x-internal-api-key`), not the
 * viewer's token: the handover transaction has already committed, so this is a system
 * consequence and never a user act (the `cancelled-teardown-api-client` posture).
 *
 * Never throws: the work has ALREADY MOVED by the time this runs, so a transport error or a
 * non-2xx is logged and swallowed. It chunks at {@link EXPERT_HANDOVER_BATCH_SIZE}, the route
 * body's `.max()`, so an engagement with many upcoming meetings costs extra round trips rather
 * than a 400 that drops the whole list. A failing chunk is logged and the rest still run.
 */
/** Must not exceed the route schema's `.max()` (`apps/api/.../expert-handover.schema.ts`). */
export const EXPERT_HANDOVER_BATCH_SIZE = 25;

export interface ExpertHandoverRequest {
  readonly handoverAuditId: string;
  readonly fromExpertProfileId: string;
  readonly toExpertProfileId: string;
  readonly meetingIds: readonly string[];
}

export async function postExpertHandover(request: ExpertHandoverRequest): Promise<void> {
  const { meetingIds } = request;
  if (meetingIds.length === 0) return;

  const secret = process.env.INTERNAL_API_SECRET;
  if (!secret) {
    log.error('INTERNAL_API_SECRET not configured — cannot post expert handover', {
      handoverAuditId: request.handoverAuditId,
      meetingCount: meetingIds.length,
    });
    return;
  }

  const batches: string[][] = [];
  for (let offset = 0; offset < meetingIds.length; offset += EXPERT_HANDOVER_BATCH_SIZE) {
    batches.push(meetingIds.slice(offset, offset + EXPERT_HANDOVER_BATCH_SIZE));
  }
  // Concurrency 1 on purpose: this runs once, after commit, and parallel internal POSTs buy nothing.
  await mapWithConcurrency(batches, 1, (batchIds) =>
    postOneBatch(secret, { ...request, meetingIds: batchIds })
  );
}

/** One ≤{@link EXPERT_HANDOVER_BATCH_SIZE} batch. Logs and swallows; never throws. */
async function postOneBatch(secret: string, batch: ExpertHandoverRequest): Promise<void> {
  try {
    const response = await loggedFetch(`${getApiUrl()}/meetings/expert-handover`, {
      service: 'balo-api',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-api-key': secret,
      },
      body: JSON.stringify({
        handoverAuditId: batch.handoverAuditId,
        fromExpertProfileId: batch.fromExpertProfileId,
        toExpertProfileId: batch.toExpertProfileId,
        meetingIds: batch.meetingIds,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      log.error('Expert handover post failed', {
        status: response.status,
        body,
        handoverAuditId: batch.handoverAuditId,
        meetingCount: batch.meetingIds.length,
      });
    }
  } catch (error) {
    log.error('Expert handover request failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      handoverAuditId: batch.handoverAuditId,
      meetingCount: batch.meetingIds.length,
    });
  }
}
