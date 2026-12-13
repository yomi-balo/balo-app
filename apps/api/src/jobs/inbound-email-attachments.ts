/**
 * Copies one filed reply's attachments from Brevo into private R2 (ADR-1064).
 *
 * The webhook files the reply synchronously and queues this job post-commit, so a slow or failing
 * attachment fetch never delays or loses the reply: a row is `pending` until its bytes are stored
 * (`stored`) or the attempt is given up (`failed`), and staff see that status on the reply.
 *
 * ⚠ BREVO'S DOWNLOAD TOKEN IS A CREDENTIAL AND EXPIRES. It is never logged; the repository clears
 * it once a row settles. An expired token (Brevo 404) is a terminal failure for that row.
 *
 * ⚠ NEVER LOG A FULL R2 KEY. Only its leaf (the attachment id) goes to a log line.
 */
import { Worker, type Job } from 'bullmq';
import { inboundEmailRepliesRepository, type PendingInboundAttachment } from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { createRedisConnection } from '../lib/redis.js';
import { buildJobId, getQueue } from '../lib/queue.js';
import { mapWithConcurrency } from '../lib/map-with-concurrency.js';
import { sanitizedErrorMessage } from '../lib/sanitize-error.js';
import { downloadInboundAttachment } from '../services/inbound-email/brevo-attachments.js';
import {
  inboundAttachmentKey,
  inboundAttachmentKeyLeaf,
  putInboundAttachment,
} from '../lib/storage/inbound-email-attachment.js';

const log = createLogger('inbound-email-attachments');

export const INBOUND_EMAIL_ATTACHMENTS_QUEUE = 'inbound-email-attachments';

const ATTEMPTS = 5;
const BACKOFF_DELAY_MS = 30_000;
const CONCURRENCY = 2;
const ATTACHMENTS_PER_JOB_CONCURRENCY = 2;
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

export interface InboundEmailAttachmentsJobData {
  replyId: string;
}

export async function enqueueInboundEmailAttachments(replyId: string): Promise<void> {
  await getQueue(INBOUND_EMAIL_ATTACHMENTS_QUEUE).add(
    'copy',
    { replyId } satisfies InboundEmailAttachmentsJobData,
    {
      jobId: buildJobId(INBOUND_EMAIL_ATTACHMENTS_QUEUE, replyId),
      attempts: ATTEMPTS,
      backoff: { type: 'exponential', delay: BACKOFF_DELAY_MS },
    }
  );
}

/** Brevo answered with a 4xx other than 429: retrying cannot succeed (expired or bad token). */
function isUnrecoverableBrevoError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return false;
  const status = (error as { statusCode?: unknown }).statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 429;
}

async function failAttachment(attachment: PendingInboundAttachment, reason: string): Promise<void> {
  const marked = await inboundEmailRepliesRepository.markAttachmentFailed(attachment.id);
  log.error(
    { attachmentId: attachment.id, reason, marked },
    'inbound-email-attachments: attachment could not be saved'
  );
}

/**
 * Settle one attachment. Returns normally for a stored or terminally failed row; throws for a
 * transient fault so BullMQ retries the job (the row stays `pending`).
 */
async function processAttachment(
  replyId: string,
  attachment: PendingInboundAttachment
): Promise<void> {
  if (attachment.providerDownloadToken === null) {
    await failAttachment(attachment, 'no_download_token');
    return;
  }
  if (attachment.declaredSizeBytes > MAX_ATTACHMENT_BYTES) {
    await failAttachment(attachment, 'declared_size_too_large');
    return;
  }

  let bytes: Uint8Array;
  try {
    bytes = await downloadInboundAttachment(attachment.providerDownloadToken);
  } catch (error) {
    if (isUnrecoverableBrevoError(error)) {
      await failAttachment(attachment, 'brevo_rejected_download');
      return;
    }
    throw error;
  }
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    await failAttachment(attachment, 'actual_size_too_large');
    return;
  }

  const key = inboundAttachmentKey(replyId, attachment.id);
  await putInboundAttachment(key, bytes, attachment.contentType);
  const stored = await inboundEmailRepliesRepository.markAttachmentStored({
    id: attachment.id,
    r2Key: key,
    sizeBytes: bytes.byteLength,
  });
  log.info(
    { attachmentId: attachment.id, keyLeaf: inboundAttachmentKeyLeaf(key), stored },
    'inbound-email-attachments: attachment stored'
  );
}

async function handleCopy(job: Job<InboundEmailAttachmentsJobData>): Promise<void> {
  const { replyId } = job.data;
  const pending = await inboundEmailRepliesRepository.listPendingAttachments(replyId);
  if (pending.length === 0) {
    log.info({ replyId }, 'inbound-email-attachments: nothing pending — no-op');
    return;
  }
  await mapWithConcurrency(pending, ATTACHMENTS_PER_JOB_CONCURRENCY, (attachment) =>
    processAttachment(replyId, attachment)
  );
}

/** Retries exhausted: whatever is still `pending` will never be copied, so say so. */
async function failRemainingAttachments(replyId: string): Promise<void> {
  const pending = await inboundEmailRepliesRepository.listPendingAttachments(replyId);
  await mapWithConcurrency(pending, ATTACHMENTS_PER_JOB_CONCURRENCY, (attachment) =>
    failAttachment(attachment, 'retries_exhausted')
  );
}

export function startInboundEmailAttachmentsWorker(): Worker<InboundEmailAttachmentsJobData> {
  const worker = new Worker<InboundEmailAttachmentsJobData>(
    INBOUND_EMAIL_ATTACHMENTS_QUEUE,
    async (job) => handleCopy(job),
    { connection: createRedisConnection(), concurrency: CONCURRENCY }
  );

  worker.on('failed', (job, err) => {
    if (!job) {
      return;
    }
    const attempts = job.opts.attempts ?? ATTEMPTS;
    if (job.attemptsMade < attempts) {
      return;
    }
    failRemainingAttachments(job.data.replyId).catch((error: unknown) => {
      log.error(
        {
          replyId: job.data.replyId,
          jobError: sanitizedErrorMessage(err),
          error: sanitizedErrorMessage(error),
        },
        'inbound-email-attachments: could not settle the remaining attachments after the last retry'
      );
    });
  });

  return worker;
}
