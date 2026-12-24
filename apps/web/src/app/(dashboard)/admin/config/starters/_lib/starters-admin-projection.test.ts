import { describe, it, expect } from 'vitest';
import type {
  RequestStarterMatchCounts,
  RequestStarterMatchedRequest,
  RequestStarterRow,
} from '@balo/db';
import { buildStartersAdminView } from './starters-admin-projection';

const TODAY = '2026-12-24';

const row = (overrides: Partial<RequestStarterRow> & { id: string }): RequestStarterRow => ({
  verticalId: 'v1',
  label: `Label ${overrides.id}`,
  text: `Text ${overrides.id}`,
  status: 'live',
  origin: 'seed',
  mergedIntoId: null,
  closestStarterId: null,
  previousStatus: null,
  sortOrder: 1,
  pin: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  ...overrides,
});

const count = (starterId: string, allTime: number, last90Days: number, companyCount = 1) =>
  ({ starterId, allTime, last90Days, companyCount }) satisfies RequestStarterMatchCounts;

const ROWS: RequestStarterRow[] = [
  row({ id: 'a', sortOrder: 1 }),
  row({ id: 'b', sortOrder: 2 }),
  row({ id: 'c', sortOrder: 3 }),
  row({ id: 'd', sortOrder: 4 }),
  row({ id: 'e', sortOrder: 5, pin: { startDate: '2026-12-20', endDate: '2027-01-31' } }),
  row({ id: 'f', sortOrder: 6, pin: { startDate: '2027-02-01', endDate: '2027-02-28' } }),
  row({ id: 'g', sortOrder: 7, pin: { startDate: '2026-10-01', endDate: '2026-11-01' } }),
  row({ id: 's1', status: 'suggested', closestStarterId: 'a' }),
  row({ id: 's2', status: 'suggested' }),
  row({ id: 'm', status: 'merged', mergedIntoId: 'a', previousStatus: 'suggested' }),
  row({ id: 'h', status: 'hidden', previousStatus: 'live' }),
];

const COUNTS = [count('a', 10, 5), count('m', 4, 2), count('s1', 3, 3, 2), count('s2', 7, 1)];

const REQUESTS: RequestStarterMatchedRequest[] = [
  {
    starterId: 's1',
    projectRequestId: 'r1',
    title: 'Remove duplicates',
    companyName: 'Harbour Freight Co',
    submittedAt: new Date('2026-12-18T00:00:00Z'),
  },
];

const view = buildStartersAdminView({
  rows: ROWS,
  counts: COUNTS,
  requests: REQUESTS,
  today: TODAY,
});

describe('buildStartersAdminView', () => {
  it('shows the active pin first, then live options in staff order, cut at four', () => {
    expect(view.shownNow.map((s) => s.id)).toEqual(['e', 'a', 'b', 'c']);
    expect(view.shownNow[0]?.pinnedUntilLabel).toBe('Pinned until 31 Jan');
    expect(view.shownNow[1]?.pinnedUntilLabel).toBeNull();
  });

  it('rolls a merged starter into its target in every count', () => {
    const a = view.live.find((s) => s.id === 'a');
    expect(a).toMatchObject({ allTime: 14, last90Days: 7 });
    expect(view.shownNow.find((s) => s.id === 'a')?.last90Days).toBe(7);
  });

  it('labels placement and the pin line on live options', () => {
    const byId = Object.fromEntries(view.live.map((s) => [s.id, s]));
    expect(byId['e']).toMatchObject({ placement: 'Showing first', pinLine: 'Pinned until 31 Jan' });
    expect(byId['a']?.placement).toBe('Showing second');
    expect(byId['d']?.placement).toBe('Not showing');
    expect(byId['f']?.pinLine).toBe('Pinned from 1 Feb');
    expect(byId['g']?.pinLine).toBeNull();
    expect(byId['a']?.pinLine).toBeNull();
  });

  it('orders suggestions by requests, with closest label, companies and requests', () => {
    expect(view.suggestions.map((s) => s.id)).toEqual(['s2', 's1']);
    expect(view.suggestions[1]).toMatchObject({
      closestStarterId: 'a',
      closestStarterLabel: 'Label a',
      companyCount: 2,
      requests: [
        { projectRequestId: 'r1', title: 'Remove duplicates', meta: 'Harbour Freight Co, 18 Dec' },
      ],
    });
    expect(view.suggestions[0]).toMatchObject({
      closestStarterLabel: null,
      requests: [],
    });
  });

  it('lists hidden and merged options with where the count went', () => {
    expect(view.away).toEqual([
      { id: 'm', label: 'Label m', allTime: 4, mergedIntoLabel: 'Label a' },
      { id: 'h', label: 'Label h', allTime: 0, mergedIntoLabel: null },
    ]);
  });

  it('offers every live option as a merge target with its rolled-up count', () => {
    expect(view.mergeTargets.map((t) => t.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(view.mergeTargets[0]).toEqual({ id: 'a', label: 'Label a', allTime: 14 });
  });

  it('handles an empty vertical', () => {
    expect(buildStartersAdminView({ rows: [], counts: [], requests: [], today: TODAY })).toEqual({
      shownNow: [],
      suggestions: [],
      live: [],
      away: [],
      mergeTargets: [],
    });
  });
});
