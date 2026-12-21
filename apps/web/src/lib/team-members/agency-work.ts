import 'server-only';

import { agencyWorkRepository, type AgencyWorkRow } from '@balo/db';
import { deriveSessionEstimate } from '@balo/shared/credit';
import { log } from '@/lib/logging';
import type { AgencyWorkItemView, AwaitingWorkItemView } from './types';

const UNTITLED_WORK = 'Untitled work';
const CLIENT_FALLBACK = 'a client';
const FORMER_TEAMMATE = 'A former teammate';

export interface AgencyWorkData {
  /** User id → active engagements delivered. Null = the read failed. */
  activeCounts: Record<string, number> | null;
  /** User id → live work, every member for a manager, only the viewer's own otherwise. */
  liveWork: Record<string, AgencyWorkItemView[]> | null;
  /** Managers only: undefined for anyone else, null when the read failed. */
  awaitingExpert: AwaitingWorkItemView[] | null | undefined;
}

const HREF_BUILDERS: Record<AgencyWorkRow['kind'], (targetId: string) => string | null> = {
  case: (targetId) => `/cases/${targetId}`,
  project: (targetId) => `/engagements/${targetId}`,
  // A manager can't open a departed expert's request: the agency arm needs the profile's agency.
  proposal: () => null,
};

/** One repository row as the Team tab renders it. */
export function toWorkItemView(row: AgencyWorkRow): AgencyWorkItemView {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title ?? UNTITLED_WORK,
    clientName: row.clientName ?? CLIENT_FALLBACK,
    href: HREF_BUILDERS[row.kind](row.targetId),
  };
}

/** A case's client rate for the departed expert's current rate; null for a project or no rate. */
function clientRateOf(row: AgencyWorkRow): number | null {
  if (row.kind !== 'case' || row.expertRateCents === null || row.expertRateCents <= 0) return null;
  return deriveSessionEstimate({
    expertRateMinorPerMinute: row.expertRateCents,
    estimatedMinutes: 0,
  }).clientRateMinorPerMinute;
}

function toAwaitingView(row: AgencyWorkRow): AwaitingWorkItemView {
  const fromName = [row.expertFirstName, row.expertLastName].filter(Boolean).join(' ').trim();
  return {
    ...toWorkItemView(row),
    fromName: fromName.length > 0 ? fromName : FORMER_TEAMMATE,
    clientRatePerMinuteMinor: clientRateOf(row),
  };
}

function describeFailure(error: unknown): { error: string; stack: string | undefined } {
  return {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

function countEngagements(rows: readonly AgencyWorkRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.expertUserId] = (counts[row.expertUserId] ?? 0) + 1;
  }
  return counts;
}

function groupByMember(
  rows: readonly AgencyWorkRow[],
  visibleTo: string | null
): Record<string, AgencyWorkItemView[]> {
  const grouped: Record<string, AgencyWorkItemView[]> = {};
  for (const row of rows) {
    if (visibleTo !== null && row.expertUserId !== visibleTo) continue;
    const items = grouped[row.expertUserId] ?? [];
    items.push(toWorkItemView(row));
    grouped[row.expertUserId] = items;
  }
  return grouped;
}

async function loadAwaitingExpert(agencyId: string): Promise<AwaitingWorkItemView[] | null> {
  try {
    return (await agencyWorkRepository.listAwaitingExpert(agencyId)).map(toAwaitingView);
  } catch (error) {
    log.error('Failed to load agency work awaiting an expert', {
      agencyId,
      ...describeFailure(error),
    });
    return null;
  }
}

async function loadLiveRows(agencyId: string): Promise<AgencyWorkRow[] | null> {
  try {
    return await agencyWorkRepository.listLiveWorkByMember(agencyId);
  } catch (error) {
    log.error('Failed to load agency live work', { agencyId, ...describeFailure(error) });
    return null;
  }
}

/**
 * The agency Team tab's work data. Live work is read for every viewer (the per-member "N active"
 * count is shown to all), but the item lists are narrowed to the viewer's own work unless they
 * manage members. The awaiting-expert band is read for managers only. Each read is contained: a
 * failure nulls that field and is logged, never thrown.
 */
export async function loadAgencyWork(
  agencyId: string,
  viewer: { userId: string; manages: boolean }
): Promise<AgencyWorkData> {
  const [liveRows, awaitingExpert] = await Promise.all([
    loadLiveRows(agencyId),
    viewer.manages ? loadAwaitingExpert(agencyId) : undefined,
  ]);

  if (liveRows === null) {
    return { activeCounts: null, liveWork: null, awaitingExpert };
  }
  const onlyUserId = viewer.manages ? null : viewer.userId;
  return {
    activeCounts: countEngagements(liveRows),
    liveWork: groupByMember(liveRows, onlyUserId),
    awaitingExpert,
  };
}
