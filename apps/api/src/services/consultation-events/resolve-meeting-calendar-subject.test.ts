import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockListByMeeting, mockSelectPrimary, mockIsBookable } = vi.hoisted(() => ({
  mockListByMeeting: vi.fn(),
  mockSelectPrimary: vi.fn(),
  mockIsBookable: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  meetingContextsRepository: { listByMeeting: mockListByMeeting },
}));
vi.mock('@balo/shared/meetings', () => ({
  selectPrimaryMeetingContext: mockSelectPrimary,
  isBookableContextType: mockIsBookable,
}));

const { resolveMeetingCalendarSubject } = await import('./resolve-meeting-calendar-subject.js');

describe('resolveMeetingCalendarSubject', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListByMeeting.mockResolvedValue([{ contextType: 'case', contextId: 'c-1' }]);
  });

  it('returns the primary bookable context', async () => {
    mockSelectPrimary.mockReturnValue({
      ok: true,
      context: { contextType: 'case', contextId: 'c-1' },
    });
    mockIsBookable.mockReturnValue(true);

    await expect(resolveMeetingCalendarSubject('m-1')).resolves.toEqual({
      contextType: 'case',
      contextId: 'c-1',
    });
    expect(mockListByMeeting).toHaveBeenCalledWith('m-1');
  });

  it('returns null when no primary context can be selected', async () => {
    mockSelectPrimary.mockReturnValue({ ok: false });

    await expect(resolveMeetingCalendarSubject('m-1')).resolves.toBeNull();
  });

  it('returns null when the primary context is not a bookable type', async () => {
    mockSelectPrimary.mockReturnValue({
      ok: true,
      context: { contextType: 'admin', contextId: 'x' },
    });
    mockIsBookable.mockReturnValue(false);

    await expect(resolveMeetingCalendarSubject('m-1')).resolves.toBeNull();
  });
});
