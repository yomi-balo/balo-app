import { describe, expect, it } from 'vitest';
import { expertHasSignedInToNewBalo } from './signed-in-to-new-balo';

const SIGNED_IN_AT = new Date('2026-12-01T11:00:00.000Z');

describe('expertHasSignedInToNewBalo', () => {
  it('is true for an expert who never came from the old platform, whatever lastActiveAt says', () => {
    expect(expertHasSignedInToNewBalo({ legacyBubbleId: null, lastActiveAt: null })).toBe(true);
    expect(expertHasSignedInToNewBalo({ legacyBubbleId: null, lastActiveAt: SIGNED_IN_AT })).toBe(
      true
    );
  });

  it('is false for a migrated expert with no recorded sign-in', () => {
    expect(expertHasSignedInToNewBalo({ legacyBubbleId: 'b1', lastActiveAt: null })).toBe(false);
  });

  it('is true for a migrated expert with a recorded sign-in', () => {
    expect(expertHasSignedInToNewBalo({ legacyBubbleId: 'b1', lastActiveAt: SIGNED_IN_AT })).toBe(
      true
    );
  });
});
