import { Worker, type Job } from 'bullmq';
import * as Sentry from '@sentry/node';
import {
  findProjectionForMeeting,
  meetingCalendarEventsRepository,
  meetingContextsRepository,
  meetingsRepository,
  type Meeting,
} from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { isBookableContextType, selectPrimaryMeetingContext } from '@balo/shared/meetings';
import type { FastifyBaseLogger } from 'fastify';
import { createRedisConnection } from '../lib/redis.js';
import { buildJobId, getQueue } from '../lib/queue.js';
import { publishBookingCalendarInvites } from '../services/calendar-invites/publish-calendar-invites.js';
import { projectBookingCalendarEvent } from '../services/consultation-events/booking-calendar-projection.js';
import type { CalendarProjectedContextType } from '../services/consultation-events/calendar-context-registry.js';
import { withdrawMeetingCalendarProjection } from '../services/meetings/withdraw-meeting-calendar.js';

const logger = createLogger('meeting-calendar-handover-worker');

/** A `FastifyBaseLogger`-shaped adapter, as `booking-calendar-projection-job.ts` uses. */
const jobLogger = logger as unknown as FastifyBaseLogger;

export const MEETING_CALENDAR_HANDOVER_QUEUE = 'meeting-calendar-handover';

const MAX_ATTEMPTS = 5;

/** The checkpoint a retry resumes from. Absent means nothing has been withdrawn yet. */
export type MeetingCalendarHandoverStage = 'withdrawn' | 'projected';

export interface MeetingCalendarHandoverJobData {
  meetingId: string;
  fromExpertProfileId: string;
  toExpertProfileId: string;
  /** The handover's audit row id: the per-write correlation handle for the withdrawal. */
  handoverAuditId: string;
  stage?: MeetingCalendarHandoverStage;
}

/**
 * Enqueues one handover job per meeting. The job id carries the handover's audit id, so a retried
 * route call collapses onto the jobs already queued, while a later handover of the same meeting
 * (a different audit row) never does.
 */
export async function enqueueMeetingCalendarHandover(
  data: Omit<MeetingCalendarHandoverJobData, 'stage'>
): Promise<void> {
  await getQueue(MEETING_CALENDAR_HANDOVER_QUEUE).add('handover', data, {
    jobId: buildJobId(MEETING_CALENDAR_HANDOVER_QUEUE, data.handoverAuditId, data.meetingId),
    attempts: MAX_ATTEMPTS,
    backoff: { type: 'exponential', delay: 10_000 },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 5000 },
  });
}

function logFields(data: MeetingCalendarHandoverJobData): Record<string, string> {
  return {
    meetingId: data.meetingId,
    fromExpertProfileId: data.fromExpertProfileId,
    toExpertProfileId: data.toExpertProfileId,
    handoverAuditId: data.handoverAuditId,
  };
}

/** The booking context that decides how the meeting is titled and projected, or null. */
async function resolveProjectionContext(
  meetingId: string
): Promise<{ contextType: CalendarProjectedContextType; contextId: string } | null> {
  const contexts = await meetingContextsRepository.listByMeeting(meetingId);
  const primary = selectPrimaryMeetingContext(contexts);
  if (!primary.ok) return null;
  const { contextType, contextId } = primary.context;
  return isBookableContextType(contextType) ? { contextType, contextId } : null;
}

/**
 * H2. Retires the former expert's calendar row (and tells their guests), leaving the client's row
 * alone. Throws when an expert row is still live afterwards (a CANCEL was not enqueued), because
 * retiring it would hide the missing withdrawal.
 */
async function withdrawFormerExpert(data: MeetingCalendarHandoverJobData): Promise<void> {
  const { meetingId, fromExpertProfileId, handoverAuditId } = data;
  await withdrawMeetingCalendarProjection(
    {
      meetingId,
      cancelAuditId: handoverAuditId,
      expertProfileId: fromExpertProfileId,
      parties: ['expert'],
    },
    jobLogger
  );
  const live = await meetingCalendarEventsRepository.listLiveByMeeting(meetingId);
  if (live.some((row) => row.party === 'expert')) {
    throw new Error(`Former expert's calendar row for meeting ${meetingId} is still live`);
  }
}

/**
 * H3. Projects the new expert's calendar entry. A live expert row means an earlier attempt already
 * projected (it threw after writing, or before the checkpoint), so it is skipped rather than
 * duplicated. Returns the context the invites need, or null when none can be resolved.
 */
