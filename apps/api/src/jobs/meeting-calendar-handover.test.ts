import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockAdd,
  mockFindMeeting,
  mockFindProjection,
  mockListLive,
  mockListContexts,
  mockWithdraw,
  mockProject,
  mockPublishInvites,
  mockCaptureException,
  mockLogger,
  workerState,
} = vi.hoisted(() => ({
  mockAdd: vi.fn(),
  mockFindMeeting: vi.fn(),
  mockFindProjection: vi.fn(),
  mockListLive: vi.fn(),
  mockListContexts: vi.fn(),
  mockWithdraw: vi.fn(),
  mockProject: vi.fn(),
  mockPublishInvites: vi.fn(),
  mockCaptureException: vi.fn(),
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  workerState: {
    options: null as Record<string, unknown> | null,
    onFailed: null as ((job: unknown, err: Error) => void) | null,
  },
}));

vi.mock('bullmq', () => ({
  Worker: class MockWorker {
    constructor(_name: string, _processor: unknown, options: Record<string, unknown>) {
      workerState.options = options;
    }
    on(event: string, handler: (job: unknown, err: Error) => void): void {
      if (event === 'failed') workerState.onFailed = handler;
    }
  },
}));
vi.mock('@sentry/node', () => ({ captureException: mockCaptureException }));
vi.mock('@balo/shared/logging', () => ({ createLogger: () => mockLogger }));
vi.mock('@balo/db', () => ({
  findProjectionForMeeting: mockFindProjection,
  meetingsRepository: { findById: mockFindMeeting },
  meetingCalendarEventsRepository: { listLiveByMeeting: mockListLive },
  meetingContextsRepository: { listByMeeting: mockListContexts },
}));
vi.mock('../lib/redis.js', () => ({ createRedisConnection: () => ({}) }));
vi.mock('../lib/queue.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/queue.js')>()),
  getQueue: vi.fn(() => ({ add: mockAdd })),
}));
vi.mock('../services/meetings/withdraw-meeting-calendar.js', () => ({
  withdrawMeetingCalendarProjection: mockWithdraw,
}));
vi.mock('../services/consultation-events/booking-calendar-projection.js', () => ({
  projectBookingCalendarEvent: mockProject,
}));
vi.mock('../services/calendar-invites/publish-calendar-invites.js', () => ({
  publishBookingCalendarInvites: mockPublishInvites,
}));

import {
  enqueueMeetingCalendarHandover,
  MEETING_CALENDAR_HANDOVER_QUEUE,
  processMeetingCalendarHandover,
  startMeetingCalendarHandoverWorker,
  type MeetingCalendarHandoverJobData,
} from './meeting-calendar-handover.js';

const MEETING_ID = 'meeting-1';
const FROM = 'expert-from';
const TO = 'expert-to';
const AUDIT_ID = 'audit-1';
const CASE_CONTEXT = { contextType: 'case', contextId: 'case-1' };

const BASE_DATA: MeetingCalendarHandoverJobData = {
  meetingId: MEETING_ID,
  fromExpertProfileId: FROM,
  toExpertProfileId: TO,
  handoverAuditId: AUDIT_ID,
};

const SCHEDULED_MEETING = { id: MEETING_ID, status: 'scheduled' };

function fakeJob(data: MeetingCalendarHandoverJobData = BASE_DATA) {
  const job = {
    data,
    updateData: vi.fn(async (next: MeetingCalendarHandoverJobData) => {
      job.data = next;
    }),
  };
  return job;
}

function run(job: ReturnType<typeof fakeJob>): Promise<void> {
  return processMeetingCalendarHandover(job as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAdd.mockResolvedValue(undefined);
  mockFindMeeting.mockResolvedValue(SCHEDULED_MEETING);
  mockFindProjection.mockResolvedValue({ expertProfileId: TO });
  // No live expert row after the withdrawal; none yet before the projection.
  mockListLive.mockResolvedValue([]);
  mockListContexts.mockResolvedValue([CASE_CONTEXT]);
  mockWithdraw.mockResolvedValue(undefined);
  mockProject.mockResolvedValue('provider_event');
  mockPublishInvites.mockResolvedValue(undefined);
});

