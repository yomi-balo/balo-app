import 'server-only';
import { homeFeaturedExpertsRepository } from '@balo/db';
import { unstable_cache } from 'next/cache';
import { FEATURED_EXPERT_LIMIT } from '@balo/shared/marketing';
import { log } from '@/lib/logging';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { EMPTY_FILTERS } from '@/lib/search/filters';
import { loadSearchTaxonomy } from '@/lib/search/load-taxonomy';
import { searchExperts, type ExpertSearchResponseDTO } from '@/lib/search/search-data';
import { buildProductNameMap, EMPTY_TAXONOMY, type ProductTaxonomy } from '@/lib/search/taxonomy';
import { resolveBenchTiles, type ResolvedBenchTile } from './bench-tiles';
import { resolvePopularChips, type PopularChip } from './popular-chips';
import {
  EMPTY_SPOTLIGHT,
  loadSpotlightCards,
  logLoaderError as logError,
  type SpotlightResult,
} from './load-featured-experts-spotlight';

/**
 * BAL-493 §6 / BAL-504 Phase 1 — the marketing home's ONE server fetch, and what happens when it
 * fails.
 *
 * ⚠ NOTHING IN THIS PAGE MAY THROW. A marketing front door that shows an error boundary is a
 * worse outcome than one missing its counts — every branch below degrades and logs instead.
 * `buildHomeData()` itself can never reject; only the strict loader further down does, and only
 * so a degraded result never enters the cross-request `unstable_cache` entry.
 */
export interface MarketingHomeData {
  taxonomy: ProductTaxonomy;
  productNameMap: Record<string, string>;
  chips: PopularChip[];
  benchTiles: ResolvedBenchTile[];
  /** `null` ⇒ hide the live-count pill (the search fetch failed). */
  expertTotal: number | null;
  /** 0..`FEATURED_EXPERT_LIMIT` — see the 0/1/2-card states (§8.3). */
  spotlight: ExpertCardData[];
}

/**
 * `searchExperts(EMPTY_FILTERS)` (`lib/search/search-data.ts`) throws on a non-OK response —
 * unlike `loadSearchTaxonomy`, which never throws. Caught here so a single failed fetch never
 * takes the whole page down with it: bench counts hide, the live pill hides, everything else
 * on the page renders.
 */
async function loadSearchResult(): Promise<ExpertSearchResponseDTO | null> {
  try {
    return await searchExperts(EMPTY_FILTERS);
  } catch (error) {
    logError('Marketing home search fetch failed', error);
    return null;
  }
}

/**
 * The 18 bench tiles' product-id resolution and the 7 popular chips both need the taxonomy.
 * When it comes back empty (`loadSearchTaxonomy` already logs its own failure), skip
 * resolution entirely rather than let 25 individual "no taxonomy match" warnings fire at
 * once — this single warning is the documented signal for that failure mode.
 */
function resolveChipsAndTiles(
  taxonomy: ProductTaxonomy,
  searchResult: ExpertSearchResponseDTO | null
): { chips: PopularChip[]; benchTiles: ResolvedBenchTile[] } {
  if (taxonomy.groups.length === 0) {
    log.warn('Marketing home taxonomy empty');
    return { chips: [], benchTiles: [] };
  }

  return {
    chips: resolvePopularChips(taxonomy),
    benchTiles: resolveBenchTiles(taxonomy, searchResult?.facetCounts.products ?? []),
  };
}

/**
 * `/v3`'s spotlight: the first `FEATURED_EXPERT_LIMIT` experts of the staff-chosen pool, most
 * recently featured first. Unlike the home at `/` there is no random pick or country ordering.
 * A failed pool read degrades the spotlight and marks it degraded, like a failed card lookup.
 */
async function loadSpotlight(): Promise<SpotlightResult> {
  try {
    const pool = await homeFeaturedExpertsRepository.listPool(FEATURED_EXPERT_LIMIT);
    return await loadSpotlightCards(pool.map((member) => member.username));
  } catch (error) {
    logError('Marketing home spotlight pool read failed', error);
    return { cards: [], hadFailure: true };
  }
}

/**
 * One settled arm → its value, or a logged fallback. The three loaders each guard themselves,
 * so a rejection reaching here is by definition an unanticipated one — hence `log.error`
 * rather than `warn`, and hence a fallback rather than a rethrow.
 */
function settledOr<T>(outcome: PromiseSettledResult<T>, fallback: T, message: string): T {
  if (outcome.status === 'fulfilled') return outcome.value;
  logError(message, outcome.reason);
  return fallback;
}

