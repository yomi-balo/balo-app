import { describe, expect, it } from 'vitest';
import {
  REQUEST_STARTER_AUDIT_ACTIONS,
  REQUEST_STARTER_LABEL_MAX,
  REQUEST_STARTER_SLOTS,
  REQUEST_STARTER_TEXT_MAX,
  SALESFORCE_SEED_REQUEST_STARTERS,
  isPinActive,
  pinZoneDay,
  resolveShownStarters,
  rollUpStarterCounts,
  type RequestStarterPin,
} from './request-starters';

const JAN_PIN: RequestStarterPin = { startDate: '2027-01-05', endDate: '2027-01-31' };

describe('SALESFORCE_SEED_REQUEST_STARTERS', () => {
  it('is four trimmed rows inside the length limits, with unique keys and labels', () => {
    expect(SALESFORCE_SEED_REQUEST_STARTERS).toHaveLength(REQUEST_STARTER_SLOTS);
    for (const row of SALESFORCE_SEED_REQUEST_STARTERS) {
      expect(row.text).toBe(row.text.trim());
      expect(row.label.length).toBeLessThanOrEqual(REQUEST_STARTER_LABEL_MAX);
      expect(row.text.length).toBeLessThanOrEqual(REQUEST_STARTER_TEXT_MAX);
    }
    expect(new Set(SALESFORCE_SEED_REQUEST_STARTERS.map((r) => r.key)).size).toBe(4);
    expect(new Set(SALESFORCE_SEED_REQUEST_STARTERS.map((r) => r.label.toLowerCase())).size).toBe(
      4
    );
  });
});

describe('REQUEST_STARTER_AUDIT_ACTIONS', () => {
  it('prefixes every action with the entity type', () => {
    for (const action of Object.values(REQUEST_STARTER_AUDIT_ACTIONS)) {
      expect(action).toMatch(/^request_starter\.[a-z]+$/);
    }
  });
});

describe('pinZoneDay', () => {
  it('returns the Sydney calendar day, not the UTC one', () => {
    expect(pinZoneDay(new Date('2027-01-04T13:00:00Z'))).toBe('2027-01-05');
    expect(pinZoneDay(new Date('2027-01-04T12:59:59Z'))).toBe('2027-01-04');
  });
});

describe('isPinActive — Sydney boundaries (AC 10)', () => {
  it('a null pin is never active', () => {
    expect(isPinActive(null, '2027-01-10')).toBe(false);
  });

  it('starts at 00:00 Sydney on the start date', () => {
    expect(isPinActive(JAN_PIN, pinZoneDay(new Date('2027-01-04T12:59:59Z')))).toBe(false);
    expect(isPinActive(JAN_PIN, pinZoneDay(new Date('2027-01-04T13:00:00Z')))).toBe(true);
  });

  it('runs through 23:59:59 Sydney on the end date', () => {
    expect(isPinActive(JAN_PIN, pinZoneDay(new Date('2027-01-31T12:59:59Z')))).toBe(true);
    expect(isPinActive(JAN_PIN, pinZoneDay(new Date('2027-01-31T13:00:00Z')))).toBe(false);
  });

  it('a one-day pin is active on that day only', () => {
    const oneDay = { startDate: '2027-03-01', endDate: '2027-03-01' };
    expect(isPinActive(oneDay, '2027-02-28')).toBe(false);
    expect(isPinActive(oneDay, '2027-03-01')).toBe(true);
    expect(isPinActive(oneDay, '2027-03-02')).toBe(false);
  });
});

interface Row {
  id: string;
  sortOrder: number;
  pin: RequestStarterPin | null;
}

const row = (id: string, sortOrder: number, pin: RequestStarterPin | null = null): Row => ({
  id,
  sortOrder,
  pin,
});

describe('resolveShownStarters', () => {
  const DAY = '2027-01-10';

  it('shows live starters in staff order, whatever order they arrive in', () => {
    const shown = resolveShownStarters([row('c', 2), row('a', 0), row('b', 1)], DAY);
    expect(shown.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('puts an active pin first and keeps admin order for the rest', () => {
    const shown = resolveShownStarters(
      [row('a', 0), row('b', 1), row('c', 2), row('d', 3), row('e', 4, JAN_PIN)],
      DAY
    );
    expect(shown.map((r) => r.id)).toEqual(['e', 'a', 'b', 'c']);
  });

  it('ignores a pin that is not active on the day', () => {
    const rows = [row('a', 0), row('b', 1), row('c', 2), row('d', 3), row('e', 4, JAN_PIN)];
    expect(resolveShownStarters(rows, '2027-02-01').map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(resolveShownStarters(rows, '2027-01-04').map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('with more than four active pins, shows the first four in admin order', () => {
    const rows = [0, 1, 2, 3, 4, 5].map((n) => row(`p${n}`, n, JAN_PIN));
    expect(resolveShownStarters(rows, DAY).map((r) => r.id)).toEqual(['p0', 'p1', 'p2', 'p3']);
  });

  it('returns fewer than four when fewer are live, and does not mutate its input', () => {
    const input = [row('b', 1), row('a', 0)];
    expect(resolveShownStarters(input, DAY)).toHaveLength(2);
    expect(input.map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('breaks a sort-order tie by id so the order is stable', () => {
    expect(resolveShownStarters([row('b', 0), row('a', 0)], DAY).map((r) => r.id)).toEqual([
      'a',
      'b',
    ]);
  });
});

describe('rollUpStarterCounts', () => {
  const own = new Map([
    ['target', { allTime: 10, last90Days: 4 }],
    ['child', { allTime: 3, last90Days: 2 }],
    ['grandchild', { allTime: 1, last90Days: 1 }],
  ]);

  it('counts a merged child to its target, transitively (AC 5)', () => {
    const rolled = rollUpStarterCounts(
      [
        { id: 'target', mergedIntoId: null },
        { id: 'child', mergedIntoId: 'target' },
        { id: 'grandchild', mergedIntoId: 'child' },
      ],
      own
    );
    expect(rolled.get('target')).toEqual({ allTime: 14, last90Days: 7 });
    expect(rolled.get('child')).toEqual({ allTime: 4, last90Days: 3 });
    expect(rolled.get('grandchild')).toEqual({ allTime: 1, last90Days: 1 });
  });

  it('splits the counts again once the merge is undone (AC 6)', () => {
    const rolled = rollUpStarterCounts(
      [
        { id: 'target', mergedIntoId: null },
        { id: 'child', mergedIntoId: null },
        { id: 'grandchild', mergedIntoId: 'child' },
      ],
      own
    );
    expect(rolled.get('target')).toEqual({ allTime: 10, last90Days: 4 });
    expect(rolled.get('child')).toEqual({ allTime: 4, last90Days: 3 });
  });

  it('treats a starter with no matches as zero', () => {
    const rolled = rollUpStarterCounts([{ id: 'lonely', mergedIntoId: null }], new Map());
    expect(rolled.get('lonely')).toEqual({ allTime: 0, last90Days: 0 });
  });

  it('does not loop on a cycle', () => {
    const rolled = rollUpStarterCounts(
      [
        { id: 'a', mergedIntoId: 'b' },
        { id: 'b', mergedIntoId: 'a' },
      ],
      new Map([
        ['a', { allTime: 1, last90Days: 1 }],
        ['b', { allTime: 2, last90Days: 0 }],
      ])
    );
    expect(rolled.get('a')).toEqual({ allTime: 3, last90Days: 1 });
    expect(rolled.get('b')).toEqual({ allTime: 3, last90Days: 1 });
  });
});
