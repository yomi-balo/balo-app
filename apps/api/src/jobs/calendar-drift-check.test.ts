import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DelayedError } from 'bullmq';

const {
  mockAdd,
  mockLatestDelivery,
  mockListConnections,
  mockListCandidates,
  mockReadDrift,
  mockRestore,
  mockResolveContent,
  mockHandleMove,
  mockReport,
  mockRaiseAlert,
  mockLogError,
  mockLogWarn,
} = vi.hoisted(() => ({
  mockAdd: vi.fn().mockResolvedValue(undefined),
  mockLatestDelivery: vi.fn(),
  mockListConnections: vi.fn(),
  mockListCandidates: vi.fn(),
  mockReadDrift: vi.fn(),
  mockRestore: vi.fn(),
  mockResolveContent: vi.fn(),
  mockHandleMove: vi.fn(),
  mockReport: vi.fn(),
  mockRaiseAlert: vi.fn(),
  mockLogError: vi.fn(),
  mockLogWarn: vi.fn(),
}));

vi.mock('../lib/queue.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/queue.js')>()),
  getQueue: vi.fn(() => ({ add: mockAdd })),
}));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: mockLogWarn, error: mockLogError }),
}));
vi.mock('@balo/db', () => ({
  calendarRepository: { listConnectionsByExpertProfileId: mockListConnections },
  calendarSubscriptionsRepository: { findLatestDeliveryAtByExpertProfileId: mockLatestDelivery },
  meetingCalendarEventsRepository: { listDriftCheckCandidatesByConnectionId: mockListCandidates },
}));
vi.mock('../services/consultation-events/index.js', () => ({
  resolveConsultationEventContent: mockResolveContent,
}));
vi.mock('../services/consultation-events/read-calendar-drift.js', () => ({
  readCalendarDrift: mockReadDrift,
}));
vi.mock('../services/consultation-events/restore-calendar-drift.js', () => ({
  restoreCalendarDrift: mockRestore,
}));
vi.mock('../services/meetings/handle-expert-calendar-move.js', () => ({
  handleExpertCalendarMove: mockHandleMove,
}));
vi.mock('../services/calendar/report-calendar-drift.js', () => ({
  reportCalendarDrift: mockReport,
  raiseNearStartDriftAlert: mockRaiseAlert,
}));

import { buildJobId } from '../lib/queue.js';
import { ApirocConfigError, ApirocError } from '../lib/apiroc/errors.js';
import { processCalendarDriftCheck, tryEnqueueCalendarDriftCheck } from './calendar-drift-check.js';

const NOW = new Date('2026-12-22T00:10:00.000Z');
const START = new Date('2026-12-22T05:00:00.000Z');
const END = new Date('2026-12-22T05:30:00.000Z');

function fakeJob(data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    data: { expertProfileId: 'expert-1', firstPingAt: NOW.getTime() - 40_000, ...data },
    attemptsMade: 0,
    opts: { attempts: 3 },
    ...extra,
    moveToDelayed: vi.fn().mockResolvedValue(undefined),
    updateData: vi.fn().mockResolvedValue(undefined),
  };
}

function candidate(id: string, overrides: Record<string, unknown> = {}) {
  return {
    row: {
      id: `row-${id}`,
      meetingId: `meeting-${id}`,
      calendarId: 'cal-1',
      projectedStart: START,
      projectedEnd: END,
      ...(overrides.row as object | undefined),
    },
    scheduledStart: START,
    scheduledEnd: END,
    ...overrides,
  };
}

function vendorError(kind: string, retryAfterSeconds?: number): ApirocError {
  return new ApirocError({
    kind: kind as never,
    operation: 'events.list',
    retryAfterSeconds,
  });
}

async function run(job: ReturnType<typeof fakeJob>, token: string | undefined = 'tok') {
  return processCalendarDriftCheck(job as never, token);
}

