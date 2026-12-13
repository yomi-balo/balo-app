/**
 * Canonical, enriched expert-search result DTO. OWNED by this endpoint.
 *
 * `apps/api` MUST NOT import from `apps/web`. The on-disk web `ExpertCardData`
 * (`apps/web/src/components/expert/expert-card.types.ts`) is the UN-enriched type
 * and lacks `nextAvailableAt/languages/agency/distinctions/countryCode`
 * (BAL-245 enrichment unmerged). This endpoint therefore owns the canonical
 * enriched result DTO, named `ExpertSearchResult` (a distinct name — NOT
 * `ExpertCardData` — because it is a superset and the web type is mid-migration).
 * BAL-245 reconciles the web `ExpertCardData` to match this shape later (and may
 * then promote it to `packages/shared`).
 */

export interface ExpertSearchLanguage {
  name: string;
  flagEmoji: string | null;
}

/** `null` when the expert has no agency. */
export interface ExpertSearchAgency {
  name: string;
  logoUrl: string | null;
}

export interface ExpertSearchDistinctions {
  isSalesforceMvp: boolean;
  isSalesforceCta: boolean;
  isCertifiedTrainer: boolean;
}

/** One expert_competency row, flattened with the product name + support-type slug. */
export interface ExpertSearchCompetency {
  productId: string;
  productName: string;
  supportTypeSlug: string;
  proficiency: number;
}

export interface ExpertSearchResult {
  /** expert_profiles.id */
  id: string;
  /** for profile linking by BAL-247 */
  username: string | null;
  /** [firstName, lastName].filter(Boolean).join(' '); fallback username, else '' */
  name: string;
  /** users.avatar_url */
  avatarUrl: string | null;
  /** expert_profiles.headline */
  headline: string | null;
  /** expert_profiles.bio */
  bio: string | null;
  /** users.country_code */
  countryCode: string | null;
  /**
   * CLIENT ALL-IN rate per minute, in dollars, **Balo service fee INCLUDED** — computed at
   * `DEFAULT_BALO_FEE_BPS` by `publicDisplayRatePerMinute` (`@balo/shared/pricing`), NOT a bare
   * `rate_cents / 100` (BAL-493 / D1: that published a rate lower than the client is charged).
   *
   * ⚠ A **"FROM" FIGURE.** The fee is session/engagement grain — there is no per-expert fee
   * column — so a session opened at a non-default fee charges differently. Render it as
   * "From A$…/min", never as an exact promise.
   *
   * `null` if `rate_cents` is null; `0` stays `0`.
   */
  rate: number | null;
  /**
   * `expert_profiles.bookable` (ADR-1065): calendar, availability and phone all hold. A
   * searchable expert who is not bookable is listed with a Message CTA instead of Book a call.
   */
  bookable: boolean;
  /** earliest_available_at ISO 8601; null when the expert has no cached slot */
  nextAvailableAt: string | null;
  /** expert_profiles.available_for_work: false while the expert has paused new work. */
  availableForWork: boolean;
  /** expert_languages join (name, flagEmoji) */
  languages: ExpertSearchLanguage[];
  /** { name, logoUrl } or null */
  agency: ExpertSearchAgency | null;
  distinctions: ExpertSearchDistinctions;
  /**
   * `expert_profiles.rating_average` — the DENORMALISED average of PER-ENGAGEMENT averages
   * (BAL-422), already parsed to a number by the repository.
   *
   * ⚠ `null` MEANS "NO REVIEWS", AND IS NOT 0.0. The scale starts at 1, so a zero would be a
   * fabricated rating, not a bad one. Every consumer null-gates on THIS field — never on
   * `ratingCount` — and renders nothing when it is null.
   *
   * ⚠ NEVER SHOW THIS WITHOUT `ratingCount`. An average with no denominator reads as
   * settled evidence when it may rest on a single engagement; the two travel together on
   * every surface (BAL-422 acceptance criterion).
   */
  rating: number | null;
  /**
   * `expert_profiles.rating_count` — ENGAGEMENTS REVIEWED, **not** review rows. A 5-member
   * company reviewing one engagement contributes 1 here, not 5 (one engagement, one vote).
   * `0` whenever `rating` is null.
   */
  ratingCount: number;
  /** now.getFullYear() - year_started_salesforce; null if unset */
  yearsExperience: number | null;
  /** proxy: confirmed, non-deleted consultations; degrades to 0 */
  consultationCount: number;
  /** expert_competency, proficiency-desc; powers the "Top expert in" pills */
  competencies: ExpertSearchCompetency[];
}

/** Array of objects with the display name (NOT a bare `Record<string, number>`). */
export interface FacetCount {
  id: string;
  name: string;
  count: number;
}

export interface ExpertSearchResponse {
  experts: ExpertSearchResult[];
  total: number;
  facetCounts: {
    /** per products.id */
    products: FacetCount[];
    /** per support_types.id */
    supportTypes: FacetCount[];
    /** per languages.id */
    languages: FacetCount[];
  };
  /**
   * How many results fall in the timeframe's first band: bookable experts with a cached slot on or
   * before the boundary. Those lead the list, so positions below this count are the in-window
   * section. `null` when no timeframe is set (no bands apply).
   */
  inWindowTotal: number | null;
}
