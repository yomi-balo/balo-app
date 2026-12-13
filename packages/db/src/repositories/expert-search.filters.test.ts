// `buildWhereConditions` composes its facet `EXISTS` terms via `db.select(...)`,
// so the Drizzle `db` client must exist before the repository module loads. The
// client (`client.ts`) initializes EAGERLY at module-evaluation time from
// `process.env.DATABASE_URL` (postgres-js connects lazily, so no Postgres is
// contacted — these tests only inspect the composed SQL ASTs, never execute a
// query). Static `import` declarations are hoisted ABOVE top-level statements, so
// setting the env var on a top-level line would run too late; the repository must
// therefore be loaded via a dynamic `import()` AFTER the env var is set.
process.env.DATABASE_URL ??= 'postgres://user:pass@localhost:5432/test';

import { describe, it, expect, beforeAll } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql, type SQL } from 'drizzle-orm';
import type { ExpertSearchParams } from './expert-search';

type ExpertSearchModule = typeof import('./expert-search');

let buildWhereConditions: ExpertSearchModule['buildWhereConditions'];
let buildOrderBy: ExpertSearchModule['buildOrderBy'];
let timeframeBoundary: ExpertSearchModule['timeframeBoundary'];
let inWindowPredicate: ExpertSearchModule['inWindowPredicate'];
let searchBandExpression: ExpertSearchModule['searchBandExpression'];
let relevanceExpression: ExpertSearchModule['relevanceExpression'];
let isShortQuery: ExpertSearchModule['isShortQuery'];

beforeAll(async () => {
  // Loaded dynamically so `client.ts` evaluates with DATABASE_URL already set
  // (a real, lazily-connecting query builder rather than an undefined client).
  const mod = await import('./expert-search');
  buildWhereConditions = mod.buildWhereConditions;
  buildOrderBy = mod.buildOrderBy;
  timeframeBoundary = mod.timeframeBoundary;
  inWindowPredicate = mod.inWindowPredicate;
  searchBandExpression = mod.searchBandExpression;
  relevanceExpression = mod.relevanceExpression;
  isShortQuery = mod.isShortQuery;
});

const dialect = new PgDialect();
const toSql = (s: SQL): string => dialect.sqlToQuery(s).sql;
const joinSql = (arr: SQL[]): string => arr.map(toSql).join(' || ');

const NOW = new Date('2026-06-02T00:00:00.000Z');

function params(overrides: Partial<ExpertSearchParams> = {}): ExpertSearchParams {
  return {
    productIds: [],
    supportTypeIds: [],
    languageIds: [],
    industryIds: [],
    verticalId: 'vertical-1',
    sort: 'best_match',
    page: 1,
    pageSize: 20,
    now: NOW,
    ...overrides,
  };
}

describe('buildWhereConditions — base visibility', () => {
  it('always includes vertical + searchable + approved + live owner (and nothing else when empty)', () => {
    const conds = buildWhereConditions(params());
    expect(conds).toHaveLength(4);
    const sql = joinSql(conds);
    expect(sql).toContain('"vertical_id"');
    expect(sql).toContain('"searchable"');
    expect(sql).toContain('"approved_at" is not null');
  });

  it('the fourth base term is the shared owner-liveness fragment, correlated on the profile owner', async () => {
    const { expertOwnerIsLive } = await import('./_shared/expert-owner-live');
    const conds = buildWhereConditions(params());
    expect(conds[3]).toBe(expertOwnerIsLive);
    const sql = toSql(conds[3] as SQL);
    expect(sql).toContain('"expert_profiles"."user_id"');
    expect(sql).toContain('live_owner.deleted_at IS NULL');
    expect(sql).toContain("live_owner.status = 'active'");
  });

  it('does NOT filter deleted_at on expert_profiles (no such column)', () => {
    const sql = joinSql(buildWhereConditions(params()));
    expect(sql).not.toContain('"expert_profiles"."deleted_at"');
  });
});

