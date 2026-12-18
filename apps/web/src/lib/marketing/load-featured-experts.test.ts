import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockLoadSpotlightCards, mockListPool, mockUnstableCache, mockLogWarn, mockLogError } =
  vi.hoisted(() => ({
    mockLoadSpotlightCards: vi.fn(),
    mockListPool: vi.fn(),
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
vi.mock('@balo/db', () => ({
  homeFeaturedExpertsRepository: { listPool: mockListPool },
}));
// The real country logic runs (it is pure); only the sizes are shrunk so four members are a "full" pool.
vi.mock('@balo/shared/marketing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@balo/shared/marketing')>()),
  FEATURED_EXPERT_LIMIT: 3,
  FEATURED_EXPERT_POOL_MAX: 4,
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
  type FeaturedPoolEntry,
} from './load-featured-experts';

const [firstCacheCall] = mockUnstableCache.mock.calls;
if (!firstCacheCall) throw new Error('unstable_cache was not called during module load');
const strictLoader = firstCacheCall[0] as () => Promise<FeaturedPoolEntry[]>;
const cacheOptions = firstCacheCall[2] as { revalidate: number; tags: string[] };

const card = (username: string): ExpertCardData => ({ id: username, username }) as ExpertCardData;
const cards = (...usernames: string[]): ExpertCardData[] => usernames.map(card);
const entry = (username: string, countryCode: string | null): FeaturedPoolEntry => ({
  card: card(username),
  countryCode,
});
const member = (
  username: string,
  countryCode: string | null
): { username: string; countryCode: string | null } => ({
  username,
  countryCode,
});

beforeEach(() => {
  vi.clearAllMocks();
  // rng() === 0 makes every random pick take the first items in order, so picks are deterministic.
  vi.spyOn(Math, 'random').mockReturnValue(0);
  mockListPool.mockResolvedValue([
    member('a', 'AU'),
    member('b', 'US'),
    member('c', 'AU'),
    member('d', null),
  ]);
  mockLoadSpotlightCards.mockResolvedValue({ cards: cards('a', 'b', 'c', 'd'), hadFailure: false });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('featured pool cache entry', () => {
  it('is cached for 300s under its own key and tag', () => {
    expect(firstCacheCall[1]).toEqual(['marketing-featured-experts-v2']);
    expect(cacheOptions.revalidate).toBe(300);
    expect(cacheOptions.tags).toEqual(['marketing-featured-experts']);
  });

  it('reads the staff-chosen pool, bounded by FEATURED_EXPERT_POOL_MAX, and loads those usernames', async () => {
    await strictLoader();
    expect(mockListPool).toHaveBeenCalledWith(4);
    expect(mockLoadSpotlightCards).toHaveBeenCalledWith(['a', 'b', 'c', 'd']);
  });

  it("pairs each card with its expert's country", async () => {
    await expect(strictLoader()).resolves.toEqual([
      entry('a', 'AU'),
      entry('b', 'US'),
      entry('c', 'AU'),
      entry('d', null),
    ]);
  });

  it('leaves out an expert whose card was dropped by the visibility re-check', async () => {
    mockLoadSpotlightCards.mockResolvedValue({ cards: cards('a', 'c'), hadFailure: false });
    await expect(strictLoader()).resolves.toEqual([entry('a', 'AU'), entry('c', 'AU')]);
  });

  it('gives a card with no username no country rather than throwing', async () => {
    mockLoadSpotlightCards.mockResolvedValue({
      cards: [{ id: 'x', username: null } as ExpertCardData],
      hadFailure: false,
    });
    await expect(strictLoader()).resolves.toEqual([
      { card: { id: 'x', username: null }, countryCode: null },
    ]);
  });

  it('resolves a healthy pool and rejects (so it is never cached) when degraded', async () => {
    await expect(strictLoader()).resolves.toHaveLength(4);

    mockLoadSpotlightCards.mockResolvedValue({ cards: cards('a'), hadFailure: true });
    const error = await strictLoader().catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(DegradedFeaturedPoolError);
    expect((error as DegradedFeaturedPoolError).entries).toEqual([entry('a', 'AU')]);
  });

  it('rejects, degraded and empty, when the pool read itself fails, and logs it', async () => {
    mockListPool.mockRejectedValue(new Error('db down'));

    const error = await strictLoader().catch((error_: unknown) => error_);

    expect(error).toBeInstanceOf(DegradedFeaturedPoolError);
    expect((error as DegradedFeaturedPoolError).entries).toEqual([]);
    expect(mockLogError).toHaveBeenCalledWith(
      'Featured expert pool read failed',
      expect.objectContaining({ error: 'db down' })
    );
    expect(mockLoadSpotlightCards).not.toHaveBeenCalled();
  });
});

describe('loadFeaturedPool', () => {
  it('returns the pool undegraded on a healthy read', async () => {
    const pool = await loadFeaturedPool();
    expect(pool.degraded).toBe(false);
    expect(pool.entries.map((e) => e.card.username)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('serves a degraded pool uncached, flagged degraded, without a second lookup', async () => {
    mockLoadSpotlightCards.mockResolvedValue({ cards: cards('a', 'b'), hadFailure: true });

    const pool = await loadFeaturedPool();

    expect(pool.degraded).toBe(true);
    expect(pool.entries.map((e) => e.card.username)).toEqual(['a', 'b']);
    expect(mockLoadSpotlightCards).toHaveBeenCalledTimes(1);
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Featured expert pool degraded; serving uncached',
      expect.any(Object)
    );
  });

  it('treats an empty pool with no failure as healthy (nobody featured is not an outage)', async () => {
    mockListPool.mockResolvedValue([]);
    mockLoadSpotlightCards.mockResolvedValue({ cards: [], hadFailure: false });
    await expect(loadFeaturedPool()).resolves.toEqual({ entries: [], degraded: false });
  });

  it('never throws: an unexpected lookup rejection degrades to an empty pool and logs', async () => {
    mockLoadSpotlightCards.mockRejectedValue(new Error('db down'));

    await expect(loadFeaturedPool()).resolves.toEqual({ entries: [], degraded: true });
    expect(mockLogError).toHaveBeenCalledWith(
      'Featured expert load threw unexpectedly',
      expect.objectContaining({ error: 'db down' })
    );
  });
});

describe('getFeaturedPicks', () => {
  it('draws at most FEATURED_EXPERT_LIMIT cards from the pool', async () => {
    const picks = await getFeaturedPicks();
    expect(picks.experts).toHaveLength(3);
    expect(picks.degraded).toBe(false);
  });

  it('puts experts from the visitor country first', async () => {
    const picks = await getFeaturedPicks('au');
    expect(picks.experts.map((expert) => expert.username)).toEqual(['a', 'c', 'b']);
  });

  it('fills up from other countries when the visitor country has too few experts', async () => {
    const picks = await getFeaturedPicks('us');
    expect(picks.experts.map((expert) => expert.username)).toEqual(['b', 'a', 'c']);
  });

  it('is a plain random pick for a country with no experts and for the default bucket', async () => {
    const none = await getFeaturedPicks('gb');
    const fallback = await getFeaturedPicks('xx');
    expect(none.experts.map((expert) => expert.username)).toEqual(['a', 'b', 'c']);
    expect(fallback.experts.map((expert) => expert.username)).toEqual(['a', 'b', 'c']);
  });

  it('returns every card when the pool is smaller than the limit', async () => {
    mockListPool.mockResolvedValue([member('a', 'AU')]);
    mockLoadSpotlightCards.mockResolvedValue({ cards: cards('a'), hadFailure: false });
    expect((await getFeaturedPicks('au')).experts).toEqual(cards('a'));
  });

  it('returns no experts for an empty pool and carries the degraded flag', async () => {
    mockListPool.mockResolvedValue([]);
    mockLoadSpotlightCards.mockResolvedValue({ cards: [], hadFailure: true });
    await expect(getFeaturedPicks()).resolves.toEqual({ experts: [], degraded: true });
  });
});
