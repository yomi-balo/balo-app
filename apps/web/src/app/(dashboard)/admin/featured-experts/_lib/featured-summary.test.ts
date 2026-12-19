import { describe, it, expect } from 'vitest';
import { fewerThanLimitCopy, summarizeFeatured } from './featured-summary';
import type { FeaturedExpertDto } from './featured-experts-types';

function expert(id: string, overrides: Partial<FeaturedExpertDto> = {}): FeaturedExpertDto {
  return {
    expertProfileId: id,
    username: `user-${id}`,
    name: `Expert ${id}`,
    headline: null,
    countryCode: null,
    avatarUrl: null,
    isPublic: true,
    ...overrides,
  };
}

function count(summary: ReturnType<typeof summarizeFeatured>, code: string): number | undefined {
  return summary.buckets.find((bucket) => bucket.code === code)?.count;
}

describe('summarizeFeatured', () => {
  it('returns a zeroed chip for every home bucket when nothing is featured', () => {
    const summary = summarizeFeatured([]);

    expect(summary).toMatchObject({ total: 0, liveCount: 0, full: false, noCountry: 0 });
    expect(summary.buckets.map((bucket) => bucket.code)).toEqual([
      'AU',
      'NZ',
      'US',
      'GB',
      'CA',
      'IN',
      'SG',
    ]);
    expect(summary.buckets.every((bucket) => bucket.count === 0)).toBe(true);
  });

  it('buckets lower- and upper-case country codes the same way', () => {
    const summary = summarizeFeatured([
      expert('a', { countryCode: 'AU' }),
      expert('b', { countryCode: 'au' }),
      expert('c', { countryCode: 'GB' }),
    ]);

    expect(count(summary, 'AU')).toBe(2);
    expect(count(summary, 'GB')).toBe(1);
  });

  it('counts a country outside the buckets nowhere, and not as "no country"', () => {
    const summary = summarizeFeatured([expert('a', { countryCode: 'FR' })]);

    expect(summary.liveCount).toBe(1);
    expect(summary.noCountry).toBe(0);
    expect(summary.buckets.every((bucket) => bucket.count === 0)).toBe(true);
  });

  it('counts a missing country as "no country"', () => {
    const summary = summarizeFeatured([expert('a'), expert('b', { countryCode: 'US' })]);

    expect(summary.noCountry).toBe(1);
    expect(count(summary, 'US')).toBe(1);
  });

  it('counts a not-public expert toward the total but not coverage or the live count', () => {
    const summary = summarizeFeatured([
      expert('a', { countryCode: 'AU' }),
      expert('b', { countryCode: 'AU', isPublic: false }),
      expert('c', { isPublic: false }),
    ]);

    expect(summary.total).toBe(3);
    expect(summary.liveCount).toBe(1);
    expect(count(summary, 'AU')).toBe(1);
    expect(summary.noCountry).toBe(0);
  });

  it('is full at the pool cap, counting every flagged expert', () => {
    const twelve = Array.from({ length: 12 }, (_, index) =>
      expert(`e${index}`, { isPublic: index % 2 === 0 })
    );

    expect(summarizeFeatured(twelve).full).toBe(true);
    expect(summarizeFeatured(twelve.slice(0, 11)).full).toBe(false);
  });
});

describe('fewerThanLimitCopy', () => {
  it('uses the singular for one expert', () => {
    expect(fewerThanLimitCopy(1)).toBe(
      'The home page has room for 3. With 1 featured expert on show, it shows one card.'
    );
  });

  it('uses the plural otherwise', () => {
    expect(fewerThanLimitCopy(2)).toBe(
      'The home page has room for 3. With 2 featured experts on show, it shows 2 cards.'
    );
    expect(fewerThanLimitCopy(0)).toBe(
      'The home page has room for 3. With 0 featured experts on show, it shows 0 cards.'
    );
  });
});