describe('processCalendarDriftCheck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mockLatestDelivery.mockResolvedValue(new Date(NOW.getTime() - 60_000));
    mockListConnections.mockResolvedValue([
      { id: 'conn-1', endUserAccountId: 'eua-1', credentialStatus: 'ACTIVE' },
    ]);
    mockListCandidates.mockResolvedValue([candidate('1')]);
    mockReadDrift.mockResolvedValue({ kind: 'in_sync' });
    mockRestore.mockResolvedValue('restored');
    mockResolveContent.mockResolvedValue({
      subject: { contextType: 'case' },
      facts: { managePath: '/cases/c-1' },
    });
    mockHandleMove.mockResolvedValue({ kind: 'not_requestable' });
    mockReport.mockResolvedValue(undefined);
    mockRaiseAlert.mockResolvedValue(undefined);
  });

  describe('quiet period', () => {
    it('delays while a delivery is fresher than 30 s, reading nothing', async () => {
      mockLatestDelivery.mockResolvedValue(new Date(NOW.getTime() - 5_000));
      const job = fakeJob();

      await expect(run(job)).rejects.toBeInstanceOf(DelayedError);
      expect(job.moveToDelayed).toHaveBeenCalledWith(NOW.getTime() + 25_000, 'tok');
      expect(mockReadDrift).not.toHaveBeenCalled();
    });

    it('stops waiting 120 s after the first ping', async () => {
      mockLatestDelivery.mockResolvedValue(new Date(NOW.getTime() - 5_000));
      const job = fakeJob({ firstPingAt: NOW.getTime() - 130_000 });

      await run(job);
      expect(job.moveToDelayed).not.toHaveBeenCalled();
      expect(mockReadDrift).toHaveBeenCalledTimes(1);
    });

    it('caps the delay at the first ping plus 120 s', async () => {
      mockLatestDelivery.mockResolvedValue(new Date(NOW.getTime() - 1_000));
      const firstPingAt = NOW.getTime() - 100_000;
      const job = fakeJob({ firstPingAt });

      await expect(run(job)).rejects.toBeInstanceOf(DelayedError);
      expect(job.moveToDelayed).toHaveBeenCalledWith(firstPingAt + 120_000, 'tok');
    });
  });

  describe('reading', () => {
    it('an in-sync event is never restored, reported or published', async () => {
      await run(fakeJob());
      expect(mockRestore).not.toHaveBeenCalled();
      expect(mockReport).not.toHaveBeenCalled();
    });

    it('skips an amend-pending row without a vendor read', async () => {
      mockListCandidates.mockResolvedValue([
        candidate('1', { scheduledStart: new Date(START.getTime() + 3_600_000) }),
      ]);
      await run(fakeJob());
      expect(mockReadDrift).not.toHaveBeenCalled();
    });

    it('skips an unprojected row without a vendor read', async () => {
      mockListCandidates.mockResolvedValue([
        candidate('1', { row: { projectedStart: null, projectedEnd: null } }),
      ]);
      await run(fakeJob());
      expect(mockReadDrift).not.toHaveBeenCalled();
    });

    it('takes no action on an ambiguous reading', async () => {
      mockReadDrift.mockResolvedValue({ kind: 'ambiguous', reason: 'multiple' });
      await run(fakeJob());
      expect(mockRestore).not.toHaveBeenCalled();
      expect(mockLogWarn).toHaveBeenCalled();
    });

    it('ignores a connection that is not ACTIVE', async () => {
      mockListConnections.mockResolvedValue([
        { id: 'conn-1', endUserAccountId: 'eua-1', credentialStatus: 'REVOKED' },
      ]);
      await run(fakeJob());
      expect(mockListCandidates).not.toHaveBeenCalled();
    });

    it('completes silently for an expert with no connections', async () => {
      mockListConnections.mockResolvedValue([]);
      await expect(run(fakeJob())).resolves.toBeUndefined();
    });
  });

  describe('acting', () => {
    it('restores a moved event, hands off, and reports it', async () => {
      const reading = {
        kind: 'moved',
        observedStart: new Date(START.getTime() + 3_600_000),
        observedEnd: new Date(END.getTime() + 3_600_000),
      };
      mockReadDrift.mockResolvedValue(reading);

      await run(fakeJob());

      expect(mockRestore).toHaveBeenCalledWith(
        expect.objectContaining({ reading, endUserAccountId: 'eua-1' })
      );
      expect(mockHandleMove).toHaveBeenCalledWith({
        meetingId: 'meeting-1',
        expertProfileId: 'expert-1',
        observedStart: reading.observedStart,
        observedEnd: reading.observedEnd,
      });
      expect(mockReport).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'moved',
          outcome: 'restored',
          contextType: 'case',
          managePath: '/cases/c-1',
          meetingId: 'meeting-1',
        })
      );
    });

    it('a deleted event is reported without a move hand-off', async () => {
      mockReadDrift.mockResolvedValue({ kind: 'deleted' });
      await run(fakeJob());
      expect(mockHandleMove).not.toHaveBeenCalled();
      expect(mockReport).toHaveBeenCalledWith(expect.objectContaining({ action: 'deleted' }));
    });

    it('a resize is restored and reported as resized', async () => {
      mockReadDrift.mockResolvedValue({
        kind: 'resized',
        observedStart: START,
        observedEnd: new Date(END.getTime() + 600_000),
      });
      await run(fakeJob());
      expect(mockHandleMove).not.toHaveBeenCalled();
      expect(mockReport).toHaveBeenCalledWith(expect.objectContaining({ action: 'resized' }));
    });

    it.each(['withdrawn', 'skipped'] as const)('reports nothing for a %s restore', async (out) => {
      mockReadDrift.mockResolvedValue({ kind: 'deleted' });
      mockRestore.mockResolvedValue(out);
      await run(fakeJob());
      expect(mockReport).not.toHaveBeenCalled();
    });

    it('reports a restore_failed outcome', async () => {
      mockReadDrift.mockResolvedValue({ kind: 'deleted' });
      mockRestore.mockResolvedValue('restore_failed');
      await run(fakeJob());
      expect(mockReport).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'deleted', outcome: 'restore_failed' })
      );
    });

    it('falls back to the meeting path when content cannot be resolved', async () => {
      mockReadDrift.mockResolvedValue({ kind: 'deleted' });
      mockResolveContent.mockResolvedValue(undefined);
      await run(fakeJob());
      expect(mockReport).toHaveBeenCalledWith(
        expect.objectContaining({ contextType: 'unknown', managePath: '/meetings/meeting-1' })
      );
    });
  });

  describe('vendor errors', () => {
    it('rethrows a server error so BullMQ retries', async () => {
      mockReadDrift.mockRejectedValue(vendorError('server_error'));
      await expect(run(fakeJob())).rejects.toBeInstanceOf(ApirocError);
    });

    it('defers a rate limit for the vendor interval, counting the deferral', async () => {
      mockReadDrift.mockRejectedValue(vendorError('rate_limited', 7));
      const job = fakeJob();

      await expect(run(job)).rejects.toBeInstanceOf(DelayedError);
      expect(job.updateData).toHaveBeenCalledWith(
        expect.objectContaining({ rateLimitDeferrals: 1 })
      );
      expect(job.moveToDelayed).toHaveBeenCalledWith(NOW.getTime() + 7_000, 'tok');
    });

    it('rethrows a rate limit once the deferrals are spent', async () => {
      mockReadDrift.mockRejectedValue(vendorError('rate_limited', 7));
      const job = fakeJob({ rateLimitDeferrals: 5 });

      await expect(run(job)).rejects.toBeInstanceOf(ApirocError);
      expect(job.moveToDelayed).not.toHaveBeenCalled();
    });

    it.each(['unauthorized', 'forbidden'])(
      '%s skips the rest of that connection and raises nothing',
      async (kind) => {
        mockListCandidates.mockResolvedValue([candidate('1'), candidate('2')]);
        mockReadDrift.mockRejectedValue(vendorError(kind));

        await expect(run(fakeJob())).resolves.toBeUndefined();
        expect(mockReadDrift).toHaveBeenCalledTimes(1);
        expect(mockReport).not.toHaveBeenCalled();
      }
    );

    it('treats a configuration error as a connection skip', async () => {
      mockListCandidates.mockResolvedValue([candidate('1'), candidate('2')]);
      mockReadDrift.mockRejectedValue(new ApirocConfigError('missing key'));

      await expect(run(fakeJob())).resolves.toBeUndefined();
      expect(mockReadDrift).toHaveBeenCalledTimes(1);
    });

    it.each(['not_found', 'validation'])(
      'a %s read failure skips the row and continues with the next',
      async (kind) => {
        mockListCandidates.mockResolvedValue([candidate('1'), candidate('2')]);
        mockReadDrift.mockRejectedValueOnce(vendorError(kind)).mockResolvedValueOnce({
          kind: 'in_sync',
        });

        await run(fakeJob());
        expect(mockReadDrift).toHaveBeenCalledTimes(2);
        expect(mockReport).not.toHaveBeenCalled();
      }
    );

    it.each(['not_found', 'validation'])(
      'a %s restore failure is restore_failed and the next row continues',
      async (kind) => {
        mockListCandidates.mockResolvedValue([candidate('1'), candidate('2')]);
        mockReadDrift.mockResolvedValue({ kind: 'deleted' });
        mockRestore.mockRejectedValueOnce(vendorError(kind)).mockResolvedValueOnce('restored');

        await run(fakeJob());
        expect(mockRestore).toHaveBeenCalledTimes(2);
        expect(mockReport).toHaveBeenCalledTimes(2);
        expect(mockReport).toHaveBeenCalledWith(
          expect.objectContaining({ meetingId: 'meeting-1', outcome: 'restore_failed' })
        );
        expect(mockReport).toHaveBeenCalledWith(
          expect.objectContaining({ meetingId: 'meeting-2', outcome: 'restored' })
        );
      }
    );

    it('a credential failure on restore still reports restore_failed, then stops the connection', async () => {
      mockListCandidates.mockResolvedValue([candidate('1'), candidate('2')]);
      mockReadDrift.mockResolvedValue({ kind: 'deleted' });
      mockRestore.mockRejectedValue(vendorError('unauthorized'));

      await run(fakeJob());
      expect(mockRestore).toHaveBeenCalledTimes(1);
      expect(mockReport).toHaveBeenCalledTimes(1);
    });

    it('still reports when the hand-off or content lookup throws after a restore', async () => {
      mockReadDrift.mockResolvedValue({
        kind: 'moved',
        observedStart: START,
        observedEnd: END,
      });
      mockHandleMove.mockRejectedValue(new Error('handoff down'));
      mockResolveContent.mockRejectedValue(new Error('db down'));

      await expect(run(fakeJob())).resolves.toBeUndefined();
      expect(mockLogError).toHaveBeenCalledTimes(2);
      expect(mockReport).toHaveBeenCalledWith(
        expect.objectContaining({
          outcome: 'restored',
          contextType: 'unknown',
          managePath: '/meetings/meeting-1',
        })
      );
    });

    it('raises the near-start alert on detection, before the restore is attempted', async () => {
      mockReadDrift.mockResolvedValue({ kind: 'deleted' });
      mockRestore.mockRejectedValue(vendorError('server_error'));

      await expect(run(fakeJob())).rejects.toBeInstanceOf(ApirocError);
      expect(mockRaiseAlert).toHaveBeenCalledWith(
        expect.objectContaining({ meetingId: 'meeting-1', action: 'deleted' })
      );
      expect(mockRaiseAlert.mock.invocationCallOrder[0]).toBeLessThan(
        mockRestore.mock.invocationCallOrder[0] as number
      );
    });

    it('does not alert for an in-sync or resized event', async () => {
      await run(fakeJob());
      mockReadDrift.mockResolvedValue({
        kind: 'resized',
        observedStart: START,
        observedEnd: END,
      });
      await run(fakeJob());
      expect(mockRaiseAlert).not.toHaveBeenCalled();
    });

    it('an outage on every attempt still alerts and reports restore_failed on the last one', async () => {
      mockReadDrift.mockResolvedValue({ kind: 'deleted' });
      mockRestore.mockRejectedValue(vendorError('server_error'));

      const first = fakeJob();
      await expect(run(first)).rejects.toBeInstanceOf(ApirocError);
      expect(mockReport).not.toHaveBeenCalled();
      expect(first.updateData).toHaveBeenCalledWith(
        expect.objectContaining({
          restoreAttempts: [expect.objectContaining({ meetingId: 'meeting-1', action: 'deleted' })],
        })
      );

      const last = fakeJob({}, { attemptsMade: 2 });
      await expect(run(last)).rejects.toBeInstanceOf(ApirocError);
      expect(mockRaiseAlert).toHaveBeenCalledTimes(2);
      expect(mockReport).toHaveBeenCalledTimes(1);
      expect(mockReport).toHaveBeenCalledWith(
        expect.objectContaining({
          meetingId: 'meeting-1',
          action: 'deleted',
          outcome: 'restore_failed',
        })
      );
    });

    it('reports a restore whose response was lost once the retry reads it in sync', async () => {
      const job = fakeJob({
        restoreAttempts: [
          { meetingId: 'meeting-1', action: 'moved', scheduledStartMs: START.getTime() },
        ],
      });
      mockReadDrift.mockResolvedValue({ kind: 'in_sync' });

      await run(job);
      expect(mockReport).toHaveBeenCalledWith(
        expect.objectContaining({ meetingId: 'meeting-1', action: 'moved', outcome: 'restored' })
      );
      expect((job.data as { restoreAttempts?: unknown }).restoreAttempts).toEqual([]);
      expect(mockRestore).not.toHaveBeenCalled();
    });

    it('one failing row does not stop later rows or connections', async () => {
      mockListConnections.mockResolvedValue([
        { id: 'conn-1', endUserAccountId: 'eua-1', credentialStatus: 'ACTIVE' },
        { id: 'conn-2', endUserAccountId: 'eua-2', credentialStatus: 'ACTIVE' },
      ]);
      mockListCandidates
        .mockResolvedValueOnce([candidate('1'), candidate('2')])
        .mockResolvedValueOnce([candidate('3')]);
      mockReadDrift
        .mockRejectedValueOnce(vendorError('server_error'))
        .mockResolvedValueOnce({ kind: 'deleted' })
        .mockResolvedValueOnce({ kind: 'deleted' });

      await expect(run(fakeJob())).rejects.toBeInstanceOf(ApirocError);
      expect(mockReadDrift).toHaveBeenCalledTimes(3);
      expect(mockRestore).toHaveBeenCalledTimes(2);
      expect(mockReport).toHaveBeenCalledTimes(2);
    });

    it('reports an earlier failed restore once when later attempts only fail to read', async () => {
      const job = fakeJob(
        {
          restoreAttempts: [
            { meetingId: 'meeting-1', action: 'deleted', scheduledStartMs: START.getTime() },
          ],
        },
        { attemptsMade: 2 }
      );
      mockReadDrift.mockRejectedValue(vendorError('server_error'));

      await expect(run(job)).rejects.toBeInstanceOf(ApirocError);
      expect(mockReport).toHaveBeenCalledTimes(1);
      expect(mockReport).toHaveBeenCalledWith(
        expect.objectContaining({
          meetingId: 'meeting-1',
          action: 'deleted',
          outcome: 'restore_failed',
        })
      );
    });

    it('drops a stale attempt without a report when the meeting was rescheduled', async () => {
      const job = fakeJob({
        restoreAttempts: [
          {
            meetingId: 'meeting-1',
            action: 'moved',
            scheduledStartMs: START.getTime() - 3_600_000,
          },
        ],
      });
      mockReadDrift.mockResolvedValue({ kind: 'in_sync' });

      await run(job);
      expect(mockReport).not.toHaveBeenCalled();
      expect((job.data as { restoreAttempts?: unknown }).restoreAttempts).toEqual([]);
    });

    it('does not re-report a permanently failing row on a retry caused by another row', async () => {
      mockListCandidates.mockResolvedValue([candidate('1'), candidate('2')]);
      mockReadDrift
        .mockResolvedValueOnce({ kind: 'deleted' })
        .mockRejectedValueOnce(vendorError('server_error'));
      mockRestore.mockRejectedValueOnce(vendorError('validation'));

      await expect(run(fakeJob())).rejects.toBeInstanceOf(ApirocError);
      expect(mockReport).not.toHaveBeenCalled();
    });

    it('records an adopted id without reporting, alerting or tracking', async () => {
      mockReadDrift.mockResolvedValue({
        kind: 'id_changed',
        vendorEventId: 'new-id',
        observedStart: START,
        observedEnd: END,
      });
      mockRestore.mockResolvedValue('adopted');

      await run(fakeJob());
      expect(mockRestore).toHaveBeenCalledTimes(1);
      expect(mockReport).not.toHaveBeenCalled();
      expect(mockRaiseAlert).not.toHaveBeenCalled();
    });

    it('reports a remembered attempt as restored when the retry adopts the recreated event', async () => {
      const job = fakeJob({
        restoreAttempts: [
          { meetingId: 'meeting-1', action: 'deleted', scheduledStartMs: START.getTime() },
        ],
      });
      mockReadDrift.mockResolvedValue({
        kind: 'id_changed',
        vendorEventId: 'new-id',
        observedStart: START,
        observedEnd: END,
      });
      mockRestore.mockResolvedValue('adopted');

      await run(job);
      expect(mockReport).toHaveBeenCalledTimes(1);
      expect(mockReport).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'deleted', outcome: 'restored' })
      );
      expect((job.data as { restoreAttempts?: unknown }).restoreAttempts).toEqual([]);
    });

    it('an id_changed event with the same start but a new end is a resize: no alert, no move', async () => {
      mockReadDrift.mockResolvedValue({
        kind: 'id_changed',
        vendorEventId: 'new-id',
        observedStart: START,
        observedEnd: new Date(END.getTime() + 600_000),
      });
      mockRestore.mockResolvedValue('restored');

      await run(fakeJob());
      expect(mockRaiseAlert).not.toHaveBeenCalled();
      expect(mockHandleMove).not.toHaveBeenCalled();
      expect(mockReport).toHaveBeenCalledWith(expect.objectContaining({ action: 'resized' }));
    });

    it('raises the alert at detection for an id_changed move even if the restore then fails', async () => {
      mockReadDrift.mockResolvedValue({
        kind: 'id_changed',
        vendorEventId: 'new-id',
        observedStart: new Date(START.getTime() + 3_600_000),
        observedEnd: new Date(END.getTime() + 3_600_000),
      });
      mockRestore.mockRejectedValue(vendorError('server_error'));

      await expect(run(fakeJob())).rejects.toBeInstanceOf(ApirocError);
      expect(mockRaiseAlert).toHaveBeenCalledWith(expect.objectContaining({ action: 'moved' }));
    });

    it('reports an id_changed restore that corrected the times as a move', async () => {
      const observedStart = new Date(START.getTime() + 3_600_000);
      mockReadDrift.mockResolvedValue({
        kind: 'id_changed',
        vendorEventId: 'new-id',
        observedStart,
        observedEnd: new Date(END.getTime() + 3_600_000),
      });
      mockRestore.mockResolvedValue('restored');

      await run(fakeJob());
      expect(mockHandleMove).toHaveBeenCalledWith(expect.objectContaining({ observedStart }));
      expect(mockReport).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'moved', outcome: 'restored' })
      );
      expect(mockRaiseAlert).toHaveBeenCalledWith(expect.objectContaining({ action: 'moved' }));
    });

    it('rethrows an unrecognised error', async () => {
      mockReadDrift.mockRejectedValue(new Error('boom'));
      await expect(run(fakeJob())).rejects.toThrow('boom');
    });
  });

  describe('trailing re-check', () => {
    it('re-queues once when a delivery landed during the run', async () => {
      mockLatestDelivery
        .mockResolvedValueOnce(new Date(NOW.getTime() - 60_000))
        .mockResolvedValueOnce(new Date(NOW.getTime() + 1_000));
      const job = fakeJob({ rounds: 1 });

      await expect(run(job)).rejects.toBeInstanceOf(DelayedError);
      expect(job.updateData).toHaveBeenCalledWith(
        expect.objectContaining({ rounds: 2, firstPingAt: NOW.getTime() })
      );
      expect(job.moveToDelayed).toHaveBeenCalledWith(NOW.getTime() + 30_000, 'tok');
    });

    it('stops re-queueing after five rounds', async () => {
      mockLatestDelivery
        .mockResolvedValueOnce(new Date(NOW.getTime() - 60_000))
        .mockResolvedValueOnce(new Date(NOW.getTime() + 1_000));
      await expect(run(fakeJob({ rounds: 5 }))).resolves.toBeUndefined();
    });
  });
});

