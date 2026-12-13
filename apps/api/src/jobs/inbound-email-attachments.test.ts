import { beforeEach, describe, expect, it, vi } from 'vitest';

const queueAdd = vi.hoisted(() => vi.fn());
const listPending = vi.hoisted(() => vi.fn());
const markStored = vi.hoisted(() => vi.fn());
const markFailed = vi.hoisted(() => vi.fn());
const download = vi.hoisted(() => vi.fn());
const putAttachment = vi.hoisted(() => vi.fn());
const logError = vi.hoisted(() => vi.fn());
const logInfo = vi.hoisted(() => vi.fn());

const wired = vi.hoisted(
  () =>
    ({ processor: undefined, failedHandler: undefined }) as {
      processor?: (job: unknown) => Promise<void>;
      failedHandler?: (job: unknown, err: Error) => void;
    }
);

const WorkerMock = vi.hoisted(() =>
  vi.fn(function (_queue: string, processor: (job: unknown) => Promise<void>) {
    wired.processor = processor;
    return {
      on: (event: string, handler: (job: unknown, err: Error) => void) => {
        if (event === 'failed') wired.failedHandler = handler;
      },
    };
  })
);

vi.mock('../lib/queue.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/queue.js')>()),
  getQueue: () => ({ add: queueAdd }),
}));
vi.mock('../lib/redis.js', () => ({ createRedisConnection: vi.fn(() => ({ conn: true })) }));
vi.mock('bullmq', () => ({ Worker: WorkerMock }));
vi.mock('@balo/db', () => ({
  inboundEmailRepliesRepository: {
    listPendingAttachments: listPending,
    markAttachmentStored: markStored,
    markAttachmentFailed: markFailed,
  },
}));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ error: logError, info: logInfo, warn: vi.fn() }),
}));
vi.mock('../services/inbound-email/brevo-attachments.js', () => ({
  downloadInboundAttachment: download,
}));
vi.mock('../lib/storage/inbound-email-attachment.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/storage/inbound-email-attachment.js')>()),
  putInboundAttachment: putAttachment,
}));

import {
  enqueueInboundEmailAttachments,
  INBOUND_EMAIL_ATTACHMENTS_QUEUE,
  MAX_ATTACHMENT_BYTES,
  startInboundEmailAttachmentsWorker,
} from './inbound-email-attachments.js';

const REPLY_ID = 'reply-1';

function pending(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'att-1',
    fileName: 'a.pdf',
    contentType: 'application/pdf',
    declaredSizeBytes: 10,
    providerDownloadToken: 'tok',
    ...overrides,
  };
}

async function runJob(): Promise<void> {
  startInboundEmailAttachmentsWorker();
  await wired.processor?.({ data: { replyId: REPLY_ID } });
}

beforeEach(() => {
  vi.clearAllMocks();
  wired.processor = undefined;
  wired.failedHandler = undefined;
  markStored.mockResolvedValue(true);
  markFailed.mockResolvedValue(true);
  putAttachment.mockResolvedValue(undefined);
  download.mockResolvedValue(new Uint8Array([1, 2, 3]));
});

