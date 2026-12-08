import { describe, expect, it } from 'vitest';
import { readSnapshot } from '../meta';
import { COMPANY_CAPTIONS, COMPANY_TYPE_KEY, USER_CAPTIONS, USER_TYPE_KEY } from './captions';

describe('account captions', () => {
  it.each([
    [USER_TYPE_KEY, USER_CAPTIONS],
    [COMPANY_TYPE_KEY, COMPANY_CAPTIONS],
  ] as const)('every %s caption exists in the snapshot', async (typeKey, captions) => {
    const snapshot = await readSnapshot();
    const displays = new Set(snapshot.types[typeKey]?.fields.map((field) => field.display));
    expect(displays.size).toBeGreaterThan(0);
    for (const caption of Object.values(captions)) {
      expect(displays.has(caption), caption).toBe(true);
    }
  });
});
