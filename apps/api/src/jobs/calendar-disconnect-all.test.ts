import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAdd, mockDisconnectAll, mockCaptureException, mockLogger, workerState } = vi.hoisted(
  () => ({
    mockAdd: vi.fn(),
    mockDisconnectAll: vi.fn(),
    mockCaptureException: vi.fn(),
    mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    workerState: {
      processor: null as ((job: unknown) => Promise<void>) | null,
      options: null as Record<string, unknown> | null,
      onFailed: null as ((job: unknown, err: Error) => void) | null,
    },
  })
);

vi.mock('bullmq', () => ({
  Worker: class MockWorker {
    constructor(
      _name: string,
      processor: (job: unknown) => Promise<void>,
      options: Record<string, unknown>
    ) {
      workerState.processor = processor;
      workerState.options = options;
    }
    on(event: string, handler: (job: unknown, err: Error) => void): void {
      if (event === 'failed') workerState.onFailed = handler;
    }
  },
}));
vi.mock('@sentry/node', () => ({ captureException: mockCaptureException }));
vi.mock('@balo/shared/logging', () => ({ createLogger: () => mockLogger }));
vi.mock('../lib/redis.js', () => ({ createRedisConnection: () => ({}) }));
vi.mock('../lib/queue.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/queue.js')>()),
  getQueue: vi.fn(() => ({ add: mockAdd })),
}));
vi.mock('../services/calendar/disconnect-all-calendars.js', () => ({
  disconnectAllExpertCalendars: mockDisconnectAll,
}));

import {
  CALENDAR_DISCONNECT_ALL_QUEUE,
  enqueueCalendarDisconnectAll,
  processCalendarDisconnectAll,
  startCalendarDisconnectAllWorker,
} from './calendar-disconnect-all.js';

const EXPERT = '550e8400-e29b-41d4-a716-446655440000';
const OTHER_EXPERT = '550e8400-e29b-41d4-a716-446655440001';
const REQUEST_KEY = '550e8400-e29b-41d4-a716-446655440009';

beforeEach(() => {
  vi.clearAllMocks();
  mockAdd.mockResolvedValue(undefined);
  mockDisconnectAll.mockResolvedValue(undefined);
});

describe('enqueueCalendarDisconnectAll', () => {
  it('adds a retried job keyed by the expert and the request key', async () => {
    await enqueueCalendarDisconnectAll(EXPERT, REQUEST_KEY);

    expect(mockAdd).toHaveBeenCalledTimes(1);
    const [name, data, opts] = mockAdd.mock.calls[0] ?? [];
    expect(name).toBe('disconnect-all');
    expect(data).toEqual({ expertProfileId: EXPERT });
    expect(opts).toMatchObject({
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
    });
    expect(opts.jobId).toContain(EXPERT);
    expect(opts.jobId).toContain(REQUEST_KEY);
    expect(opts.jobId).toContain(CALENDAR_DISCONNECT_ALL_QUEUE);
    expect(opts.jobId).not.toContain(':');
  });

  it('gives one request key two job ids for two experts', async () => {
    await enqueueCalendarDisconnectAll(EXPERT, REQUEST_KEY);
    await enqueueCalendarDisconnectAll(OTHER_EXPERT, REQUEST_KEY);

    expect(mockAdd.mock.calls[0]?.[2].jobId).not.toBe(mockAdd.mock.calls[1]?.[2].jobId);
  });

  it('gives two request keys two job ids', async () => {
    await enqueueCalendarDisconnectAll(EXPERT, 'a');
    await enqueueCalendarDisconnectAll(EXPERT, 'b');

    expect(mockAdd.mock.calls[0]?.[2].jobId).not.toBe(mockAdd.mock.calls[1]?.[2].jobId);
  });
});

describe('processCalendarDisconnectAll', () => {
  it('disconnects the expert through the shared service', async () => {
    await processCalendarDisconnectAll({ data: { expertProfileId: EXPERT } } as never);

    expect(mockDisconnectAll).toHaveBeenCalledWith(EXPERT, expect.anything());
  });

  it('lets a failure propagate so the queue retries', async () => {
    mockDisconnectAll.mockRejectedValueOnce(new Error('vendor down'));

    await expect(
      processCalendarDisconnectAll({ data: { expertProfileId: EXPERT } } as never)
    ).rejects.toThrow('vendor down');
  });
});

describe('startCalendarDisconnectAllWorker', () => {
  function start(): (job: unknown, err: Error) => void {
    startCalendarDisconnectAllWorker();
    expect(workerState.options).toMatchObject({ concurrency: 1 });
    expect(workerState.onFailed).not.toBeNull();
    return workerState.onFailed as (job: unknown, err: Error) => void;
  }

  it('warns, without paging Sentry, while attempts remain', () => {
    const onFailed = start();

    onFailed(
      { data: { expertProfileId: EXPERT }, attemptsMade: 2, opts: { attempts: 5 } },
      new Error('vendor down')
    );

    expect(mockLogger.warn).toHaveBeenCalledTimes(1);
    expect(mockLogger.error).not.toHaveBeenCalled();
    expect(mockCaptureException).not.toHaveBeenCalled();
  });

  it('logs at error and reports to Sentry once the last attempt fails', () => {
    const onFailed = start();
    const err = new Error('vendor down');

    onFailed({ data: { expertProfileId: EXPERT }, attemptsMade: 5, opts: { attempts: 5 } }, err);

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ expertProfileId: EXPERT, error: 'vendor down' }),
      expect.any(String)
    );
    expect(mockCaptureException).toHaveBeenCalledWith(err, {
      extra: { expertProfileId: EXPERT },
    });
  });

  it('treats a failure with no job as final', () => {
    const onFailed = start();

    onFailed(undefined, new Error('job gone'));

    expect(mockLogger.error).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
  });
});
