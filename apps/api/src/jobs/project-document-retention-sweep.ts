import { Worker, type Job } from 'bullmq';
import { projectBriefParsesRepository, projectRequestsRepository } from '@balo/db';
import { mapWithConcurrency } from '@balo/shared/async';
import { createLogger } from '@balo/shared/logging';
import {
  BRIEF_PARSE_RETENTION_DAYS,
  UNSUBMITTED_DOCUMENT_RETENTION_DAYS,
} from '@balo/shared/project-requests';
import { createRedisConnection } from '../lib/redis.js';
import { getQueue } from '../lib/queue.js';
import {
  deleteProjectDocument,
  listProjectDocumentPage,
  type StoredProjectDocument,
} from '../lib/storage/project-document.js';

/**
 * BAL-709 — the daily retention sweep for drafts nobody submitted. Two independent passes:
 *
 *  1. Documents — delete every R2 object under `project-documents/` that is older than
 *     `UNSUBMITTED_DOCUMENT_RETENTION_DAYS` AND named by NO `project_request_documents` row
 *     (live or soft-deleted: a tombstone still protects its object).
 *  2. Brief parses — hard-delete `project_brief_parses` rows older than
 *     `BRIEF_PARSE_RETENTION_DAYS`.
 *
 * ⚠ LOGS COUNTS ONLY. An R2 key is a storage path and the brief it names is client material, so
 * no log line (here or in the job's `job.log`) carries a key, and errors are logged by `name`,
 * never `message` (a vendor message can echo the key).
 *
 * A pass that throws (e.g. a token without list permission) is isolated: the other pass still
 * runs, and the processor then throws so BullMQ marks the run failed.
 *
 * ⚠ A submit that commits while the sweep deletes the same 60-day-old object can leave a row
 * naming a deleted key. The window is milliseconds on one daily tick for an untouched draft:
 * accepted.
 */
export const PROJECT_DOCUMENT_RETENTION_SWEEP_QUEUE = 'project-document-retention-sweep';
export const PROJECT_DOCUMENT_RETENTION_SWEEP_CRON = '0 4 * * *'; // daily 04:00 UTC

const DAY_MS = 24 * 60 * 60 * 1000;
const DELETE_CONCURRENCY = 8;

const logger = createLogger('project-document-retention-sweep');

export type RetentionPass = 'documents' | 'brief_parses';

export interface ProjectDocumentRetentionSweepResult {
  documentsDeleted: number;
  documentsKept: number;
  documentsFailed: number;
  briefParsesDeleted: number;
  failedPasses: RetentionPass[];
}

interface DocumentCounts {
  deleted: number;
  kept: number;
  failed: number;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

/** Delete one key; a failure is counted and logged by error name only, never thrown. */
async function deleteOne(key: string): Promise<boolean> {
  try {
    await deleteProjectDocument(key);
    return true;
  } catch (error) {
    logger.warn({ errorName: errorName(error) }, 'Project document retention delete failed');
    return false;
  }
}

async function processPage(
  objects: readonly StoredProjectDocument[],
  cutoff: Date
): Promise<DocumentCounts> {
  const agedKeys = objects.filter((o) => o.lastModified < cutoff).map((o) => o.key);
  if (agedKeys.length === 0) return { deleted: 0, kept: 0, failed: 0 };

  const referenced = await projectRequestsRepository.findStoredDocumentKeys(agedKeys);
  const unreferenced = agedKeys.filter((key) => !referenced.has(key));
  const outcomes = await mapWithConcurrency(unreferenced, DELETE_CONCURRENCY, deleteOne);
  const deleted = outcomes.filter(Boolean).length;
  return { deleted, kept: referenced.size, failed: outcomes.length - deleted };
}

/**
 * Walks the listing recursively on the continuation token: no loop, so no await in a loop. Counts
 * accumulate into `totals` in place, so a later-page failure still leaves the earlier pages' counts
 * with the caller.
 */
async function sweepDocumentsFrom(
  cutoff: Date,
  token: string | undefined,
  totals: DocumentCounts
): Promise<void> {
  const page = await listProjectDocumentPage(token);
  const counts = await processPage(page.objects, cutoff);
  totals.deleted += counts.deleted;
  totals.kept += counts.kept;
  totals.failed += counts.failed;
  if (page.nextContinuationToken === undefined) return;
  await sweepDocumentsFrom(cutoff, page.nextContinuationToken, totals);
}

/**
 * ⚠ The documents pass lists and deletes in the SHARED R2 bucket, so it runs only from the
 * deployed (production) process; a local or CI worker pointed at that bucket must not delete.
 */
async function runDocumentsPass(
  now: Date,
  result: ProjectDocumentRetentionSweepResult
): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    logger.info('Project document retention documents pass skipped outside production');
    return;
  }
  const totals: DocumentCounts = { deleted: 0, kept: 0, failed: 0 };
  try {
    const documentCutoff = new Date(now.getTime() - UNSUBMITTED_DOCUMENT_RETENTION_DAYS * DAY_MS);
    await sweepDocumentsFrom(documentCutoff, undefined, totals);
  } catch (error) {
    logger.error({ pass: 'documents', errorName: errorName(error) }, 'Retention pass failed');
    result.failedPasses.push('documents');
  } finally {
    result.documentsDeleted = totals.deleted;
    result.documentsKept = totals.kept;
    result.documentsFailed = totals.failed;
  }
}

