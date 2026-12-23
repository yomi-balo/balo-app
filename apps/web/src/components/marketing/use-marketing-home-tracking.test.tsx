import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { track, MARKETING_HOME_EVENTS } from '@/lib/analytics';
import type { MarketingHomeVersion } from '@/lib/analytics';
import { useMarketingHomeTracking } from './use-marketing-home-tracking';

/**
 * BAL-493 — `@/lib/analytics` is globally mocked in `src/test/setup.mocks.ts` (which re-exports the
 * REAL constants), so these assertions pin the actual event VALUES, not a stub's.
 */
const trackMock = vi.mocked(track);

beforeEach(() => {
  vi.clearAllMocks();
});

function renderTracking(version: MarketingHomeVersion = 'v4') {
  return renderHook(() => useMarketingHomeTracking(version)).result.current;
}

describe('useMarketingHomeTracking', () => {
  it('exposes exactly the thirteen named verbs — one per event, no more', () => {
    const keys = Object.keys(renderTracking());
    expect(keys).toHaveLength(13);
    expect(keys).toEqual(
      expect.arrayContaining([
        'ctaClicked',
        'heroFacetOpened',
        'heroModeChanged',
        'heroProductToggled',
        'heroProjectCtaClicked',
        'heroSearchSubmitted',
        'productTileClicked',
        'projectNudgeClicked',
        'projectNudgeDismissed',
        'projectNudgeShown',
        'sectionViewed',
        'spotlightExpertClicked',
        'testimonialsNavigated',
      ])
    );
  });

  it('is referentially stable across re-renders for a fixed version', () => {
    const { result, rerender } = renderHook(() => useMarketingHomeTracking('v4'));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it('is a new object when the version changes', () => {
    const { result, rerender } = renderHook(
      ({ version }: { version: MarketingHomeVersion }) => useMarketingHomeTracking(version),
      { initialProps: { version: 'v3' as MarketingHomeVersion } }
    );
    const first = result.current;
    rerender({ version: 'v4' });
    expect(result.current).not.toBe(first);
  });
});

describe('useMarketingHomeTracking — heroSearchSubmitted', () => {
  it('emits query_length, product_count and the product names', () => {
    renderTracking().heroSearchSubmitted('sales cloud help', ['Sales Cloud', 'Service Cloud']);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.HERO_SEARCH_SUBMITTED, {
      query_length: 16,
      product_count: 2,
      products: ['Sales Cloud', 'Service Cloud'],
      home_version: 'v4',
    });
  });

  /** ⚠ PRIVACY: the query TEXT must never leave the browser. */
  it('never emits the query text itself', () => {
    renderTracking().heroSearchSubmitted('acme corp migration', []);
    const [, props] = trackMock.mock.calls[0] ?? [];
    expect(JSON.stringify(props)).not.toContain('acme');
    expect(props).toEqual({
      query_length: 19,
      product_count: 0,
      products: [],
      home_version: 'v4',
    });
  });

  it('handles an empty query and no products', () => {
    renderTracking().heroSearchSubmitted('', []);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.HERO_SEARCH_SUBMITTED, {
      query_length: 0,
      product_count: 0,
      products: [],
      home_version: 'v4',
    });
  });
});

describe('useMarketingHomeTracking — the remaining six verbs', () => {
  it('heroFacetOpened emits an empty property bag', () => {
    renderTracking().heroFacetOpened();
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.HERO_FACET_OPENED, {
      home_version: 'v4',
    });
  });

  it('heroProductToggled distinguishes add from remove via `selected`', () => {
    const tracking = renderTracking();
    tracking.heroProductToggled('Sales Cloud', 'facet', true);
    expect(trackMock).toHaveBeenLastCalledWith(MARKETING_HOME_EVENTS.HERO_PRODUCT_TOGGLED, {
      product: 'Sales Cloud',
      source: 'facet',
      selected: true,
      home_version: 'v4',
    });

    tracking.heroProductToggled('Sales Cloud', 'chip', false);
    expect(trackMock).toHaveBeenLastCalledWith(MARKETING_HOME_EVENTS.HERO_PRODUCT_TOGGLED, {
      product: 'Sales Cloud',
      source: 'chip',
      selected: false,
      home_version: 'v4',
    });
  });

  it('productTileClicked renames countShown to the snake_case `count_shown`', () => {
    renderTracking().productTileClicked('Service Cloud', 'b', 4, true);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.PRODUCT_TILE_CLICKED, {
      product: 'Service Cloud',
      row: 'b',
      position: 4,
      count_shown: true,
      home_version: 'v4',
    });
  });

  it('spotlightExpertClicked renames expertId to the snake_case `expert_id`', () => {
    renderTracking().spotlightExpertClicked('expert-1', 'book', 2);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.SPOTLIGHT_EXPERT_CLICKED, {
      expert_id: 'expert-1',
      action: 'book',
      position: 2,
      home_version: 'v4',
    });
  });

  it('ctaClicked emits the placement and the button label', () => {
    renderTracking().ctaClicked('final', 'Find an expert');
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.CTA_CLICKED, {
      placement: 'final',
      label: 'Find an expert',
      home_version: 'v4',
    });
  });

  it('sectionViewed emits `section`, the name the ticket called `section_id`', () => {
    renderTracking().sectionViewed('how-it-works');
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.SECTION_VIEWED, {
      section: 'how-it-works',
      home_version: 'v4',
    });
  });

  it('fires exactly one event per verb call', () => {
    const tracking = renderTracking();
    tracking.heroFacetOpened();
    tracking.ctaClicked('ways', 'Browse experts');
    tracking.sectionViewed('hero');
    expect(trackMock).toHaveBeenCalledTimes(3);
  });
});

