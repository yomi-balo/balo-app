/**
 * BAL-493 — the marketing HOME PAGE's CLIENT event family (the logged-out `/` surface).
 *
 * ⚠ Deliberately SEPARATE from `MARKETING_EVENTS` (`./marketing.ts`), which is the marketing
 * CHROME's family. `MARKETING_SURFACES = ['header','mobile_menu']` is the chrome's vocabulary,
 * types all three of its events and is pinned by an exact-tuple test; widening it with page
 * sections would retroactively change what a historical `marketing_nav_clicked{surface}` means.
 * The thirteen events below are page-CONTENT events with entirely different property shapes — they
 * share nothing with the chrome family but a word. `marketing.ts:2-8` sets this precedent
 * explicitly for its own split from `nav.ts`, for exactly this "do not widen a pinned tuple"
 * reason.
 *
 * Values all carry the `marketing_home_` prefix, so the family's guard regex is
 * `/^marketing_home_[a-z]+(_[a-z]+)*$/`.
 *
 * PRIVACY: the hero search emits `query_length`, NEVER the query text (the discipline
 * `composer-analytics.ts` already states verbatim). Product values are public taxonomy NAMES,
 * not UUIDs — a UUID is unreadable in PostHog, and taxonomy terms are non-sensitive and
 * valuable for supply recruiting. `expert_id` is an internal uuid already emitted by
 * `search_result_clicked` and `expert_profile_viewed`.
 */

/**
 * ⚠ THE CANONICAL SECTION TUPLE — it doubles as the page's SECTION ANCHOR IDS. Each home tree
 * renders `id={section}` from this same tuple that types `section_viewed`, so a rendered
 * anchor and an analytics value cannot drift (the discipline `marketing-nav.ts` applies to
 * `MARKETING_NAV_LINKS`). Anchors are per tree: the v3 tree renders the first nine, the v4 tree
 * renders its own `V4_SECTIONS` subset (which adds `value`, `why`, `packages` and `paths`).
 */
export const MARKETING_HOME_SECTIONS = [
  'hero',
  'proof',
  'ways',
  'how-it-works',
  'experts',
  'pricing',
  'for-experts',
  'testimonials',
  'final',
  'value',
  'why',
  'packages',
  'paths',
] as const;
export type MarketingHomeSection = (typeof MARKETING_HOME_SECTIONS)[number];

/**
 * Where on the home page a CTA was activated.
 *
 * ⚠ THREE PLACEMENTS ARE DELIBERATELY ABSENT, and the omissions are load-bearing:
 *
 * - `'nav'` — the header is `MarketingHeader`, which already dispatches through
 *   `useMarketingTracking`, "the ONE dispatch point for the marketing chrome's three events".
 *   A nav-placement `cta_clicked` would be a SECOND event for ONE click.
 *   `MARKETING_EVENTS.NAV_CLICKED` already answers "which nav link drove the click".
 *   Pinned by a `not.toContain('nav')` assertion in this file's guard test.
 * - `'hero'` — the hero's two CTAs (consultation search submit, project mode submit) each have
 *   their own richer event (`HERO_SEARCH_SUBMITTED`, `HERO_PROJECT_CTA_CLICKED`). No emitter
 *   uses this placement.
 * - `'pricing'` — the pricing section has no CTA at all, and this ticket does not invent one.
 *
 * Shipping a declared-never-emitted value is only justified when a DESTINATION is coming (as
 * with `MARKETING_NAV_LINKS`' two `TODO(MJ)` link keys). It is not, here: EVERY member of this
 * union has exactly ONE live emitting section PER `home_version` TREE. `ways` and `band` are
 * v3-only; `how-it-works`, `packages` and `paths` are v4-only; `experts` and `final` are emitted
 * by both trees, distinguished by `home_version`.
 */
export const MARKETING_HOME_CTA_PLACEMENTS = [
  'ways',
  'experts',
  'band',
  'final',
  'how-it-works',
  'packages',
  'paths',
] as const;
export type MarketingHomeCtaPlacement = (typeof MARKETING_HOME_CTA_PLACEMENTS)[number];

