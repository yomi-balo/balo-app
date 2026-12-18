import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockLoadSpotlightCards, mockUnstableCache, mockLogWarn, mockLogError } = vi.hoisted(() => ({
  mockLoadSpotlightCards: vi.fn(),
  // Passthrough, as in `load-home-data.test.ts`: `unstable_cache` needs Next's Data Cache
  // runtime. Recording the call lets the suite below invoke the wrapped strict loader directly.
  mockUnstableCache: vi.fn((...args: unknown[]) => args[0]),
  mockLogWarn: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({
  unstable_cache: (...args: unknown[]) => mockUnstableCache(...args),
}));
vi.mock('@balo/shared/marketing', () => ({
  FEATURED_EXPERT_USERNAMES: ['a', 'b', 'c', 'd', 'e'],
  FEATURED_EXPERT_LIMIT: 3,
  FEATURED_EXPERT_POOL_MAX: 4,
  pickFeatured: <T>(items: readonly T[], count: number): T[] => items.slice(0, count),
}));
vi.mock('@/lib/logging', () => ({
  log: { warn: mockLogWarn, error: mockLogError, info: vi.fn() },
}));
vi.mock('./load-featured-experts-spotlight', () => ({
  loadSpotlightCards: mockLoadSpotlightCards,
}));

import type { ExpertCardData } from '@/components/expert/expert-card.types';
import {
  DegradedFeaturedPoolError,
  getFeaturedPicks,
  loadFeaturedPool,
} from './load-featured-experts';

const [firstCacheCall] = mockUnstableCache.mock.calls;
if (!firstCacheCall) throw new Error('unstable_cache was not called during module load');
const strictLoader = firstCacheCall[0] as () => Promise<ExpertCardData[]>;
const cacheOptions = firstCacheCall[2] as { revalidate: number; tags: string[] };

const card = (id: string): ExpertCardData => ({ id }) as ExpertCardData;
const cards = (...ids: string[]): ExpertCardData[] => ids.map(card);

beforeEach(() => {
  vi.clearAllMocks();
  mockLoadSpotlightCards.mockResolvedValue({ cards: cards('a', 'b', 'c', 'd'), hadFailure: false });
});

describe('featured pool cache entry', () => {
  it('is cached for 300s under its own key and tag', () => {
    expect(firstCacheCall[1]).toEqual(['marketing-featured-experts-v1']);
    expect(cacheOptions.revalidate).toBe(300);
    expect(cacheOptions.tags).toEqual(['marketing-featured-experts']);
  });

  it('looks up only the first FEATURED_EXPERT_POOL_MAX curated usernames', async () => {
    await strictLoader();
    expect(mockLoadSpotlightCards).toHaveBeenCalledWith(['a', 'b', 'c', 'd']);
  });

  it('resolves a healthy pool and rejects (so it is never cached) when degraded', async () => {
    await expect(strictLoader()).resolves.toEqual(cards('a', 'b', 'c', 'd'));

    mockLoadSpotlightCards.mockResolvedValue({ cards: cards('a'), hadFailure: true });
    const error = await strictLoader().catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(DegradedFeaturedPoolError);
    expect((error as DegradedFeaturedPoolError).cards).toEqual(cards('a'));
  });
});

describe('loadFeaturedPool', () => {
  it('returns the pool undegraded on a healthy read', async () => {
    await expect(loadFeaturedPool()).resolves.toEqual({
      cards: cards('a', 'b', 'c', 'd'),
      degraded: false,
    });
  });

  it('serves a degraded pool uncached, flagged degraded, without a second lookup', async () => {
    mockLoadSpotlightCards.mockResolvedValue({ cards: cards('a', 'b'), hadFailure: true });

    await expect(loadFeaturedPool()).resolves.toEqual({ cards: cards('a', 'b'), degraded: true });
    expect(mockLoadSpotlightCards).toHaveBeenCalledTimes(1);
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Featured expert pool degraded; serving uncached',
      expect.any(Object)
    );
  });

  it('treats an empty pool with no failure as healthy (nothing curated is not an outage)', async () => {
    mockLoadSpotlightCards.mockResolvedValue({ cards: [], hadFailure: false });
    await expect(loadFeaturedPool()).resolves.toEqual({ cards: [], degraded: false });
  });

  it('never throws: an unexpected lookup rejection degrades to an empty pool and logs', async () => {
    mockLoadSpotlightCards.mockRejectedValue(new Error('db down'));

    await expect(loadFeaturedPool()).resolves.toEqual({ cards: [], degraded: true });
    expect(mockLogError).toHaveBeenCalledWith(
      'Featured expert load threw unexpectedly',
      expect.objectContaining({ error: 'db down' })
    );
  });
});

describe('getFeaturedPicks', () => {
  it('draws at most FEATURED_EXPERT_LIMIT cards from the pool', async () => {
    const picks = await getFeaturedPicks();
    expect(picks.experts).toEqual(cards('a', 'b', 'c'));
    expect(picks.degraded).toBe(false);
  });

  it('returns every card when the pool is smaller than the limit', async () => {
    mockLoadSpotlightCards.mockResolvedValue({ cards: cards('a'), hadFailure: false });
    expect((await getFeaturedPicks()).experts).toEqual(cards('a'));
  });

  it('returns no experts for an empty pool and carries the degraded flag', async () => {
    mockLoadSpotlightCards.mockResolvedValue({ cards: [], hadFailure: true });
    await expect(getFeaturedPicks()).resolves.toEqual({ experts: [], degraded: true });
  });
});
