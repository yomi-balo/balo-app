import { describe, it, expect } from 'vitest';
import { addDaysToIsoDay, describePinEffect, formatPinDay, type PinEffectRow } from './pin-effect';

const TODAY = '2026-12-24';

const row = (id: string, sortOrder: number, pin: PinEffectRow['pin'] = null): PinEffectRow => ({
  id,
  label: `Option ${id}`,
  sortOrder,
  pin,
});

const FOUR = [row('a', 1), row('b', 2), row('c', 3), row('d', 4)];

describe('formatPinDay', () => {
  it('formats an ISO day without a time zone', () => {
    expect(formatPinDay('2027-01-05')).toBe('5 Jan');
    expect(formatPinDay('2026-12-31')).toBe('31 Dec');
  });

  it('returns the input when it is not a date', () => {
    expect(formatPinDay('nonsense')).toBe('nonsense');
  });
});

describe('addDaysToIsoDay', () => {
  it('crosses month and year boundaries', () => {
    expect(addDaysToIsoDay('2026-12-24', 30)).toBe('2027-01-23');
  });

  it('returns the input when it is not a date', () => {
    expect(addDaysToIsoDay('x', 3)).toBe('x');
  });
});

describe('describePinEffect', () => {
  it.each([
    ['a blank first day', { startDate: '', endDate: '2027-01-31' }],
    ['a blank last day', { startDate: '2027-01-05', endDate: '' }],
    ['a last day before the first', { startDate: '2027-02-01', endDate: '2027-01-31' }],
  ])('flags %s', (_name, pin) => {
    expect(describePinEffect(FOUR, { id: 'a', label: 'A', pin }, TODAY)).toBe(
      'The last day must be on or after the first day.'
    );
  });

  it('says a pin that has already ended has no effect', () => {
    expect(
      describePinEffect(
        FOUR,
        { id: 'd', label: 'D', pin: { startDate: '2026-11-01', endDate: '2026-12-01' } },
        TODAY
      )
    ).toBe('That last day has already passed, so this pin has no effect.');
  });

  it('names the option a pin on a live fourth-place option replaces', () => {
    expect(
      describePinEffect(
        [...FOUR, row('e', 5)],
        { id: 'e', label: 'Option e', pin: { startDate: '2027-01-05', endDate: '2027-01-31' } },
        TODAY
      )
    ).toBe('Takes the place of “Option d” from 5 Jan to 31 Jan.');
  });

  it('says it moves to the front when nothing is displaced', () => {
    expect(
      describePinEffect(
        FOUR,
        { id: 'd', label: 'Option d', pin: { startDate: '2027-01-05', endDate: '2027-01-31' } },
        TODAY
      )
    ).toBe('Moves to the front from 5 Jan to 31 Jan.');
  });

  it('treats a new option (id null) as joining the end of the order', () => {
    expect(
      describePinEffect(
        FOUR,
        { id: null, label: 'Renewal', pin: { startDate: '2027-01-05', endDate: '2027-02-15' } },
        TODAY
      )
    ).toBe('Takes the place of “Option d” from 5 Jan to 15 Feb.');
  });

  it('uses today when the pin started in the past', () => {
    expect(
      describePinEffect(
        [...FOUR, row('e', 5)],
        { id: 'e', label: 'Option e', pin: { startDate: '2026-12-01', endDate: '2027-01-31' } },
        TODAY
      )
    ).toBe('Takes the place of “Option d” from 1 Dec to 31 Jan.');
  });

  it('warns when four earlier-ordered options are already pinned then', () => {
    const pinned = { startDate: '2027-01-01', endDate: '2027-01-31' };
    const rows = [
      row('a', 1, pinned),
      row('b', 2, pinned),
      row('c', 3, pinned),
      row('d', 4, pinned),
      row('e', 5),
    ];
    expect(describePinEffect(rows, { id: 'e', label: 'Option e', pin: pinned }, TODAY)).toBe(
      "Four options are already pinned then, so clients won't see this one."
    );
  });
});
