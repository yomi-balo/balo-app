import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  listForCompany: vi.fn(),
  findMeetingBookerUserIds: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@balo/db', () => ({
  MAX_UPCOMING_RANGE_DAYS: 15,
  upcomingMeetingsRepository: { listForCompany: mocks.listForCompany },
  clientPartyRecipientsRepository: { findMeetingBookerUserIds: mocks.findMeetingBookerUserIds },
}));
vi.mock('@/lib/logging', () => ({ log: { warn: mocks.logWarn } }));

import { countUpcomingBookingsByBooker, loadUpcomingBookingCounts } from './upcoming-bookings';

const COMPANY_ID = 'company-1';
const NOW = new Date('2026-12-12T00:00:00.000Z');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('countUpcomingBookingsByBooker', () => {
  it('counts meetings per booker over a 15-day window starting now', async () => {
    mocks.listForCompany.mockResolvedValue([
      { meetingId: 'm1' },
      { meetingId: 'm2' },
      { meetingId: 'm3' },
    ]);
    mocks.findMeetingBookerUserIds.mockResolvedValue(
      new Map([
        ['m1', 'user-a'],
        ['m2', 'user-a'],
        ['m3', 'user-b'],
      ])
    );

    const counts = await countUpcomingBookingsByBooker(COMPANY_ID, NOW);

    expect(counts.get('user-a')).toBe(2);
    expect(counts.get('user-b')).toBe(1);
    expect(mocks.listForCompany).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      rangeStart: NOW,
      rangeEnd: new Date('2026-12-27T00:00:00.000Z'),
    });
    expect(mocks.findMeetingBookerUserIds).toHaveBeenCalledWith(['m1', 'm2', 'm3']);
  });

  it('omits a meeting with no recorded booker', async () => {
    mocks.listForCompany.mockResolvedValue([{ meetingId: 'm1' }, { meetingId: 'm2' }]);
    mocks.findMeetingBookerUserIds.mockResolvedValue(new Map([['m1', 'user-a']]));

    const counts = await countUpcomingBookingsByBooker(COMPANY_ID, NOW);

    expect([...counts.entries()]).toEqual([['user-a', 1]]);
  });

  it('skips the booker read when there are no upcoming meetings', async () => {
    mocks.listForCompany.mockResolvedValue([]);

    const counts = await countUpcomingBookingsByBooker(COMPANY_ID, NOW);

    expect(counts.size).toBe(0);
    expect(mocks.findMeetingBookerUserIds).not.toHaveBeenCalled();
  });

  it('propagates a failed read', async () => {
    mocks.listForCompany.mockRejectedValue(new Error('db down'));

    await expect(countUpcomingBookingsByBooker(COMPANY_ID, NOW)).rejects.toThrow('db down');
  });
});

describe('loadUpcomingBookingCounts', () => {
  it('returns the counts as a plain record', async () => {
    mocks.listForCompany.mockResolvedValue([{ meetingId: 'm1' }]);
    mocks.findMeetingBookerUserIds.mockResolvedValue(new Map([['m1', 'user-a']]));

    expect(await loadUpcomingBookingCounts(COMPANY_ID)).toEqual({ 'user-a': 1 });
  });

  it('returns null and warns when the read fails', async () => {
    mocks.listForCompany.mockRejectedValue(new Error('db down'));

    expect(await loadUpcomingBookingCounts(COMPANY_ID)).toBeNull();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Upcoming consultation counts unavailable for the Team page',
      expect.objectContaining({ companyId: COMPANY_ID, error: 'db down' })
    );
  });
});
