import { describe, it, expect } from 'vitest';
import { gstSummaryRange, isGstSummaryMonth, recentGstSummaryMonths } from './gst-summary-period';

describe('isGstSummaryMonth', () => {
  it.each(['2026-12', '2026-01'])('accepts %s', (value) => {
    expect(isGstSummaryMonth(value)).toBe(true);
  });

  it.each(['2026-13', '2026-00', '2026-1', '26-12', '2026-12-01', '', 'December'])(
    'rejects %s',
    (value) => {
      expect(isGstSummaryMonth(value)).toBe(false);
    }
  );
});

describe('gstSummaryRange', () => {
  it('cuts December at midnight Sydney time (AEDT, UTC+11), not UTC', () => {
    expect(gstSummaryRange('2026-12', 'Australia/Sydney')).toEqual({
      from: new Date('2026-11-30T13:00:00.000Z'),
      to: new Date('2026-12-31T13:00:00.000Z'),
    });
  });

  it('cuts a winter month at AEST (UTC+10)', () => {
    expect(gstSummaryRange('2026-07', 'Australia/Sydney')).toEqual({
      from: new Date('2026-06-30T14:00:00.000Z'),
      to: new Date('2026-07-31T14:00:00.000Z'),
    });
  });

  it('rolls December over into the next year', () => {
    const range = gstSummaryRange('2026-12', 'UTC');
    expect(range?.to).toEqual(new Date('2027-01-01T00:00:00.000Z'));
  });

  it('returns null for a malformed month', () => {
    expect(gstSummaryRange('2026-13', 'UTC')).toBeNull();
  });
});

describe('recentGstSummaryMonths', () => {
  it('lists the current month first, newest to oldest, across a year boundary', () => {
    expect(recentGstSummaryMonths(new Date('2027-02-10T00:00:00.000Z'), 4)).toEqual([
      '2027-02',
      '2027-01',
      '2026-12',
      '2026-11',
    ]);
  });

  it('returns 24 distinct months for the picker', () => {
    const months = recentGstSummaryMonths(new Date('2026-12-21T00:00:00.000Z'), 24);
    expect(months).toHaveLength(24);
    expect(new Set(months).size).toBe(24);
    expect(months[23]).toBe('2025-01');
  });
});