describe('enqueueMeetingCalendarHandover', () => {
  it('adds a retried job keyed by the audit id and the meeting', async () => {
    await enqueueMeetingCalendarHandover(BASE_DATA);

    const [name, data, opts] = mockAdd.mock.calls[0] ?? [];
    expect(name).toBe('handover');
    expect(data).toEqual(BASE_DATA);
    expect(opts).toMatchObject({
      attempts: 5,
      backoff: { type: 'exponential', delay: 10_000 },
    });
    expect(opts.jobId).toContain(MEETING_CALENDAR_HANDOVER_QUEUE);
    expect(opts.jobId).toContain(AUDIT_ID);
    expect(opts.jobId).toContain(MEETING_ID);
    expect(opts.jobId).not.toContain(':');
  });

  it('keys two meetings of one handover differently, and one meeting of two handovers differently', async () => {
    await enqueueMeetingCalendarHandover(BASE_DATA);
    await enqueueMeetingCalendarHandover({ ...BASE_DATA, meetingId: 'meeting-2' });
    await enqueueMeetingCalendarHandover({ ...BASE_DATA, handoverAuditId: 'audit-2' });

    const ids = mockAdd.mock.calls.map((call) => call[2].jobId);
    expect(new Set(ids).size).toBe(3);
  });
});

