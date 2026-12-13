import { describe, it, expect } from 'vitest';
import { deriveExpertLiveStatus, isExpertLiveStatusVisible } from './live-status';

const base = {
  liveCelebrationSeen: true,
  searchable: true,
  bookable: true,
  availableForWork: true,
  failingItems: [] as const,
  hasUnreadableBusyTarget: false,
};

describe('isExpertLiveStatusVisible', () => {
  it.each([
    [false, false, false],
    [true, false, true],
    [false, true, true],
    [true, true, true],
  ])('bookable=%s seen=%s -> %s', (bookable, liveCelebrationSeen, expected) => {
    expect(isExpertLiveStatusVisible({ bookable, liveCelebrationSeen })).toBe(expected);
  });
});

describe('deriveExpertLiveStatus', () => {
  it('is null before go-live', () => {
    expect(
      deriveExpertLiveStatus({ ...base, bookable: false, liveCelebrationSeen: false })
    ).toBeNull();

    expect(
      deriveExpertLiveStatus({
        ...base,
        liveCelebrationSeen: false,
        searchable: false,
        bookable: false,
      })
    ).toBeNull();
  });

  it('stays visible after a regression (incomplete but seen)', () => {
    expect(
      deriveExpertLiveStatus({
        ...base,
        liveCelebrationSeen: true,
        searchable: false,
        bookable: false,
        failingItems: ['profile'],
      })
    ).toEqual({ state: 'not_listed', fixItem: 'profile' });
  });

  it('returns live when everything is healthy', () => {
    expect(deriveExpertLiveStatus(base)).toEqual({ state: 'live', fixItem: null });
  });

  it('not_listed beats away and paused', () => {
    expect(
      deriveExpertLiveStatus({
        ...base,
        searchable: false,
        bookable: false,
        availableForWork: false,
        hasUnreadableBusyTarget: true,
      })?.state
    ).toBe('not_listed');
  });

  it('away beats paused', () => {
    expect(
      deriveExpertLiveStatus({ ...base, availableForWork: false, hasUnreadableBusyTarget: true })
    ).toEqual({ state: 'away', fixItem: null });
  });

  it('paused when a busy target is unreadable', () => {
    expect(deriveExpertLiveStatus({ ...base, hasUnreadableBusyTarget: true })).toEqual({
      state: 'paused',
      fixItem: null,
    });
  });

  it('not_listed fixItem is the first failing searchable item', () => {
    expect(
      deriveExpertLiveStatus({
        ...base,
        searchable: false,
        bookable: false,
        failingItems: ['rate', 'calendar', 'payouts'],
      })
    ).toEqual({ state: 'not_listed', fixItem: 'rate' });
  });

  it('not_listed ignores failing items that do not gate search', () => {
    expect(
      deriveExpertLiveStatus({
        ...base,
        searchable: false,
        bookable: false,
        failingItems: ['calendar', 'payouts'],
      })
    ).toEqual({ state: 'not_listed', fixItem: null });
  });

  it('not_listed fixItem is null for a failed reconcile with no failing items', () => {
    expect(deriveExpertLiveStatus({ ...base, searchable: false, bookable: false })).toEqual({
      state: 'not_listed',
      fixItem: null,
    });
  });

  it('paused with calendar as the fix when a listed expert is not bookable', () => {
    expect(
      deriveExpertLiveStatus({
        ...base,
        bookable: false,
        failingItems: ['availability', 'calendar', 'phone'],
      })
    ).toEqual({ state: 'paused', fixItem: 'calendar' });
  });

  it('paused with phone as the fix when only the phone is failing', () => {
    expect(
      deriveExpertLiveStatus({ ...base, bookable: false, failingItems: ['phone', 'payouts'] })
    ).toEqual({ state: 'paused', fixItem: 'phone' });
  });

  it('paused with no fix item when not bookable and nothing bookable-gating is failing', () => {
    expect(deriveExpertLiveStatus({ ...base, bookable: false, failingItems: ['payouts'] })).toEqual(
      {
        state: 'paused',
        fixItem: null,
      }
    );
  });

  it('away beats a not-bookable pause', () => {
    expect(
      deriveExpertLiveStatus({
        ...base,
        bookable: false,
        availableForWork: false,
        failingItems: ['phone'],
      })
    ).toEqual({ state: 'away', fixItem: null });
  });
});
