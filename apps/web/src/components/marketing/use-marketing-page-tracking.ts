'use client';

import { useMemo } from 'react';
import { track, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import type { MarketingPage, MarketingPageCtaPlacement, MarketingPageMode } from '@/lib/analytics';

export interface MarketingPageTracking {
  /** `label` is the visible text of the control, without any trailing arrow. */
  ctaClicked: (placement: MarketingPageCtaPlacement, label: string) => void;
  /** Fire only on a real change — never when the current tab is re-selected. */
  modeSwitched: (mode: MarketingPageMode) => void;
  /** `questionIndex` is 0-based; `expanded` is the state after the click. */
  faqToggled: (questionIndex: number, expanded: boolean) => void;
}

/**
 * BAL-716 — THE ONE DISPATCH POINT for the marketing content pages' three events (mirrors
 * `useMarketingHomeTracking`). **No island calls `track()` directly.**
 *
 * ⚠ There is deliberately NO `nav` placement: the header already emits
 * `MARKETING_EVENTS.NAV_CLICKED` via `useMarketingTracking`, so a nav-placement `cta_clicked`
 * would be a second event for one click (pinned by `marketing-pages.test.ts`).
 */
export function useMarketingPageTracking(page: MarketingPage): MarketingPageTracking {
  return useMemo(
    () => ({
      ctaClicked: (placement: MarketingPageCtaPlacement, label: string) => {
        track(MARKETING_PAGE_EVENTS.CTA_CLICKED, { page, placement, label });
      },
      modeSwitched: (mode: MarketingPageMode) => {
        track(MARKETING_PAGE_EVENTS.MODE_SWITCHED, { page, mode });
      },
      faqToggled: (questionIndex: number, expanded: boolean) => {
        track(MARKETING_PAGE_EVENTS.FAQ_TOGGLED, {
          page,
          question_index: questionIndex,
          expanded,
        });
      },
    }),
    [page]
  );
}
