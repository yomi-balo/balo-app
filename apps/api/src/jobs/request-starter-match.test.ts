import { describe, it, expect, vi, beforeEach } from 'vitest';

const queueAdd = vi.hoisted(() => vi.fn());
const trackServer = vi.hoisted(() => vi.fn());
const logError = vi.hoisted(() => vi.fn());
const runRequestStarterMatch = vi.hoisted(() => vi.fn());
const createAiClient = vi.hoisted(() => vi.fn(() => ({ client: true })));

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

const MockUnrecoverableError = vi.hoisted(
  () =>
    class extends Error {
      constructor(message?: string) {
        super(message);
        this.name = 'UnrecoverableError';
      }
    }
);

vi.mock('bullmq', () => ({ Worker: WorkerMock, UnrecoverableError: MockUnrecoverableError }));
vi.mock('../lib/redis.js', () => ({ createRedisConnection: vi.fn(() => ({ conn: true })) }));
vi.mock('../lib/queue.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/queue.js')>()),
  getQueue: () => ({ add: queueAdd }),
}));
vi.mock('../services/ai/index.js', () => ({ createAiClient }));
vi.mock('../services/request-starters/match.js', () => ({
  runRequestStarterMatch,
  REQUEST_STARTER_MATCH_DISTINCT_ID: 'system:request-starter-match',
}));
vi.mock('@balo/analytics/server', () => ({
  trackServer,
  PROJECT_SERVER_EVENTS: { REQUEST_STARTER_MATCHED: 'project_request_starter_matched' },
}));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: logError, debug: vi.fn() }),
}));

import {
  enqueueRequestStarterMatch,
  startRequestStarterMatchWorker,
  REQUEST_STARTER_MATCH_QUEUE,
} from './request-starter-match.js';
import {
  InvalidStarterMatchOutputError,
  RequestStarterMatchError,
  StaleStarterCandidatesError,
} from '../services/request-starters/errors.js';

describe('enqueueRequestStarterMatch', () => {
  beforeEach(() => vi.clearAllMocks());

  // The full literal, not stringContaining: an id that dropped the request id would dedup every
  // request against one retained job. Written by hand so a change to the escape scheme is seen.
  it('adds the job with the exact jobId, the id-only payload, 3 attempts and backoff', async () => {
    await enqueueRequestStarterMatch({ projectRequestId: 'req-1' });
    expect(queueAdd).toHaveBeenCalledWith(
      'match',
      { projectRequestId: 'req-1' },
      {
        jobId: 'request-starter-match--req-1',
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: true,
        removeOnFail: { count: 50 },
      }
    );
  });

  it('a different request yields a different jobId', async () => {
    await enqueueRequestStarterMatch({ projectRequestId: 'req-2' });
    expect(queueAdd).toHaveBeenCalledWith(
      'match',
      { projectRequestId: 'req-2' },
      expect.objectContaining({ jobId: 'request-starter-match--req-2' })
    );
  });
});

describe('startRequestStarterMatchWorker', () => {
  beforeEach(() => vi.clearAllMocks());

  it('registers a worker on the queue with concurrency 1', () => {
    startRequestStarterMatchWorker();
    expect(REQUEST_STARTER_MATCH_QUEUE).toBe('request-starter-match');
    expect(WorkerMock).toHaveBeenCalledWith(
      'request-starter-match',
      expect.any(Function),
      expect.objectContaining({ concurrency: 1 })
    );
  });

  it('runs the match for the job with an AI client', async () => {
    runRequestStarterMatch.mockResolvedValue({ outcome: 'matched', starterId: 's' });
    startRequestStarterMatchWorker();
    await wired.processor?.({ data: { projectRequestId: 'r1' } });
    expect(runRequestStarterMatch).toHaveBeenCalledWith('r1', { ai: { client: true } });
  });

  it('re-throws a classified error as UnrecoverableError', async () => {
    runRequestStarterMatch.mockRejectedValue(new RequestStarterMatchError('truncated', 'nope'));
    startRequestStarterMatchWorker();
    await expect(wired.processor?.({ data: { projectRequestId: 'r1' } })).rejects.toBeInstanceOf(
      MockUnrecoverableError
    );
  });

  it.each([
    ['stale candidates', new StaleStarterCandidatesError('r1')],
    ['an unusable output', new InvalidStarterMatchOutputError('r1')],
    ['a provider error', new Error('boom')],
  ])('leaves %s retryable', async (_name, error) => {
    runRequestStarterMatch.mockRejectedValue(error);
    startRequestStarterMatchWorker();
    await expect(wired.processor?.({ data: { projectRequestId: 'r1' } })).rejects.toBe(error);
  });

  it('does nothing on a failure while attempts remain', () => {
    startRequestStarterMatchWorker();
    wired.failedHandler?.(
      { data: { projectRequestId: 'r1' }, attemptsMade: 1, opts: { attempts: 3 } },
      new Error('x')
    );
    expect(trackServer).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });

  it('ignores a failed event with no job', () => {
    startRequestStarterMatchWorker();
    wired.failedHandler?.(undefined, new Error('x'));
    expect(trackServer).not.toHaveBeenCalled();
  });

  it('on the last attempt logs class names only and tracks a failed outcome', () => {
    startRequestStarterMatchWorker();
    const cause = new TypeError('secret client words');
    const err = new Error('more secret client words', { cause });
    wired.failedHandler?.(
      {
        data: { projectRequestId: 'r1' },
        attemptsMade: 3,
        opts: { attempts: 3 },
        processedOn: Date.now() - 250,
      },
      err
    );
    expect(logError).toHaveBeenCalledWith(
      { projectRequestId: 'r1', errorName: 'Error', causeName: 'TypeError' },
      'Request starter match failed'
    );
    expect(JSON.stringify(logError.mock.calls)).not.toContain('secret');
    expect(trackServer).toHaveBeenCalledWith('project_request_starter_matched', {
      outcome: 'failed',
      latency_ms: expect.any(Number),
      distinct_id: 'system:request-starter-match',
    });
  });

  it('fails terminally at once for an unrecoverable error, naming the original class', async () => {
    runRequestStarterMatch.mockRejectedValue(
      new RequestStarterMatchError('model_unavailable', 'not allowed', new TypeError('x'))
    );
    startRequestStarterMatchWorker();
    const job = { data: { projectRequestId: 'r2' }, attemptsMade: 1, opts: { attempts: 3 } };
    let thrown: unknown;
    try {
      await wired.processor?.(job);
    } catch (error) {
      thrown = error;
    }
    wired.failedHandler?.(job, thrown as Error);
    expect(logError).toHaveBeenCalledWith(
      { projectRequestId: 'r2', errorName: 'RequestStarterMatchError', causeName: 'TypeError' },
      'Request starter match failed'
    );
    expect(trackServer).toHaveBeenCalledWith(
      'project_request_starter_matched',
      expect.objectContaining({ outcome: 'failed', latency_ms: 0 })
    );
  });
});
