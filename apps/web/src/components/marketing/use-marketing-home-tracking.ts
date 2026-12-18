'use client';

import { useMemo } from 'react';
import { track, MARKETING_HOME_EVENTS } from '@/lib/analytics';
import type {
  MarketingHomeBenchRow,
  MarketingHomeCtaPlacement,
  MarketingHomeHeroMode,
  MarketingHomeHeroModeSource,
  MarketingHomeProductSource,
  MarketingHomeProjectCtaSource,
  MarketingHomeProjectSeedTarget,
  MarketingHomeSection,
  MarketingHomeSpotlightAction,
  MarketingHomeTestimonialControl,
  MarketingHomeVersion,
} from '@/lib/analytics';

export interface MarketingHomeTracking {
  /** `query` is used ONLY for its length — the text itself is never emitted. */
  heroSearchSubmitted: (query: string, products: string[]) => void;
  heroFacetOpened: () => void;
  heroProductToggled: (
    product: string,
    source: MarketingHomeProductSource,
    selected: boolean
  ) => void;
  productTileClicked: (
    product: string,
    row: MarketingHomeBenchRow,
    position: number,
    countShown: boolean
  ) => void;
  spotlightExpertClicked: (
    expertId: string,
    action: MarketingHomeSpotlightAction,
    position: number
  ) => void;
  ctaClicked: (placement: MarketingHomeCtaPlacement, label: string) => void;
  sectionViewed: (section: MarketingHomeSection) => void;
  /** BAL-582 — the hero's sentence-toggle mode changed. */
  heroModeChanged: (mode: MarketingHomeHeroMode, source: MarketingHomeHeroModeSource) => void;
  /** BAL-582 — the project intent nudge became visible. */
  projectNudgeShown: (score: number) => void;
  /** BAL-582 — the project intent nudge's CTA was activated. */
  projectNudgeClicked: (score: number) => void;
  /** BAL-582 — the project intent nudge was dismissed. */
  projectNudgeDismissed: (score: number) => void;
  /**
   * BAL-582 — `query` is used ONLY for its length — the text itself is never emitted.
   * `source` records which hero surface fired this: the project-mode search
   * form's own submit, or the intent nudge's CTA.
   */
  heroProjectCtaClicked: (
    query: string,
    productCount: number,
    signedIn: boolean,
    seededInto: MarketingHomeProjectSeedTarget,
    source: MarketingHomeProjectCtaSource
  ) => void;
  /** BAL-715 — the v4 testimonial carousel moved; `toIndex` is the new first-visible-card index. */
  testimonialsNavigated: (control: MarketingHomeTestimonialControl, toIndex: number) => void;
}

/**
 * BAL-493 — THE ONE DISPATCH POINT for the marketing home page's thirteen events (mirrors
 * `useMarketingTracking`, the chrome's equivalent). **No island calls `track()` directly.**
 *
 * ⚠ It takes NO `surface` argument: the surface IS the home page. That is the whole reason
 * this is a separate family from `MARKETING_EVENTS`, whose pinned
 * `MARKETING_SURFACES = ['header','mobile_menu']` tuple types every one of its events.
 *
 * ⚠ PRIVACY: `heroSearchSubmitted` takes the raw query but emits ONLY `query_length`. Do not
 * add a property carrying the text — `composer-analytics.ts` states the rule verbatim for the
 * `/experts` composer and it holds identically here.
 *
 * BAL-715 — every payload carries `home_version`, so `/` (v4) and `/v3` stay separable in PostHog.
 *
 * ⚠ There is deliberately NO `nav` CTA verb. The header already emits
 * `MARKETING_EVENTS.NAV_CLICKED` via `useMarketingTracking`; a nav-placement `cta_clicked`
 * would be a second event for one click (pinned by `marketing-home.test.ts`).
 */
export function useMarketingHomeTracking(homeVersion: MarketingHomeVersion): MarketingHomeTracking {
  return useMemo(
    () => ({
      heroSearchSubmitted: (query: string, products: string[]) => {
        track(MARKETING_HOME_EVENTS.HERO_SEARCH_SUBMITTED, {
          query_length: query.length,
          product_count: products.length,
          products,
          home_version: homeVersion,
        });
      },
      heroFacetOpened: () => {
        track(MARKETING_HOME_EVENTS.HERO_FACET_OPENED, { home_version: homeVersion });
      },
      heroProductToggled: (
        product: string,
        source: MarketingHomeProductSource,
        selected: boolean
      ) => {
        track(MARKETING_HOME_EVENTS.HERO_PRODUCT_TOGGLED, {
          product,
          source,
          selected,
          home_version: homeVersion,
        });
      },
      productTileClicked: (
        product: string,
        row: MarketingHomeBenchRow,
        position: number,
        countShown: boolean
      ) => {
        track(MARKETING_HOME_EVENTS.PRODUCT_TILE_CLICKED, {
          product,
          row,
          position,
          count_shown: countShown,
          home_version: homeVersion,
        });
      },
      spotlightExpertClicked: (
        expertId: string,
        action: MarketingHomeSpotlightAction,
        position: number
      ) => {
        track(MARKETING_HOME_EVENTS.SPOTLIGHT_EXPERT_CLICKED, {
          expert_id: expertId,
          action,
          position,
          home_version: homeVersion,
        });
      },
      ctaClicked: (placement: MarketingHomeCtaPlacement, label: string) => {
        track(MARKETING_HOME_EVENTS.CTA_CLICKED, { placement, label, home_version: homeVersion });
      },
      sectionViewed: (section: MarketingHomeSection) => {
        track(MARKETING_HOME_EVENTS.SECTION_VIEWED, { section, home_version: homeVersion });
      },
      heroModeChanged: (mode: MarketingHomeHeroMode, source: MarketingHomeHeroModeSource) => {
        track(MARKETING_HOME_EVENTS.HERO_MODE_CHANGED, { mode, source, home_version: homeVersion });
      },
      projectNudgeShown: (score: number) => {
        track(MARKETING_HOME_EVENTS.PROJECT_NUDGE_SHOWN, { score, home_version: homeVersion });
      },
      projectNudgeClicked: (score: number) => {
        track(MARKETING_HOME_EVENTS.PROJECT_NUDGE_CLICKED, { score, home_version: homeVersion });
      },
      projectNudgeDismissed: (score: number) => {
        track(MARKETING_HOME_EVENTS.PROJECT_NUDGE_DISMISSED, { score, home_version: homeVersion });
      },
      heroProjectCtaClicked: (
        query: string,
        productCount: number,
        signedIn: boolean,
        seededInto: MarketingHomeProjectSeedTarget,
        source: MarketingHomeProjectCtaSource
      ) => {
        track(MARKETING_HOME_EVENTS.HERO_PROJECT_CTA_CLICKED, {
          query_length: query.length,
          product_count: productCount,
          signed_in: signedIn,
          seeded_into: seededInto,
          source,
          home_version: homeVersion,
        });
      },
      testimonialsNavigated: (control: MarketingHomeTestimonialControl, toIndex: number) => {
        track(MARKETING_HOME_EVENTS.TESTIMONIALS_NAVIGATED, {
          control,
          to_index: toIndex,
          home_version: homeVersion,
        });
      },
    }),
    [homeVersion]
  );
}
