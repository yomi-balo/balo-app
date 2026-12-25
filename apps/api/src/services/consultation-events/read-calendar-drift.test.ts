import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Event } from '@apiroc/unified-calendar-api-node-sdk';

const { mockReconcileByTag } = vi.hoisted(() => ({ mockReconcileByTag: vi.fn() }));

vi.mock('./reconcile-by-tag.js', () => ({ reconcileByTag: mockReconcileByTag }));

const { classifyCalendarDrift, readCalendarDrift, liveTaggedEvents } =
  await import('./read-calendar-drift.js');

const START = new Date('2026-09-01T10:00:00.000Z');
const END = new Date('2026-09-01T10:30:00.000Z');
const ROW = { vendorEventId: 'evt-1' };

function event(overrides: Partial<Event> = {}): Event {
  return {
    id: 'evt-1',
    title: 'Call',
    start: { dateTime: '2026-09-01T10:00:00.000Z', timeZone: 'UTC' },
    end: { dateTime: '2026-09-01T10:30:00.000Z', timeZone: 'UTC' },
    ...overrides,
  } as Event;
}

describe('classifyCalendarDrift', () => {
  it('no events reads deleted', () => {
    expect(classifyCalendarDrift([], ROW, START, END)).toEqual({ kind: 'deleted' });
  });

  it('only a cancelled event reads deleted', () => {
    expect(classifyCalendarDrift([event({ isCancelled: true })], ROW, START, END)).toEqual({
      kind: 'deleted',
    });
  });

  it('more than one live event is ambiguous (multiple)', () => {
    expect(classifyCalendarDrift([event(), event({ id: 'evt-2' })], ROW, START, END)).toEqual({
      kind: 'ambiguous',
      reason: 'multiple',
    });
  });

  it('a cancelled sibling does not make it ambiguous', () => {
    expect(
      classifyCalendarDrift([event(), event({ id: 'evt-2', isCancelled: true })], ROW, START, END)
    ).toEqual({ kind: 'in_sync' });
  });

  it('one live event under a different id reads id_changed with its observed times', () => {
    expect(classifyCalendarDrift([event({ id: 'other' })], ROW, START, END)).toEqual({
      kind: 'id_changed',
      vendorEventId: 'other',
      observedStart: START,
      observedEnd: END,
    });
  });

  it('a foreign-id event that is all-day or unreadable stays ambiguous', () => {
    expect(
      classifyCalendarDrift([event({ id: 'other', isAllDay: true })], ROW, START, END)
    ).toEqual({ kind: 'ambiguous', reason: 'unreadable' });
    expect(
      classifyCalendarDrift(
        [event({ id: 'other', start: { dateTime: '2026-09-01T10:00:00' } })],
        ROW,
        START,
        END
      )
    ).toEqual({ kind: 'ambiguous', reason: 'unreadable' });
  });

  it('an all-day event is ambiguous (unreadable)', () => {
    expect(
      classifyCalendarDrift(
        [event({ isAllDay: true, start: { dateTime: undefined }, end: { dateTime: undefined } })],
        ROW,
        START,
        END
      )
    ).toEqual({ kind: 'ambiguous', reason: 'unreadable' });
  });

  it('an event at its projected window is in_sync', () => {
    expect(classifyCalendarDrift([event()], ROW, START, END)).toEqual({ kind: 'in_sync' });
  });

  it('compares instants: Z, an offset and an offset-less value in its zone all agree', () => {
    const variants: Event[] = [
      event(),
      event({
        start: { dateTime: '2026-09-01T20:00:00+10:00' },
        end: { dateTime: '2026-09-01T20:30:00+10:00' },
      }),
      event({
        start: { dateTime: '2026-09-01T20:00:00', timeZone: 'Australia/Melbourne' },
        end: { dateTime: '2026-09-01T20:30:00', timeZone: 'Australia/Melbourne' },
      }),
      event({
        start: { dateTime: '2026-09-01T10:00:00.0000000', timeZone: 'UTC' },
        end: { dateTime: '2026-09-01T10:30:00.0000000', timeZone: 'UTC' },
      }),
    ];
    for (const variant of variants) {
      expect(classifyCalendarDrift([variant], ROW, START, END)).toEqual({ kind: 'in_sync' });
    }
  });

  it('an offset-less value with no zone is unreadable', () => {
    expect(
      classifyCalendarDrift(
        [event({ start: { dateTime: '2026-09-01T10:00:00' } })],
        ROW,
        START,
        END
      )
    ).toEqual({ kind: 'ambiguous', reason: 'unreadable' });
  });

  it('an unknown zone or garbage value is unreadable, never a throw', () => {
    expect(
      classifyCalendarDrift(
        [event({ start: { dateTime: '2026-09-01T10:00:00', timeZone: 'Not/AZone' } })],
        ROW,
        START,
        END
      )
    ).toEqual({ kind: 'ambiguous', reason: 'unreadable' });
    expect(
      classifyCalendarDrift(
        [event({ end: { dateTime: 'garbage', timeZone: 'UTC' } })],
        ROW,
        START,
        END
      )
    ).toEqual({ kind: 'ambiguous', reason: 'unreadable' });
  });

  it('a moved start reads moved and carries the observed instants', () => {
    const result = classifyCalendarDrift(
      [
        event({
          start: { dateTime: '2026-09-01T11:00:00.000Z', timeZone: 'UTC' },
          end: { dateTime: '2026-09-01T11:30:00.000Z', timeZone: 'UTC' },
        }),
      ],
      ROW,
      START,
      END
    );
    expect(result).toEqual({
      kind: 'moved',
      observedStart: new Date('2026-09-01T11:00:00.000Z'),
      observedEnd: new Date('2026-09-01T11:30:00.000Z'),
    });
  });

  it('a moved end alone reads resized', () => {
    const result = classifyCalendarDrift(
      [event({ end: { dateTime: '2026-09-01T11:00:00.000Z', timeZone: 'UTC' } })],
      ROW,
      START,
      END
    );
    expect(result.kind).toBe('resized');
  });

  it('a sub-second difference is not drift', () => {
    expect(
      classifyCalendarDrift(
        [event({ start: { dateTime: '2026-09-01T10:00:00.400Z', timeZone: 'UTC' } })],
        ROW,
        START,
        END
      )
    ).toEqual({ kind: 'in_sync' });
  });
});

