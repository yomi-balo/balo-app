import 'server-only';
import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import { homeFeaturedExpertsRepository } from '@balo/db';
import {
  FEATURED_EXPERT_LIMIT,
  FEATURED_EXPERT_POOL_MAX,
  HOME_DEFAULT_BUCKET,
  homeBucketCountry,
  pickFeaturedForCountry,
  type HomeBucket,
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
export interface FeaturedPoolEntry {
  card: ExpertCardData;
  /** Upper-case ISO alpha-2 from the expert's account, or `null` when they set none. */
  countryCode: string | null;
}

export interface FeaturedPool {
  /**
   * The staff-chosen, publicly visible pool, most recently featured first
   * (0..`FEATURED_EXPERT_POOL_MAX`).
   */
  entries: FeaturedPoolEntry[];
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
 * cross-request entry (a rejection can't be stored there). Carries the degraded `entries` so
 * `loadFeaturedPool()` can serve them without re-running the failing lookups.
 */
export class DegradedFeaturedPoolError extends Error {
  readonly entries: FeaturedPoolEntry[];

  constructor(entries: FeaturedPoolEntry[]) {
    super('Featured expert pool degraded');
    this.name = 'DegradedFeaturedPoolError';
    this.entries = entries;
  }
}

/**
 * The pool: the experts staff have featured (and who are still public), as cards. A rejected pool
 * read degrades to an empty pool, like a failed card lookup, so the section shows its invitation
 * instead of the page erroring.
 */
async function loadPool(): Promise<FeaturedPool> {
  let pool;
  try {
    pool = await homeFeaturedExpertsRepository.listPool(FEATURED_EXPERT_POOL_MAX);
  } catch (error) {
    log.error('Featured expert pool read failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { entries: [], degraded: true };
  }

  const { cards, hadFailure } = await loadSpotlightCards(pool.map((member) => member.username));
  const countryByUsername = new Map(pool.map((member) => [member.username, member.countryCode]));
  const entries: FeaturedPoolEntry[] = cards.map((card) => ({
    card,
    countryCode: (card.username === null ? null : countryByUsername.get(card.username)) ?? null,
  }));
  return { entries, degraded: hadFailure };
}

async function loadStrictPool(): Promise<FeaturedPoolEntry[]> {
  const { entries, degraded } = await loadPool();
  if (degraded) {
    throw new DegradedFeaturedPoolError(entries);
  }
  return entries;
}

/**
 * No arguments and no session read — public data, so one cache entry is right for every visitor
 * and every country. The PICK is deliberately NOT cached: it is made per render from this cached
 * pool, so each request (dynamic route) or ISR regeneration (static `/anon/[bucket]`) draws
 * afresh, with the visitor's country first.
 *
 * ⚠ THE KEY IS `-v2`, NOT `-v1`. The cached value changed shape (cards → entries carrying a
 * country), and a deploy must not read the old shape from a warm cache.
 */
const getCachedFeaturedPool = unstable_cache(loadStrictPool, ['marketing-featured-experts-v2'], {
  revalidate: 300,
  tags: ['marketing-featured-experts'],
});

export async function loadFeaturedPool(): Promise<FeaturedPool> {
  try {
    return { entries: await getCachedFeaturedPool(), degraded: false };
  } catch (error) {
    if (error instanceof DegradedFeaturedPoolError) {
      log.warn('Featured expert pool degraded; serving uncached', { error: error.message });
      return { entries: error.entries, degraded: true };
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
      return { entries: [], degraded: true };
    }
  }
}

/**
 * The ONE source for both consumers of a request — the experts section and the final-CTA faces
 * row. React's per-request `cache()` memoises it per `bucket`, so the two never disagree and the
 * pool is read once.
 *
 * `bucket` is the visitor's country bucket (`homeBucketForCountry`): experts from that country
 * are put first, then the rest are drawn at random. The default bucket has no country, so it is a
 * plain random pick.
 */
export const getFeaturedPicks = cache(
  async (bucket: HomeBucket = HOME_DEFAULT_BUCKET): Promise<FeaturedPicks> => {
    const { entries, degraded } = await loadFeaturedPool();
    const picked = pickFeaturedForCountry(
      entries,
      FEATURED_EXPERT_LIMIT,
      homeBucketCountry(bucket)
    );
    return { experts: picked.map((entry) => entry.card), degraded };
  }
);