describe('processMeetingCalendarHandover', () => {
  it('H2–H4: withdraws the former expert only, projects the new expert, then publishes invites', async () => {
    const job = fakeJob();

    await run(job);

    expect(mockWithdraw).toHaveBeenCalledWith(
      {
        meetingId: MEETING_ID,
        cancelAuditId: AUDIT_ID,
        expertProfileId: FROM,
        parties: ['expert'],
      },
      expect.anything()
    );
    expect(mockProject).toHaveBeenCalledWith(
      { meeting: SCHEDULED_MEETING, expertProfileId: TO },
      'case',
      'case-1',
      expect.anything()
    );
    expect(mockPublishInvites).toHaveBeenCalledWith(
      { meetingId: MEETING_ID, contextType: 'case', expertProfileId: TO, parties: ['expert'] },
      expect.anything()
    );
    expect(job.updateData.mock.calls.map(([next]) => next.stage)).toEqual([
      'withdrawn',
      'projected',
    ]);
    const order = [mockWithdraw, mockProject, mockPublishInvites].map(
      (fn) => fn.mock.invocationCallOrder[0] ?? 0
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it.each([
    ['missing', undefined],
    ['cancelled', { id: MEETING_ID, status: 'cancelled' }],
    ['ended', { id: MEETING_ID, status: 'ended' }],
  ])('H1: does nothing for a %s meeting', async (_label, meeting) => {
    mockFindMeeting.mockResolvedValue(meeting);

    await run(fakeJob());

    expect(mockWithdraw).not.toHaveBeenCalled();
    expect(mockProject).not.toHaveBeenCalled();
    expect(mockPublishInvites).not.toHaveBeenCalled();
  });

  it.each([
    ['names a different expert (superseded by a later handover)', { expertProfileId: 'expert-c' }],
    ['has no live consultation', undefined],
  ])('H1: does nothing when the meeting %s', async (_label, projection) => {
    mockFindProjection.mockResolvedValue(projection);
    const job = fakeJob();

    await run(job);

    expect(mockWithdraw).not.toHaveBeenCalled();
    expect(mockProject).not.toHaveBeenCalled();
    expect(mockPublishInvites).not.toHaveBeenCalled();
    expect(job.updateData).not.toHaveBeenCalled();
    expect(mockLogger.info).toHaveBeenCalledTimes(1);
  });

  it('H1: a retry from `projected` also stops when the consultation moved on', async () => {
    mockFindProjection.mockResolvedValue({ expertProfileId: 'expert-c' });

    await run(fakeJob({ ...BASE_DATA, stage: 'projected' }));

    expect(mockPublishInvites).not.toHaveBeenCalled();
  });

  it('H2: throws, writing no checkpoint, while an expert row is still live after the withdrawal', async () => {
    mockListLive.mockResolvedValue([{ party: 'client' }, { party: 'expert' }]);
    const job = fakeJob();

    await expect(run(job)).rejects.toThrow('still live');

    expect(job.updateData).not.toHaveBeenCalled();
    expect(mockProject).not.toHaveBeenCalled();
  });

  it('H2: a live client row alone does not block the handover', async () => {
    mockListLive.mockResolvedValue([{ party: 'client' }]);

    await run(fakeJob());

    expect(mockProject).toHaveBeenCalledTimes(1);
  });

  it('H3: throws when the projection reports failed, keeping the withdrawn checkpoint', async () => {
    mockProject.mockResolvedValue('failed');
    const job = fakeJob();

    await expect(run(job)).rejects.toThrow('failed');

    expect(job.updateData.mock.calls.map(([next]) => next.stage)).toEqual(['withdrawn']);
    expect(mockPublishInvites).not.toHaveBeenCalled();
  });

  it('a retry from `withdrawn` skips the withdrawal and projects', async () => {
    await run(fakeJob({ ...BASE_DATA, stage: 'withdrawn' }));

    expect(mockWithdraw).not.toHaveBeenCalled();
    expect(mockProject).toHaveBeenCalledTimes(1);
    expect(mockPublishInvites).toHaveBeenCalledTimes(1);
  });

  it('H3: an expert row already live means an earlier attempt projected, so it does not project twice', async () => {
    mockListLive.mockResolvedValue([{ party: 'expert' }]);

    await run(fakeJob({ ...BASE_DATA, stage: 'withdrawn' }));

    expect(mockProject).not.toHaveBeenCalled();
    expect(mockPublishInvites).toHaveBeenCalledTimes(1);
  });

  it('H3: logs and stops when the meeting has no resolvable context', async () => {
    mockListContexts.mockResolvedValue([]);
    const job = fakeJob({ ...BASE_DATA, stage: 'withdrawn' });

    await run(job);

    expect(mockLogger.error).toHaveBeenCalledTimes(1);
    expect(mockProject).not.toHaveBeenCalled();
    expect(mockPublishInvites).not.toHaveBeenCalled();
    expect(job.updateData).not.toHaveBeenCalled();
  });

  it('H3: logs and stops when the primary context is not bookable', async () => {
    mockListContexts.mockResolvedValue([
      { contextType: 'retainer_checkin', contextId: 'checkin-1' },
    ]);

    await run(fakeJob({ ...BASE_DATA, stage: 'withdrawn' }));

    expect(mockProject).not.toHaveBeenCalled();
    expect(mockPublishInvites).not.toHaveBeenCalled();
  });

  it('a retry from `projected` only publishes the invites', async () => {
    await run(fakeJob({ ...BASE_DATA, stage: 'projected' }));

    expect(mockWithdraw).not.toHaveBeenCalled();
    expect(mockProject).not.toHaveBeenCalled();
    expect(mockPublishInvites).toHaveBeenCalledWith(
      { meetingId: MEETING_ID, contextType: 'case', expertProfileId: TO, parties: ['expert'] },
      expect.anything()
    );
  });

  it('a retry from `projected` logs and stops when the context cannot be resolved', async () => {
    mockListContexts.mockResolvedValue([]);

    await run(fakeJob({ ...BASE_DATA, stage: 'projected' }));

    expect(mockPublishInvites).not.toHaveBeenCalled();
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });
});

describe('startMeetingCalendarHandoverWorker', () => {
  function start(): (job: unknown, err: Error) => void {
    startMeetingCalendarHandoverWorker();
    expect(workerState.options).toMatchObject({ concurrency: 2 });
    return workerState.onFailed as (job: unknown, err: Error) => void;
  }

  it('warns while attempts remain', () => {
    const onFailed = start();

    onFailed({ data: BASE_DATA, attemptsMade: 1, opts: { attempts: 5 } }, new Error('vendor'));

    expect(mockLogger.warn).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).not.toHaveBeenCalled();
  });

  it('logs at error and reports to Sentry on the last attempt', () => {
    const onFailed = start();
    const err = new Error('vendor');

    onFailed({ data: BASE_DATA, attemptsMade: 5, opts: { attempts: 5 } }, err);

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ meetingId: MEETING_ID, error: 'vendor' }),
      expect.any(String)
    );
    expect(mockCaptureException).toHaveBeenCalledWith(err, {
      extra: expect.objectContaining({ handoverAuditId: AUDIT_ID }),
    });
  });

  it('treats a failure with no job as final', () => {
    const onFailed = start();

    onFailed(undefined, new Error('gone'));

    expect(mockLogger.error).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
  });
});
