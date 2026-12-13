import { Worker, type Job } from 'bullmq';
import * as Sentry from '@sentry/node';
import { createLogger } from '@balo/shared/logging';
import type { FastifyBaseLogger } from 'fastify';
import { createRedisConnection } from '../lib/redis.js';
import { buildJobId, getQueue } from '../lib/queue.js';
import { disconnectAllExpertCalendars } from '../services/calendar/disconnect-all-calendars.js';

const logger = createLogger('calendar-disconnect-all-worker');

/** A `FastifyBaseLogger`-shaped adapter, as `booking-calendar-projection-job.ts` uses. */
const jobLogger = logger as unknown as FastifyBaseLogger;

export const CALENDAR_DISCONNECT_ALL_QUEUE = 'calendar-disconnect-all';

const MAX_ATTEMPTS = 5;

export interface CalendarDisconnectAllJobData {
  expertProfileId: string;
}

/**
 * Enqueues the all-providers disconnect that follows a member's departure. `requestKey` is the
 * caller's idempotency handle (the ended membership id): a repeat of the same request for the
 * same expert collapses to one job while the first is retained.
 */
export async function enqueueCalendarDisconnectAll(
  expertProfileId: string,
  requestKey: string
): Promise<void> {
  await getQueue(CALENDAR_DISCONNECT_ALL_QUEUE).add(
    'disconnect-all',
    { expertProfileId } satisfies CalendarDisconnectAllJobData,
    {
      jobId: buildJobId(CALENDAR_DISCONNECT_ALL_QUEUE, expertProfileId, requestKey),
      attempts: MAX_ATTEMPTS,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 5000 },
    }
  );
}

/** The handler (exported for unit testing without a Redis-backed Worker). */
export async function processCalendarDisconnectAll(
  job: Job<CalendarDisconnectAllJobData>
): Promise<void> {
  const { expertProfileId } = job.data;
  await disconnectAllExpertCalendars(expertProfileId, jobLogger);
  logger.info({ expertProfileId }, 'Disconnected every calendar connection');
}

export function startCalendarDisconnectAllWorker(): Worker<CalendarDisconnectAllJobData> {
  const worker = new Worker<CalendarDisconnectAllJobData>(
    CALENDAR_DISCONNECT_ALL_QUEUE,
    processCalendarDisconnectAll,
    { connection: createRedisConnection(), concurrency: 1 }
  );

  worker.on('failed', (job, err) => {
    const expertProfileId = job?.data.expertProfileId;
    const finalAttempt = job === undefined || job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!finalAttempt) {
      logger.warn(
        { expertProfileId, error: err.message },
        'Calendar disconnect attempt failed — will retry'
      );
      return;
    }
    logger.error(
      { expertProfileId, error: err.message, stack: err.stack },
      'Calendar disconnect failed after every retry — the expert may still hold a live connection'
    );
    Sentry.captureException(err, { extra: { expertProfileId } });
  });

  return worker;
}