describe('buildWhereConditions — facet filters (OR-within / AND-across)', () => {
  it('products+supportTypes share one competency EXISTS; languages and industries one each', () => {
    const conds = buildWhereConditions(
      params({
        productIds: ['p1'],
        supportTypeIds: ['st1'],
        languageIds: ['l1'],
        industryIds: ['i1'],
      })
    );
    // 4 base + 1 shared competency exists + languages + industries
    expect(conds).toHaveLength(7);
  });

  it('emits an IN list for OR-within a facet (multiple product ids)', () => {
    const conds = buildWhereConditions(params({ productIds: ['p1', 'p2', 'p3'] }));
    const existsSql = toSql(conds[4]);
    expect(existsSql).toContain('exists');
    expect(existsSql).toContain('"expert_competency"');
    expect(existsSql).toContain('"product_id" in ($1, $2, $3)');
  });

  it.each<[string, Partial<ExpertSearchParams>]>([
    ['products only', { productIds: ['p1'] }],
    ['support types only', { supportTypeIds: ['st1'] }],
    ['products and support types', { productIds: ['p1'], supportTypeIds: ['st1'] }],
  ])('%s: one competency term carrying the rating floor', (_label, overrides) => {
    const conds = buildWhereConditions(params(overrides));
    const competencyTerms = conds.map(toSql).filter((t) => t.includes('"expert_competency"'));
    expect(competencyTerms).toHaveLength(1);
    expect(competencyTerms[0]).toContain('"proficiency" >=');
  });

  it('with both facets set, the one competency term filters product and support type', () => {
    const conds = buildWhereConditions(params({ productIds: ['p1'], supportTypeIds: ['st1'] }));
    expect(conds).toHaveLength(5);
    const existsSql = toSql(conds[4]);
    expect(existsSql).toContain('"product_id" in');
    expect(existsSql).toContain('"support_type_id" in');
  });

  it('uses support_type_id for the supportTypes facet', () => {
    const conds = buildWhereConditions(params({ supportTypeIds: ['st1'] }));
    expect(toSql(conds[4])).toContain('"support_type_id" in');
  });

  it('uses expert_languages for the languages facet', () => {
    const conds = buildWhereConditions(params({ languageIds: ['l1'] }));
    expect(toSql(conds[4])).toContain('"expert_languages"');
  });

  it('uses expert_industries for the industries facet', () => {
    const conds = buildWhereConditions(params({ industryIds: ['i1'] }));
    expect(toSql(conds[4])).toContain('"expert_industries"');
  });

  it('skips empty facet arrays (no invalid IN ())', () => {
    const conds = buildWhereConditions(params({ productIds: [] }));
    expect(conds).toHaveLength(4);
    expect(joinSql(conds)).not.toContain('in ()');
  });
});

describe('buildWhereConditions — rate bounds', () => {
  it('adds a >= bound for rateMin', () => {
    const conds = buildWhereConditions(params({ rateMinCents: 100 }));
    expect(toSql(conds[4])).toContain('"rate_cents" >=');
  });

  it('adds a <= bound for rateMax', () => {
    const conds = buildWhereConditions(params({ rateMaxCents: 200 }));
    expect(toSql(conds[4])).toContain('"rate_cents" <=');
  });

  it('adds both bounds when both are set', () => {
    const conds = buildWhereConditions(params({ rateMinCents: 100, rateMaxCents: 200 }));
    expect(conds).toHaveLength(6);
  });

  it('adds no rate predicate when neither bound is set', () => {
    const sql = joinSql(buildWhereConditions(params()));
    expect(sql).not.toContain('"rate_cents"');
  });
});

describe('buildWhereConditions — timeframe never filters', () => {
  it.each(['today', '3days', 'week'] as const)(
    '%s adds no predicate and never mentions earliest_available_at',
    (timeframe) => {
      const conds = buildWhereConditions(params({ timeframe }));
      expect(conds).toHaveLength(4);
      expect(joinSql(conds)).not.toContain('earliest_available_at');
    }
  );

  it('adds no availability predicate without a timeframe', () => {
    expect(joinSql(buildWhereConditions(params()))).not.toContain('earliest_available_at');
  });
});

