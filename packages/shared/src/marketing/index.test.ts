import { describe, it, expect, vi } from 'vitest';
import {
  FEATURED_EXPERT_USERNAMES,
  FEATURED_EXPERT_LIMIT,
  FEATURED_EXPERT_POOL_MAX,
  pickFeatured,
} from './index';

/**
 * ⚠ There used to be a `toEqual([])` assertion here ("ships empty per D2"). The list is now
 * seeded with DEV-FIXTURE usernames so the spotlight renders in development, so that assertion
 * was removed rather than weakened — a replacement like `expect(Array.isArray(...))` would have
 * been a tautology, which is worse than no test.
 *
 * What D2 actually protects is not emptiness: it is that entries only ever reach this file by a
 * HUMAN editing it — never generated, derived, or backfilled. That property is unchanged, and
 * the absence of a deterministic fallback is pinned separately by the source scan in
 * `apps/web/src/lib/marketing/load-home-data.test.ts`. The remaining assertions below pin the
 * SHAPE (bounded, unique, slug-formed), which is what this module can meaningfully guarantee.
 *
 * ⚠ Note the per-entry loops are vacuous when the array is empty — that is acceptable here
 * precisely because empty is a legitimate state (it renders the designed 0-card invitation).
 */
describe('FEATURED_EXPERT_USERNAMES', () => {
  it('never exceeds FEATURED_EXPERT_POOL_MAX', () => {
    expect(FEATURED_EXPERT_USERNAMES.length).toBeLessThanOrEqual(FEATURED_EXPERT_POOL_MAX);
  });

  it('has no duplicate entries', () => {
    const unique = new Set(FEATURED_EXPERT_USERNAMES);
    expect(unique.size).toBe(FEATURED_EXPERT_USERNAMES.length);
  });

  it('every entry is a non-empty, lowercase, whitespace-free slug', () => {
    for (const username of FEATURED_EXPERT_USERNAMES) {
      expect(username.length).toBeGreaterThan(0);
      expect(username).toBe(username.toLowerCase());
      expect(username).toBe(username.trim());
    }
  });
});

describe('FEATURED_EXPERT_LIMIT', () => {
  it('is 3', () => {
    expect(FEATURED_EXPERT_LIMIT).toBe(3);
  });
});

describe('FEATURED_EXPERT_POOL_MAX', () => {
  it('is 12 and never smaller than the display count', () => {
    expect(FEATURED_EXPERT_POOL_MAX).toBe(12);
    expect(FEATURED_EXPERT_POOL_MAX).toBeGreaterThanOrEqual(FEATURED_EXPERT_LIMIT);
  });
});

describe('pickFeatured', () => {
  const items = ['a', 'b', 'c', 'd', 'e'] as const;

  it('returns an empty list for an empty pool or a non-positive count', () => {
    expect(pickFeatured([], 3)).toEqual([]);
    expect(pickFeatured(items, 0)).toEqual([]);
    expect(pickFeatured(items, -2)).toEqual([]);
  });

  it('returns every item, shuffled, when count exceeds the pool', () => {
    const picked = pickFeatured(items, 10, () => 0);
    expect([...picked].sort()).toEqual([...items]);
  });

  it('takes the first items when the rng always returns 0 (each swap is a no-op)', () => {
    expect(pickFeatured(items, 3, () => 0)).toEqual(['a', 'b', 'c']);
  });

  it('draws from the far end of the remaining pool when the rng returns just under 1', () => {
    expect(pickFeatured(items, 3, () => 0.999)).toEqual(['e', 'a', 'b']);
  });

  it('follows the injected rng step by step (Fisher–Yates)', () => {
    const draws = [0.5, 0, 0.5];
    let step = 0;
    const rng = (): number => draws[step++] ?? 0;
    // i=0: j=0+floor(.5*5)=2 → swap a/c → [c,b,a,d,e]; i=1: j=1 → no-op; i=2: j=2+floor(.5*3)=3 → swap a/d
    expect(pickFeatured(items, 3, rng)).toEqual(['c', 'b', 'd']);
  });

  it('never mutates the input and never repeats an item', () => {
    const input = [...items];
    const picked = pickFeatured(input, 4);
    expect(input).toEqual([...items]);
    expect(new Set(picked).size).toBe(picked.length);
    expect(picked).toHaveLength(4);
  });

  it('uses Math.random by default', () => {
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      expect(pickFeatured(items, 2)).toEqual(['a', 'b']);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
