import type {
  RequestStarterMatchCounts,
  RequestStarterMatchedRequest,
  RequestStarterRow,
} from '@balo/db';
import {
  isPinActive,
  pinZoneDay,
  resolveShownStarters,
  rollUpStarterCounts,
  type RequestStarterCounts,
} from '@balo/shared/project-requests';
import { formatPinDay } from './pin-effect';
import type {
  AwayStarterDto,
  LiveStarterDto,
  MatchedRequestDto,
  ShownStarterDto,
  StarterDto,
  StartersAdminView,
  SuggestionDto,
} from './starters-admin-types';

const PLACES = ['first', 'second', 'third', 'fourth'] as const;
const NO_COUNTS: RequestStarterCounts = { allTime: 0, last90Days: 0 };

interface ProjectionInput {
  rows: readonly RequestStarterRow[];
  counts: readonly RequestStarterMatchCounts[];
  requests: readonly RequestStarterMatchedRequest[];
  /** The Sydney day to resolve pins against (`pinZoneDay(now)`). */
  today: string;
}

function toStarterDto(row: RequestStarterRow): StarterDto {
  return {
    id: row.id,
    label: row.label,
    text: row.text,
    origin: row.origin,
    sortOrder: row.sortOrder,
    pin: row.pin,
    closestStarterId: row.closestStarterId,
  };
}

function toRequestDto(request: RequestStarterMatchedRequest): MatchedRequestDto {
  const day = formatPinDay(pinZoneDay(request.submittedAt));
  return {
    projectRequestId: request.projectRequestId,
    title: request.title,
    meta: `${request.companyName}, ${day}`,
  };
}

function pinLineFor(row: RequestStarterRow, today: string): string | null {
  const { pin } = row;
  if (pin === null || pin.endDate < today) return null;
  return isPinActive(pin, today)
    ? `Pinned until ${formatPinDay(pin.endDate)}`
    : `Pinned from ${formatPinDay(pin.startDate)}`;
}

/**
 * The page's four blocks, built from the repository's rows. Counts are rolled up through merges
 * and "what clients see" is the shared `resolveShownStarters`, so this never holds its own copy of
 * either rule.
 */
export function buildStartersAdminView({
  rows,
  counts,
  requests,
  today,
}: ProjectionInput): StartersAdminView {
  const own = new Map<string, RequestStarterCounts>(
    counts.map((c) => [c.starterId, { allTime: c.allTime, last90Days: c.last90Days }])
  );
  const companyCounts = new Map(counts.map((c) => [c.starterId, c.companyCount]));
  const rolled = rollUpStarterCounts(rows, own);
  const countsOf = (id: string): RequestStarterCounts => rolled.get(id) ?? NO_COUNTS;
  const labelOf = new Map(rows.map((row) => [row.id, row.label]));

  const liveRows = rows.filter((row) => row.status === 'live');
  const shown = resolveShownStarters(liveRows, today);

  const shownNow: ShownStarterDto[] = shown.map((row) => ({
    id: row.id,
    label: row.label,
    pinnedUntilLabel:
      row.pin !== null && isPinActive(row.pin, today)
        ? `Pinned until ${formatPinDay(row.pin.endDate)}`
        : null,
    last90Days: countsOf(row.id).last90Days,
  }));

  const requestsByStarter = new Map<string, MatchedRequestDto[]>();
  for (const request of requests) {
    const list = requestsByStarter.get(request.starterId) ?? [];
    list.push(toRequestDto(request));
    requestsByStarter.set(request.starterId, list);
  }

  const suggestions: SuggestionDto[] = rows
    .filter((row) => row.status === 'suggested')
    .map((row) => ({
      ...toStarterDto(row),
      ...countsOf(row.id),
      companyCount: companyCounts.get(row.id) ?? 0,
      closestStarterLabel:
        row.closestStarterId === null ? null : (labelOf.get(row.closestStarterId) ?? null),
      requests: requestsByStarter.get(row.id) ?? [],
    }))
    .sort((a, b) => b.allTime - a.allTime);

  const live: LiveStarterDto[] = liveRows.map((row) => {
    const place = shown.findIndex((candidate) => candidate.id === row.id);
    return {
      ...toStarterDto(row),
      ...countsOf(row.id),
      placement: place < 0 ? 'Not showing' : `Showing ${PLACES[place] ?? 'first'}`,
      pinLine: pinLineFor(row, today),
    };
  });

  const away: AwayStarterDto[] = rows
    .filter((row) => row.status === 'hidden' || row.status === 'merged')
    .map((row) => ({
      id: row.id,
      label: row.label,
      allTime: countsOf(row.id).allTime,
      mergedIntoLabel:
        row.status === 'merged' && row.mergedIntoId !== null
          ? (labelOf.get(row.mergedIntoId) ?? null)
          : null,
    }));

  const mergeTargets = live.map((row) => ({ id: row.id, label: row.label, allTime: row.allTime }));

  return { shownNow, suggestions, live, away, mergeTargets };
}
