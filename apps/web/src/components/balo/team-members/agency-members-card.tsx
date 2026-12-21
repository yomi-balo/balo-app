'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import type {
  AwaitingWorkItemView,
  HandoverCandidateView,
  TeamMembersDto,
} from '@/lib/team-members/types';
import { MembersSection } from './members-section';
import { NeedsAnExpertBand, assignTriggerId } from './needs-an-expert-band';
import { handoverCandidates } from './members-format';
import { useWorkHandover } from './use-work-handover';

/** The counts shown for each member: the server's, plus what was handed over in this session. */
function withDeltas(
  base: TeamMembersDto['activeCounts'],
  deltas: Readonly<Record<string, number>>
): TeamMembersDto['activeCounts'] {
  if (base === null || base === undefined) return base;
  const merged: Record<string, number> = { ...base };
  for (const [userId, added] of Object.entries(deltas)) {
    merged[userId] = (merged[userId] ?? 0) + added;
  }
  return merged;
}

/** Where focus goes once the handed-over row is gone: the next row, the band, or the section. */
type FocusTarget =
  | { kind: 'row'; removedId: string; nextId: string }
  | { kind: 'band'; removedId: string }
  | { kind: 'section'; removedId: string };

function focusTargetAfter(
  items: readonly AwaitingWorkItemView[],
  removed: AwaitingWorkItemView
): FocusTarget {
  const next = items[items.findIndex((item) => item.id === removed.id) + 1];
  if (next !== undefined) return { kind: 'row', removedId: removed.id, nextId: next.id };
  if (items.length > 1) return { kind: 'band', removedId: removed.id };
  return { kind: 'section', removedId: removed.id };
}

/**
 * The agency Members card with its "Needs an expert" band (BAL-686). It owns the handover state,
 * so handing work over hides the row and adds one to that teammate's active count in the list
 * below at once, before the refresh lands. The band is left out when nothing is waiting. When a
 * handed-over row disappears, focus moves on rather than falling to the page: to the next row's
 * Assign trigger, else the band heading, else the section heading once the band is empty.
 */
export function AgencyMembersCard({ dto }: Readonly<{ dto: TeamMembersDto }>): React.JSX.Element {
  const { assignedIds, countDeltas, pendingId, isBusy, assign } = useWorkHandover({
    agencyId: dto.partyId,
    awaitingExpert: dto.awaitingExpert,
    activeCounts: dto.activeCounts,
  });
  const { members, viewer, awaitingExpert } = dto;
  const sectionRef = useRef<HTMLDivElement>(null);
  const bandHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusTarget = useRef<FocusTarget | null>(null);

  const candidates = useMemo(
    () => handoverCandidates(members ?? [], viewer.userId),
    [members, viewer.userId]
  );
  const unassigned = useMemo(
    () => (awaitingExpert ?? []).filter((item) => !assignedIds.includes(item.id)),
    [awaitingExpert, assignedIds]
  );
  const activeCounts = useMemo(
    () => withDeltas(dto.activeCounts, countDeltas),
    [dto.activeCounts, countDeltas]
  );
  const countsForMenu = useMemo(() => activeCounts ?? {}, [activeCounts]);

  const handleAssign = useCallback(
    (item: AwaitingWorkItemView, candidate: HandoverCandidateView) => {
      focusTarget.current = focusTargetAfter(unassigned, item);
      assign(item, candidate);
    },
    [assign, unassigned]
  );

  useEffect(() => {
    // Triggers are disabled while a handover runs, so focus waits for it to settle. A row that
    // is still listed means the handover did not take, and focus returns to its Assign trigger.
    const target = focusTarget.current;
    if (target === null || isBusy) return;
    focusTarget.current = null;
    if (unassigned.some((item) => item.id === target.removedId)) {
      document.getElementById(assignTriggerId(target.removedId))?.focus();
      return;
    }
    if (target.kind === 'row') {
      document.getElementById(assignTriggerId(target.nextId))?.focus();
    } else if (target.kind === 'band') {
      bandHeadingRef.current?.focus();
    } else {
      const heading = sectionRef.current?.querySelector('h2');
      heading?.setAttribute('tabindex', '-1');
      heading?.focus();
    }
  }, [isBusy, unassigned]);

  const waitingBand =
    unassigned.length > 0 ? (
      <NeedsAnExpertBand
        items={unassigned}
        candidates={candidates}
        activeCounts={countsForMenu}
        clientRates={dto.clientRates}
        isBusy={isBusy}
        pendingId={pendingId}
        headingRef={bandHeadingRef}
        onAssign={handleAssign}
      />
    ) : undefined;

  return (
    <div ref={sectionRef}>
      <MembersSection dto={{ ...dto, activeCounts }} waitingBand={waitingBand} />
    </div>
  );
}
