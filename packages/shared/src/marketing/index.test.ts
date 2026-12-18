import { describe, it, expect, vi } from 'vitest';
import {
  FEATURED_EXPERT_LIMIT,
  FEATURED_EXPERT_POOL_MAX,
  HOME_BUCKETS,
  HOME_COUNTRY_BUCKETS,
  HOME_DEFAULT_BUCKET,
  homeBucketCountry,
  homeBucketForCountry,
  isHomeBucket,
  pickFeatured,
  pickFeaturedForCountry,
} from './index';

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

describe('home country buckets', () => {
  it('has a unique lower-case two-letter bucket per country, plus the default', () => {
    for (const bucket of HOME_COUNTRY_BUCKETS) {
      expect(bucket).toMatch(/^[a-z]{2}$/);
    }
    expect(new Set(HOME_BUCKETS).size).toBe(HOME_BUCKETS.length);
    expect(HOME_BUCKETS).toEqual([...HOME_COUNTRY_BUCKETS, HOME_DEFAULT_BUCKET]);
    expect(HOME_COUNTRY_BUCKETS).not.toContain(HOME_DEFAULT_BUCKET);
  });

  it.each([
    ['AU', 'au'],
    ['au', 'au'],
    [' Au ', 'au'],
    ['GB', 'gb'],
    ['SG', 'sg'],
  ])('maps %j to the %s bucket', (input, expected) => {
    expect(homeBucketForCountry(input)).toBe(expected);
  });

  it.each([['FR'], ['ZZ'], [''], ['AUS'], ['xx'], ['a'], ['A U']])(
    'maps %j to the default bucket',
    (input) => {
      expect(homeBucketForCountry(input)).toBe(HOME_DEFAULT_BUCKET);
    }
  );

  it('maps a missing country to the default bucket', () => {
    expect(homeBucketForCountry(null)).toBe(HOME_DEFAULT_BUCKET);
    expect(homeBucketForCountry(undefined)).toBe(HOME_DEFAULT_BUCKET);
  });

  it('isHomeBucket accepts exactly the known lower-case buckets', () => {
    for (const bucket of HOME_BUCKETS) {
      expect(isHomeBucket(bucket)).toBe(true);
    }
    for (const value of ['AU', 'fr', '', 'anon', '__proto__', 'au/', ' au']) {
      expect(isHomeBucket(value)).toBe(false);
    }
  });

  it('turns a country bucket back into its upper-case code and the default into null', () => {
    expect(homeBucketCountry('au')).toBe('AU');
    expect(homeBucketCountry('gb')).toBe('GB');
    expect(homeBucketCountry(HOME_DEFAULT_BUCKET)).toBeNull();
  });

  it('round-trips every country bucket', () => {
    for (const bucket of HOME_COUNTRY_BUCKETS) {
      expect(homeBucketForCountry(homeBucketCountry(bucket))).toBe(bucket);
    }
  });
});

describe('pickFeaturedForCountry', () => {
  const expert = (
    name: string,
    countryCode: string | null
  ): { name: string; countryCode: string | null } => ({
    name,
    countryCode,
  });
  const pool = [
    expert('au1', 'AU'),
    expert('us1', 'US'),
    expert('au2', 'AU'),
    expert('none', null),
    expert('au3', 'AU'),
    expert('gb1', 'GB'),
  ];
  const names = (picked: readonly { name: string }[]): string[] => picked.map((item) => item.name);

  it('puts experts from the visitor country first', () => {
    const picked = pickFeaturedForCountry(pool, 3, 'AU', () => 0);
    expect(names(picked).sort()).toEqual(['au1', 'au2', 'au3']);
  });

  it('fills the remaining places from other countries when there are too few local experts', () => {
    const picked = pickFeaturedForCountry(pool, 3, 'GB', () => 0);
    expect(names(picked)[0]).toBe('gb1');
    expect(picked).toHaveLength(3);
    expect(
      names(picked)
        .slice(1)
        .every((name) => name !== 'gb1')
    ).toBe(true);
  });

  it('is a plain random pick when the visitor country is unknown', () => {
    expect(names(pickFeaturedForCountry(pool, 3, null, () => 0))).toEqual(
      names(pickFeatured(pool, 3, () => 0))
    );
  });

  it('is a plain random pick when no expert is local', () => {
    expect(names(pickFeaturedForCountry(pool, 2, 'FR', () => 0))).toEqual(
      names(pickFeatured(pool, 2, () => 0))
    );
  });

  it('never treats an expert with no country as local', () => {
    const picked = pickFeaturedForCountry(
      [expert('none', null), expert('us1', 'US')],
      1,
      'AU',
      () => 0
    );
    expect(names(picked)).toEqual(['none']);
    const withLocal = pickFeaturedForCountry(
      [expert('none', null), expert('au1', 'AU')],
      1,
      'AU',
      () => 0
    );
    expect(names(withLocal)).toEqual(['au1']);
  });

  it('still varies the local picks rather than always choosing the same experts', () => {
    const first = pickFeaturedForCountry(pool, 2, 'AU', () => 0);
    const last = pickFeaturedForCountry(pool, 2, 'AU', () => 0.999);
    expect(names(first)).not.toEqual(names(last));
  });

  it('returns every expert when asked for more than the pool holds, locals first', () => {
    const picked = pickFeaturedForCountry(pool, 10, 'AU', () => 0);
    expect(picked).toHaveLength(pool.length);
    expect(names(picked).slice(0, 3).sort()).toEqual(['au1', 'au2', 'au3']);
  });

  it('returns [] for an empty pool or a non-positive count, and never mutates the input', () => {
    const input = [...pool];
    expect(pickFeaturedForCountry([], 3, 'AU')).toEqual([]);
    expect(pickFeaturedForCountry(input, 0, 'AU')).toEqual([]);
    expect(input).toEqual(pool);
  });
});
