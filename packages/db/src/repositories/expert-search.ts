import {
  and,
  desc,
  eq,
  gte,
  lte,
  isNotNull,
  inArray,
  exists,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import { SEARCH_MIN_PROFICIENCY } from '@balo/shared/experts';
import { parseRatingAverage } from '@balo/shared/reviews';
import { db } from '../client';
import {
  expertProfiles,
  expertCompetency,
  expertLanguages,
  expertIndustries,
  products,
  supportTypes,
  languages,
  verticals,
} from '../schema';
import { consultationCountExpression } from './_shared/consultation-count';
import { expertOwnerIsLive } from './_shared/expert-owner-live';

// ── Public types ─────────────────────────────────────────────────

export interface ExpertSearchParams {
  query?: string;
  productIds: string[];
  supportTypeIds: string[];
  languageIds: string[];
  industryIds: string[];
  verticalId: string; // resolved from slug by the route
  timeframe?: 'today' | '3days' | 'week';
  rateMinCents?: number;
  rateMaxCents?: number;
  sort: 'best_match' | 'soonest' | 'lowest_rate' | 'most_experienced';
  page: number;
  pageSize: number;
  now: Date; // injected for a deterministic timeframe band boundary
}

/** One expert_competency row joined to its product name + support-type slug. */
export interface ExpertSearchCompetencyRow {
  productId: string;
  productName: string;
  supportTypeSlug: string;
  proficiency: number;
}

export interface ExpertSearchRow {
  id: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  countryCode: string | null;
  headline: string | null;
  bio: string | null;
  rateCents: number | null;
  earliestAvailableAt: Date | null;
  /**
   * ADR-1065 — `expert_profiles.bookable`: searchable AND calendar, availability and phone all
   * hold. A searchable expert who is not bookable is listed and messageable but cannot be booked.
   */
  bookable: boolean;
  /**
   * BAL-591 — the expert's "Available for new work" switch. A paused expert stays searchable;
   * consumers that target new work (the project invite picker) render them as unavailable.
   */
  availableForWork: boolean;
  isSalesforceMvp: boolean;
  isSalesforceCta: boolean;
  isCertifiedTrainer: boolean;
  yearStartedSalesforce: number | null;
  agencyName: string | null;
  agencyLogoUrl: string | null;
  consultationCount: number;
  /**
   * BAL-422 — the DENORMALISED aggregate, already PARSED to a number (the column is
   * `numeric(2,1)`, which Drizzle infers as `string`). `null` means NO REVIEWS, never 0.0 —
   * the card's `RatingBadge` null-gates on this and renders nothing.
   *
   * ⚠ THIS IS WHY THE COLUMNS ARE DENORMALISED AT ALL. Search returns a page of experts and
   * every row needs a rating; a per-expert aggregate here would be high fan-out on the
   * hottest path in the product. Do NOT "improve" this into a join on `reviews`.
   */
  ratingAverage: number | null;
  /** ENGAGEMENTS REVIEWED, not review rows — see the column docblock on `expert_profiles`. */
  ratingCount: number;
  languages: { name: string; flagEmoji: string | null }[];
  competencies: ExpertSearchCompetencyRow[];
}

export interface FacetCount {
  id: string;
  name: string;
  count: number;
}

// ── Timeframe boundaries (deterministic, computed in JS from now) ──

const DAY_MS = 24 * 60 * 60 * 1000;

const TIMEFRAME_DAYS: Record<NonNullable<ExpertSearchParams['timeframe']>, number> = {
  today: 1,
  '3days': 3,
  week: 7,
};

/**
 * Upper bound for a timeframe filter: `now + N days`. Returned as a Date so it
 * is bound as a parameter (no `now() + interval` raw SQL → deterministic).
 */
export function timeframeBoundary(
  timeframe: NonNullable<ExpertSearchParams['timeframe']>,
  now: Date
): Date {
  return new Date(now.getTime() + TIMEFRAME_DAYS[timeframe] * DAY_MS);
}

// ── Timeframe bands (ordering only, never filtering) ─────────────

/**
 * True for a bookable expert whose cached earliest slot falls after `now` and on or before
 * `boundary`. A slot already in the past is stale, so it never places an expert in the window.
 * The bounds are bound as an ISO string and cast to timestamptz: `ac.earliest_available_at` is a raw
 * SQL fragment (not a typed Drizzle column), so the Date needs an explicit encoder via the cast.
 * Requiring `bookable` keeps a stale cached slot from placing an expert who cannot be booked
 * inside the window.
 */
export function inWindowPredicate(boundary: Date, now: Date): SQL {
  return sql`(${expertProfiles.bookable} AND ac.earliest_available_at IS NOT NULL AND ac.earliest_available_at > ${now.toISOString()}::timestamptz AND ac.earliest_available_at <= ${boundary.toISOString()}::timestamptz)`;
}

/**
 * The band a timeframe assigns each result: 0 = bookable with a slot inside the window,
 * 1 = bookable but no slot inside it, 2 = not bookable.
 */
export function searchBandExpression(boundary: Date, now: Date): SQL {
  return sql`CASE WHEN ${inWindowPredicate(boundary, now)} THEN 0 WHEN ${expertProfiles.bookable} THEN 1 ELSE 2 END`;
}

/** The cached earliest slot, read only for a bookable expert so a stale slot never ranks anyone else. */
const bookableEarliest = sql`CASE WHEN ${expertProfiles.bookable} THEN ac.earliest_available_at END`;

// ── Query-shape and rating-floor helpers ─────────────────────────

/** Headline trigram and forward product-name trigram matching apply only to queries of at most this many tokens. */
export const SHORT_QUERY_MAX_TOKENS = 3;

/**
 * A product counts as mentioned in a query when `word_similarity(product, q)` reaches this.
 * A single long word shared with a product name scores about 0.58-0.72 ("case management"
 * against "Order Management"), while a whole-name mention scores 0.94 or higher, so 0.8
 * separates a genuine mention from an incidental shared word.
 */
const PRODUCT_MENTION_MIN_WORD_SIMILARITY = 0.8;

/**
 * Trims `q`, then true when it has at most `SHORT_QUERY_MAX_TOKENS` whitespace-separated tokens.
 * Gates the headline trigram and the forward product-name trigram; the name trigram applies to
 * every query length.
 */
export function isShortQuery(q: string): boolean {
  return q.trim().split(/\s+/).length <= SHORT_QUERY_MAX_TOKENS;
}

/**
 * The ONE "this rating counts" predicate for expert search: `proficiency >= SEARCH_MIN_PROFICIENCY`.
 * Takes a column reference because the aliased `es` subqueries cannot use the typed
 * `expert_competency` column (Postgres rejects the unaliased table name once it is aliased).
 */
function ratingCountsInSearch(proficiency: AnyColumn | SQL): SQL {
  return sql`${proficiency} >= ${SEARCH_MIN_PROFICIENCY}`;
}

// ── Pure helper: WHERE conditions ────────────────────────────────

/**
 * Build the array of WHERE conditions for a search. Pure — no DB access, no
 * `process.env`. Composition rules:
 *   - Base visibility: vertical + searchable + approved + a live owner (always). Owner
 *     liveness is `expertOwnerIsLive`, the same fragment the public profile and slot route
 *     use, so a soft-deleted, suspended or inactive owner is absent from results, the
 *     zero-results recount and (via `facetEligibilityConditions`) facet totals.
 *   - Filters: OR-within a facet (via `inArray` inside one `exists`), AND-across
 *     facets (each facet contributes one `exists` term combined by the caller's
 *     `and(...)`). Empty facet arrays are skipped (no invalid `IN ()`). Products and support
 *     types share ONE competency term carrying the rating floor, so a single rating row at or
 *     above `SEARCH_MIN_PROFICIENCY` must match both. Languages and industries are one term each.
 *   - A timeframe never filters: every searchable expert stays in the results and the
 *     timeframe only sets the band order (see `searchBandExpression`). Availability and
 *     bookability affect order, never membership.
 *   - Rate bounds exclude null-rate experts only when a bound is set.
 *   - Full-text match (only when `q` present): strict FTS @@ OR trigram fuzzy on the expert's
 *     name OR, for short queries only, trigram fuzzy on the headline OR a product name
 *     (counting only ratings at or above `SEARCH_MIN_PROFICIENCY`) similar to or mentioned in
 *     the query.
 *
 * NOTE: `expert_profiles` has NO `deleted_at` column — do NOT filter it here. The owner's
 * soft delete lives on `users` and is covered by `expertOwnerIsLive`.
 */
export function buildWhereConditions(params: ExpertSearchParams): SQL[] {
  const conditions: SQL[] = [
    eq(expertProfiles.verticalId, params.verticalId),
    eq(expertProfiles.searchable, true),
    isNotNull(expertProfiles.approvedAt),
    expertOwnerIsLive,
  ];

  // OR-within / AND-across facet filters via correlated EXISTS. Products and support types
  // share one competency term so a single rating row must satisfy both and the rating floor.
  if (params.productIds.length || params.supportTypeIds.length) {
    conditions.push(
      exists(
        db
          .select({ x: sql`1` })
          .from(expertCompetency)
          .where(
            and(
              eq(expertCompetency.expertProfileId, expertProfiles.id),
              params.productIds.length
                ? inArray(expertCompetency.productId, params.productIds)
                : undefined,
              params.supportTypeIds.length
                ? inArray(expertCompetency.supportTypeId, params.supportTypeIds)
                : undefined,
              ratingCountsInSearch(expertCompetency.proficiency)
            )
          )
      )
    );
  }

  if (params.languageIds.length) {
    conditions.push(
      exists(
        db
          .select({ x: sql`1` })
          .from(expertLanguages)
          .where(
            and(
              eq(expertLanguages.expertProfileId, expertProfiles.id),
              inArray(expertLanguages.languageId, params.languageIds)
            )
          )
      )
    );
  }

  if (params.industryIds.length) {
    conditions.push(
      exists(
        db
          .select({ x: sql`1` })
          .from(expertIndustries)
          .where(
            and(
              eq(expertIndustries.expertProfileId, expertProfiles.id),
              inArray(expertIndustries.industryId, params.industryIds)
            )
          )
      )
    );
  }

  // Rate bounds (per-minute cents). Null-rate experts excluded only when bounded.
  if (params.rateMinCents != null) {
    conditions.push(gte(expertProfiles.rateCents, params.rateMinCents));
  }
  if (params.rateMaxCents != null) {
    conditions.push(lte(expertProfiles.rateCents, params.rateMaxCents));
  }

  // Full-text match: strict FTS OR trigram fuzzy (name + headline) OR product match.
  // Only added when `q` is present — no per-product subquery on a wide-open browse.
  //
  // The headline trigram applies to short queries only (`isShortQuery`). Against a sentence,
  // `word_similarity(q, headline)` fires on a single shared word: "I need help with Slack
  // implementation" scored 0.378 against a headline that merely contained "implementations".
  // The name trigram applies to every query length: against a sentence
  // `word_similarity(q, name)` is about 0, and gating it would hide a four-token name such as
  // "Maria de la Cruz". Longer queries therefore match through FTS, name and product mention.
  //
  // Product match (ratings at or above `SEARCH_MIN_PROFICIENCY` only): the forward direction
  // `word_similarity(q, s.name) > 0.3` finds a typed product name ("sales clod") and applies to
  // short queries only, because one long shared word lifts it past 0.3 for a sentence ("help
  // with case management" scores 0.423 against "Order Management"). The reverse
  // `word_similarity(s.name, q) >= PRODUCT_MENTION_MIN_WORD_SIMILARITY` finds a product named
  // inside a query of any length. For "Slack" within a sentence the forward score is 0.162 and
  // the reverse score is 1.000.
  //
  // Fuzzy terms use `word_similarity(q, text) > 0.3` (NOT the whole-string `%`
  // operator): `%` compares the ENTIRE headline/product string to q, so any
  // multi-word headline ("Salesforce platform architect") scores far below the
  // 0.3 `%` threshold and a real typo ("salezforce") would never match. The
  // word-similarity form compares q against the best-matching word/extent, which
  // is what "fuzzy near-miss on a token" actually means. Note: word_similarity()
  // called as a FUNCTION (the explicit `> 0.3` predicate) is NOT accelerated by
  // gin_trgm_ops indexes — only the `<% / %>` operators are — so we deliberately
  // do not maintain trigram indexes for it; this fallback runs over the
  // base-visibility-narrowed candidate set.
  //
  // Name match (BAL-263): the stored search_vector is generated from headline(A)
  // + bio(B) only — the expert's NAME lives on `users` (joined as `u` in every
  // path that consumes these conditions) and is never in the vector. Match it
  // with trigram word_similarity over "first_name last_name": trigram is the
  // right matcher for proper nouns (handles a single typed token + minor typos),
  // whereas the `english` FTS config stems names poorly. Raw `u.first_name` /
  // `u.last_name` matches how this file already references `u.*` via sql.
  // FUTURE (scale): an optional `gin_trgm_ops` index on users.first_name /
  // last_name would accelerate this — skipped pre-PMF (word_similarity as a
  // function is not index-accelerated anyway; it runs over the narrowed set).
  const q = normalizeQuery(params.query);
  if (q) {
    const shortQuery = isShortQuery(q);
    const fuzzyHeadline = shortQuery
      ? sql`
        OR word_similarity(${q}, coalesce(${expertProfiles.headline}, '')) > 0.3`
      : sql``;
    const productTypedMatch = shortQuery ? sql`word_similarity(${q}, s.name) > 0.3 OR ` : sql``;
    conditions.push(
      sql`(
        ${expertProfiles.searchVector} @@ websearch_to_tsquery('english', ${q})${fuzzyHeadline}
        OR word_similarity(${q}, coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')) > 0.3
        OR EXISTS (
          SELECT 1 FROM ${expertCompetency} es
          JOIN ${products} s ON s.id = es.product_id
          WHERE es.expert_profile_id = ${expertProfiles.id}
            AND ${ratingCountsInSearch(sql`es.proficiency`)}
            AND (
              ${productTypedMatch}word_similarity(s.name, ${q}) >= ${PRODUCT_MENTION_MIN_WORD_SIMILARITY}
            )
        )
      )`
    );
  }

  return conditions;
}

// ── Pure helper: ORDER BY ────────────────────────────────────────

/**
 * Build the ORDER BY expression list per sort mode. Pure — no DB access. Every
 * sort appends `expert_profiles.id ASC` as a stable final tiebreaker so
 * pagination is deterministic.
 *
 * `band` is `searchBandExpression(...)` when a timeframe is set, else null. A non-null band leads
 * the list for every sort mode, so the timeframe groups the results and the chosen sort orders
 * within each band. Wherever a band applies, or the sort is `soonest`, the slot key is
 * `bookableEarliest`, so a stale cached slot never ranks an expert who cannot be booked. With no
 * timeframe and any other sort, the keys are unchanged from before bands existed.
 *
 * `best_match` references the `rank` relevance alias (0 when `q` absent → falls
 * through to the browse order: soonest, then most consultations).
 */
export function buildOrderBy(sort: ExpertSearchParams['sort'], band: SQL | null): SQL[] {
  const idTiebreaker = sql`${expertProfiles.id} ASC`;
  const leadingBand = band ? [sql`${band} ASC`] : [];
  const slot = band || sort === 'soonest' ? bookableEarliest : availabilityCacheEarliest;

  switch (sort) {
    case 'soonest':
      return [
        ...leadingBand,
        sql`${expertProfiles.bookable} DESC`,
        sql`${slot} ASC NULLS LAST`,
        sql`rank DESC NULLS LAST`,
        sql`consultation_count DESC`,
        idTiebreaker,
      ];

    case 'lowest_rate':
      return [...leadingBand, sql`${expertProfiles.rateCents} ASC NULLS LAST`, idTiebreaker];

    case 'most_experienced':
      return [
        ...leadingBand,
        sql`${expertProfiles.yearStartedSalesforce} ASC NULLS LAST`,
        sql`${expertProfiles.projectCountMin} DESC NULLS LAST`,
        sql`consultation_count DESC`,
        idTiebreaker,
      ];

    case 'best_match':
    default:
      return [
        ...leadingBand,
        sql`rank DESC NULLS LAST`,
        sql`${slot} ASC NULLS LAST`,
        sql`consultation_count DESC`,
        idTiebreaker,
      ];
  }
}

// ── Shared SQL fragments ─────────────────────────────────────────

/**
 * Correlated reference to `availability_cache.earliest_available_at` for the
 * expert currently in scope. The main query LEFT JOINs availability_cache, so
 * this column is selectable and sortable for every expert, cached slot or not.
 */
const availabilityCacheEarliest = sql`ac.earliest_available_at`;

/** Strip/normalize the free-text query; returns null when there is nothing to match. */
function normalizeQuery(query: string | undefined): string | null {
  const trimmed = query?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

/**
 * Relevance expression. A/B from the stored vector dominate; product names
 * participate via a real `setweight(..., 'C')` term over ratings that count in search
 * (`SEARCH_MIN_PROFICIENCY`), so a sub-floor product never boosts rank; for short queries a
 * small trigram bump keeps fuzzy-only hits above non-matches. A product named in the query
 * (`PRODUCT_MENTION_MIN_WORD_SIMILARITY`, counting the same ratings) adds a fixed 0.5 at any
 * query length, so a sentence naming a product ranks that product's experts above rows admitted
 * only by full-text matching on prose. Emits literal `0` when `q` is
 * absent (no FTS / product subquery runs at all).
 *
 * The headline bump follows the same `isShortQuery` gate as the WHERE clause, so a long
 * query's rank never depends on a term that cannot admit a row. The name term applies at
 * every query length, like its WHERE branch.
 *
 * Name term (BAL-263): the expert's NAME lives on `users` (joined as `u`), not
 * in the stored search_vector, so without an explicit term a perfect name match
 * never ranks. A plain fractional coefficient competes poorly with `ts_rank` — a
 * headline hit's ts_rank alone can exceed it (the original 0.5 lost to a
 * headline ts_rank in testing). So a STRONG name match (trigram word_similarity
 * > 0.5 — i.e. a near-exact first/last/full name) instead gets a large fixed
 * lead (+10) that decisively outranks any topical headline/product score (those
 * terms sum to well under 10 for real profile text), making "type a person's
 * name → that person tops the list" hold deterministically. A non-name query
 * won't clear the 0.5 threshold against a distinct name, so topical ranking is
 * left untouched (the boost is 0 below threshold).
 */
export function relevanceExpression(q: string | null): SQL {
  if (!q) return sql`0`;
  const headlineBump = isShortQuery(q)
    ? sql`
    + 0.1 * word_similarity(${q}, coalesce(${expertProfiles.headline}, ''))`
    : sql``;
  return sql`(
    ts_rank(${expertProfiles.searchVector}, websearch_to_tsquery('english', ${q}))
    + COALESCE((
        SELECT MAX(ts_rank(setweight(to_tsvector('english', s.name), 'C'),
                           websearch_to_tsquery('english', ${q})))
               + (CASE
                    WHEN MAX(word_similarity(s.name, ${q})) >= ${PRODUCT_MENTION_MIN_WORD_SIMILARITY}
                    THEN 0.5
                    ELSE 0
                  END)
        FROM ${expertCompetency} es JOIN ${products} s ON s.id = es.product_id
        WHERE es.expert_profile_id = ${expertProfiles.id}
          AND ${ratingCountsInSearch(sql`es.proficiency`)}
      ), 0)${headlineBump}
    + (CASE
         WHEN word_similarity(${q}, coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')) > 0.5
         THEN 10
         ELSE 0
       END)
  )`;
}

/** Per-row languages aggregation (avoids N+1) via correlated json_agg. */
const languagesJsonExpression = sql<{ name: string; flagEmoji: string | null }[]>`COALESCE((
  SELECT json_agg(json_build_object('name', l.name, 'flagEmoji', l.flag_emoji)
                  ORDER BY l.name)
  FROM ${expertLanguages} el JOIN ${languages} l ON l.id = el.language_id
  WHERE el.expert_profile_id = ${expertProfiles.id}
), '[]'::json)`;

// ── Internal: visibility predicate for facet counts ──────────────

/**
 * Base eligibility predicate for facet counts: base visibility (incl. a live owner).
 * Selection-INDEPENDENT — never narrowed by `q` or facet selections.
 */
function facetEligibilityConditions(verticalId: string): SQL[] {
  return [
    eq(expertProfiles.verticalId, verticalId),
    eq(expertProfiles.searchable, true),
    isNotNull(expertProfiles.approvedAt),
    expertOwnerIsLive,
  ];
}

function toFacet(r: { id: string; name: string; count: number }): FacetCount {
  return { id: r.id, name: r.name, count: Number(r.count) };
}

// ── Internal: shape of the raw search SELECT ─────────────────────

/**
 * The row shape returned by the main search SELECT. Declared explicitly because
 * the raw `sql` joins (users/agencies/availability_cache) erase Drizzle's
 * inferred join typing — this keeps the mapper fully typed.
 */
interface SearchSelectRow {
  id: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  countryCode: string | null;
  headline: string | null;
  bio: string | null;
  rateCents: number | null;
  earliestAvailableAt: Date | null;
  bookable: boolean;
  availableForWork: boolean;
  isSalesforceMvp: boolean;
  isSalesforceCta: boolean;
  isCertifiedTrainer: boolean;
  yearStartedSalesforce: number | null;
  agencyName: string | null;
  agencyLogoUrl: string | null;
  consultationCount: number;
  /** ⚠ RAW `numeric` ⇒ a STRING off the driver. Parsed into `ExpertSearchRow` below. */
  ratingAverage: string | null;
  ratingCount: number;
  languages: { name: string; flagEmoji: string | null }[];
  rank: number;
  totalCount: number;
  bookableTotal: number;
  inWindowTotal: number;
}

// ── Internal: per-expert products for the result page ──────────────

/**
 * Fetch the competencies for a page of experts in ONE query (join
 * expert_competency → products → support_types), grouped in JS into
 * `ExpertSearchCompetencyRow[]` per expert and ordered proficiency-desc. Returns
 * an empty map for an empty input (no query issued) so the hot path stays a
 * single round-trip when there are no rows. The web orders/limits to 4 in the
 * card, so we just return the expert's competencies proficiency-desc here.
 */
async function fetchProductsByExpert(
  expertProfileIds: string[]
): Promise<Map<string, ExpertSearchCompetencyRow[]>> {
  const byExpert = new Map<string, ExpertSearchCompetencyRow[]>();
  if (expertProfileIds.length === 0) return byExpert;

  const rows = await db
    .select({
      expertProfileId: expertCompetency.expertProfileId,
      productId: expertCompetency.productId,
      productName: products.name,
      supportTypeSlug: supportTypes.slug,
      proficiency: expertCompetency.proficiency,
    })
    .from(expertCompetency)
    .innerJoin(products, eq(products.id, expertCompetency.productId))
    .innerJoin(supportTypes, eq(supportTypes.id, expertCompetency.supportTypeId))
    .where(inArray(expertCompetency.expertProfileId, expertProfileIds))
    .orderBy(desc(expertCompetency.proficiency));

  for (const row of rows) {
    const list = byExpert.get(row.expertProfileId) ?? [];
    list.push({
      productId: row.productId,
      productName: row.productName,
      supportTypeSlug: row.supportTypeSlug,
      proficiency: row.proficiency,
    });
    byExpert.set(row.expertProfileId, list);
  }

  return byExpert;
}

// ── Repository ───────────────────────────────────────────────────

export const expertSearchRepository = {
  /** Resolve a vertical slug to its id. Returns null if not found (route → 400). */
  async resolveVerticalId(slug: string): Promise<string | null> {
    const row = await db.query.verticals.findFirst({
      where: eq(verticals.slug, slug),
      columns: { id: true },
    });
    return row?.id ?? null;
  },

  /**
   * Ranked, paginated rows plus whole-result-set counts. Single query using window counts for a
   * snapshot-consistent `total`, `bookableCount` and `inWindowTotal` vs the returned page. LEFT
   * JOINs availability_cache so earliest_available_at is selectable for the mapper, the bands and
   * the `soonest` sort.
   *
   * `inWindowTotal` is the band-0 count (bookable with a slot inside the timeframe) and is null
   * when no timeframe is set. A timeframe orders the results and never removes anyone.
   */
  async search(params: ExpertSearchParams): Promise<{
    rows: ExpertSearchRow[];
    total: number;
    bookableCount: number;
    inWindowTotal: number | null;
  }> {
    const q = normalizeQuery(params.query);
    const conditions = buildWhereConditions(params);
    const boundary = params.timeframe ? timeframeBoundary(params.timeframe, params.now) : null;
    const band = boundary ? searchBandExpression(boundary, params.now) : null;
    const orderBy = buildOrderBy(params.sort, band);
    const inWindowCount = (): SQL<number> =>
      boundary
        ? sql<number>`count(*) FILTER (WHERE ${inWindowPredicate(boundary, params.now)})`
        : sql<number>`0`;

    const rows = (await db
      .select({
        id: expertProfiles.id,
        username: expertProfiles.username,
        firstName: sql<string | null>`u.first_name`,
        lastName: sql<string | null>`u.last_name`,
        avatarUrl: sql<string | null>`u.avatar_url`,
        countryCode: sql<string | null>`u.country_code`,
        headline: expertProfiles.headline,
        bio: expertProfiles.bio,
        rateCents: expertProfiles.rateCents,
        earliestAvailableAt: sql<Date | null>`ac.earliest_available_at`,
        bookable: expertProfiles.bookable,
        availableForWork: expertProfiles.availableForWork,
        isSalesforceMvp: expertProfiles.isSalesforceMvp,
        isSalesforceCta: expertProfiles.isSalesforceCta,
        isCertifiedTrainer: expertProfiles.isCertifiedTrainer,
        yearStartedSalesforce: expertProfiles.yearStartedSalesforce,
        agencyName: sql<string | null>`ag.name`,
        agencyLogoUrl: sql<string | null>`ag.logo_url`,
        consultationCount: sql<number>`${consultationCountExpression}::int`.as(
          'consultation_count'
        ),
        // BAL-422 — DENORMALISED, so this is two plain column reads on a row we already have,
        // not a per-expert aggregate on the hot path. That is the entire reason they exist.
        ratingAverage: expertProfiles.ratingAverage,
        ratingCount: expertProfiles.ratingCount,
        languages: languagesJsonExpression,
        rank: relevanceExpression(q).as('rank'),
        totalCount: sql<number>`count(*) OVER ()`.as('total_count'),
        bookableTotal: sql<number>`count(*) FILTER (WHERE ${expertProfiles.bookable}) OVER ()`.as(
          'bookable_total'
        ),
        inWindowTotal: boundary
          ? sql<number>`count(*) FILTER (WHERE ${inWindowPredicate(boundary, params.now)}) OVER ()`.as(
              'in_window_total'
            )
          : sql<number>`0`.as('in_window_total'),
      })
      .from(expertProfiles)
      .innerJoin(sql`users u`, sql`u.id = ${expertProfiles.userId}`)
      .leftJoin(sql`agencies ag`, sql`ag.id = ${expertProfiles.agencyId}`)
      .leftJoin(sql`availability_cache ac`, sql`ac.expert_profile_id = ${expertProfiles.id}`)
      .where(and(...conditions))
      .orderBy(...orderBy)
      .limit(params.pageSize)
      .offset((params.page - 1) * params.pageSize)) as unknown as SearchSelectRow[];

    // The window counts ride on the returned rows, so a page entirely beyond the result set
    // (zero rows) carries none. Fall back to a dedicated COUNT for that case so the counts stay
    // correct (e.g. page 4 of a 5-row set).
    const [first] = rows;
    let total = first ? Number(first.totalCount) : 0;
    let bookableCount = first ? Number(first.bookableTotal) : 0;
    let inWindowTotal = first ? Number(first.inWindowTotal) : 0;
    if (!first) {
      const [countRow] = (await db
        .select({
          total: sql<number>`count(*)::int`,
          bookable: sql<number>`(count(*) FILTER (WHERE ${expertProfiles.bookable}))::int`,
          inWindow: sql<number>`(${inWindowCount()})::int`,
        })
        .from(expertProfiles)
        .innerJoin(sql`users u`, sql`u.id = ${expertProfiles.userId}`)
        .leftJoin(sql`availability_cache ac`, sql`ac.expert_profile_id = ${expertProfiles.id}`)
        .where(and(...conditions))) as Array<{ total: number; bookable: number; inWindow: number }>;
      total = Number(countRow?.total ?? 0);
      bookableCount = Number(countRow?.bookable ?? 0);
      inWindowTotal = Number(countRow?.inWindow ?? 0);
    }

    // Per-expert competencies for the page (one extra query; skipped when the
    // page is empty). Grouped in JS into ExpertSearchCompetencyRow[] per expert,
    // joining the product name + support-type slug and ordered proficiency-desc.
    const expertIds = rows.map((r) => r.id);
    const productsByExpert = await fetchProductsByExpert(expertIds);

    const mapped: ExpertSearchRow[] = rows.map((r: SearchSelectRow) => ({
      id: r.id,
      username: r.username,
      firstName: r.firstName,
      lastName: r.lastName,
      avatarUrl: r.avatarUrl,
      countryCode: r.countryCode,
      headline: r.headline,
      bio: r.bio,
      rateCents: r.rateCents,
      earliestAvailableAt: r.earliestAvailableAt ? new Date(r.earliestAvailableAt) : null,
      bookable: r.bookable,
      availableForWork: r.availableForWork,
      isSalesforceMvp: r.isSalesforceMvp,
      isSalesforceCta: r.isSalesforceCta,
      isCertifiedTrainer: r.isCertifiedTrainer,
      yearStartedSalesforce: r.yearStartedSalesforce,
      agencyName: r.agencyName,
      agencyLogoUrl: r.agencyLogoUrl,
      consultationCount: Number(r.consultationCount),
      // ⚠ `numeric` ⇒ a STRING off the driver ('4.3'). ONE parse, the shared one — never
      // `Number(...)` inline, and never a `::float8` cast in the projection.
      ratingAverage: parseRatingAverage(r.ratingAverage),
      ratingCount: r.ratingCount,
      languages: (r.languages ?? []).map((l: { name: string; flagEmoji: string | null }) => ({
        name: l.name,
        flagEmoji: l.flagEmoji,
      })),
      competencies: productsByExpert.get(r.id) ?? [],
    }));

    return { rows: mapped, total, bookableCount, inWindowTotal: boundary ? inWindowTotal : null };
  },

  /**
   * Selection-INDEPENDENT product and support-type totals (one GROUP BY per facet group).
   * Respects base visibility ONLY — EXCLUDES `q`, the timeframe and all facet
   * selections, so the result depends solely on `verticalId`.
   * `count(DISTINCT expert_profile_id)` prevents double-counting an expert with
   * multiple competencies mapping to one facet value. Totals count only ratings at or above
   * `SEARCH_MIN_PROFICIENCY`, so a single option's count equals the result count for
   * selecting it. Language totals are result-scoped instead: see `languageFacetCounts`.
   */
  async facetCounts(verticalId: string): Promise<{
    products: FacetCount[];
    supportTypes: FacetCount[];
  }> {
    const eligibleSet = db
      .select({ id: expertProfiles.id })
      .from(expertProfiles)
      .where(and(...facetEligibilityConditions(verticalId)));

    const [productRows, supportTypeRows] = await Promise.all([
      db
        .select({
          id: products.id,
          name: products.name,
          count: sql<number>`count(DISTINCT ${expertCompetency.expertProfileId})::int`,
        })
        .from(expertCompetency)
        .innerJoin(products, eq(products.id, expertCompetency.productId))
        .where(
          and(
            inArray(expertCompetency.expertProfileId, eligibleSet),
            ratingCountsInSearch(expertCompetency.proficiency)
          )
        )
        .groupBy(products.id, products.name),

      db
        .select({
          id: supportTypes.id,
          name: supportTypes.name,
          count: sql<number>`count(DISTINCT ${expertCompetency.expertProfileId})::int`,
        })
        .from(expertCompetency)
        .innerJoin(supportTypes, eq(supportTypes.id, expertCompetency.supportTypeId))
        .where(
          and(
            inArray(expertCompetency.expertProfileId, eligibleSet),
            ratingCountsInSearch(expertCompetency.proficiency)
          )
        )
        .groupBy(supportTypes.id, supportTypes.name),
    ]);

    return {
      products: productRows.map(toFacet),
      supportTypes: supportTypeRows.map(toFacet),
    };
  },

  /**
   * Result-scoped language totals: the languages spoken by the experts that match `params`,
   * so the filter offers only languages that are in the results. Every filter applies
   * EXCEPT the language selection itself. Languages are OR-within, so after picking Polish
   * the other languages in the result set stay on offer to widen the search. A selected
   * language is always returned, with count 0 when no matching expert speaks it, so its
   * pill stays visible for the user to deselect. Pagination and sort do not affect it.
   * Ordered by the curated `languages.sort_order`, then name, so the pill order is stable.
   */
  async languageFacetCounts(params: ExpertSearchParams): Promise<FacetCount[]> {
    const conditions = buildWhereConditions({ ...params, languageIds: [] });

    // Same `users u` join as `search`: the conditions reference that alias.
    const matchedSet = db
      .select({ id: expertProfiles.id })
      .from(expertProfiles)
      .innerJoin(sql`users u`, sql`u.id = ${expertProfiles.userId}`)
      .where(and(...conditions));

    const spokenInResults = isNotNull(expertLanguages.expertProfileId);

    const rows = await db
      .select({
        id: languages.id,
        name: languages.name,
        count: sql<number>`count(DISTINCT ${expertLanguages.expertProfileId})::int`,
      })
      .from(languages)
      .leftJoin(
        expertLanguages,
        and(
          eq(expertLanguages.languageId, languages.id),
          inArray(expertLanguages.expertProfileId, matchedSet)
        )
      )
      .where(
        params.languageIds.length
          ? or(spokenInResults, inArray(languages.id, params.languageIds))
          : spokenInResults
      )
      .groupBy(languages.id, languages.name, languages.sortOrder)
      .orderBy(languages.sortOrder, languages.name);

    return rows.map(toFacet);
  },
};
