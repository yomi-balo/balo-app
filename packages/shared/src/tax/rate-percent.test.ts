import { describe, expect, it } from 'vitest';

import { bpsToPercentInput, formatRatePercent, parseRatePercent } from './rate-percent';

describe('parseRatePercent', () => {
  it.each([
    ['0', 0],
    ['2.3', 230],
    ['10', 1000],
    ['13.5', 1350],
    ['0.05', 5],
    ['100', 10000],
    ['100.00', 10000],
    [' 10 ', 1000],
  ])('parses %j to %d bps', (input, bps) => {
    expect(parseRatePercent(input)).toBe(bps);
  });

  it.each(['10.005', '101', '100.01', '', 'abc', '-1', '1e2', '10.', '.5', '1,5'])(
    'rejects %j',
    (input) => {
      expect(parseRatePercent(input)).toBeNull();
    }
  );
});

describe('bpsToPercentInput', () => {
  it.each([
    [1000, '10'],
    [1350, '13.5'],
    [0, '0'],
    [5, '0.05'],
    [1234, '12.34'],
    [10000, '100'],
  ])('renders %d as %j', (bps, text) => {
    expect(bpsToPercentInput(bps)).toBe(text);
  });

  it('round-trips through parseRatePercent', () => {
    for (const bps of [0, 5, 230, 1000, 1350, 1999, 10000]) {
      expect(parseRatePercent(bpsToPercentInput(bps))).toBe(bps);
    }
  });
});

describe('formatRatePercent', () => {
  it('appends a percent sign', () => {
    expect(formatRatePercent(1000)).toBe('10%');
    expect(formatRatePercent(1350)).toBe('13.5%');
  });
});
