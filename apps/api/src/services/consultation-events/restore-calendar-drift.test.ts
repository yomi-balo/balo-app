import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockFindMeeting,
  mockFindLive,
  mockStamp,
  mockUpdate,
  mockWrite,
  mockDelete,
  mockReconcile,
  mockResolveContent,
  mockFindProjection,
  mockEnqueueAmend,
  mockRecordProviderEvent,
} = vi.hoisted(() => ({
  mockFindMeeting: vi.fn(),
  mockFindLive: vi.fn(),
  mockStamp: vi.fn(),
  mockUpdate: vi.fn(),
  mockWrite: vi.fn(),
  mockDelete: vi.fn(),
  mockReconcile: vi.fn(),
  mockResolveContent: vi.fn(),
  mockFindProjection: vi.fn(),
  mockEnqueueAmend: vi.fn(),
  mockRecordProviderEvent: vi.fn(),
}));

vi.mock('../../jobs/meeting-calendar-amend.js', () => ({
  enqueueMeetingCalendarAmend: mockEnqueueAmend,
}));
vi.mock('@balo/db', () => ({
  findProjectionForMeeting: mockFindProjection,
  meetingsRepository: { findById: mockFindMeeting },
  meetingCalendarEventsRepository: {
    findLiveExpertProviderEvent: mockFindLive,
    stampProjectedWindow: mockStamp,
    recordProviderEvent: mockRecordProviderEvent,
  },
}));
vi.mock('./update-consultation-event.js', () => ({ updateConsultationEvent: mockUpdate }));
vi.mock('./write-consultation-event.js', () => ({ writeConsultationEvent: mockWrite }));
vi.mock('./delete-consultation-event.js', () => ({ deleteConsultationEvent: mockDelete }));
vi.mock('./reconcile-by-tag.js', () => ({ reconcileByTag: mockReconcile }));
vi.mock('./consultation-event-content.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./consultation-event-content.js')>()),
  resolveConsultationEventContent: mockResolveContent,
}));

const { restoreCalendarDrift } = await import('./restore-calendar-drift.js');
const { ApirocError } = await import('../../lib/apiroc/errors.js');

const START = new Date(Date.now() + 24 * 3600_000);
const END = new Date(START.getTime() + 30 * 60_000);

const ROW = {
  id: 'row-1',
  meetingId: 'meeting-1',
  connectionId: 'conn-1',
  calendarId: 'cal-1',
  vendorEventId: 'evt-1',
  baloBookingId: 'meeting-1',
  projectedStart: START,
  projectedEnd: END,
} as never;

const CONTENT = {
  facts: {
    clientCompanyName: 'Northwind',
    title: 'CPQ rollout',
    eventLabel: 'Consultation',
    managePath: '/cases/c-1',
  },
  subject: { contextType: 'case', contextId: 'c-1' },
  description: 'desc',
};

const LOG = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const MOVED = { kind: 'moved', observedStart: START, observedEnd: END } as const;
const DELETED = { kind: 'deleted' } as const;

