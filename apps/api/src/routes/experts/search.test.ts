import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { ExpertSearchRow } from '@balo/db';

// ── Hoisted mocks — run before vi.mock factory callbacks ─────────────────────

const {
  mockResolveVerticalId,
  mockSearch,
  mockFacetCounts,
  mockLanguageFacetCounts,
  mockCheckRateLimit,
  mockTrackServer,
  mockRedisGet,
  mockRedisSet,
  mockGetRedis,
} = vi.hoisted(() => {
  const redisGet = vi.fn();
  const redisSet = vi.fn();
  return {
    mockResolveVerticalId: vi.fn(),
    mockSearch: vi.fn(),
    mockFacetCounts: vi.fn(),
    mockLanguageFacetCounts: vi.fn(),
    mockCheckRateLimit: vi.fn(),
    mockTrackServer: vi.fn(),
    mockRedisGet: redisGet,
    mockRedisSet: redisSet,
    // Shared fake Redis for both the rate-limiter and the facet cache. `get`
    // returns null (cache miss → compute live), `set` resolves.
    mockGetRedis: vi.fn(() => ({ get: redisGet, set: redisSet })),
  };
});

vi.mock('@balo/db', () => ({
  expertSearchRepository: {
    resolveVerticalId: mockResolveVerticalId,
    search: mockSearch,
    facetCounts: mockFacetCounts,
    languageFacetCounts: mockLanguageFacetCounts,
  },
}));

vi.mock('../../lib/redis.js', () => ({
  getRedis: mockGetRedis,
}));

// ⚠ `RATE_LIMIT_DEADLINE_MS` MUST come through from the real module. The shared preHandler
// bounds `checkRateLimit` with `withDeadline` (BAL-236 — without it the fail-closed/fail-open
// branch is unreachable during a real Redis outage, because ioredis parks commands forever
// rather than rejecting). A mock that omits the constant passes `undefined` as the deadline,
// which fires on the next tick and makes EVERY case here look like an outage.
vi.mock('../../lib/rate-limiter.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/rate-limiter.js')>();
  return {
    RATE_LIMIT_DEADLINE_MS: actual.RATE_LIMIT_DEADLINE_MS,
    checkRateLimit: mockCheckRateLimit,
  };
});

vi.mock('@balo/analytics/server', () => ({
  trackServer: mockTrackServer,
  SEARCH_SERVER_EVENTS: {
    SEARCH_PERFORMED: 'search_performed',
    SEARCH_ZERO_RESULTS: 'search_zero_results',
  },
}));

vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
}));

import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../app.js';

const VERTICAL_ID = 'vertical-uuid-1';
const UUID_A = '11111111-1111-4111-8111-111111111111';

function buildRow(overrides: Partial<ExpertSearchRow> = {}): ExpertSearchRow {
  return {
    id: 'expert-1',
    username: 'jdoe',
    firstName: 'Jane',
    lastName: 'Doe',
    avatarUrl: null,
    countryCode: 'AU',
    headline: 'Salesforce architect',
    bio: null,
    rateCents: 250,
    earliestAvailableAt: new Date('2026-06-03T09:30:00.000Z'),
    bookable: true,
    availableForWork: true,
    isSalesforceMvp: false,
    isSalesforceCta: false,
    isCertifiedTrainer: false,
    yearStartedSalesforce: 2016,
    agencyName: null,
    agencyLogoUrl: null,
    consultationCount: 0,
    // BAL-422 — the unrated default. `null` means NO REVIEWS, never 0.0.
    ratingAverage: null,
    ratingCount: 0,
    languages: [{ name: 'English', flagEmoji: '🇬🇧' }],
    competencies: [
      {
        productId: 'sales-cloud',
        productName: 'Sales Cloud',
        supportTypeSlug: 'technical-fix-support',
        proficiency: 5,
      },
    ],
    ...overrides,
  };
}

/** What `search` resolves with: the page rows plus the whole-result-set counts. */
function searchResult(
  overrides: Partial<{
    rows: ExpertSearchRow[];
    total: number;
    bookableCount: number;
    inWindowTotal: number | null;
  }> = {}
) {
  return { rows: [buildRow()], total: 1, bookableCount: 1, inWindowTotal: null, ...overrides };
}

const EMPTY_FACETS = { products: [], supportTypes: [], languages: [] };
/** What `facetCounts` (the cached, selection-independent half) returns: no languages. */
const EMPTY_CACHED_FACETS = { products: [], supportTypes: [] };

