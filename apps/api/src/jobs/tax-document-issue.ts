import { Worker, type Job } from 'bullmq';
import { taxDocumentsRepository } from '@balo/db';
import { mapWithConcurrency } from '../lib/map-with-concurrency.js';
import { createLogger } from '@balo/shared/logging';
import { createRedisConnection } from '../lib/redis.js';
import { getQueue } from '../lib/queue.js';
import {
  TAX_DOCUMENT_ISSUE_QUEUE,
  issueTaxDocument,
  type IssueTaxDocumentOutcome,
} from '../services/tax/issue-tax-documents.js';

/**
 * BAL-714 — tax-document issuance. The Stripe webhook writes each tax invoice or adjustment note
 * as a pending row and enqueues one `issue` job (`enqueueTaxDocumentIssue`). This sweep is the
 * backstop: every ten minutes it retries every pending document, so a lost enqueue, an
 * exhausted retry or a blocked seller never strands one.
 *
 * FAIL CLOSED: while Balo's legal name or tax number is missing, nothing is numbered. The
 * one-off job only warns and returns (the sweep is the retry); the sweep raises ONE error per
 * tick naming the entities that are blocking, which is the signal to fill them in.
 */
export const TAX_DOCUMENT_ISSUE_SWEEP_QUEUE = 'tax-document-issue-sweep';
export const TAX_DOCUMENT_ISSUE_SWEEP_CRON = '*/10 * * * *';
const SWEEP_BATCH_LIMIT = 100;

const log = createLogger('tax-document-issue');

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface TaxDocumentIssueSweepResult {
  pending: number;
  issued: number;
  blocked: number;
  failed: number;
}

/**
 * The one-off job body (exported for tests). Logs a blocked document at warn and returns: the
 * sweep owns the retry and the error signal. Throws only on an infrastructure fault so BullMQ
 * retries with backoff.
 */
export async function runTaxDocumentIssue(documentId: string): Promise<IssueTaxDocumentOutcome> {
  const { outcome, billingEntityCode } = await issueTaxDocument(documentId);
  if (outcome === 'blocked_seller_details') {
    log.warn(
      { documentId, billingEntity: billingEntityCode },
      'Tax document held: the billing company has no legal name or tax number yet'
    );
  }
  return outcome;
}

/**
 * The sweep body (exported for tests without a Redis-backed Worker). Documents are issued ONE AT
 * A TIME, oldest first, invoices before notes: number order must follow creation order, and a
 * note needs its invoice numbered first. A failure on one document never aborts the batch.
 */
export async function runTaxDocumentIssueSweep(): Promise<TaxDocumentIssueSweepResult> {
  const pending = await taxDocumentsRepository.listPending(SWEEP_BATCH_LIMIT);
  if (pending.length === SWEEP_BATCH_LIMIT) {
    log.warn(
      { limit: SWEEP_BATCH_LIMIT },
      'Tax document sweep filled its batch — more are pending'
    );
  }

  const blockedEntities = new Set<string>();
  const outcomes = await mapWithConcurrency(pending, 1, async (document) => {
    try {
      const { outcome, billingEntityCode } = await issueTaxDocument(document.id);
      if (outcome === 'blocked_seller_details' && billingEntityCode !== null) {
        blockedEntities.add(billingEntityCode);
      }
      return outcome;
    } catch (error) {
      log.error(
        {
          documentId: document.id,
          error: errorMessage(error),
          stack: error instanceof Error ? error.stack : undefined,
        },
        'Tax document issuance failed'
      );
      return 'failed' as const;
    }
  });

  const result: TaxDocumentIssueSweepResult = {
    pending: pending.length,
    issued: outcomes.filter((outcome) => outcome === 'issued').length,
    blocked: outcomes.filter((outcome) => outcome === 'blocked_seller_details').length,
    failed: outcomes.filter((outcome) => outcome === 'failed').length,
  };

  if (result.blocked > 0) {
    log.error(
      {
        blocked: result.blocked,
        billingEntities: [...blockedEntities].sort((a, b) => a.localeCompare(b)),
      },
      'Tax documents are waiting on the billing company legal name or tax number — fill them in on /admin/config/tax'
    );
  }
  return result;
}

/** Start the one-off issuance worker and the sweep worker. */
export function startTaxDocumentIssueWorker(): Worker[] {
  const connection = createRedisConnection();
  const issueWorker = new Worker(
    TAX_DOCUMENT_ISSUE_QUEUE,
    async (job: Job<{ documentId: string }>) => {
      const outcome = await runTaxDocumentIssue(job.data.documentId);
      await job.log(`tax document ${job.data.documentId}: ${outcome}`);
    },
    { connection, concurrency: 1 }
  );
  const sweepWorker = new Worker(
    TAX_DOCUMENT_ISSUE_SWEEP_QUEUE,
    async (job: Job) => {
      const result = await runTaxDocumentIssueSweep();
      await job.log(
        `tax document sweep: ${result.pending} pending, ${result.issued} issued, ${result.blocked} blocked, ${result.failed} failed`
      );
    },
    { connection: createRedisConnection(), concurrency: 1 }
  );
  return [issueWorker, sweepWorker];
}

/** Register the repeatable sweep (every ten minutes). */
export async function registerTaxDocumentIssueSweepCron(): Promise<void> {
  const queue = getQueue(TAX_DOCUMENT_ISSUE_SWEEP_QUEUE);
  await queue.add(
    'sweep',
    {},
    { repeat: { pattern: TAX_DOCUMENT_ISSUE_SWEEP_CRON }, removeOnComplete: true }
  );
}