describe('buildWhereConditions — full-text query', () => {
  it('adds an FTS+fuzzy match clause only when q is present', () => {
    expect(buildWhereConditions(params())).toHaveLength(4);
    const conds = buildWhereConditions(params({ query: 'agentforce' }));
    expect(conds).toHaveLength(5);
    const sql = toSql(conds[4]);
    expect(sql).toContain('websearch_to_tsquery');
    expect(sql).toContain('word_similarity');
    expect(sql).toContain('"search_vector" @@');
  });

  it('includes a trigram name predicate over users.first_name/last_name (BAL-263)', () => {
    const conds = buildWhereConditions(params({ query: 'ada lovelace' }));
    const sql = toSql(conds[4]);
    // The name OR-term matches the expert's name on the joined `users u` row,
    // which the stored search_vector (headline + bio only) never covers.
    expect(sql).toContain(
      "word_similarity($3, coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')) > 0.3"
    );
  });

  it('a short q keeps the headline and name trigram terms', () => {
    const sql = toSql(buildWhereConditions(params({ query: 'agentforce' }))[4]);
    expect(sql).toContain('word_similarity($5, s.name) > 0.3');
    expect(sql).toContain('u.first_name');
    expect(sql).toContain('"headline"');
  });

  it('a sentence q drops the headline and forward product terms but keeps FTS, name and product mention', () => {
    const sql = toSql(
      buildWhereConditions(params({ query: 'I need help with Slack implementation' }))[4]
    );
    expect(sql).toContain('u.first_name');
    expect(sql).not.toContain('"headline"');
    expect(sql).not.toContain('s.name) > 0.3');
    expect(sql).toContain('websearch_to_tsquery');
    expect(sql).toContain('word_similarity(s.name, $4) >=');
    expect(sql).toContain('es.proficiency >=');
  });

  it('treats a blank/whitespace q as absent', () => {
    expect(buildWhereConditions(params({ query: '   ' }))).toHaveLength(4);
  });
});

describe('isShortQuery', () => {
  it.each([
    ['sales cloud', true],
    ['a b c', true],
    ['  a   b  c  d ', false],
  ])('%j → %s', (q, expected) => {
    expect(isShortQuery(q)).toBe(expected);
  });
});

describe('relevanceExpression', () => {
  it('renders 0 when q is null', () => {
    expect(toSql(relevanceExpression(null))).toBe('0');
  });

  it('counts only ratings at or above the floor in the product term', () => {
    expect(toSql(relevanceExpression('sales cloud'))).toContain('es.proficiency >=');
  });

  it('adds a product-mention term counting only floor-rated products, at any query length', () => {
    for (const q of ['slack', 'I need help with Slack implementation']) {
      const sql = toSql(relevanceExpression(q));
      expect(sql).toContain('MAX(word_similarity(s.name,');
      expect(sql).toContain('THEN 0.5');
    }
  });

  it('keeps the name term at every length and drops the headline bump for a long q', () => {
    const short = toSql(relevanceExpression('charles'));
    expect(short).toContain('THEN 10');
    expect(short).toContain('0.1 * word_similarity');

    const long = toSql(relevanceExpression('I need help with Slack implementation'));
    expect(long).toContain('THEN 10');
    expect(long).not.toContain('0.1 * word_similarity');
    expect(long).toContain('ts_rank');
  });
});

describe('inWindowPredicate and searchBandExpression', () => {
  const boundary = new Date('2026-06-09T00:00:00.000Z');
  const now = new Date('2026-06-08T00:00:00.000Z');

  it('in-window requires bookable, a cached slot after now and on or before the boundary', () => {
    const sql = toSql(inWindowPredicate(boundary, now));
    expect(sql).toContain('"bookable"');
    expect(sql).toContain('ac.earliest_available_at IS NOT NULL');
    expect(sql).toContain('ac.earliest_available_at >');
    expect(sql).toContain('ac.earliest_available_at <=');
    expect(sql).toContain('::timestamptz');
  });

  it('bands: 0 in-window, 1 bookable otherwise, 2 not bookable', () => {
    const sql = toSql(searchBandExpression(boundary, now));
    expect(sql).toMatch(
      /^CASE WHEN .* THEN 0 WHEN "expert_profiles"\."bookable" THEN 1 ELSE 2 END$/
    );
  });
});

