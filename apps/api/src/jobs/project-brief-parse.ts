import { Worker, UnrecoverableError, type Job } from 'bullmq';
import { NoObjectGeneratedError, TypeValidationError } from 'ai';
import { projectBriefParsesRepository } from '@balo/db';
import type { ProjectBriefFailureReason } from '@balo/shared/project-requests';
import { createLogger } from '@balo/shared/logging';
import type { AiInjectionAnalytics } from '@balo/analytics/events';
import { createRedisConnection } from '../lib/redis.js';
import { buildJobId, getQueue } from '../lib/queue.js';
import { createAiClient } from '../services/ai/index.js';
import { runProjectBriefParse, ProjectBriefParseError } from '../services/project-brief/parse.js';
import { trackProjectBriefParseCompleted } from '../services/project-brief/completion-event.js';

const log = createLogger('project-brief-parse-job');

/**
 * BAL-254 — the AI-assisted project-brief parse job. ONE BullMQ job runs the whole parse
 * (validate → read R2 → call the model → map taxonomy → persist). Event-triggered (no cron) —
 * enqueued by `POST /project-briefs/parse` right after the web action writes the row.
 */
export const PROJECT_BRIEF_PARSE_QUEUE = 'project-brief-parse';

export interface ProjectBriefParseJobData {
  /** ⚠ THE ONLY FIELD (Ruling A / D1). No R2 key ever crosses the wire — the worker reads them
   *  from `project_brief_parses.source_documents`, populated only by the validated write path. */
  readonly parseId: string;
}

/**
 * Enqueue a parse job. ⚠ D12 — Regenerate mints a NEW `project_brief_parses` row (new uuid), so
 * the jobId here is per-WRITE, not per-STATE, and cannot dedup against a retained completed job
 * (memory `reference_bullmq_jobid_must_be_per_write_not_per_state`).
 */
export async function enqueueProjectBriefParse(input: { parseId: string }): Promise<void> {
  const queue = getQueue(PROJECT_BRIEF_PARSE_QUEUE);
  await queue.add('parse', { parseId: input.parseId } satisfies ProjectBriefParseJobData, {
    // ⚠ buildJobId ONLY — never a template literal (invariants/colon-free-job-ids.test.ts).
    jobId: buildJobId('project-brief-parse', input.parseId),
    attempts: 2,
    backoff: { type: 'exponential', delay: 2000 },
    // The payload is one uuid — retention is cheap, but a completed job has nothing to keep.
    removeOnComplete: true,
    removeOnFail: { count: 20 },
  });
}

/**
 * ⚠⚠ WHY THIS SUBCLASS EXISTS. By the time `worker.on('failed')` runs, BullMQ has already
 * received whatever the processor threw — a `ProjectBriefParseError` re-thrown bare would just
 * be retried (BullMQ only skips retries for an `UnrecoverableError`), so the processor below
 * MUST wrap it. But a bare `new UnrecoverableError(message)` loses the classified
 * `ProjectBriefFailureReason` — the 'failed' handler would then have nothing but a message
 * string to guess a reason from. This subclass carries the reason across that boundary.
 */
class UnrecoverableProjectBriefError extends UnrecoverableError {
  constructor(
    readonly reason: ProjectBriefFailureReason,
    message: string,
    readonly injection?: AiInjectionAnalytics
  ) {
    super(message);
  }
}

/**
 * Map a job-failure error to the closed failure vocabulary. Never a vendor message.
 *
 * The ONE retryable classification, `invalid_output`, arrives as a RAW
 * `NoObjectGeneratedError`/`TypeValidationError` from the AI SDK (never wrapped) once BullMQ's
 * attempts are exhausted.
 */
function classifyFailure(err: unknown): ProjectBriefFailureReason {
  if (err instanceof UnrecoverableProjectBriefError) return err.reason;
  if (err instanceof NoObjectGeneratedError || err instanceof TypeValidationError) {
    return 'invalid_output';
  }
  return 'unknown';
}

/**
 * BAL-708 — the terminal failure write, then the completion event from the row it returned. A
 * lost compare-and-set returns `undefined` and fires nothing.
 */
async function persistTerminalFailure(
  parseId: string,
  reason: ProjectBriefFailureReason,
  injection?: AiInjectionAnalytics
): Promise<void> {
  const row = await projectBriefParsesRepository.markFailed({ parseId, failureReason: reason });
  trackProjectBriefParseCompleted(row, injection);
}

export function startProjectBriefParseWorker(): Worker<ProjectBriefParseJobData> {
  const worker = new Worker<ProjectBriefParseJobData>(
    PROJECT_BRIEF_PARSE_QUEUE,
    async (job: Job<ProjectBriefParseJobData>) => {
      try {
        await runProjectBriefParse(job.data.parseId, {
          ai: createAiClient({ productionRequirementLabel: 'the project brief parser' }),
        });
      } catch (error) {
        if (error instanceof ProjectBriefParseError) {
          // Deterministic/classified failures never benefit from a retry — fail fast, and
          // carry the classified reason across the UnrecoverableError boundary.
          throw new UnrecoverableProjectBriefError(error.reason, error.message, error.injection);
        }
        throw error;
      }
    },
    { connection: createRedisConnection(), concurrency: 3 }
  );

  worker.on('failed', (job, err) => {
    if (!job) return;
    const attempts = job.opts.attempts ?? 2;
    const terminal = err instanceof UnrecoverableError || job.attemptsMade >= attempts;
    if (!terminal) return;

    const reason = classifyFailure(err);
    const injection = err instanceof UnrecoverableProjectBriefError ? err.injection : undefined;
    persistTerminalFailure(job.data.parseId, reason, injection).catch((error: unknown) => {
      // ⚠ `err`, NOT a hand-flattened message (BAL-254 W6). This is the log line that explains
      // why a row is stuck `pending` until the client's own deadline derivation rescues it, so
      // it is the one that most needs the driver's error type and stack. `String(error)` gave
      // `[object Object]` for any non-`Error` rejection. The write is `{ parseId,
      // failureReason }` — a closed literal — so there is nothing sensitive to leak.
      log.error(
        { err: error, parseId: job.data.parseId },
        'Project brief parse — failed to persist the terminal failure'
      );
    });
  });

  return worker;
}
