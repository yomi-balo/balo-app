import { DelayedError, Worker, type Job } from 'bullmq';
import type { FastifyBaseLogger } from 'fastify';
import {
  calendarRepository,
  calendarSubscriptionsRepository,
  meetingCalendarEventsRepository,
} from '@balo/db';
import type { CalendarConnection, DriftCheckCandidate } from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { createRedisConnection } from '../lib/redis.js';
import { buildJobId, getQueue } from '../lib/queue.js';
import { ApirocConfigError, ApirocError } from '../lib/apiroc/errors.js';
import { classifyRetry } from '../lib/apiroc/retry.js';
import { mapWithConcurrency } from '../lib/map-with-concurrency.js';
import { resolveConsultationEventContent } from '../services/consultation-events/index.js';
import {
  readCalendarDrift,
  type ActionableCalendarDriftReading,
} from '../services/consultation-events/read-calendar-drift.js';
import {
  restoreCalendarDrift,
  type CalendarDriftRestoreOutcome,
} from '../services/consultation-events/restore-calendar-drift.js';
import { reportCalendarDrift } from '../services/calendar/report-calendar-drift.js';
import { handleExpertCalendarMove } from '../services/meetings/handle-expert-calendar-move.js';

const log = createLogger('calendar-drift-check-worker');

/** A `FastifyBaseLogger`-shaped adapter, as the other calendar jobs use. */
const contentLogger = log as unknown as FastifyBaseLogger;

export const CALENDAR_DRIFT_CHECK_QUEUE = 'calendar-drift-check';

/** Deliveries must have stopped for this long before the calendar is read back. */
const QUIET_PERIOD_MS = 30_000;
/** A burst of edits never holds the check back past this long after its first ping. */
const MAX_QUIET_WAIT_MS = 120_000;
/** Trailing re-checks for a ping deduped against this job while it was running. */
const MAX_ROUNDS = 5;
/** Rate-limit deferrals; `moveToDelayed` consumes no attempt, so this counter is the only bound. */
const MAX_RATE_LIMIT_DEFERRALS = 5;

export interface CalendarDriftCheckJobData {
  expertProfileId: string;
  /** Epoch ms of the first ping of the burst this job answers. */
  firstPingAt: number;
  rounds?: number;
  rateLimitDeferrals?: number;
}

/**
 * Enqueues the per-expert drift check, delayed by the quiet period. The per-expert `jobId`
 * coalesces a burst of pings into one job; `removeOnComplete` and `removeOnFail` are `true` so a
 * retained job can never block the next enqueue for that expert.
 */
export async function enqueueCalendarDriftCheck(expertProfileId: string): Promise<void> {
  const queue = getQueue(CALENDAR_DRIFT_CHECK_QUEUE);
  await queue.add(
    'calendar-drift-check',
    { expertProfileId, firstPingAt: Date.now() } satisfies CalendarDriftCheckJobData,
    {
      jobId: buildJobId('calendar-drift-check', expertProfileId),
      delay: QUIET_PERIOD_MS,
      removeOnComplete: true,
      removeOnFail: true,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
    }
  );
}

/**
 * Returns `false` when the enqueue did not land. The webhook answers 503 on `false`, so the
 * delivery stays in the vendor's retry queue instead of being acknowledged into the void.
 */
export async function tryEnqueueCalendarDriftCheck(
  expertProfileId: string,
  requestLog: FastifyBaseLogger
): Promise<boolean> {
  try {
    await enqueueCalendarDriftCheck(expertProfileId);
    return true;
  } catch (error: unknown) {
    requestLog.error(
      { expertProfileId, error: error instanceof Error ? error.message : String(error) },
      'Failed to enqueue calendar drift check job'
    );
    return false;
  }
}

function wholeSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

/** Why a candidate row is left to another writer, or `null` when it should be read. */
function skipReason(candidate: DriftCheckCandidate): 'unprojected' | 'amend_pending' | null {
  const { row, scheduledStart, scheduledEnd } = candidate;
  if (row.projectedStart === null || row.projectedEnd === null) return 'unprojected';
  if (
    wholeSeconds(scheduledStart) !== wholeSeconds(row.projectedStart) ||
    wholeSeconds(scheduledEnd) !== wholeSeconds(row.projectedEnd)
  ) {
    return 'amend_pending';
  }
  return null;
}

interface RunCounts {
  rows: number;
  in_sync: number;
  ambiguous: number;
  skipped_unprojected: number;
  skipped_amend_pending: number;
  read_failed: number;
  moved: number;
  resized: number;
  deleted: number;
  restored: number;
  restore_failed: number;
  withdrawn: number;
  skipped: number;
}

