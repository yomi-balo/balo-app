import { Worker, UnrecoverableError, type Job } from 'bullmq';
import { NoObjectGeneratedError, TypeValidationError } from 'ai';
import { proposalDraftGenerationsRepository } from '@balo/db';
import { PROJECT_SERVER_EVENTS, trackServer } from '@balo/analytics/server';
import type { ProposalDraftFailureReason } from '@balo/shared/project-requests';
import { createLogger } from '@balo/shared/logging';
import { NO_INJECTION_ANALYTICS, type AiInjectionAnalytics } from '@balo/analytics/events';
import { createRedisConnection } from '../lib/redis.js';
import { buildJobId, getQueue } from '../lib/queue.js';
import { createAiClient } from '../services/ai/index.js';
import {
  runProposalDraftGeneration,
  ProposalDraftGenerationError,
} from '../services/proposal-draft/generate.js';

const log = createLogger('proposal-draft-generate-job');

/**
 * The AI proposal-draft job. ONE BullMQ job runs the whole generation (load → model → persist).
 * Event-triggered (no cron): enqueued by `POST /proposal-drafts/generate` after the web action
 * writes the row.
 */
export const PROPOSAL_DRAFT_GENERATE_QUEUE = 'proposal-draft-generate';

export interface ProposalDraftGenerateJobData {
  /** The only field: the worker reads everything else from the row. */
  readonly generationId: string;
}

/**
 * Enqueue a generation job. There is one generation per relationship, so the jobId is per row;
 * `removeOnComplete` frees the id once the job is done.
 */
export async function enqueueProposalDraftGenerate(input: { generationId: string }): Promise<void> {
  const queue = getQueue(PROPOSAL_DRAFT_GENERATE_QUEUE);
  await queue.add(
    'generate',
    { generationId: input.generationId } satisfies ProposalDraftGenerateJobData,
    {
      // buildJobId ONLY — never a template literal (invariants/colon-free-job-ids.test.ts).
      jobId: buildJobId('proposal-draft-generate', input.generationId),
      attempts: 2,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: true,
      removeOnFail: { count: 20 },
    }
  );
}

/**
 * What the failure log may say about an error: class names and an HTTP status. Never a message,
 * a response body or a serialised error, because a provider error carries the request (the
 * client's brief) and the response (model output).
 */
interface FailureDiagnostics {
  readonly errorName: string;
  /** The wrapped error's class: a `RetryError`'s last attempt, or a classified error's cause. */
  readonly causeName?: string;
  readonly statusCode?: number;
}

function errorClassName(value: unknown): string {
  return value instanceof Error ? value.name : typeof value;
}

function readStatusCode(value: unknown): number | undefined {
  if (typeof value === 'object' && value !== null && 'statusCode' in value) {
    return typeof value.statusCode === 'number' ? value.statusCode : undefined;
  }
  return undefined;
}

/** The error a wrapper carries: the AI SDK's `RetryError.lastError`, else `Error.cause`. */
function wrappedError(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  if ('lastError' in value && value.lastError !== undefined) return value.lastError;
  return value instanceof Error ? value.cause : undefined;
}

function diagnose(value: unknown): FailureDiagnostics {
  const cause = wrappedError(value);
  const statusCode = readStatusCode(value) ?? readStatusCode(cause);
  return {
    errorName: errorClassName(value),
    ...(cause === undefined ? {} : { causeName: errorClassName(cause) }),
    ...(statusCode === undefined ? {} : { statusCode }),
  };
}

/**
 * Carries the classified failure reason across BullMQ's `UnrecoverableError` boundary. A bare
 * `ProposalDraftGenerationError` would just be retried, and a bare `UnrecoverableError` would
 * leave the 'failed' handler guessing a reason from a message string. `diagnostics` describes
 * the original error, which this wrapper would otherwise hide from the failure log.
 */
class UnrecoverableProposalDraftError extends UnrecoverableError {
  constructor(
    readonly reason: ProposalDraftFailureReason,
    message: string,
    readonly diagnostics: FailureDiagnostics,
    readonly injection?: AiInjectionAnalytics
  ) {
    super(message);
  }
}