describe('GET /experts/search', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckRateLimit.mockResolvedValue({ allowed: true, current: 1, ttlSeconds: 60 });
    mockResolveVerticalId.mockResolvedValue(VERTICAL_ID);
    mockSearch.mockResolvedValue(searchResult());
    mockFacetCounts.mockResolvedValue(EMPTY_CACHED_FACETS);
    mockLanguageFacetCounts.mockResolvedValue([]);
    // Facet cache: miss by default → route computes live via facetCounts.
    mockRedisGet.mockResolvedValue(null);
    mockRedisSet.mockResolvedValue('OK');
  });

  function inject(query = '') {
    return app.inject({ method: 'GET', url: `/experts/search${query}` });
  }

  it('returns 200 with the response envelope shape', async () => {
    const res = await inject();
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toHaveProperty('experts');
    expect(body).toHaveProperty('total', 1);
    expect(body.facetCounts).toEqual(EMPTY_FACETS);
    // BAL-493 / D1 — `rate` is the CLIENT ALL-IN figure: the fixture's `rateCents: 250`
    // serializes as applyBaloFee(250, 2500) / 100 = 3.13, not the consultant's 2.5.
    expect(body.experts[0]).toMatchObject({ id: 'expert-1', name: 'Jane Doe', rate: 3.13 });
  });

  it("passes each expert's competencies through to the response", async () => {
    const res = await inject();
    expect(res.statusCode).toBe(200);
    expect(res.json().experts[0].competencies).toEqual([
      {
        productId: 'sales-cloud',
        productName: 'Sales Cloud',
        supportTypeSlug: 'technical-fix-support',
        proficiency: 5,
      },
    ]);
  });

  it('sets a public Cache-Control header on success', async () => {
    const res = await inject();
    expect(res.headers['cache-control']).toBe('public, max-age=30, stale-while-revalidate=60');
  });

  it('returns 400 invalid_query on a bad query param', async () => {
    const res = await inject('?pageSize=999');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid_query');
    expect(Array.isArray(res.json().details)).toBe(true);
  });

  it('returns 400 invalid_query on a non-UUID facet', async () => {
    const res = await inject('?products=not-a-uuid');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid_query');
  });

  it('returns 400 invalid_query for an unknown vertical', async () => {
    mockResolveVerticalId.mockResolvedValue(null);
    const res = await inject('?vertical=unknownco');
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_query', details: ['unknown vertical'] });
  });

  it('returns 429 rate_limited with Retry-After when rate limited', async () => {
    mockCheckRateLimit.mockResolvedValue({ allowed: false, current: 61, ttlSeconds: 42 });
    const res = await inject();
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({ error: 'rate_limited', cooldownSeconds: 42 });
    expect(res.headers['retry-after']).toBe('42');
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it('fails open (200) when the rate-limit check throws', async () => {
    mockCheckRateLimit.mockRejectedValue(new Error('Redis down'));
    const res = await inject();
    expect(res.statusCode).toBe(200);
    expect(mockSearch).toHaveBeenCalledOnce();
  });

  it('passes the resolved vertical to the repo and the facet cache, with no gate flag', async () => {
    await inject();
    const searchParams = mockSearch.mock.calls[0]?.[0];
    expect(searchParams).toMatchObject({ verticalId: VERTICAL_ID });
    expect(searchParams).not.toHaveProperty('availabilityGateEnabled');
    expect(mockFacetCounts).toHaveBeenCalledWith(VERTICAL_ID);
  });

  it('forwards parsed filters to the repo', async () => {
    await inject(`?q=agentforce&products=${UUID_A}&sort=soonest&page=2&pageSize=10`);
    expect(mockSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'agentforce',
        productIds: [UUID_A],
        sort: 'soonest',
        page: 2,
        pageSize: 10,
      })
    );
  });

  it('emits search_performed on success', async () => {
    await inject('?q=agentforce');
    expect(mockTrackServer).toHaveBeenCalledWith(
      'search_performed',
      expect.objectContaining({
        has_query: true,
        result_count: 1,
        bookable_count: 1,
        in_window_count: null,
        sort: 'best_match',
        vertical: 'salesforce',
        distinct_id: expect.stringMatching(/^search:[0-9a-f]{64}$/),
      })
    );
  });

  it('does not emit search_zero_results when there are results', async () => {
    await inject();
    expect(mockTrackServer).not.toHaveBeenCalledWith('search_zero_results', expect.anything());
  });

  it('emits both events when total is 0', async () => {
    mockSearch.mockResolvedValue(searchResult({ rows: [], total: 0, bookableCount: 0 }));
    await inject('?q=nomatch');
    expect(mockTrackServer).toHaveBeenCalledWith(
      'search_performed',
      expect.objectContaining({ result_count: 0 })
    );
    expect(mockTrackServer).toHaveBeenCalledWith(
      'search_zero_results',
      expect.objectContaining({ query: 'nomatch', filters: expect.any(Object) })
    );
  });

  it('counts applied filters for analytics', async () => {
    await inject(`?products=${UUID_A}&rateMin=100&timeframe=week`);
    expect(mockTrackServer).toHaveBeenCalledWith(
      'search_performed',
      expect.objectContaining({ filter_count: 3 })
    );
  });

  it('returns 500 search_failed when the repo throws', async () => {
    mockSearch.mockRejectedValue(new Error('boom'));
    const res = await inject();
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'search_failed' });
  });

  it('computes facet counts live and caches them on a cache miss', async () => {
    const res = await inject();
    expect(res.statusCode).toBe(200);
    expect(mockFacetCounts).toHaveBeenCalledOnce();
    expect(mockRedisGet).toHaveBeenCalledWith('search:facets:vertical-uuid-1');
    expect(mockRedisSet).toHaveBeenCalledWith(
      'search:facets:vertical-uuid-1',
      JSON.stringify(EMPTY_CACHED_FACETS),
      'EX',
      60
    );
  });

  it('serves facet counts from the cache on a hit (no repo call)', async () => {
    const cached = {
      products: [{ id: 'p1', name: 'P', count: 3 }],
      supportTypes: [],
    };
    mockRedisGet.mockResolvedValue(JSON.stringify(cached));
    const res = await inject();
    expect(res.statusCode).toBe(200);
    expect(res.json().facetCounts).toEqual({ ...cached, languages: [] });
    expect(mockFacetCounts).not.toHaveBeenCalled();
    expect(mockRedisSet).not.toHaveBeenCalled();
  });

  it('takes language facets from the result-scoped query, with the same params as the search', async () => {
    const polish = { id: UUID_A, name: 'Polish', count: 2 };
    mockLanguageFacetCounts.mockResolvedValue([polish]);
    const res = await inject(`?q=agentforce&languages=${UUID_A}&rateMax=500`);
    expect(res.statusCode).toBe(200);
    expect(res.json().facetCounts.languages).toEqual([polish]);
    expect(mockLanguageFacetCounts).toHaveBeenCalledWith(mockSearch.mock.calls[0]?.[0]);
    expect(mockLanguageFacetCounts).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'agentforce', languageIds: [UUID_A] })
    );
  });

  it('never serves languages from the cache, even a cached entry that still carries them', async () => {
    const stale = {
      products: [],
      supportTypes: [],
      languages: [{ id: 'every-language-in-the-vertical', name: 'Danish', count: 9 }],
    };
    mockRedisGet.mockResolvedValue(JSON.stringify(stale));
    const res = await inject();
    expect(res.statusCode).toBe(200);
    expect(res.json().facetCounts.languages).toEqual([]);
    expect(mockLanguageFacetCounts).toHaveBeenCalledOnce();
  });

  it('fails open: computes facet counts live when Redis throws', async () => {
    mockRedisGet.mockRejectedValue(new Error('Redis down'));
    const res = await inject();
    expect(res.statusCode).toBe(200);
    expect(res.json().facetCounts).toEqual(EMPTY_FACETS);
    expect(mockFacetCounts).toHaveBeenCalledOnce();
  });

  it('does not turn a 200 into a 500 when analytics tracking throws', async () => {
    mockTrackServer.mockImplementation(() => {
      throw new Error('analytics down');
    });
    const res = await inject('?q=agentforce');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveProperty('total', 1);
  });

  // ── Bands: inWindowTotal and the section counts ─────────────────────────────

  describe('timeframe bands', () => {
    it('returns inWindowTotal null and no wasAvailabilityGated when no timeframe is set', async () => {
      const body = (await inject()).json();
      expect(body.inWindowTotal).toBeNull();
      expect(body).not.toHaveProperty('wasAvailabilityGated');
    });

    it('returns the in-window band total and reports it with bookable_count to analytics', async () => {
      mockSearch.mockResolvedValue(searchResult({ total: 9, bookableCount: 6, inWindowTotal: 4 }));
      const res = await inject('?timeframe=week');
      expect(res.json()).toMatchObject({ total: 9, inWindowTotal: 4 });
      expect(mockTrackServer).toHaveBeenCalledWith(
        'search_performed',
        expect.objectContaining({ result_count: 9, bookable_count: 6, in_window_count: 4 })
      );
    });

    it('keeps an in-window total of 0 (not null) so the UI can show the after-window copy', async () => {
      mockSearch.mockResolvedValue(searchResult({ total: 3, bookableCount: 3, inWindowTotal: 0 }));
      const res = await inject('?timeframe=today');
      expect(res.json().inWindowTotal).toBe(0);
    });

    it('serializes bookable on each expert', async () => {
      mockSearch.mockResolvedValue(
        searchResult({ rows: [buildRow({ bookable: false })], bookableCount: 0 })
      );
      const res = await inject();
      expect(res.json().experts[0].bookable).toBe(false);
    });

    it('does not filter by timeframe: the repo receives it as an ordering input', async () => {
      await inject('?timeframe=3days');
      expect(mockSearch).toHaveBeenCalledWith(expect.objectContaining({ timeframe: '3days' }));
    });
  });
});