describe('useMarketingHomeTracking — BAL-582 dual-intent hero verbs', () => {
  it('heroModeChanged emits mode and source', () => {
    renderTracking().heroModeChanged('project', 'nudge');
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.HERO_MODE_CHANGED, {
      mode: 'project',
      source: 'nudge',
      home_version: 'v4',
    });
  });

  it('projectNudgeShown emits the score', () => {
    renderTracking().projectNudgeShown(5);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.PROJECT_NUDGE_SHOWN, {
      score: 5,
      home_version: 'v4',
    });
  });

  it('projectNudgeClicked emits the score', () => {
    renderTracking().projectNudgeClicked(4);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.PROJECT_NUDGE_CLICKED, {
      score: 4,
      home_version: 'v4',
    });
  });

  it('projectNudgeDismissed emits the score', () => {
    renderTracking().projectNudgeDismissed(3);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.PROJECT_NUDGE_DISMISSED, {
      score: 3,
      home_version: 'v4',
    });
  });

  it('heroProjectCtaClicked emits query_length, product_count, signed_in, seeded_into and source', () => {
    renderTracking().heroProjectCtaClicked(
      'migrate us from HubSpot',
      2,
      true,
      'describe',
      'submit'
    );
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.HERO_PROJECT_CTA_CLICKED, {
      query_length: 23,
      product_count: 2,
      signed_in: true,
      seeded_into: 'describe',
      source: 'submit',
      home_version: 'v4',
    });
  });

  /** ⚠ PRIVACY: same discipline as heroSearchSubmitted — the query TEXT must never leave the browser. */
  it('heroProjectCtaClicked never emits the query text itself', () => {
    renderTracking().heroProjectCtaClicked(
      'acme corp migration project',
      0,
      false,
      'describe',
      'nudge'
    );
    const [, props] = trackMock.mock.calls[0] ?? [];
    expect(JSON.stringify(props)).not.toContain('acme');
    expect(props).toEqual({
      query_length: 27,
      product_count: 0,
      signed_in: false,
      seeded_into: 'describe',
      source: 'nudge',
      home_version: 'v4',
    });
  });

  it('the nudge CTA source is distinct from the submit source', () => {
    renderTracking().heroProjectCtaClicked('a', 0, true, 'describe', 'nudge');
    expect(trackMock).toHaveBeenCalledWith(
      MARKETING_HOME_EVENTS.HERO_PROJECT_CTA_CLICKED,
      expect.objectContaining({ source: 'nudge' })
    );
  });
});

describe('useMarketingHomeTracking — BAL-715 home_version and the carousel verb', () => {
  it('testimonialsNavigated emits control, to_index and the version', () => {
    renderTracking().testimonialsNavigated('dot', 2);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.TESTIMONIALS_NAVIGATED, {
      control: 'dot',
      to_index: 2,
      home_version: 'v4',
    });
  });

  it('tags every verb with the version it was created with', () => {
    const tracking = renderTracking('v3');
    tracking.heroFacetOpened();
    tracking.heroSearchSubmitted('q', []);
    tracking.heroProductToggled('Sales Cloud', 'chip', true);
    tracking.productTileClicked('Sales Cloud', 'a', 0, false);
    tracking.spotlightExpertClicked('e1', 'profile', 0);
    tracking.ctaClicked('experts', 'Browse all experts');
    tracking.sectionViewed('hero');
    tracking.heroModeChanged('project', 'url');
    tracking.projectNudgeShown(1);
    tracking.projectNudgeClicked(1);
    tracking.projectNudgeDismissed(1);
    tracking.heroProjectCtaClicked('q', 0, false, 'none', 'submit');
    tracking.testimonialsNavigated('next', 1);
    expect(trackMock).toHaveBeenCalledTimes(13);
    for (const [, props] of trackMock.mock.calls) {
      expect(props).toEqual(expect.objectContaining({ home_version: 'v3' }));
    }
  });
});
