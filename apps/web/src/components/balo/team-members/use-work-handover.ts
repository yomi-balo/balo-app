'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { assignAwaitingProposal } from '@/lib/actions/team-members/assign-awaiting-proposal';
import {
  assignAwaitingWork,
  type AssignAwaitingWorkResult,
} from '@/lib/actions/team-members/assign-awaiting-work';
import { HANDOVER_FAILED_ERROR } from '@/lib/actions/team-members/member-action-errors';
import type {
  AwaitingWorkItemView,
  HandoverCandidateView,
  TeamMembersDto,
} from '@/lib/team-members/types';

/** The server's view the optimistic state is laid over; a new identity for either is a fresh read. */
interface ServerView {
  /** The agency whose band this is; a proposal handover is scoped to it. */
  agencyId: string;
  awaitingExpert: TeamMembersDto['awaitingExpert'];
  activeCounts: TeamMembersDto['activeCounts'];
}

interface WorkHandover {
  /** Work handed over since the last server read — its rows disappear before the refresh lands. */
  assignedIds: readonly string[];
  /** User id → active engagements added since the last server read, for the standing lines and counts. */
  countDeltas: Readonly<Record<string, number>>;
  /** The engagement whose handover is in flight, or null. */
  pendingId: string | null;
  /** A handover is in flight. */
  isBusy: boolean;
  assign: (item: AwaitingWorkItemView, candidate: HandoverCandidateView) => void;
}

function handedOverMessage(item: AwaitingWorkItemView, candidate: HandoverCandidateView): string {
  if (item.kind === 'proposal') {
    const who = candidate.isViewer ? 'You now have' : `${candidate.name} now has`;
    return `${who} the proposal for ${item.title}. We’ve let ${item.clientName || 'the client'} know.`;
  }
  const who = candidate.isViewer ? 'You take' : `${candidate.name} takes`;
  return `${who} over ${item.title}. We’ll let ${item.clientName} know.`;
}

/** Routes the handover to the action for the item's kind. */
function handOver(
  agencyId: string,
  item: AwaitingWorkItemView,
  candidate: HandoverCandidateView
): Promise<AssignAwaitingWorkResult> {
  if (item.kind === 'proposal') {
    return assignAwaitingProposal({ agencyId, proposalId: item.id, toUserId: candidate.userId });
  }
  return assignAwaitingWork({ engagementId: item.id, toUserId: candidate.userId });
}

/**
 * Handing awaiting work to a teammate from the "Needs an expert" band (BAL-686, and open proposals in BAL-702). On success the
 * row is hidden, the teammate's active count goes up by one (not for a proposal) and a toast names who takes over,
 * then the route refreshes to the truth. When the refreshed `server` view arrives (a new
 * `awaitingExpert` or `activeCounts` identity) the counts are dropped, because the server's
 * already include the move, and so are hidden ids whose rows it no longer lists. A repeat reads
 * "already handed over"; a refusal or a throw toasts the error and keeps the row. A ref guards a
 * double click, so one handover is one call.
 */
export function useWorkHandover(server: ServerView): WorkHandover {
  const router = useRouter();
  const [assignedIds, setAssignedIds] = useState<readonly string[]>([]);
  const [countDeltas, setCountDeltas] = useState<Readonly<Record<string, number>>>({});
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [seen, setSeen] = useState(server);
  const inFlight = useRef(false);

  if (seen.awaitingExpert !== server.awaitingExpert || seen.activeCounts !== server.activeCounts) {
    const listed = new Set((server.awaitingExpert ?? []).map((item) => item.id));
    setSeen(server);
    setCountDeltas({});
    setAssignedIds((current) => current.filter((id) => listed.has(id)));
  }

  const run = useCallback(
    async (item: AwaitingWorkItemView, candidate: HandoverCandidateView): Promise<void> => {
      try {
        const result = await handOver(server.agencyId, item, candidate);
        if (!result.success) {
          toast.error(result.error);
        } else if (result.assigned) {
          setAssignedIds((current) => [...current, item.id]);
          // A proposal isn't an engagement, so it adds nothing to the teammate's active count.
          if (item.kind !== 'proposal') {
            setCountDeltas((current) => ({
              ...current,
              [candidate.userId]: (current[candidate.userId] ?? 0) + 1,
            }));
          }
          toast.success(handedOverMessage(item, candidate));
        } else {
          toast.info('This was already handed over');
        }
        router.refresh();
      } catch (error) {
        Sentry.captureException(error);
        toast.error(HANDOVER_FAILED_ERROR);
      }
    },
    [router, server.agencyId]
  );

  const assign = useCallback(
    (item: AwaitingWorkItemView, candidate: HandoverCandidateView) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setPendingId(item.id);
      run(item, candidate)
        .catch((error: unknown) => Sentry.captureException(error))
        .finally(() => {
          inFlight.current = false;
          setPendingId(null);
        });
    },
    [run]
  );

  return { assignedIds, countDeltas, pendingId, isBusy: pendingId !== null, assign };
}