function run(
  reading: Parameters<typeof restoreCalendarDrift>[0]['reading']
): ReturnType<typeof restoreCalendarDrift> {
  return restoreCalendarDrift({
    reading,
    row: ROW,
    endUserAccountId: 'eua-1',
    expertProfileId: 'expert-1',
    log: LOG,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFindMeeting.mockResolvedValue({
    id: 'meeting-1',
    status: 'scheduled',
    scheduledStart: START,
    scheduledEnd: END,
  });
  mockFindLive.mockResolvedValue({ id: 'row-1' });
  mockResolveContent.mockResolvedValue(CONTENT);
  mockReconcile.mockResolvedValue([]);
  mockUpdate.mockResolvedValue(undefined);
  mockWrite.mockResolvedValue({ id: 'row-1' });
  mockStamp.mockResolvedValue(true);
  mockDelete.mockResolvedValue(undefined);
  mockFindProjection.mockResolvedValue({ expertProfileId: 'expert-1' });
  mockEnqueueAmend.mockResolvedValue(undefined);
  mockRecordProviderEvent.mockResolvedValue({ id: 'row-1' });
});

describe('restoreCalendarDrift — guards', () => {
  it.each([
    ['the meeting is gone', () => mockFindMeeting.mockResolvedValue(undefined)],
    [
      'the meeting is cancelled',
      () =>
        mockFindMeeting.mockResolvedValue({
          status: 'cancelled',
          scheduledStart: START,
          scheduledEnd: END,
        }),
    ],
    [
      'the meeting has started',
      () =>
        mockFindMeeting.mockResolvedValue({
          status: 'scheduled',
          scheduledStart: new Date(Date.now() - 1000),
          scheduledEnd: END,
        }),
    ],
    [
      'the meeting window differs from the projected window',
      () =>
        mockFindMeeting.mockResolvedValue({
          status: 'scheduled',
          scheduledStart: new Date(START.getTime() + 3600_000),
          scheduledEnd: END,
        }),
    ],
    ['the row is no longer the live expert event', () => mockFindLive.mockResolvedValue(undefined)],
  ])('skips with no vendor write when %s', async (_name, arrange) => {
    arrange();

    await expect(run(MOVED)).resolves.toBe('skipped');
    await expect(run(DELETED)).resolves.toBe('skipped');
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
    expect(mockStamp).not.toHaveBeenCalled();
  });

  it('never writes to the former expert calendar after a hand-over', async () => {
    mockFindProjection.mockResolvedValue({ expertProfileId: 'expert-2' });

    await expect(run(MOVED)).resolves.toBe('skipped');
    await expect(run(DELETED)).resolves.toBe('skipped');
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it('skips a row with no projected window', async () => {
    const row = { ...(ROW as object), projectedStart: null, projectedEnd: null } as never;

    await expect(
      restoreCalendarDrift({
        reading: MOVED,
        row,
        endUserAccountId: 'eua-1',
        expertProfileId: 'expert-1',
        log: LOG,
      })
    ).resolves.toBe('skipped');
    expect(mockFindMeeting).not.toHaveBeenCalled();
  });
});

describe('restoreCalendarDrift — moved and resized', () => {
  it.each([MOVED, { kind: 'resized', observedStart: START, observedEnd: END } as const])(
    'amends %j back to the projected window, then stamps',
    async (reading) => {
      await expect(run(reading)).resolves.toBe('restored');

      expect(mockUpdate).toHaveBeenCalledWith({
        meetingId: 'meeting-1',
        endUserAccountId: 'eua-1',
        calendarId: 'cal-1',
        vendorEventId: 'evt-1',
        startAt: START,
        endAt: END,
      });
      expect(mockStamp).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'row-1',
          meetingId: 'meeting-1',
          projectedStart: START,
          projectedEnd: END,
        })
      );
      expect(mockWrite).not.toHaveBeenCalled();
    }
  );

  it('stamps compare-and-set against the row window it read', async () => {
    await run(MOVED);

    expect(mockStamp).toHaveBeenCalledWith(
      expect.objectContaining({ expectedProjectedStart: START, expectedProjectedEnd: END })
    );
  });

  it('a refused stamp (a newer amend won) queues the converging amend and skips', async () => {
    mockStamp.mockResolvedValue(false);

    await expect(run(MOVED)).resolves.toBe('skipped');
    expect(mockEnqueueAmend).toHaveBeenCalledWith('meeting-1', 'expert-1', expect.any(String));
  });

  it('a reschedule that landed during the write queues the amend and skips', async () => {
    mockFindMeeting
      .mockResolvedValueOnce({ status: 'scheduled', scheduledStart: START, scheduledEnd: END })
      .mockResolvedValueOnce({
        status: 'scheduled',
        scheduledStart: new Date(START.getTime() + 3600_000),
        scheduledEnd: new Date(END.getTime() + 3600_000),
      });

    await expect(run(MOVED)).resolves.toBe('skipped');
    expect(mockEnqueueAmend).toHaveBeenCalledTimes(1);
  });

  it('a failed convergence enqueue is logged, not thrown', async () => {
    mockStamp.mockResolvedValue(false);
    mockEnqueueAmend.mockRejectedValue(new Error('redis down'));

    await expect(run(MOVED)).resolves.toBe('skipped');
    expect(LOG.error).toHaveBeenCalledTimes(1);
  });

  it('a vendor failure propagates and never stamps', async () => {
    mockUpdate.mockRejectedValue(
      new ApirocError({ kind: 'server_error', operation: 'events.update' })
    );

    await expect(run(MOVED)).rejects.toBeInstanceOf(ApirocError);
    expect(mockStamp).not.toHaveBeenCalled();
  });

  it('a non-vendor failure is logged and answered restore_failed', async () => {
    mockStamp.mockRejectedValue(new Error('db down'));

    await expect(run(MOVED)).resolves.toBe('restore_failed');
    expect(LOG.error).toHaveBeenCalledTimes(1);
  });
});

