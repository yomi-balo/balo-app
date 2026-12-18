import 'server-only';
import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import {
  FEATURED_EXPERT_LIMIT,
  FEATURED_EXPERT_POOL_MAX,
  FEATURED_EXPERT_USERNAMES,
  pickFeatured,
} from '@balo/shared/marketing';
import { log } from '@/lib/logging';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { loadSpotlightCards } from './load-featured-experts-spotlight';

/**
 * BAL-715 — the lean featured-experts read behind the v4 home's "top 1%" section and its final
 * faces row. Unlike `loadHomeData()` it fetches NO search results and NO taxonomy (v4 uses
 * neither), only the curated pool's public profiles.
 *
 * ⚠ NOTHING HERE MAY THROW. A rejection degrades to an empty pool (the section hides) and is
 * logged; only the strict loader rejects, and only so a degraded pool never enters the
 * cross-request `unstable_cache` entry.
 */
export interface FeaturedPool {
  /** The consented, publicly visible pool cards, in declared order (0..`FEATURED_EXPERT_POOL_MAX`). */
  cards: ExpertCardData[];
  /** True when a lookup or the card mapper failed, or the cache layer itself rejected. */
  degraded: boolean;
}

export interface FeaturedPicks {
  /** `FEATURED_EXPERT_LIMIT` random cards from the pool (fewer if the pool is smaller). */
  experts: ExpertCardData[];
  degraded: boolean;
}

/**
 * Thrown by the strict loader so a degraded pool can never be written into `unstable_cache`'s
 * cross-request entry (a rejection can't be stored there). Carries the degraded `cards` so
 * `loadFeaturedPool()` can serve them without re-running the failing lookups.
 */
export class DegradedFeaturedPoolError extends Error {
  readonly cards: ExpertCardData[];

  constructor(cards: ExpertCardData[]) {
    super('Featured expert pool degraded');
    this.name = 'DegradedFeaturedPoolError';
    this.cards = cards;
  }
}

async function loadPool(): Promise<FeaturedPool> {
  const { cards, hadFailure } = await loadSpotlightCards(
    FEATURED_EXPERT_USERNAMES.slice(0, FEATURED_EXPERT_POOL_MAX)
  );
  return { cards, degraded: hadFailure };
}

async function loadStrictPool(): Promise<ExpertCardData[]> {
  const { cards, degraded } = await loadPool();
  if (degraded) {
    throw new DegradedFeaturedPoolError(cards);
  }
  return cards;
}

/**
 * No arguments and no session read — public data, so one cache entry is right for every visitor.
 * The RANDOM pick is deliberately NOT cached: it is made per render from this cached pool, so
 * each request (dynamic route) or ISR regeneration (static `/anon`) draws afresh.
 */
const getCachedFeaturedPool = unstable_cache(loadStrictPool, ['marketing-featured-experts-v1'], {
  revalidate: 300,
  tags: ['marketing-featured-experts'],
});

export async function loadFeaturedPool(): Promise<FeaturedPool> {
  try {
    return { cards: await getCachedFeaturedPool(), degraded: false };
  } catch (error) {
    if (error instanceof DegradedFeaturedPoolError) {
      log.warn('Featured expert pool degraded; serving uncached', { error: error.message });
      return { cards: error.cards, degraded: true };
    }
    log.warn('unstable_cache unavailable for featured experts; reading uncached', {
      error: error instanceof Error ? error.message : String(error),
    });
    try {
      return await loadPool();
    } catch (fallbackError) {
      log.error('Featured expert load threw unexpectedly', {
        error: fallbackError instanceof Error ? fallbackError.message : String(fallbackError),
        stack: fallbackError instanceof Error ? fallbackError.stack : undefined,
      });
      return { cards: [], degraded: true };
    }
  }
}

/**
 * The ONE source for both consumers of a request — the experts section and the final-CTA faces
 * row. React's per-request `cache()` memoises it, so the two never disagree and the pool is read
 * once.
 */
export const getFeaturedPicks = cache(async (): Promise<FeaturedPicks> => {
  const { cards, degraded } = await loadFeaturedPool();
  return { experts: pickFeatured(cards, FEATURED_EXPERT_LIMIT), degraded };
});