interface HomeDataBuildResult {
  data: MarketingHomeData;
  /**
   * BAL-504 Phase 1 — true when the page rendered on incomplete or fallback data: the search
   * fetch failed, the taxonomy came back empty, a spotlight lookup/mapper failed, or one of the
   * three loaders below rejected unexpectedly. The strict loader (further down) refuses to let
   * a degraded result enter the cross-request cache.
   */
  degraded: boolean;
}

async function buildHomeData(): Promise<HomeDataBuildResult> {
  /*
   * ⚠ `allSettled`, NOT `all` — this is the structural half of the "NOTHING MAY THROW"
   * contract at the top of this file. Each of the three loaders already catches its own
   * failures, but `Promise.all` rejects on the FIRST rejection, so the page's no-throw
   * property would rest entirely on all three staying internally correct forever. With
   * `allSettled` the combinator itself cannot reject, and a future loader that grows an
   * unguarded path degrades to a fallback + `log.error` instead of an error boundary on the
   * marketing front door.
   */
  const [searchOutcome, taxonomyOutcome, spotlightOutcome] = await Promise.allSettled([
    loadSearchResult(),
    loadSearchTaxonomy(),
    loadSpotlight(),
  ]);

  const searchResult = settledOr(searchOutcome, null, 'Marketing home search load threw');
  const taxonomy = settledOr(
    taxonomyOutcome,
    EMPTY_TAXONOMY,
    // `loadSearchTaxonomy` already logs and never rejects in practice — defence in depth only,
    // so a future change to its contract can't turn into an uncaught page 500.
    'Marketing home taxonomy load threw unexpectedly'
  );
  const spotlightResult = settledOr(
    spotlightOutcome,
    EMPTY_SPOTLIGHT,
    'Marketing home spotlight load threw unexpectedly'
  );

  const { chips, benchTiles } = resolveChipsAndTiles(taxonomy, searchResult);

  const anyLoaderRejected = [searchOutcome, taxonomyOutcome, spotlightOutcome].some(
    (outcome) => outcome.status === 'rejected'
  );

  const data: MarketingHomeData = {
    taxonomy,
    productNameMap: buildProductNameMap(taxonomy),
    chips,
    benchTiles,
    expertTotal: searchResult?.total ?? null,
    spotlight: spotlightResult.cards,
  };

  const degraded =
    searchResult === null ||
    taxonomy.groups.length === 0 ||
    spotlightResult.hadFailure ||
    anyLoaderRejected;

  return { data, degraded };
}

/**
 * BAL-504 Phase 1 — thrown by the strict loader so a degraded result can never be written into
 * `unstable_cache`'s cross-request entry (a rejection can't be stored there). Carries the
 * degraded `data` so `loadHomeDataResult()` can serve it immediately instead of re-fetching —
 * re-running the degrading path after a strict throw would double the API calls during an
 * outage.
 */
export class DegradedHomeDataError extends Error {
  readonly data: MarketingHomeData;

  constructor(data: MarketingHomeData) {
    super('Marketing home data degraded');
    this.name = 'DegradedHomeDataError';
    this.data = data;
  }
}

async function loadStrictHomeData(): Promise<MarketingHomeData> {
  const { data, degraded } = await buildHomeData();
  if (degraded) {
    throw new DegradedHomeDataError(data);
  }
  return data;
}

/**
 * The loader takes no arguments and reads no session — it's public data, so one cache entry is
 * correct for every visitor. If a future wrapper (a custom cache handler) ever loses the
 * `DegradedHomeDataError` identity across the boundary, the `instanceof` check below misses and
 * `loadHomeDataResult()` falls into its generic-rejection branch instead: a double fetch, never
 * a correctness break.
 */
const getCachedHomeData = unstable_cache(loadStrictHomeData, ['marketing-home-v1'], {
  revalidate: 300,
  tags: ['marketing-home'],
});

/**
 * BAL-504 Phase 1 — the one seam callers use to read the marketing home data. `await` stays
 * inside the `try` (S4822) so a rejection from `getCachedHomeData()` itself is caught, not just
 * a bad projection of it.
 */
export async function loadHomeDataResult(): Promise<{
  data: MarketingHomeData;
  degraded: boolean;
}> {
  try {
    const data = await getCachedHomeData();
    return { data, degraded: false };
  } catch (error) {
    if (error instanceof DegradedHomeDataError) {
      log.warn('Marketing home data degraded; serving uncached', {
        error: error.message,
      });
      return { data: error.data, degraded: true };
    }
    log.warn('unstable_cache unavailable for marketing home data; reading uncached', {
      error: error instanceof Error ? error.message : String(error),
    });
    return buildHomeData();
  }
}

export async function loadHomeData(): Promise<MarketingHomeData> {
  return (await loadHomeDataResult()).data;
}