/**
 * The sweep body (exported for unit testing without a Redis-backed Worker). Each pass has its
 * own try/catch; a throw is logged by pass and error name and recorded in `failedPasses`.
 */
export async function runProjectDocumentRetentionSweep(
  now: Date
): Promise<ProjectDocumentRetentionSweepResult> {
  const result: ProjectDocumentRetentionSweepResult = {
    documentsDeleted: 0,
    documentsKept: 0,
    documentsFailed: 0,
    briefParsesDeleted: 0,
    failedPasses: [],
  };

  await runDocumentsPass(now, result);

  try {
    const parseCutoff = new Date(now.getTime() - BRIEF_PARSE_RETENTION_DAYS * DAY_MS);
    result.briefParsesDeleted =
      await projectBriefParsesRepository.hardDeleteCreatedBefore(parseCutoff);
  } catch (error) {
    logger.error({ pass: 'brief_parses', errorName: errorName(error) }, 'Retention pass failed');
    result.failedPasses.push('brief_parses');
  }

  logger.info(
    {
      documentsDeleted: result.documentsDeleted,
      documentsKept: result.documentsKept,
      documentsFailed: result.documentsFailed,
      briefParsesDeleted: result.briefParsesDeleted,
      failedPasses: result.failedPasses,
    },
    'Project document retention sweep complete'
  );
  return result;
}

/** Start the project-document retention sweep worker. */
export function startProjectDocumentRetentionSweepWorker(): Worker {
  return new Worker(
    PROJECT_DOCUMENT_RETENTION_SWEEP_QUEUE,
    async (job: Job) => {
      const result = await runProjectDocumentRetentionSweep(new Date());
      await job.log(
        `project document retention sweep: ${result.documentsDeleted} documents deleted, ` +
          `${result.documentsKept} kept, ${result.documentsFailed} failed, ` +
          `${result.briefParsesDeleted} brief parses deleted`
      );
      if (result.failedPasses.length > 0) {
        throw new Error(
          `Project document retention sweep incomplete: ${result.failedPasses.join(', ')}`
        );
      }
    },
    {
      connection: createRedisConnection(),
      concurrency: 1,
    }
  );
}

/** Register the repeatable retention sweep (daily 04:00 UTC). No custom job id (no buildJobId). */
export async function registerProjectDocumentRetentionSweepCron(): Promise<void> {
  const queue = getQueue(PROJECT_DOCUMENT_RETENTION_SWEEP_QUEUE);
  await queue.add(
    'sweep',
    {},
    {
      repeat: { pattern: PROJECT_DOCUMENT_RETENTION_SWEEP_CRON },
      removeOnComplete: true,
    }
  );
}