/**
 * BAL-715 — which home tree emitted an event: `'v3'` is today's home (served at `/v3`), `'v4'` is
 * the project-led home at `/`. Type-only (no value tuple), so `setup.mocks.ts` is unchanged.
 * `/v2` emits no `marketing_home_*` events, so the union has no `'v2'`.
 */
export type MarketingHomeVersion = 'v3' | 'v4';

/** BAL-715 — which control moved the testimonial carousel: the prev/next buttons or a pagination dot. */
export type MarketingHomeTestimonialControl = 'prev' | 'next' | 'dot';

/** Which of the hero's two parallax bench rows a product tile sits in. */
export const MARKETING_HOME_BENCH_ROWS = ['a', 'b'] as const;
export type MarketingHomeBenchRow = (typeof MARKETING_HOME_BENCH_ROWS)[number];

/** Which hero control put a product into (or out of) the search selection. */
export const MARKETING_HOME_PRODUCT_SOURCES = ['facet', 'chip'] as const;
export type MarketingHomeProductSource = (typeof MARKETING_HOME_PRODUCT_SOURCES)[number];

/** Which of a spotlight card's CTAs was taken: Book for a bookable expert, Message for one who isn't. */
export const MARKETING_HOME_SPOTLIGHT_ACTIONS = ['profile', 'book', 'message'] as const;
export type MarketingHomeSpotlightAction = (typeof MARKETING_HOME_SPOTLIGHT_ACTIONS)[number];

/**
 * BAL-582 — the hero's sentence-toggle state. The server always renders `'consultation'`;
 * `'project'` is a client-only hydration state. Type-only (no value tuple): nothing needs to
 * iterate this union, so it stays out of `setup.ts`'s value mock.
 */
export type MarketingHomeHeroMode = 'consultation' | 'project';

/** BAL-582 — what caused a hero mode change: the two toggle controls, the nudge CTA, or `?intent=project` on load. */
export type MarketingHomeHeroModeSource = 'phrase' | 'tail' | 'nudge' | 'url';

/**
 * BAL-582 — the hero's INTENDED seed target, computed from the typed query alone: any non-blank
 * query seeds the panel's describe box. Not applied provenance: a search that continues the draft
 * (the same search reopened) skips what the draft already holds, so this records what the hero
 * meant to seed, not what actually landed.
 */
export type MarketingHomeProjectSeedTarget = 'describe' | 'none';

/** BAL-582 — which hero surface fired `HERO_PROJECT_CTA_CLICKED`: the
 * project-mode search form's own submit, or the intent nudge's CTA. */
export type MarketingHomeProjectCtaSource = 'submit' | 'nudge';

export const MARKETING_HOME_EVENTS = {
  /** The hero search form was submitted (the page's primary client funnel entry). */
  HERO_SEARCH_SUBMITTED: 'marketing_home_hero_search_submitted',
  /** The hero's product-selector popover was opened. */
  HERO_FACET_OPENED: 'marketing_home_hero_facet_opened',
  /** A product was added to or removed from the hero selection. */
  HERO_PRODUCT_TOGGLED: 'marketing_home_hero_product_toggled',
  /** One of the 18 bench tiles was activated. */
  PRODUCT_TILE_CLICKED: 'marketing_home_product_tile_clicked',
  /** A spotlight expert card's profile, book or message CTA was activated. */
  SPOTLIGHT_EXPERT_CLICKED: 'marketing_home_spotlight_expert_clicked',
  /** A page CTA was activated. See the placement union's omission notes. */
  CTA_CLICKED: 'marketing_home_cta_clicked',
  /** A section scrolled into view (one-shot per section, per page view). */
  SECTION_VIEWED: 'marketing_home_section_viewed',
  /** BAL-582 — the hero's mode toggle changed: phrase, tail, nudge CTA, or `?intent=project`. */
  HERO_MODE_CHANGED: 'marketing_home_hero_mode_changed',
  /** BAL-582 — the project intent nudge became visible (debounced; false→true only). */
  PROJECT_NUDGE_SHOWN: 'marketing_home_project_nudge_shown',
  /** BAL-582 — the project intent nudge's CTA was activated. */
  PROJECT_NUDGE_CLICKED: 'marketing_home_project_nudge_clicked',
  /** BAL-582 — the project intent nudge was dismissed. */
  PROJECT_NUDGE_DISMISSED: 'marketing_home_project_nudge_dismissed',
  /** BAL-582 — the hero's project-mode submit or the nudge CTA opened the context-free panel. */
  HERO_PROJECT_CTA_CLICKED: 'marketing_home_hero_project_cta_clicked',
  /** BAL-715 — the v4 testimonial carousel was moved by its prev/next buttons or a dot. */
  TESTIMONIALS_NAVIGATED: 'marketing_home_testimonials_navigated',
} as const;

