import { calendarRepository } from '@balo/db';
import { trackServer, CALENDAR_SERVER_EVENTS } from '@balo/analytics/server';
import type { FastifyBaseLogger } from 'fastify';
import { enqueueAvailabilityCacheRebuild } from '../../jobs/availability-cache.js';
import { mapWithConcurrency } from '../../lib/map-with-concurrency.js';
import { reconcileExpertSearchability } from '../experts/searchability.js';
import { disconnectProvider } from './apiroc-connection.js';

/**
 * The expert's own disconnect de-list. It runs after the disconnect has already committed (the
 * connections are gone), so a reconcile failure logs and continues rather than failing the
 * caller: reporting a committed disconnect as failed would also leave `searchable: true` on an
 * expert with no calendar.
 */
export async function reconcileAfterDisconnect(
  expertProfileId: string,
  provider: string | undefined,
  log: FastifyBaseLogger
): Promise<void> {
  try {
    await reconcileExpertSearchability({
      expertProfileId,
      source: 'calendar_disconnected',
      actorUserId: null,
      publishNotification: true,
    });
  } catch (error: unknown) {
    log.error(
      {
        expertProfileId,
        provider,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'searchability_reconcile_failed'
    );
  }
}

/**
 * Disconnects every live calendar connection an expert holds.
 *
 * Converges on retry: the listing returns only live connections, so a second run after a partial
 * first one disconnects whatever is left. Each step after the disconnect loop is the same
 * post-commit work the per-provider disconnect does, so a retried run repeats them harmlessly.
 * Throws on a failed vendor disconnect or soft delete, which is what lets the job retry.
 */
export async function disconnectAllExpertCalendars(
  expertProfileId: string,
  log: FastifyBaseLogger
): Promise<void> {
  const connections = await calendarRepository.listConnectionsByExpertProfileId(expertProfileId);
  // Serial on purpose: one vendor account at a time keeps a partial failure easy to reason about.
  await mapWithConcurrency(connections, 1, (connection) =>
    disconnectProvider(expertProfileId, connection.provider)
  );
  await calendarRepository.softDeleteConnection(expertProfileId);

  // Recompute from whatever remains (nothing, here) rather than clearing the cache.
  await enqueueAvailabilityCacheRebuild(expertProfileId, log);
  await reconcileAfterDisconnect(expertProfileId, undefined, log);

  trackServer(CALENDAR_SERVER_EVENTS.DISCONNECTED, { distinct_id: expertProfileId });
}
