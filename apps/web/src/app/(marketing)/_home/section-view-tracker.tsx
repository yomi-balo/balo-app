'use client';

import { useEffect } from 'react';
import type { MarketingHomeSection, MarketingHomeVersion } from '@/lib/analytics';
import { useMarketingHomeTracking } from '@/components/marketing/use-marketing-home-tracking';

/** Matches `expert-profile-analytics.tsx`'s section-viewed threshold (`:65`). */
const SECTION_VIEW_THRESHOLD = 0.25;

interface SectionViewTrackerProps {
  readonly sections: readonly MarketingHomeSection[];
  /** BAL-715 — which home tree is being tracked; forwarded to every emitted event. */
  readonly homeVersion: MarketingHomeVersion;
}

/**
 * BAL-493 §3 / §10.7 — renders `null`. Fires `marketing_home_section_viewed` once per section,
 * modelled verbatim on `experts/[username]/_components/expert-profile-analytics.tsx`'s section
 * `IntersectionObserver` (one `track()` per section id, de-duplicated via a `Set`, disconnected
 * on unmount).
 *
 * ⚠ ONE DIFFERENCE from that model: section ids on THIS page ARE the tracked values directly —
 * `MARKETING_HOME_SECTIONS`'s own docblock states it "doubles as the page's section anchor
 * ids" (`page.tsx` renders `id={section}` from the same tuple). So this observes
 * `document.getElementById(section)` with no `section-` prefix, unlike the profile page's
 * `section-${key}` convention.
 *
 * Sections that mount later than the tracker (streamed content) are picked up by a
 * `MutationObserver` on `document.body`; a replacement node with the same id is re-observed and
 * the `Set` keeps it to one event per section.
 *
 * Dispatches through `useMarketingHomeTracking` (the ONE dispatch point for this page's seven
 * events) rather than calling `track()` directly.
 */
export function SectionViewTracker({
  sections,
  homeVersion,
}: Readonly<SectionViewTrackerProps>): null {
  const tracking = useMarketingHomeTracking(homeVersion);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const seen = new Set<MarketingHomeSection>();
    const observed = new Map<MarketingHomeSection, Element>();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = entry.target.id as MarketingHomeSection;
          if (seen.has(id)) continue;
          seen.add(id);
          tracking.sectionViewed(id);
        }
      },
      { threshold: SECTION_VIEW_THRESHOLD }
    );

    /** Observes each not-yet-seen section's current element, re-observing a node that replaced one. */
    const observePending = (): void => {
      for (const section of sections) {
        if (seen.has(section)) continue;
        const el = document.getElementById(section);
        const previous = observed.get(section);
        if (el === null || previous === el) continue;
        if (previous !== undefined) observer.unobserve(previous);
        observer.observe(el);
        observed.set(section, el);
      }
    };

    observePending();

    // A section can arrive after mount (a streamed `<Suspense>` boundary swapping a skeleton that
    // keeps the same id for the real content), so watch for added nodes as well.
    const mutations =
      typeof MutationObserver === 'undefined' ? null : new MutationObserver(observePending);
    mutations?.observe(document.body, { childList: true, subtree: true });

    return () => {
      mutations?.disconnect();
      observer.disconnect();
    };
  }, [sections, tracking]);

  return null;
}