/**
 * The reasons that point at the provider or the configuration rather than the request. Every
 * other reason already says what went wrong; these two would otherwise reach the expert as
 * "Couldn't draft this one" with nothing in the logs.
 */
const LOGGED_FAILURE_REASONS: ReadonlySet<ProposalDraftFailureReason> = new Set([
  'unknown',
  'model_unavailable',
]);

/**
 * Map a job-failure error to the closed failure vocabulary. Never a vendor message. The one
 * retryable classification, `invalid_output`, arrives as a raw AI SDK error once BullMQ's
 * attempts are exhausted.
 */
function classifyFailure(err: unknown): ProposalDraftFailureReason {
  if (err instanceof UnrecoverableProposalDraftError) return err.reason;
  if (err instanceof NoObjectGeneratedError || err instanceof TypeValidationError) {
    return 'invalid_output';
  }
  return 'unknown';
}

async function persistTerminalFailure(
  generationId: string,
  reason: ProposalDraftFailureReason,
  injection?: AiInjectionAnalytics
): Promise<void> {
  const updated = await proposalDraftGenerationsRepository.markFailed({
    generationId,
    failureReason: reason,
  });
  if (updated === undefined) return;

  const completedAtMs = (updated.completedAt ?? new Date()).getTime();
  trackServer(PROJECT_SERVER_EVENTS.PROPOSAL_DRAFT_GENERATED, {
    relationship_id: updated.relationshipId,
    status: 'failed',
    latency_ms: completedAtMs - updated.createdAt.getTime(),
    milestone_count: 0,
    ...(injection ?? NO_INJECTION_ANALYTICS),
    distinct_id: updated.requestedByUserId,
  });
}

export function startProposalDraftGenerateWorker(): Worker<ProposalDraftGenerateJobData> {
  const worker = new Worker<ProposalDraftGenerateJobData>(
    PROPOSAL_DRAFT_GENERATE_QUEUE,
    async (job: Job<ProposalDraftGenerateJobData>) => {
      try {
        await runProposalDraftGeneration(job.data.generationId, {
          ai: createAiClient({ productionRequirementLabel: 'the proposal draft generator' }),
        });
      } catch (error) {
        if (error instanceof ProposalDraftGenerationError) {
          // Classified failures never benefit from a retry; carry the reason across.
          throw new UnrecoverableProposalDraftError(
            error.reason,
            error.message,
            diagnose(error),
            error.injection
          );
        }
        throw error;
      }
    },
    {
      connection: createRedisConnection(),
      // The model call is I/O-bound and every job races DRAFT_DEADLINE_MS from the moment its
      // row was written, so a low concurrency would queue a burst of composer opens behind each
      // other until they fail as `deadline_exceeded`.
      concurrency: 10,
    }
  );

  worker.on('failed', (job, err) => {
    if (!job) return;
    const attempts = job.opts.attempts ?? 2;
    const terminal = err instanceof UnrecoverableError || job.attemptsMade >= attempts;
    if (!terminal) return;

    const reason = classifyFailure(err);
    if (LOGGED_FAILURE_REASONS.has(reason)) {
      const diagnostics =
        err instanceof UnrecoverableProposalDraftError ? err.diagnostics : diagnose(err);
      log.error(
        { generationId: job.data.generationId, reason, ...diagnostics },
        'Proposal draft failed — provider or configuration error'
      );
    }

    const injection = err instanceof UnrecoverableProposalDraftError ? err.injection : undefined;
    persistTerminalFailure(job.data.generationId, reason, injection).catch((error: unknown) => {
      // `err`, not a hand-flattened message: this is the line that explains why a row stays
      // `pending` until the read-side deadline derivation rescues it.
      log.error(
        { err: error, generationId: job.data.generationId },
        'Proposal draft — failed to persist the terminal failure'
      );
    });
  });

  return worker;
}