async function projectNewExpert(
  data: MeetingCalendarHandoverJobData,
  meeting: Meeting
): Promise<CalendarProjectedContextType | null> {
  const { meetingId, toExpertProfileId } = data;
  const context = await resolveProjectionContext(meetingId);
  if (context === null) {
    jobLogger.error(
      logFields(data),
      'Calendar handover could not resolve the meeting context — the new expert has no calendar entry'
    );
    return null;
  }

  const live = await meetingCalendarEventsRepository.listLiveByMeeting(meetingId);
  if (live.some((row) => row.party === 'expert')) return context.contextType;

  const delivery = await projectBookingCalendarEvent(
    { meeting, expertProfileId: toExpertProfileId },
    context.contextType,
    context.contextId,
    jobLogger
  );
  if (delivery === 'failed') {
    throw new Error(`Projecting the new expert's calendar entry for meeting ${meetingId} failed`);
  }
  return context.contextType;
}

/**
 * The handler (exported for unit testing without a Redis-backed Worker).
 *
 * The payload carries no window: every run re-reads the meeting, so a reschedule that committed
 * between the enqueue and the run is projected at its current time.
 *
 * ```
 * H1  read the meeting. Missing, cancelled or ended → stop. Its live consultation must still name
 *     the new expert, otherwise a later handover superseded this job → stop
 * H2  withdraw the former expert's row and CANCEL their guests        (checkpoint: withdrawn)
 * H3  project the new expert's calendar entry                        (checkpoint: projected)
 * H4  publish the booking invites for the new expert's row
 * ```
 *
 * The checkpoint is written with `job.updateData`, so a retry skips the stages already done: the
 * vendor create in H3 is not idempotent, and re-running it after it succeeded would duplicate the
 * event. The client's own row is untouched, and H4 publishes for the expert's row only, so the
 * client gets no second invite.
 */
export async function processMeetingCalendarHandover(
  job: Job<MeetingCalendarHandoverJobData>
): Promise<void> {
  const { data } = job;
  const { meetingId, toExpertProfileId } = data;

  const meeting = await meetingsRepository.findById(meetingId);
  if (meeting === undefined || meeting.status === 'cancelled' || meeting.status === 'ended') {
    logger.info(
      { ...logFields(data), status: meeting?.status ?? 'missing' },
      'Calendar handover skipped — the meeting is gone or over'
    );
    return;
  }

  const projection = await findProjectionForMeeting(meetingId);
  if (projection?.expertProfileId !== toExpertProfileId) {
    logger.info(
      { ...logFields(data), currentExpertProfileId: projection?.expertProfileId ?? 'none' },
      'Calendar handover skipped — the meeting no longer belongs to the expert this job hands it to'
    );
    return;
  }

  let stage = data.stage;
  if (stage === undefined) {
    await withdrawFormerExpert(data);
    stage = 'withdrawn';
    await job.updateData({ ...data, stage });
  }

  let contextType: CalendarProjectedContextType | null = null;
  if (stage === 'withdrawn') {
    contextType = await projectNewExpert(data, meeting);
    if (contextType === null) return;
    stage = 'projected';
    await job.updateData({ ...data, stage });
  } else {
    contextType = (await resolveProjectionContext(meetingId))?.contextType ?? null;
    if (contextType === null) {
      logger.error(
        logFields(data),
        'Calendar handover could not resolve the meeting context — no invites sent'
      );
      return;
    }
  }

  await publishBookingCalendarInvites(
    { meetingId, contextType, expertProfileId: toExpertProfileId, parties: ['expert'] },
    jobLogger
  );
  logger.info(logFields(data), 'Calendar handover complete');
}

export function startMeetingCalendarHandoverWorker(): Worker<MeetingCalendarHandoverJobData> {
  const worker = new Worker<MeetingCalendarHandoverJobData>(
    MEETING_CALENDAR_HANDOVER_QUEUE,
    processMeetingCalendarHandover,
    { connection: createRedisConnection(), concurrency: 2 }
  );

  worker.on('failed', (job, err) => {
    const fields = job === undefined ? {} : logFields(job.data);
    const finalAttempt = job === undefined || job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!finalAttempt) {
      logger.warn(
        { ...fields, error: err.message },
        'Calendar handover attempt failed — will retry'
      );
      return;
    }
    logger.error(
      { ...fields, error: err.message, stack: err.stack },
      'Calendar handover failed after every retry — the calendars may not reflect the new expert'
    );
    Sentry.captureException(err, { extra: fields });
  });

  return worker;
}