function emptyCounts(): RunCounts {
  return {
    rows: 0,
    in_sync: 0,
    ambiguous: 0,
    skipped_unprojected: 0,
    skipped_amend_pending: 0,
    read_failed: 0,
    moved: 0,
    resized: 0,
    deleted: 0,
    restored: 0,
    restore_failed: 0,
    withdrawn: 0,
    skipped: 0,
  };
}

/** Where a vendor failure leaves the run: on the next row, or past the rest of the connection. */
type FailureScope = 'row' | 'connection';

/**
 * Applies `classifyRetry` to a vendor failure. A retryable one rethrows (or defers, for a rate
 * limit); a credential problem skips the rest of the connection and is left to the health probe;
 * anything else fails only the row.
 */
async function classifyFailure(
  job: Job<CalendarDriftCheckJobData>,
  token: string | undefined,
  error: unknown,
  context: { meetingId: string; connectionId: string }
): Promise<FailureScope> {
  if (error instanceof ApirocConfigError) {
    log.error(
      { ...context, error: error.message },
      'Calendar drift check hit a configuration error — connection skipped'
    );
    return 'connection';
  }
  if (!(error instanceof ApirocError)) throw error;

  const decision = classifyRetry(error);
  if (decision.retry) {
    log.warn(
      { ...context, apirocRequestId: error.requestId, kind: error.kind },
      'Calendar drift check vendor call failed — retrying'
    );
    const deferrals = job.data.rateLimitDeferrals ?? 0;
    if (
      decision.afterMs !== undefined &&
      token !== undefined &&
      deferrals < MAX_RATE_LIMIT_DEFERRALS
    ) {
      await job.updateData({ ...job.data, rateLimitDeferrals: deferrals + 1 });
      await job.moveToDelayed(Date.now() + decision.afterMs, token);
      throw new DelayedError();
    }
    throw error;
  }

  log.error(
    { ...context, apirocRequestId: error.requestId, kind: error.kind },
    'Calendar drift check vendor call failed'
  );
  return error.kind === 'unauthorized' || error.kind === 'forbidden' ? 'connection' : 'row';
}

function isActionable(
  reading: Awaited<ReturnType<typeof readCalendarDrift>>
): reading is ActionableCalendarDriftReading {
  return reading.kind === 'moved' || reading.kind === 'resized' || reading.kind === 'deleted';
}

async function reportRestore(input: {
  job: Job<CalendarDriftCheckJobData>;
  candidate: DriftCheckCandidate;
  reading: ActionableCalendarDriftReading;
  outcome: 'restored' | 'restore_failed';
  expertProfileId: string;
}): Promise<void> {
  const { candidate, reading, outcome, expertProfileId, job } = input;
  const { meetingId } = candidate.row;

  // A failure after a successful restore must not skip reporting or fail the job.
  let moveVerdict: string | undefined;
  if (reading.kind === 'moved') {
    try {
      const verdict = await handleExpertCalendarMove({
        meetingId,
        expertProfileId,
        observedStart: reading.observedStart,
        observedEnd: reading.observedEnd,
      });
      moveVerdict = verdict.kind;
    } catch (error: unknown) {
      log.error(
        { meetingId, error: error instanceof Error ? error.message : String(error) },
        'Calendar drift move hand-off failed'
      );
    }
  }

  let content: Awaited<ReturnType<typeof resolveConsultationEventContent>>;
  try {
    content = await resolveConsultationEventContent(meetingId, contentLogger);
  } catch (error: unknown) {
    log.error(
      { meetingId, error: error instanceof Error ? error.message : String(error) },
      'Calendar drift content lookup failed'
    );
  }
  log.info({ meetingId, change: reading.kind, outcome, moveVerdict }, 'Calendar drift acted on');
  await reportCalendarDrift({
    expertProfileId,
    meetingId,
    action: reading.kind,
    outcome,
    contextType: content?.subject.contextType ?? 'unknown',
    scheduledStart: candidate.scheduledStart,
    firstPingAt: job.data.firstPingAt,
    managePath: content?.facts.managePath ?? `/meetings/${meetingId}`,
    now: new Date(),
  });
}

