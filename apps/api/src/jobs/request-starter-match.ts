import { Worker, UnrecoverableError, type Job } from 'bullmq';
import { PROJECT_SERVER_EVENTS, trackServer } from '@balo/analytics/server';
import { createLogger } from '@balo/shared/logging';
import { createRedisConnection } from '../lib/redis.js';
import { buildJobId, getQueue } from '../lib/queue.js';
import { createAiClient } from '../services/ai/index.js';
import { RequestStarterMatchError } from '../services/request-starters/errors.js';
import {
  REQUEST_STARTER_MATCH_DISTINCT_ID,
  runRequestStarterMatch,
} from '../services/request-starters/match.js';

const log = createLogger('request-starter-match-job');

/**
 * The request-starter matching job. ONE BullMQ job reads one submitted request, asks the model
 * whether an existing starter covers it (or whether to propose one new starter), and records the
 * answer. Event-triggered (no cron): enqueued by `POST /request-starters/match` after the web
 * action has submitted the request.
 */
export const REQUEST_STARTER_MATCH_QUEUE = 'request-starter-match';

export interface RequestStarterMatchJobData {
  /** The only field: the worker re-reads everything else, so the payload holds no request text. */
  readonly projectRequestId: string;
}

/**
 * Enqueue a match job. The jobId is per request, so a double enqueue dedups while the job is
 * retained; `removeOnComplete` frees the id once it is done, and the job's own
 * already-matched check makes a later re-run a free no-op.
 */
export async function enqueueRequestStarterMatch(input: {
  projectRequestId: string;
}): Promise<void> {
  const queue = getQueue(REQUEST_STARTER_MATCH_QUEUE);
  await queue.add(
    'match',
    { projectRequestId: input.projectRequestId } satisfies RequestStarterMatchJobData,
    {
      // buildJobId ONLY — never a template literal (invariants/colon-free-job-ids.test.ts).
      jobId: buildJobId('request-starter-match', input.projectRequestId),
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: true,
      removeOnFail: { count: 50 },
    }
  );
}

/**
 * Carries a classified failure across BullMQ's `UnrecoverableError` boundary: a bare
 * `RequestStarterMatchError` would just be retried.
 */
class UnrecoverableRequestStarterMatchError extends UnrecoverableError {
  constructor(readonly original: RequestStarterMatchError) {
    super(original.message);
  }
}

function className(value: unknown): string {
  return value instanceof Error ? value.name : typeof value;
}

/**
 * What the terminal-failure log may say: class names only. Never a message or a serialised
 * error, because a provider error carries the request (the client's words) and the response.
 */
function diagnose(err: unknown): { errorName: string; causeName?: string } {
  const source = err instanceof UnrecoverableRequestStarterMatchError ? err.original : err;
  const cause = source instanceof Error ? source.cause : undefined;
  return {
    errorName: className(source),
    ...(cause === undefined ? {} : { causeName: className(cause) }),
  };
}

/**
 * `concurrency: 1` is LOAD-BEARING (BAL-726 decision 5a). Two requests that describe the same new
 * need, matched in parallel, would each read the same starter list and each propose the same new
 * starter, so the admin would see a duplicate suggestion with its count split. Serial runs make
 * the second job see the first's suggestion and match it. The repository's `stale` check is the
 * backstop for a staff write landing between a job's read and its write.
 */
export function startRequestStarterMatchWorker(): Worker<RequestStarterMatchJobData> {
  const worker = new Worker<RequestStarterMatchJobData>(
    REQUEST_STARTER_MATCH_QUEUE,
    async (job: Job<RequestStarterMatchJobData>) => {
      try {
        await runRequestStarterMatch(job.data.projectRequestId, {
          ai: createAiClient({ productionRequirementLabel: 'the request starter matcher' }),
        });
      } catch (error) {
        if (error instanceof RequestStarterMatchError) {
          // Classified failures never benefit from a retry.
          throw new UnrecoverableRequestStarterMatchError(error);
        }
        // An invalid structured output, a stale candidate list and a provider blip are all
        // retryable: they are re-thrown as they are.
        throw error;
      }
    },
    { connection: createRedisConnection(), concurrency: 1 }
  );

  worker.on('failed', (job, err) => {
    if (!job) return;
    const attempts = job.opts.attempts ?? 3;
    const terminal = err instanceof UnrecoverableError || job.attemptsMade >= attempts;
    if (!terminal) return;

    log.error(
      { projectRequestId: job.data.projectRequestId, ...diagnose(err) },
      'Request starter match failed'
    );
    trackServer(PROJECT_SERVER_EVENTS.REQUEST_STARTER_MATCHED, {
      outcome: 'failed',
      latency_ms: job.processedOn === undefined ? 0 : Date.now() - job.processedOn,
      distinct_id: REQUEST_STARTER_MATCH_DISTINCT_ID,
    });
  });

  return worker;
}
