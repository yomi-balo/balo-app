import type {
  AwayStarterDto,
  LiveStarterDto,
  MergeTargetDto,
  StartersAdminView,
  SuggestionDto,
} from '../_lib/starters-admin-types';

export const liveStarter = (
  n: number,
  overrides: Partial<LiveStarterDto> = {}
): LiveStarterDto => ({
  id: `live-${n}`,
  label: `Live ${n}`,
  text: `Live text ${n}`,
  origin: 'seed',
  sortOrder: n,
  pin: null,
  closestStarterId: null,
  last90Days: n,
  allTime: n * 10,
  placement: n <= 4 ? `Showing ${['first', 'second', 'third', 'fourth'][n - 1]}` : 'Not showing',
  pinLine: null,
  ...overrides,
});

export const SUGGESTION: SuggestionDto = {
  id: 'sug-1',
  label: 'Clean up duplicate records',
  text: 'We have duplicate records in Salesforce. They mostly come from',
  origin: 'ai',
  sortOrder: 0,
  pin: null,
  closestStarterId: 'live-2',
  last90Days: 4,
  allTime: 4,
  companyCount: 3,
  closestStarterLabel: 'Live 2',
  requests: [
    {
      projectRequestId: 'req-1',
      title: 'Remove duplicate accounts',
      meta: 'Harbour Freight Co, 18 Dec',
    },
  ],
};

export const AWAY: AwayStarterDto[] = [
  { id: 'away-1', label: 'Migrate HubSpot data', allTime: 4, mergedIntoLabel: 'Live 1' },
  { id: 'away-2', label: 'Change our invoice logo', allTime: 1, mergedIntoLabel: null },
];

export const viewWith = (
  liveCount: number,
  overrides: Partial<StartersAdminView> = {}
): StartersAdminView => {
  const live = Array.from({ length: liveCount }, (_unused, i) => liveStarter(i + 1));
  const mergeTargets: MergeTargetDto[] = live.map((s) => ({
    id: s.id,
    label: s.label,
    allTime: s.allTime,
  }));
  return {
    shownNow: live.slice(0, 4).map((s) => ({
      id: s.id,
      label: s.label,
      pinnedUntilLabel: null,
      last90Days: s.last90Days,
    })),
    suggestions: [SUGGESTION],
    live,
    away: AWAY,
    mergeTargets,
    ...overrides,
  };
};
