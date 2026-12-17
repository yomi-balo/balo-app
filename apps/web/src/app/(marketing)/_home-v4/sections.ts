import type { MarketingHomeSection } from '@/lib/analytics';

/**
 * BAL-715 — the section anchors the v4 home renders, in page order. Each section takes its `id`
 * from this list, and the page's `SectionViewTracker` observes the same list, so the two can
 * never drift. `MARKETING_HOME_SECTIONS` is the union across both home trees; v3's subset is
 * `V3_SECTIONS` in `_home/marketing-home.tsx`.
 */
export const V4_SECTIONS = [
  'hero',
  'proof',
  'value',
  'experts',
  'how-it-works',
  'why',
  'packages',
  'paths',
  'final',
] as const satisfies readonly MarketingHomeSection[];
