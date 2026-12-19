import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { track, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import type { MarketingPage } from '@/lib/analytics';
import { useMarketingPageTracking } from './use-marketing-page-tracking';

/**
 * BAL-716 — `@/lib/analytics` is globally mocked in `src/test/setup.mocks.ts` (which re-exports the
 * REAL constants), so these assertions pin the actual event VALUES, not a stub's.
 */
const trackMock = vi.mocked(track);

beforeEach(() => {
  vi.clearAllMocks();
});

function renderTracking(page: MarketingPage = 'how-it-works') {
  return renderHook(() => useMarketingPageTracking(page)).result.current;
}

describe('useMarketingPageTracking', () => {
  it('exposes exactly the five named verbs — one per event', () => {
    expect(Object.keys(renderTracking()).sort()).toEqual([
      'contactSubmitted',
      'contactTopicSelected',
      'ctaClicked',
      'faqToggled',
      'modeSwitched',
    ]);
  });

  it('is referentially stable across re-renders for a fixed page', () => {
    const { result, rerender } = renderHook(() => useMarketingPageTracking('pricing'));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it('is a new object when the page changes', () => {
    const { result, rerender } = renderHook(
      ({ page }: { page: MarketingPage }) => useMarketingPageTracking(page),
      { initialProps: { page: 'pricing' as MarketingPage } }
    );
    const first = result.current;
    rerender({ page: 'for-experts' });
    expect(result.current).not.toBe(first);
  });

  it('ctaClicked emits {page, placement, label}', () => {
    renderTracking('for-experts').ctaClicked('hero', 'Apply to join');
    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CTA_CLICKED, {
      page: 'for-experts',
      placement: 'hero',
      label: 'Apply to join',
    });
  });

  it('modeSwitched emits {page, mode}', () => {
    renderTracking('how-it-works').modeSwitched('quick');
    expect(trackMock).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.MODE_SWITCHED, {
      page: 'how-it-works',
      mode: 'quick',
    });
  });

  it('faqToggled emits {page, question_index, expanded}', () => {
    renderTracking('pricing').faqToggled(2, false);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.FAQ_TOGGLED, {
      page: 'pricing',
      question_index: 2,
      expanded: false,
    });
  });

  it('contactTopicSelected emits exactly {topic}', () => {
    renderTracking('contact').contactTopicSelected('expert');
    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CONTACT_TOPIC_SELECTED, {
      topic: 'expert',
    });
  });

  it('contactSubmitted emits exactly {topic, outcome}', () => {
    renderTracking('contact').contactSubmitted('help', 'rate_limited');
    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CONTACT_SUBMITTED, {
      topic: 'help',
      outcome: 'rate_limited',
    });
  });
});
