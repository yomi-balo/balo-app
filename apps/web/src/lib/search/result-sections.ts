import type { SearchResultSection } from '@balo/analytics/events';
import type { ExpertCardData } from '@/components/expert';
import type { TimeframeValue } from './filters';

/** A run of cards under one heading (or none, when no timeframe is set). */
export interface ResultSectionBlock {
  section: SearchResultSection;
  /** `null` for the single unheaded list shown without a timeframe. */
  heading: string | null;
  /** Experts in the whole section across every page, not just the cards in this block. */
  count: number | null;
  subcopy: string | null;
  /** 1-based position of the block's first card within the current page. */
  startPosition: number;
  experts: ExpertCardData[];
}

interface BuildResultSectionsInput {
  experts: ExpertCardData[];
  timeframe: TimeframeValue | null;
  /** Experts bookable with a slot inside the window, across all pages. `null` without a timeframe. */
  inWindowTotal: number | null;
  total: number;
  page: number;
  pageSize: number;
}

/**
 * `free` completes "Free …" for the heading; `after` completes "Their next open times are
 * after …".
 */
export const TIMEFRAME_SECTION_COPY: Record<TimeframeValue, { free: string; after: string }> = {
  today: { free: 'today', after: 'today' },
  '3days': { free: 'within 3 days', after: '3 days' },
  week: { free: 'this week', after: 'this week' },
};

export const MORE_SECTION_HEADING = 'More experts who match';
export const MORE_SECTION_SUBCOPY = 'Book a later time, or message them to arrange one.';
export const MATCH_SECTION_HEADING = 'Experts who match';

function sliceBlock(
  experts: ExpertCardData[],
  start: number,
  end: number,
  block: Omit<ResultSectionBlock, 'experts' | 'startPosition'>
): ResultSectionBlock[] {
  const slice = experts.slice(start, end);
  if (slice.length === 0) return [];
  return [{ ...block, startPosition: start + 1, experts: slice }];
}

/**
 * Splits one page of an already-ordered result list into headed sections.
 *
 * The API returns a single list with the in-window experts first, so a card belongs to the
 * in-window section when its global index is below `inWindowTotal`. With no timeframe the list
 * is one unheaded block. With a timeframe but nobody in the window, the whole list is one
 * "Experts who match" block that says when their next slots open. A page that starts partway
 * into a section repeats that section's heading.
 */
export function buildResultSections({
  experts,
  timeframe,
  inWindowTotal,
  total,
  page,
  pageSize,
}: Readonly<BuildResultSectionsInput>): ResultSectionBlock[] {
  if (timeframe === null || inWindowTotal === null) {
    return sliceBlock(experts, 0, experts.length, {
      section: 'all',
      heading: null,
      count: null,
      subcopy: null,
    });
  }

  const copy = TIMEFRAME_SECTION_COPY[timeframe];

  if (inWindowTotal === 0) {
    return sliceBlock(experts, 0, experts.length, {
      section: 'all',
      heading: MATCH_SECTION_HEADING,
      count: total,
      subcopy: `Their next open times are after ${copy.after}. Book one, or message them to arrange a time.`,
    });
  }

  const splitAt = Math.max(0, inWindowTotal - (page - 1) * pageSize);
  return [
    ...sliceBlock(experts, 0, splitAt, {
      section: 'in_window',
      heading: `Free ${copy.free}`,
      count: inWindowTotal,
      subcopy: null,
    }),
    ...sliceBlock(experts, splitAt, experts.length, {
      section: 'more',
      heading: MORE_SECTION_HEADING,
      count: total - inWindowTotal,
      subcopy: MORE_SECTION_SUBCOPY,
    }),
  ];
}
