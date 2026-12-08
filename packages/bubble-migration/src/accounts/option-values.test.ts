import { describe, expect, it } from 'vitest';
import { ExtractError } from '../contract';
import { readSnapshot } from '../meta';
import { OPTION_VALUES, mapOption } from './option-values';

describe('OPTION_VALUES', () => {
  it.each([
    ['Status', 'option.___user_status'],
    ['Role: Active', 'option.___user_role'],
    ['💱 Currency', 'option.___currency'],
  ])('%s is the %s option set in the snapshot', async (display, type) => {
    const snapshot = await readSnapshot();
    const field = snapshot.types.user?.fields.find((f) => f.display === display);
    expect(field?.type).toBe(type);
  });

  it('covers exactly the three sets the loader maps', () => {
    expect(Object.keys(OPTION_VALUES).sort()).toEqual([
      '___currency',
      '___user_role',
      '___user_status',
    ]);
  });
});

describe('mapOption', () => {
  it.each([
    ['___user_status', 'active', 'active'],
    ['___user_status', 'invited', 'active'],
    ['___user_role', 'freelance-expert', 'expert'],
    ['___user_role', 'agency-expert', 'expert'],
    ['___user_role', 'agency-admin', 'expert'],
    ['___user_role', 'client-admin', 'client'],
    ['___user_role', 'client-staff', 'client'],
    ['___user_role', 'admin', 'client'],
    ['___currency', 'AUD', 'AUD'],
    ['___currency', 'GBP', 'GBP'],
    ['___currency', 'USD', 'USD'],
    ['___currency', 'EUR', 'EUR'],
  ] as const)('%s %s → %s', (set, value, expected) => {
    expect(mapOption(set, value)).toBe(expected);
  });

  it.each([undefined, null, ''])('returns undefined for an absent value (%j)', (value) => {
    expect(mapOption('___user_status', value)).toBeUndefined();
  });

  it.each(['pending', 'ACTIVE', 'constructor', 5])('throws on the unmapped value %j', (value) => {
    expect(() => mapOption('___user_status', value)).toThrow(ExtractError);
  });

  it('names the set and the value, and nothing else', () => {
    expect(() => mapOption('___currency', 'JPY')).toThrow(
      'Unmapped value for option set ___currency: "JPY"'
    );
  });
});
