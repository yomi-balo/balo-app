import {
  FEATURED_EXPERT_LIMIT,
  FEATURED_EXPERT_POOL_MAX,
  HOME_COUNTRY_BUCKETS,
  homeBucketForCountry,
} from '@balo/shared/marketing';
import type { FeaturedExpertDto } from './featured-experts-types';

export interface FeaturedSummary {
  /** Every flagged expert, public or not: the number the pool cap counts. */
  total: number;
  /** Flagged experts the home page can actually show. */
  liveCount: number;
  full: boolean;
  /** Public featured experts per home country bucket, in `HOME_COUNTRY_BUCKETS` order. */
  buckets: ReadonlyArray<{ code: string; count: number }>;
  /** Public featured experts with no country on file. */
  noCountry: number;
}

/**
 * The counts the featured card shows. `total` and `full` follow the pool cap (every flagged
 * expert); coverage and `liveCount` count only public experts, because only they reach the home
 * page. A country outside the buckets appears in no chip and is not "no country".
 */
export function summarizeFeatured(featured: readonly FeaturedExpertDto[]): FeaturedSummary {
  const live = featured.filter((expert) => expert.isPublic);
  const buckets = HOME_COUNTRY_BUCKETS.map((bucket) => ({
    code: bucket.toUpperCase(),
    count: live.filter((expert) => homeBucketForCountry(expert.countryCode) === bucket).length,
  }));
  const noCountry = live.filter(
    (expert) => expert.countryCode === null || expert.countryCode.trim() === ''
  ).length;

  return {
    total: featured.length,
    liveCount: live.length,
    full: featured.length >= FEATURED_EXPERT_POOL_MAX,
    buckets,
    noCountry,
  };
}

/** The warning shown when fewer experts are public than the home row has room for. */
export function fewerThanLimitCopy(liveCount: number): string {
  const lead = `The home page has room for ${FEATURED_EXPERT_LIMIT}.`;
  if (liveCount === 1) {
    return `${lead} With 1 featured expert on show, it shows one card.`;
  }
  return `${lead} With ${liveCount} featured experts on show, it shows ${liveCount} cards.`;
}