export interface MarketingHomeEventMap {
  /**
   * `query_length`, NEVER the query text. Named `query_length` (not the ticket's `query_len`)
   * to match `SearchComposerSnapshot.query_length` (`events/search.ts`), so the home funnel and
   * the `/experts` funnel are directly comparable in PostHog.
   */
  [MARKETING_HOME_EVENTS.HERO_SEARCH_SUBMITTED]: {
    query_length: number;
    product_count: number;
    products: string[];
    home_version: MarketingHomeVersion;
  };
  [MARKETING_HOME_EVENTS.HERO_FACET_OPENED]: { home_version: MarketingHomeVersion };
  /** `selected` distinguishes add from remove — a toggle event without it is unanalysable. */
  [MARKETING_HOME_EVENTS.HERO_PRODUCT_TOGGLED]: {
    product: string;
    source: MarketingHomeProductSource;
    selected: boolean;
    home_version: MarketingHomeVersion;
  };
  /**
   * `count_shown` is the only way to answer whether the tile's count line drives clicks —
   * which is the entire justification for the `<10` hide rule.
   */
  [MARKETING_HOME_EVENTS.PRODUCT_TILE_CLICKED]: {
    product: string;
    row: MarketingHomeBenchRow;
    position: number;
    count_shown: boolean;
    home_version: MarketingHomeVersion;
  };
  /** `position` captures ordering effects across the 3-card row. */
  [MARKETING_HOME_EVENTS.SPOTLIGHT_EXPERT_CLICKED]: {
    expert_id: string;
    action: MarketingHomeSpotlightAction;
    position: number;
    home_version: MarketingHomeVersion;
  };
  [MARKETING_HOME_EVENTS.CTA_CLICKED]: {
    placement: MarketingHomeCtaPlacement;
    label: string;
    home_version: MarketingHomeVersion;
  };
  /** Named `section` (not the ticket's `section_id`) to match `expert_profile_section_viewed`. */
  [MARKETING_HOME_EVENTS.SECTION_VIEWED]: {
    section: MarketingHomeSection;
    home_version: MarketingHomeVersion;
  };
  [MARKETING_HOME_EVENTS.HERO_MODE_CHANGED]: {
    mode: MarketingHomeHeroMode;
    source: MarketingHomeHeroModeSource;
    home_version: MarketingHomeVersion;
  };
  [MARKETING_HOME_EVENTS.PROJECT_NUDGE_SHOWN]: {
    score: number;
    home_version: MarketingHomeVersion;
  };
  [MARKETING_HOME_EVENTS.PROJECT_NUDGE_CLICKED]: {
    score: number;
    home_version: MarketingHomeVersion;
  };
  [MARKETING_HOME_EVENTS.PROJECT_NUDGE_DISMISSED]: {
    score: number;
    home_version: MarketingHomeVersion;
  };
  /** `query_length`, NEVER the query text — same discipline as `HERO_SEARCH_SUBMITTED` above. */
  [MARKETING_HOME_EVENTS.HERO_PROJECT_CTA_CLICKED]: {
    query_length: number;
    product_count: number;
    signed_in: boolean;
    seeded_into: MarketingHomeProjectSeedTarget;
    source: MarketingHomeProjectCtaSource;
    home_version: MarketingHomeVersion;
  };
  /** BAL-715 — `to_index` is the carousel's new first-visible-card index. */
  [MARKETING_HOME_EVENTS.TESTIMONIALS_NAVIGATED]: {
    control: MarketingHomeTestimonialControl;
    to_index: number;
    home_version: MarketingHomeVersion;
  };
}