/** Reads and, if needed, restores one row. Returns the scope of a failure that stops the connection. */
async function checkRow(input: {
  job: Job<CalendarDriftCheckJobData>;
  token: string | undefined;
  connection: CalendarConnection;
  candidate: DriftCheckCandidate;
  counts: RunCounts;
}): Promise<FailureScope | null> {
  const { job, token, connection, candidate, counts } = input;
  const { row } = candidate;
  const context = { meetingId: row.meetingId, connectionId: connection.id };
  counts.rows += 1;

  const skip = skipReason(candidate);
  if (skip !== null) {
    counts[skip === 'unprojected' ? 'skipped_unprojected' : 'skipped_amend_pending'] += 1;
    return null;
  }

  let reading: Awaited<ReturnType<typeof readCalendarDrift>>;
  try {
    reading = await readCalendarDrift({ endUserAccountId: connection.endUserAccountId, row });
  } catch (error: unknown) {
    const scope = await classifyFailure(job, token, error, context);
    counts.read_failed += 1;
    return scope === 'connection' ? scope : null;
  }

  if (reading.kind === 'in_sync') {
    counts.in_sync += 1;
    return null;
  }
  if (!isActionable(reading)) {
    counts.ambiguous += 1;
    log.warn(
      { ...context, reason: reading.reason },
      'Calendar drift read was ambiguous — no action'
    );
    return null;
  }
  counts[reading.kind] += 1;

  let outcome: CalendarDriftRestoreOutcome;
  let scope: FailureScope | null = null;
  try {
    outcome = await restoreCalendarDrift({
      reading,
      row,
      endUserAccountId: connection.endUserAccountId,
      expertProfileId: job.data.expertProfileId,
      log: contentLogger,
    });
  } catch (error: unknown) {
    scope = await classifyFailure(job, token, error, context);
    outcome = 'restore_failed';
  }
  counts[outcome] += 1;

  if (outcome === 'restored' || outcome === 'restore_failed') {
    await reportRestore({
      job,
      candidate,
      reading,
      outcome,
      expertProfileId: job.data.expertProfileId,
    });
  }
  return scope === 'connection' ? scope : null;
}

/**
 * The drift check for one expert. After a quiet period it reads each future, scheduled expert
 * event back by tag and restores one the expert moved, resized or deleted, to the window Balo last
 * wrote. A row an amend still owns is skipped; an ambiguous read is never acted on.
 *
 * Credential failures are left to the health probe: this job stops reading that connection's
 * remaining rows and raises no credential alert. A credential failure on the restore path is still
 * reported as `restore_failed`, and that report may raise the near-start alert.
 */
export async function processCalendarDriftCheck(
  job: Job<CalendarDriftCheckJobData>,
  token?: string
): Promise<void> {
  const { expertProfileId, firstPingAt } = job.data;

  const latest =
    await calendarSubscriptionsRepository.findLatestDeliveryAtByExpertProfileId(expertProfileId);
  const now = Date.now();
  if (
    latest !== null &&
    token !== undefined &&
    now - latest.getTime() < QUIET_PERIOD_MS &&
    now - firstPingAt < MAX_QUIET_WAIT_MS
  ) {
    await job.moveToDelayed(
      Math.min(latest.getTime() + QUIET_PERIOD_MS, firstPingAt + MAX_QUIET_WAIT_MS),
      token
    );
    throw new DelayedError();
  }

  const checkStartedAt = Date.now();
  const counts = emptyCounts();
  const connections = await calendarRepository.listConnectionsByExpertProfileId(expertProfileId);

  const activeConnections = connections.filter(
    (connection) => connection.credentialStatus === 'ACTIVE'
  );
  await mapWithConcurrency(activeConnections, 1, async (connection) => {
    const candidates = await meetingCalendarEventsRepository.listDriftCheckCandidatesByConnectionId(
      connection.id,
      new Date()
    );
    // One row at a time keeps the check inside the vendor's rate limit; a credential failure
    // turns the rest of this connection's rows into no-ops.
    let connectionStopped = false;
    await mapWithConcurrency(candidates, 1, async (candidate) => {
      if (connectionStopped) return;
      const stop = await checkRow({ job, token, connection, candidate, counts });
      connectionStopped = stop === 'connection';
    });
  });

  log.info({ expertProfileId, ...counts }, 'Calendar drift check complete');

  const rounds = job.data.rounds ?? 0;
  const newest =
    await calendarSubscriptionsRepository.findLatestDeliveryAtByExpertProfileId(expertProfileId);
  if (
    newest !== null &&
    token !== undefined &&
    newest.getTime() > checkStartedAt &&
    rounds < MAX_ROUNDS
  ) {
    const at = Date.now();
    await job.updateData({ ...job.data, rounds: rounds + 1, firstPingAt: at });
    await job.moveToDelayed(at + QUIET_PERIOD_MS, token);
    throw new DelayedError();
  }
}

export function startCalendarDriftCheckWorker(): Worker<CalendarDriftCheckJobData> {
  const worker = new Worker<CalendarDriftCheckJobData>(
    CALENDAR_DRIFT_CHECK_QUEUE,
    processCalendarDriftCheck,
    { connection: createRedisConnection(), concurrency: 2 }
  );

  worker.on('failed', (job, err) => {
    log.error(
      {
        expertProfileId: job?.data.expertProfileId,
        attemptsMade: job?.attemptsMade,
        error: err.message,
      },
      'Calendar drift check failed'
    );
  });

  return worker;
}
