import { loggedFetch } from '@/lib/logging/fetch-wrapper';
import { filtersToSearchRequest, type SearchFilters, type SearchRequest } from './filters';

/**
 * The single data-fetch seam for Expert Search. The page server component reads
 * `searchParams`, parses them to `SearchFilters`, and calls `searchExperts` —
 * which does a server-side `fetch()` of the Fastify `GET /experts/search` route.
 *
 * Going through the route (not the repo) keeps a single owner of the search
 * contract: rate-limiting by IP, Redis facet caching, server analytics
 * (`search_performed` / `search_zero_results`), `Cache-Control`, and vertical-slug
 * resolution all live there. Calling the repo directly would bypass them.
 *
 * All page state tests mock THIS module:
 *   vi.mock('@/lib/search/search-data', () => ({ searchExperts: vi.fn() }))
 */

// ── Web mirror of apps/api/src/routes/experts/types.ts ────────────────
// Cross-app import is forbidden, so these mirror the API interfaces field-for-
// field. Mirror — do not re-derive.

export interface ExpertSearchLanguageDTO {
  name: string;
  flagEmoji: string | null;
}

/** `null` when the expert has no agency. */
export interface ExpertSearchAgencyDTO {
  name: string;
  logoUrl: string | null;
}

export interface ExpertSearchDistinctionsDTO {
  isSalesforceMvp: boolean;
  isSalesforceCta: boolean;
  isCertifiedTrainer: boolean;
}

/** One expert_competency row, flattened with the product name + support-type slug. */
export interface ExpertSearchCompetencyDTO {
  productId: string;
  productName: string;
  supportTypeSlug: string;
  proficiency: number;
}

export interface ExpertSearchResultDTO {
  id: string;
  username: string | null;
  name: string;
  avatarUrl: string | null;
  headline: string | null;
  bio: string | null;
  countryCode: string | null;
  /**
   * CLIENT ALL-IN rate per minute, in dollars, **Balo service fee INCLUDED** — the API applies
   * `publicDisplayRatePerMinute` (`@balo/shared/pricing`) at `DEFAULT_BALO_FEE_BPS` in
   * `routes/experts/mapper.ts`; this mirror must NOT re-apply it (BAL-493 / D1).
   *
   * ⚠ A **"FROM" FIGURE.** The fee is session/engagement grain — there is no per-expert fee
   * column — so a session opened at a non-default fee charges differently. Render it as
   * "From A$…/min", never as an exact promise.
   *
   * `null` if the rate is unset; `0` stays `0`.
   */
  rate: number | null;
  /** ISO 8601; `null` when there is no cached slot. Read only when `bookable`. */
  nextAvailableAt: string | null;
  /**
   * Profile, rate, calendar, availability and a verified mobile are all in place (ADR-1065).
   * Decides Book a call versus Message; a cached `nextAvailableAt` never overrides it.
   */
  bookable: boolean;
  /**
   * False when the expert has paused new work. A paused expert stays searchable (their profile
   * and existing work carry on) but takes no new bookings, requests or invites.
   */
  availableForWork: boolean;
  languages: ExpertSearchLanguageDTO[];
  agency: ExpertSearchAgencyDTO | null;
  distinctions: ExpertSearchDistinctionsDTO;
  /**
   * The expert's average rating (BAL-422), or `null` for NO REVIEWS.
   *
   * ⚠ `null` IS NOT 0.0 — the scale starts at 1, so a zero would be fabricated. `RatingBadge`
   * null-gates on this field and renders nothing when it is null. Never show it without
   * `ratingCount`.
   */
  rating: number | null;
  /** ENGAGEMENTS REVIEWED, not review rows (one engagement, one vote). `0` when unrated. */
  ratingCount: number;
  yearsExperience: number | null;
  consultationCount: number;
  /** expert_competency, proficiency-desc; powers the "Top expert in" pills. */
  competencies: ExpertSearchCompetencyDTO[];
}

export interface FacetCountDTO {
  id: string;
  name: string;
  count: number;
}

export interface ExpertSearchResponseDTO {
  experts: ExpertSearchResultDTO[];
  total: number;
  facetCounts: {
    products: FacetCountDTO[];
    supportTypes: FacetCountDTO[];
    languages: FacetCountDTO[];
  };
  /**
   * Experts bookable with a slot inside the chosen timeframe, across all pages; they lead the
   * list. `null` when no timeframe is set. A timeframe orders the results and never removes
   * anyone from them.
   */
  inWindowTotal: number | null;
}

// Matches the seed-action precedent (apps/web/src/app/dev/_actions/seed.ts).
const API_BASE_URL =
  process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3002';

/**
 * Build the querystring for `GET /experts/search`. Arrays use repeated keys; empty
 * arrays and undefined params are omitted (the API treats absent === `[]`).
 */
function buildQueryString(request: SearchRequest): string {
  const params = new URLSearchParams();

  if (request.q !== undefined) params.set('q', request.q);
  for (const id of request.products) params.append('products', id);
  for (const id of request.supportTypes) params.append('supportTypes', id);
  for (const id of request.languages) params.append('languages', id);
  if (request.timeframe !== undefined) params.set('timeframe', request.timeframe);
  if (request.rateMin !== undefined) params.set('rateMin', String(request.rateMin));
  if (request.rateMax !== undefined) params.set('rateMax', String(request.rateMax));
  params.set('vertical', request.vertical);
  params.set('sort', request.sort);
  params.set('page', String(request.page));
  params.set('pageSize', String(request.pageSize));

  return params.toString();
}

export async function searchExperts(filters: SearchFilters): Promise<ExpertSearchResponseDTO> {
  const request = filtersToSearchRequest(filters);
  const qs = buildQueryString(request);

  const response = await loggedFetch(`${API_BASE_URL}/experts/search?${qs}`, {
    service: 'expert-search',
    method: 'GET',
    // Align with the API's Cache-Control max-age=30. `next` is part of Next.js's
    // global RequestInit augmentation, which loggedFetch's FetchOptions extends.
    next: { revalidate: 30 },
  });

  if (!response.ok) {
    throw new Error(`expert-search request failed with status ${response.status}`);
  }

  return (await response.json()) as ExpertSearchResponseDTO;
}
