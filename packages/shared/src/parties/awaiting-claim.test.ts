import { describe, expect, it } from 'vitest';
import { isCompanyAwaitingClaim } from './awaiting-claim';

describe('isCompanyAwaitingClaim', () => {
  it.each([
    { isPersonal: false, memberCount: 0, expected: true },
    { isPersonal: false, memberCount: 1, expected: false },
    { isPersonal: false, memberCount: 5, expected: false },
    { isPersonal: true, memberCount: 0, expected: false },
    { isPersonal: true, memberCount: 1, expected: false },
  ])(
    'isPersonal=$isPersonal memberCount=$memberCount → $expected',
    ({ isPersonal, memberCount, expected }) => {
      expect(isCompanyAwaitingClaim({ isPersonal, memberCount })).toBe(expected);
    }
  );
});