describe('enqueueInboundEmailAttachments', () => {
  it('adds a deduped, retrying job keyed on the reply', async () => {
    await enqueueInboundEmailAttachments(REPLY_ID);

    expect(queueAdd).toHaveBeenCalledWith(
      'copy',
      { replyId: REPLY_ID },
      expect.objectContaining({
        jobId: `${INBOUND_EMAIL_ATTACHMENTS_QUEUE}--${REPLY_ID}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 30_000 },
      })
    );
  });
});

describe('inbound-email-attachments job', () => {
  it('is a no-op when nothing is pending', async () => {
    listPending.mockResolvedValue([]);

    await runJob();

    expect(download).not.toHaveBeenCalled();
  });

  it('downloads, stores under inbound-email/{reply}/{attachment}, and marks stored', async () => {
    listPending.mockResolvedValue([pending()]);

    await runJob();

    expect(download).toHaveBeenCalledWith('tok');
    expect(putAttachment).toHaveBeenCalledWith(
      'inbound-email/reply-1/att-1',
      new Uint8Array([1, 2, 3]),
      'application/pdf'
    );
    expect(markStored).toHaveBeenCalledWith({
      id: 'att-1',
      r2Key: 'inbound-email/reply-1/att-1',
      sizeBytes: 3,
    });
    expect(markFailed).not.toHaveBeenCalled();
  });

  it('never logs the full key or the download token', async () => {
    listPending.mockResolvedValue([pending()]);

    await runJob();

    const logged = JSON.stringify([...logInfo.mock.calls, ...logError.mock.calls]);
    expect(logged).not.toContain('inbound-email/reply-1');
    expect(logged).not.toContain('"tok"');
  });

  it.each([
    ['no download token', { providerDownloadToken: null }],
    ['a declared size over the cap', { declaredSizeBytes: MAX_ATTACHMENT_BYTES + 1 }],
  ])('fails %s without downloading', async (_label, overrides) => {
    listPending.mockResolvedValue([pending(overrides)]);

    await runJob();

    expect(markFailed).toHaveBeenCalledWith('att-1');
    expect(download).not.toHaveBeenCalled();
    expect(putAttachment).not.toHaveBeenCalled();
  });

  it('fails an attachment whose real size is over the cap, without storing it', async () => {
    listPending.mockResolvedValue([pending()]);
    download.mockResolvedValue(new Uint8Array(MAX_ATTACHMENT_BYTES + 1));

    await runJob();

    expect(markFailed).toHaveBeenCalledWith('att-1');
    expect(putAttachment).not.toHaveBeenCalled();
  });

  it('fails the row on a Brevo 4xx (expired token) and carries on with the others', async () => {
    listPending.mockResolvedValue([
      pending(),
      pending({ id: 'att-2', providerDownloadToken: 'tok2' }),
    ]);
    download.mockImplementation(async (token: string) => {
      if (token === 'tok') throw Object.assign(new Error('not found'), { statusCode: 404 });
      return new Uint8Array([9]);
    });

    await runJob();

    expect(markFailed).toHaveBeenCalledWith('att-1');
    expect(markStored).toHaveBeenCalledWith(expect.objectContaining({ id: 'att-2' }));
  });

  it.each([
    ['a Brevo 429', Object.assign(new Error('slow down'), { statusCode: 429 })],
    ['a Brevo 5xx', Object.assign(new Error('boom'), { statusCode: 503 })],
    ['a network error', new Error('ECONNRESET')],
  ])('rethrows %s so BullMQ retries, leaving the row pending', async (_label, error) => {
    listPending.mockResolvedValue([pending()]);
    download.mockRejectedValue(error);

    await expect(runJob()).rejects.toThrow();

    expect(markFailed).not.toHaveBeenCalled();
    expect(markStored).not.toHaveBeenCalled();
  });

  it('rethrows an R2 write failure and leaves the row pending', async () => {
    listPending.mockResolvedValue([pending()]);
    putAttachment.mockRejectedValue(new Error('AccessDenied'));

    await expect(runJob()).rejects.toThrow('AccessDenied');

    expect(markStored).not.toHaveBeenCalled();
  });
});

describe('inbound-email-attachments worker — failed handler', () => {
  it('marks every still-pending row failed once retries are exhausted', async () => {
    startInboundEmailAttachmentsWorker();
    listPending.mockResolvedValue([pending(), pending({ id: 'att-2' })]);

    wired.failedHandler?.(
      { data: { replyId: REPLY_ID }, attemptsMade: 5, opts: { attempts: 5 } },
      new Error('x')
    );
    await vi.waitFor(() => expect(markFailed).toHaveBeenCalledTimes(2));

    expect(markFailed).toHaveBeenCalledWith('att-1');
    expect(markFailed).toHaveBeenCalledWith('att-2');
  });

  it('does nothing while attempts remain, or with no job', () => {
    startInboundEmailAttachmentsWorker();

    wired.failedHandler?.(
      { data: { replyId: REPLY_ID }, attemptsMade: 2, opts: { attempts: 5 } },
      new Error('x')
    );
    wired.failedHandler?.(undefined, new Error('x'));

    expect(listPending).not.toHaveBeenCalled();
  });

  it('logs when the remaining rows cannot be settled', async () => {
    startInboundEmailAttachmentsWorker();
    listPending.mockRejectedValue(new Error('db down'));

    wired.failedHandler?.(
      { data: { replyId: REPLY_ID }, attemptsMade: 5, opts: { attempts: 5 } },
      new Error('x')
    );
    await vi.waitFor(() => expect(logError).toHaveBeenCalled());

    expect(markFailed).not.toHaveBeenCalled();
  });
});
