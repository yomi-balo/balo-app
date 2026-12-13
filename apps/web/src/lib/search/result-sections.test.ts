import { describe, it, expect } from 'vitest';
import type { ExpertCardData } from '@/components/expert';
import { buildResultSections, TIMEFRAME_SECTION_COPY } from './result-sections';

function experts(count: number): ExpertCardData[] {
  return Array.from({ length: count }, (_, i) => ({ id: `e${i + 1}` }) as ExpertCardData);
}

const ids = (list: ExpertCardData[]): string[] => list.map((e) => e.id);

describe('buildResultSections', () => {
  it('returns one unheaded "all" block when no timeframe is set', () => {
    const blocks = buildResultSections({
      experts: experts(3),
      timeframe: null,
      inWindowTotal: null,
      total: 3,
      page: 1,
      pageSize: 20,
    });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      section: 'all',
      heading: null,
      count: null,
      subcopy: null,
      startPosition: 1,
    });
    expect(ids(blocks[0]!.experts)).toEqual(['e1', 'e2', 'e3']);
  });

  it('returns no blocks for an empty page', () => {
    expect(
      buildResultSections({
        experts: [],
        timeframe: 'week',
        inWindowTotal: 4,
        total: 4,
        page: 2,
        pageSize: 20,
      })
    ).toEqual([]);
  });

  it.each([
    ['today', 'today'],
    ['3days', '3 days'],
    ['week', 'this week'],
  ] as const)(
    'with nobody in the %s window, one "Experts who match" block says when slots open',
    (timeframe, after) => {
      const blocks = buildResultSections({
        experts: experts(2),
        timeframe,
        inWindowTotal: 0,
        total: 8,
        page: 1,
        pageSize: 20,
      });
      expect(blocks).toHaveLength(1);
      expect(blocks[0]).toMatchObject({
        section: 'all',
        heading: 'Experts who match',
        count: 8,
        subcopy: `Their next open times are after ${after}. Book one, or message them to arrange a time.`,
      });
    }
  );

  it.each([
    ['today', 'Free today'],
    ['3days', 'Free within 3 days'],
    ['week', 'Free this week'],
  ] as const)('headlines the in-window block for %s', (timeframe, heading) => {
    const blocks = buildResultSections({
      experts: experts(2),
      timeframe,
      inWindowTotal: 2,
      total: 2,
      page: 1,
      pageSize: 20,
    });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ section: 'in_window', heading, count: 2 });
    expect(TIMEFRAME_SECTION_COPY[timeframe].free).toBeTruthy();
  });

  it('splits a boundary page into in-window and more blocks with global counts', () => {
    const blocks = buildResultSections({
      experts: experts(5),
      timeframe: 'week',
      inWindowTotal: 2,
      total: 9,
      page: 1,
      pageSize: 5,
    });
    expect(blocks.map((b) => b.section)).toEqual(['in_window', 'more']);
    expect(blocks[0]).toMatchObject({
      heading: 'Free this week',
      count: 2,
      subcopy: null,
      startPosition: 1,
    });
    expect(ids(blocks[0]!.experts)).toEqual(['e1', 'e2']);
    expect(blocks[1]).toMatchObject({
      heading: 'More experts who match',
      count: 7,
      subcopy: 'Book a later time, or message them to arrange one.',
      startPosition: 3,
    });
    expect(ids(blocks[1]!.experts)).toEqual(['e3', 'e4', 'e5']);
  });

  it('repeats the in-window heading on a later page that starts inside the window', () => {
    const blocks = buildResultSections({
      experts: experts(5),
      timeframe: 'today',
      inWindowTotal: 7,
      total: 12,
      page: 2,
      pageSize: 5,
    });
    expect(blocks.map((b) => b.section)).toEqual(['in_window', 'more']);
    expect(ids(blocks[0]!.experts)).toEqual(['e1', 'e2']);
    expect(blocks[0]).toMatchObject({ count: 7 });
    expect(blocks[1]).toMatchObject({ count: 5, startPosition: 3 });
  });

  it('shows only the more block on a page entirely past the window', () => {
    const blocks = buildResultSections({
      experts: experts(5),
      timeframe: 'today',
      inWindowTotal: 3,
      total: 15,
      page: 2,
      pageSize: 5,
    });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      section: 'more',
      heading: 'More experts who match',
      count: 12,
      startPosition: 1,
    });
  });

  it('shows only the in-window block on a page entirely inside the window', () => {
    const blocks = buildResultSections({
      experts: experts(5),
      timeframe: 'today',
      inWindowTotal: 20,
      total: 30,
      page: 2,
      pageSize: 5,
    });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ section: 'in_window', count: 20 });
  });
});