describe('liveTaggedEvents', () => {
  it('drops cancelled events only', () => {
    const live = event();
    expect(liveTaggedEvents([live, event({ id: 'x', isCancelled: true })])).toEqual([live]);
  });
});

describe('readCalendarDrift', () => {
  beforeEach(() => vi.clearAllMocks());

  const fullRow = {
    vendorEventId: 'evt-1',
    calendarId: 'cal-1',
    baloBookingId: 'meeting-1',
    projectedStart: START,
    projectedEnd: END,
  } as never;

  it('queries the STORED calendar by tag and classifies the result', async () => {
    mockReconcileByTag.mockResolvedValue([event()]);

    await expect(readCalendarDrift({ endUserAccountId: 'eua-1', row: fullRow })).resolves.toEqual({
      kind: 'in_sync',
    });
    expect(mockReconcileByTag).toHaveBeenCalledWith({
      endUserAccountId: 'eua-1',
      calendarId: 'cal-1',
      baloBookingId: 'meeting-1',
    });
  });

  it('a row with no projected window is unreadable and reads nothing', async () => {
    const row = { ...(fullRow as object), projectedStart: null, projectedEnd: null } as never;

    await expect(readCalendarDrift({ endUserAccountId: 'eua-1', row })).resolves.toEqual({
      kind: 'ambiguous',
      reason: 'unreadable',
    });
    expect(mockReconcileByTag).not.toHaveBeenCalled();
  });

  it('propagates a vendor failure', async () => {
    mockReconcileByTag.mockRejectedValue(new Error('boom'));

    await expect(readCalendarDrift({ endUserAccountId: 'eua-1', row: fullRow })).rejects.toThrow(
      'boom'
    );
  });
});