describe('restoreCalendarDrift — deleted', () => {
  it('recreates on the stored connection and calendar with the projected window', async () => {
    await expect(run(DELETED)).resolves.toBe('restored');

    expect(mockReconcile).toHaveBeenCalledWith({
      endUserAccountId: 'eua-1',
      calendarId: 'cal-1',
      baloBookingId: 'meeting-1',
    });
    const [input] = mockWrite.mock.calls[0] as [Record<string, unknown>];
    expect(input).toMatchObject({
      meetingId: 'meeting-1',
      connectionId: 'conn-1',
      endUserAccountId: 'eua-1',
      calendarId: 'cal-1',
      baloBookingId: 'meeting-1',
      projectedStart: START,
      projectedEnd: END,
    });
    expect(input.event).toMatchObject({ title: 'Consultation with Northwind' });
    expect(input.event).not.toHaveProperty('attendees');
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('a second query that finds the event again writes nothing', async () => {
    mockReconcile.mockResolvedValue([{ id: 'evt-new' }]);

    await expect(run(DELETED)).resolves.toBe('skipped');
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it('a cancelled tombstone on the second query does not block the recreate', async () => {
    mockReconcile.mockResolvedValue([{ id: 'evt-1', isCancelled: true }]);

    await expect(run(DELETED)).resolves.toBe('restored');
    expect(mockWrite).toHaveBeenCalledTimes(1);
  });

  it('unresolvable content is restore_failed and writes nothing', async () => {
    mockResolveContent.mockResolvedValue(undefined);

    await expect(run(DELETED)).resolves.toBe('restore_failed');
    expect(mockWrite).not.toHaveBeenCalled();
    expect(LOG.error).toHaveBeenCalledTimes(1);
  });

  it('a meeting cancelled during the recreate is withdrawn again, with no email outcome', async () => {
    mockFindMeeting
      .mockResolvedValueOnce({ status: 'scheduled', scheduledStart: START, scheduledEnd: END })
      .mockResolvedValueOnce({ status: 'cancelled', scheduledStart: START, scheduledEnd: END });

    await expect(run(DELETED)).resolves.toBe('withdrawn');
    expect(mockDelete).toHaveBeenCalledWith({ meetingId: 'meeting-1', endUserAccountId: 'eua-1' });
  });

  it('a reschedule during the recreate queues the amend, skips, and does not withdraw', async () => {
    mockFindMeeting
      .mockResolvedValueOnce({ status: 'scheduled', scheduledStart: START, scheduledEnd: END })
      .mockResolvedValueOnce({
        status: 'scheduled',
        scheduledStart: new Date(START.getTime() + 3600_000),
        scheduledEnd: new Date(END.getTime() + 3600_000),
      });

    await expect(run(DELETED)).resolves.toBe('skipped');
    expect(mockEnqueueAmend).toHaveBeenCalledTimes(1);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('a meeting removed during the recreate is withdrawn again', async () => {
    mockFindMeeting
      .mockResolvedValueOnce({ status: 'scheduled', scheduledStart: START, scheduledEnd: END })
      .mockResolvedValueOnce(undefined);

    await expect(run(DELETED)).resolves.toBe('withdrawn');
  });

  it('never cancels the meeting: the only meetings read is findById, and no cancel path runs', async () => {
    await expect(run(DELETED)).resolves.toBe('restored');

    expect(mockFindMeeting.mock.calls.every(([id]) => id === 'meeting-1')).toBe(true);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('a vendor failure on the recreate propagates', async () => {
    mockWrite.mockRejectedValue(
      new ApirocError({ kind: 'rate_limited', operation: 'events.create' })
    );

    await expect(run(DELETED)).rejects.toBeInstanceOf(ApirocError);
  });
});

describe('restoreCalendarDrift — a recreate that half-succeeded', () => {
  function landedEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: 'evt-new',
      title: 'Call',
      start: { dateTime: START.toISOString(), timeZone: 'UTC' },
      end: { dateTime: END.toISOString(), timeZone: 'UTC' },
      ...overrides,
    };
  }

  const FAILURES: ReadonlyArray<readonly [string, () => Error]> = [
    [
      'the create response was lost',
      () => new ApirocError({ kind: 'server_error', operation: 'events.create' }),
    ],
    ['recording the vendor id failed after the create', () => new Error('db down')],
  ];

  it.each(FAILURES)(
    '%s: the landed event is adopted with the projected window',
    async (_n, fail) => {
      mockWrite.mockRejectedValue(fail());
      mockReconcile.mockResolvedValueOnce([]).mockResolvedValueOnce([landedEvent()]);

      await expect(run(DELETED)).resolves.toBe('restored');

      expect(mockRecordProviderEvent).toHaveBeenCalledWith({
        meetingId: 'meeting-1',
        party: 'expert',
        connectionId: 'conn-1',
        calendarId: 'cal-1',
        vendorEventId: 'evt-new',
        baloBookingId: 'meeting-1',
        projectedStart: START,
        projectedEnd: END,
      });
      expect(mockUpdate).not.toHaveBeenCalled();
    }
  );

  it.each(FAILURES)(
    '%s: an adopted event at the wrong time is put back, CAS-stamped',
    async (_n, fail) => {
      mockWrite.mockRejectedValue(fail());
      mockReconcile.mockResolvedValueOnce([]).mockResolvedValueOnce([
        landedEvent({
          start: { dateTime: new Date(START.getTime() + 3600_000).toISOString(), timeZone: 'UTC' },
          end: { dateTime: new Date(END.getTime() + 3600_000).toISOString(), timeZone: 'UTC' },
        }),
      ]);

      await expect(run(DELETED)).resolves.toBe('restored');

      expect(mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ vendorEventId: 'evt-new', startAt: START, endAt: END })
      );
      expect(mockUpdate.mock.calls[0]?.[0]).not.toHaveProperty('description');
      expect(mockStamp).toHaveBeenCalledWith(
        expect.objectContaining({ expectedProjectedStart: START, expectedProjectedEnd: END })
      );
    }
  );

  it('no event after an ambiguous vendor failure rethrows it for the retry classifier', async () => {
    mockWrite.mockRejectedValue(new ApirocError({ kind: 'network', operation: 'events.create' }));
    mockReconcile.mockResolvedValue([]);

    await expect(run(DELETED)).rejects.toBeInstanceOf(ApirocError);
    expect(mockRecordProviderEvent).not.toHaveBeenCalled();
  });

  it('no event after a plain failure is restore_failed', async () => {
    mockWrite.mockRejectedValue(new Error('db down'));
    mockReconcile.mockResolvedValue([]);

    await expect(run(DELETED)).resolves.toBe('restore_failed');
    expect(LOG.error).toHaveBeenCalledTimes(1);
  });

  it('several tagged events are ambiguous: warned, nothing recorded', async () => {
    mockWrite.mockRejectedValue(new Error('db down'));
    mockReconcile
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([landedEvent(), landedEvent({ id: 'evt-other' })]);

    await expect(run(DELETED)).resolves.toBe('skipped');
    expect(mockRecordProviderEvent).not.toHaveBeenCalled();
    expect(LOG.warn).toHaveBeenCalledTimes(1);
  });

  it('a cancelled tombstone is not adopted', async () => {
    mockWrite.mockRejectedValue(new Error('db down'));
    mockReconcile
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([landedEvent({ isCancelled: true })]);

    await expect(run(DELETED)).resolves.toBe('restore_failed');
  });

  it('a definitive refusal propagates without a second look', async () => {
    mockWrite.mockRejectedValue(
      new ApirocError({ kind: 'rate_limited', operation: 'events.create' })
    );

    await expect(run(DELETED)).rejects.toBeInstanceOf(ApirocError);
    expect(mockReconcile).toHaveBeenCalledTimes(1);
  });

  it('a failed adopt record is restore_failed', async () => {
    mockWrite.mockRejectedValue(new Error('db down'));
    mockReconcile.mockResolvedValueOnce([]).mockResolvedValueOnce([landedEvent()]);
    mockRecordProviderEvent.mockRejectedValue(new Error('still down'));

    await expect(run(DELETED)).resolves.toBe('restore_failed');
  });
});

describe('restoreCalendarDrift — id_changed (a landed recreate found on a later read)', () => {
  const idChanged = (start: Date, end: Date) =>
    ({
      kind: 'id_changed',
      vendorEventId: 'evt-new',
      observedStart: start,
      observedEnd: end,
    }) as const;

  it('adopts the id with the projected window and tells nobody when the times are right', async () => {
    await expect(run(idChanged(START, END))).resolves.toBe('adopted');

    expect(mockRecordProviderEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        vendorEventId: 'evt-new',
        projectedStart: START,
        projectedEnd: END,
      })
    );
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('adopts, then puts moved times back with the CAS stamp, and answers restored', async () => {
    const later = new Date(START.getTime() + 3600_000);

    await expect(run(idChanged(later, new Date(END.getTime() + 3600_000)))).resolves.toBe(
      'restored'
    );

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ vendorEventId: 'evt-new', startAt: START, endAt: END })
    );
    expect(mockStamp).toHaveBeenCalledWith(
      expect.objectContaining({ expectedProjectedStart: START })
    );
  });

  it('honours the same guards: a handed-over meeting adopts nothing', async () => {
    mockFindProjection.mockResolvedValue({ expertProfileId: 'expert-2' });

    await expect(run(idChanged(START, END))).resolves.toBe('skipped');
    expect(mockRecordProviderEvent).not.toHaveBeenCalled();
  });

  it('a failed record is restore_failed; a vendor error on the correction propagates', async () => {
    mockRecordProviderEvent.mockRejectedValueOnce(new Error('db down'));
    await expect(run(idChanged(START, END))).resolves.toBe('restore_failed');

    mockUpdate.mockRejectedValue(
      new ApirocError({ kind: 'server_error', operation: 'events.update' })
    );
    await expect(run(idChanged(new Date(START.getTime() + 3600_000), END))).rejects.toBeInstanceOf(
      ApirocError
    );
  });

  it('a cancel landing during an id_changed adoption is withdrawn', async () => {
    mockFindMeeting
      .mockResolvedValueOnce({ status: 'scheduled', scheduledStart: START, scheduledEnd: END })
      .mockResolvedValueOnce({ status: 'cancelled', scheduledStart: START, scheduledEnd: END });

    await expect(run(idChanged(START, END))).resolves.toBe('withdrawn');
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });

  it('a reschedule landing during an id_changed adoption re-amends and skips', async () => {
    mockFindMeeting
      .mockResolvedValueOnce({ status: 'scheduled', scheduledStart: START, scheduledEnd: END })
      .mockResolvedValueOnce({
        status: 'scheduled',
        scheduledStart: new Date(START.getTime() + 3600_000),
        scheduledEnd: new Date(END.getTime() + 3600_000),
      });

    await expect(run(idChanged(START, END))).resolves.toBe('skipped');
    expect(mockEnqueueAmend).toHaveBeenCalledTimes(1);
  });

  it('after a failed recreate write, an adopted event still settles the meeting: a cancel is withdrawn', async () => {
    mockWrite.mockRejectedValue(new Error('db down'));
    mockReconcile.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: 'evt-new',
        title: 'Call',
        start: { dateTime: START.toISOString(), timeZone: 'UTC' },
        end: { dateTime: END.toISOString(), timeZone: 'UTC' },
      },
    ]);
    mockFindMeeting
      .mockResolvedValueOnce({ status: 'scheduled', scheduledStart: START, scheduledEnd: END })
      .mockResolvedValueOnce({ status: 'cancelled', scheduledStart: START, scheduledEnd: END });

    await expect(run(DELETED)).resolves.toBe('withdrawn');
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });
});
