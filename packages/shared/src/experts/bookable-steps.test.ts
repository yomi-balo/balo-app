import { describe, it, expect } from 'vitest';
import {
  BOOKABLE_STEP_KEYS,
  BOOKABLE_STEPS_SURFACES,
  deriveBookableCalendarState,
  deriveBookableSteps,
} from './bookable-steps';
import { deriveBookableSteps as deriveFromBarrel } from './index';
import type { ExpertChecklistItems } from './checklist';

const ALL_PASS: ExpertChecklistItems = {
  profile: true,
  phone: true,
  rate: true,
  calendar: true,
  availability: true,
  payouts: true,
};

function derive(
  items: Partial<ExpertChecklistItems>,
  flags: { searchable?: boolean; bookable?: boolean } = {}
): ReturnType<typeof deriveBookableSteps> {
  return deriveBookableSteps({
    items: { ...ALL_PASS, ...items },
    searchable: flags.searchable ?? true,
    bookable: flags.bookable ?? false,
  });
}

describe('bookable step vocabulary', () => {
  it('lists the steps in the order the block renders them', () => {
    expect([...BOOKABLE_STEP_KEYS]).toEqual(['phone', 'calendar', 'availability']);
  });

  it('names the three mounting surfaces', () => {
    expect([...BOOKABLE_STEPS_SURFACES]).toEqual(['eoi', 'case', 'dashboard']);
  });

  it('is re-exported from the experts barrel', () => {
    expect(deriveFromBarrel).toBe(deriveBookableSteps);
  });
});

describe('deriveBookableSteps', () => {
  it('reports nothing missing and no block when the expert is bookable', () => {
    expect(derive({}, { bookable: true })).toEqual({
      bookable: true,
      missing: [],
      blockedBeyondSteps: null,
    });
  });

  it('lists every failing step in canonical order regardless of item order', () => {
    const result = derive({ availability: false, phone: false, calendar: false });
    expect(result.missing).toEqual(['phone', 'calendar', 'availability']);
  });

  it('lists only the failing steps', () => {
    expect(derive({ calendar: false }).missing).toEqual(['calendar']);
  });

  it('never lists profile, rate or payouts as steps', () => {
    const result = derive({ profile: false, rate: false, payouts: false });
    expect(result.missing).toEqual([]);
  });

  it.each([
    ['profile', { profile: false }],
    ['rate', { rate: false }],
  ] as const)('blocks beyond the steps with "profile" when %s fails', (_label, items) => {
    expect(derive(items).blockedBeyondSteps).toBe('profile');
  });

  it('blocks with "held" when the expert is not searchable but profile and rate pass', () => {
    expect(derive({}, { searchable: false }).blockedBeyondSteps).toBe('held');
  });

  it('prefers "profile" over "held" when both apply', () => {
    expect(derive({ profile: false }, { searchable: false }).blockedBeyondSteps).toBe('profile');
  });

  it('passes the supplied bookable flag through untouched', () => {
    expect(derive({ phone: false }, { bookable: false }).bookable).toBe(false);
    expect(derive({}, { bookable: true }).bookable).toBe(true);
  });
});

describe('deriveBookableCalendarState', () => {
  const conn = (credentialStatus: string, id = credentialStatus) => ({ id, credentialStatus });

  it('is not_connected with no connections', () => {
    expect(deriveBookableCalendarState([])).toBe('not_connected');
  });

  it('is pending while the only connection is still being set up', () => {
    expect(deriveBookableCalendarState([conn('SYNC_PENDING')])).toBe('pending');
  });

  it.each(['EXPIRED', 'REVOKED'])('needs a reconnect when the only connection is %s', (status) => {
    expect(deriveBookableCalendarState([conn(status)])).toBe('needs_reconnect');
  });

  it('prefers pending over a broken connection, as the newer attempt', () => {
    expect(deriveBookableCalendarState([conn('EXPIRED'), conn('SYNC_PENDING')])).toBe('pending');
  });

  it('is not_connected once any connection is ACTIVE (the step is done)', () => {
    expect(deriveBookableCalendarState([conn('REVOKED'), conn('ACTIVE')])).toBe('not_connected');
  });
});