describe('buildOrderBy — no timeframe (band null)', () => {
  it('best_match: rank primary, then raw soonness, consultations, id', () => {
    const ob = buildOrderBy('best_match', null);
    expect(ob).toHaveLength(4);
    expect(toSql(ob[0])).toBe('rank DESC NULLS LAST');
    expect(toSql(ob[1])).toBe('ac.earliest_available_at ASC NULLS LAST');
    expect(toSql(ob[2])).toContain('consultation_count DESC');
    expect(toSql(ob[3])).toContain('"id" ASC');
  });

  it('soonest: bookable first, then the bookable-only slot, rank, consultations, id', () => {
    const ob = buildOrderBy('soonest', null);
    expect(ob).toHaveLength(5);
    expect(toSql(ob[0])).toContain('"bookable" DESC');
    expect(toSql(ob[1])).toContain(
      'CASE WHEN "expert_profiles"."bookable" THEN ac.earliest_available_at END ASC NULLS LAST'
    );
    expect(toSql(ob[2])).toBe('rank DESC NULLS LAST');
    expect(toSql(ob[3])).toContain('consultation_count DESC');
    expect(toSql(ob[4])).toContain('"id" ASC');
  });

  it('lowest_rate: rate ascending (nulls last) then id', () => {
    const ob = buildOrderBy('lowest_rate', null);
    expect(ob).toHaveLength(2);
    expect(toSql(ob[0])).toContain('"rate_cents" ASC NULLS LAST');
    expect(toSql(ob[1])).toContain('"id" ASC');
  });

  it('most_experienced: year started asc, project count desc, consultations, id', () => {
    const ob = buildOrderBy('most_experienced', null);
    expect(ob).toHaveLength(4);
    expect(toSql(ob[0])).toContain('"year_started_salesforce" ASC NULLS LAST');
    expect(toSql(ob[1])).toContain('"project_count_min" DESC NULLS LAST');
    expect(toSql(ob[2])).toContain('consultation_count DESC');
    expect(toSql(ob[3])).toContain('"id" ASC');
  });

  it('every sort ends with the stable id tiebreaker', () => {
    for (const sort of ['best_match', 'soonest', 'lowest_rate', 'most_experienced'] as const) {
      const ob = buildOrderBy(sort, null);
      expect(toSql(ob[ob.length - 1])).toContain('"id" ASC');
    }
  });
});

describe('buildOrderBy — with a timeframe band', () => {
  const band = sql`BAND_EXPR`;

  it.each([
    ['best_match', 5],
    ['soonest', 6],
    ['lowest_rate', 3],
    ['most_experienced', 5],
  ] as const)('%s: the band leads and adds exactly one key', (sort, length) => {
    const ob = buildOrderBy(sort, band);
    expect(ob).toHaveLength(length);
    expect(toSql(ob[0])).toBe('BAND_EXPR ASC');
    expect(toSql(ob[ob.length - 1])).toContain('"id" ASC');
  });

  it('best_match reads the bookable-only slot after the band', () => {
    const ob = buildOrderBy('best_match', band);
    expect(toSql(ob[1])).toBe('rank DESC NULLS LAST');
    expect(toSql(ob[2])).toContain(
      'CASE WHEN "expert_profiles"."bookable" THEN ac.earliest_available_at END'
    );
  });
});

describe('timeframeBoundary', () => {
  it('today → now + 1 day', () => {
    expect(timeframeBoundary('today', NOW).toISOString()).toBe('2026-06-03T00:00:00.000Z');
  });

  it('3days → now + 3 days', () => {
    expect(timeframeBoundary('3days', NOW).toISOString()).toBe('2026-06-05T00:00:00.000Z');
  });

  it('week → now + 7 days', () => {
    expect(timeframeBoundary('week', NOW).toISOString()).toBe('2026-06-09T00:00:00.000Z');
  });
});
