import type { FastifyInstance } from 'fastify';
import crypto from 'node:crypto';
import { expertSearchRepository, type ExpertSearchParams } from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { trackServer, SEARCH_SERVER_EVENTS } from '@balo/analytics/server';
import { getRedis } from '../../lib/redis.js';
import type { RateLimitConfig } from '../../lib/rate-limiter.js';
import { createRateLimitPreHandler } from '../../lib/rate-limit-prehandler.js';
import { searchQuerySchema, type SearchQuery } from './schema.js';
import { mapRowToExpertSearchResult } from './mapper.js';
import type { ExpertSearchResponse } from './types.js';

const log = createLogger('expert-search-route');

/** 60 req/min/IP — generous for a human filtering/typing with debounce; throttles scrapers. */
const RATE_LIMIT: RateLimitConfig = {
  keyPrefix: 'ratelimit:expert-search',
  maxRequests: 60,
  windowSeconds: 60,
};

/** Stable per-visitor analytics id WITHOUT storing PII — hashed client IP. */
function searchDistinctId(ip: string): string {
  return `search:${crypto.createHash('sha256').update(ip).digest('hex')}`;
}

/** TTL for the facet-count cache. Product and support-type totals are selection-independent and
 *  change slowly, so a short window absorbs the GROUP-BY cost across the burst
 *  of requests a single browsing session generates. */
const FACET_CACHE_TTL_SECONDS = 60;

type FacetCounts = Awaited<ReturnType<typeof expertSearchRepository.facetCounts>>;

/**
 * Short-TTL Redis cache around `facetCounts`. Keyed by `verticalId` — the only input the repo
 * result depends on. FAIL-OPEN: any Redis error (unavailable, parse failure, write failure)
 * falls back to a live repo computation so a cache outage never breaks search.
 */
async function getCachedFacetCounts(verticalId: string): Promise<FacetCounts> {
  const key = `search:facets:${verticalId}`;
  try {
    const redis = getRedis();
    const cached = await redis.get(key);
    if (cached) {
      return JSON.parse(cached) as FacetCounts;
    }
    const result = await expertSearchRepository.facetCounts(verticalId);
    await redis.set(key, JSON.stringify(result), 'EX', FACET_CACHE_TTL_SECONDS);
    return result;
  } catch (error) {
    log.warn(
      { error: error instanceof Error ? error.message : String(error) },
      'Facet cache Redis unavailable, computing live'
    );
    return expertSearchRepository.facetCounts(verticalId);
  }
}

/** Count applied filters: non-empty facets + rate bounds + timeframe. */
function countAppliedFilters(query: SearchQuery): number {
  let count = 0;
  if (query.products.length) count += 1;
  if (query.supportTypes.length) count += 1;
  if (query.languages.length) count += 1;
  if (query.industries.length) count += 1;
  if (query.rateMin !== undefined) count += 1;
  if (query.rateMax !== undefined) count += 1;
  if (query.timeframe !== undefined) count += 1;
  return count;
}

/** Applied-filter snapshot for the zero-results event (ids + rate/timeframe). */
function appliedFiltersSnapshot(query: SearchQuery): Record<string, unknown> {
  return {
    products: query.products,
    supportTypes: query.supportTypes,
    languages: query.languages,
    industries: query.industries,
    rateMin: query.rateMin ?? null,
    rateMax: query.rateMax ?? null,
    timeframe: query.timeframe ?? null,
  };
}

/**
 * Rate-limit preHandler keyed by client IP. Fail-open on Redis error (search
 * availability outranks strict limiting on a public read-only endpoint).
 * Returns `true` if the request was rejected (caller must stop).
 */
const enforceRateLimit = createRateLimitPreHandler({
  config: RATE_LIMIT,
  failOpen: true,
  label: 'expert-search',
});

export async function searchRoute(fastify: FastifyInstance): Promise<void> {
  fastify.get(
    '/experts/search',
    { preHandler: [enforceRateLimit] },
    async (request, reply): Promise<ExpertSearchResponse | undefined> => {
      const parsed = searchQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        reply.status(400).send({
          error: 'invalid_query',
          details: parsed.error.issues.map((i: { message: string }) => i.message),
        });
        return undefined;
      }

      const query = parsed.data;
      const now = new Date();

      try {
        const verticalId = await expertSearchRepository.resolveVerticalId(query.vertical);
        if (!verticalId) {
          log.warn({ slug: query.vertical }, 'Unknown vertical slug');
          reply.status(400).send({ error: 'invalid_query', details: ['unknown vertical'] });
          return undefined;
        }

        const searchParams: ExpertSearchParams = {
          query: query.q,
          productIds: query.products,
          supportTypeIds: query.supportTypes,
          languageIds: query.languages,
          industryIds: query.industries,
          verticalId,
          timeframe: query.timeframe,
          rateMinCents: query.rateMin,
          rateMaxCents: query.rateMax,
          sort: query.sort,
          page: query.page,
          pageSize: query.pageSize,
          now,
        };

        // Language totals depend on the query and every other filter, so they are computed per
        // request rather than cached with the selection-independent product/support totals.
        const [
          { rows, total, bookableCount, inWindowTotal },
          cachedFacetCounts,
          languageFacetCounts,
        ] = await Promise.all([
          expertSearchRepository.search(searchParams),
          getCachedFacetCounts(verticalId),
          expertSearchRepository.languageFacetCounts(searchParams),
        ]);
        const facetCounts = {
          products: cachedFacetCounts.products,
          supportTypes: cachedFacetCounts.supportTypes,
          languages: languageFacetCounts,
        };

        const experts = rows.map((row) => mapRowToExpertSearchResult(row, now));
        const distinctId = searchDistinctId(request.ip);
        const hasQuery = (query.q?.length ?? 0) > 0;

        // Analytics is best-effort telemetry — a throw here must NOT turn a
        // successful 200 into a 500.
        try {
          trackServer(SEARCH_SERVER_EVENTS.SEARCH_PERFORMED, {
            has_query: hasQuery,
            filter_count: countAppliedFilters(query),
            result_count: total,
            bookable_count: bookableCount,
            in_window_count: inWindowTotal,
            sort: query.sort,
            vertical: query.vertical,
            distinct_id: distinctId,
          });

          if (total === 0) {
            trackServer(SEARCH_SERVER_EVENTS.SEARCH_ZERO_RESULTS, {
              query: query.q ?? '',
              filters: appliedFiltersSnapshot(query),
              distinct_id: distinctId,
            });
          }
        } catch (error) {
          log.warn(
            { error: error instanceof Error ? error.message : String(error) },
            'Search analytics tracking failed (non-fatal)'
          );
        }

        reply.header('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
        return { experts, total, inWindowTotal, facetCounts };
      } catch (error) {
        log.error(
          {
            verticalSlug: query.vertical,
            sort: query.sort,
            page: query.page,
            filterCount: countAppliedFilters(query),
            hasQuery: (query.q?.length ?? 0) > 0,
            queryLength: query.q?.length ?? 0,
            error: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
          },
          'Expert search failed'
        );
        reply.status(500).send({ error: 'search_failed' });
        return undefined;
      }
    }
  );
}