describe('tryEnqueueCalendarDriftCheck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it('adds a delayed job on the per-expert id with self-healing retention', async () => {
    const requestLog = { error: vi.fn() };
    await expect(tryEnqueueCalendarDriftCheck('expert-1', requestLog as never)).resolves.toBe(true);

    expect(mockAdd).toHaveBeenCalledWith(
      'calendar-drift-check',
      { expertProfileId: 'expert-1', firstPingAt: NOW.getTime() },
      expect.objectContaining({
        jobId: buildJobId('calendar-drift-check', 'expert-1'),
        delay: 30_000,
        removeOnComplete: true,
        removeOnFail: true,
        attempts: 3,
      })
    );
  });

  it('two deliveries use the same jobId', async () => {
    const requestLog = { error: vi.fn() };
    await tryEnqueueCalendarDriftCheck('expert-1', requestLog as never);
    await tryEnqueueCalendarDriftCheck('expert-1', requestLog as never);
    const ids = mockAdd.mock.calls.map((call) => (call[2] as { jobId: string }).jobId);
    expect(new Set(ids).size).toBe(1);
  });

  it('returns false and logs when the queue rejects', async () => {
    mockAdd.mockRejectedValueOnce(new Error('redis down'));
    const requestLog = { error: vi.fn() };
    await expect(tryEnqueueCalendarDriftCheck('expert-1', requestLog as never)).resolves.toBe(
      false
    );
    expect(requestLog.error).toHaveBeenCalled();
  });
});
