'use client';

import { useCallback } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { HandoverCandidateView } from '@/lib/team-members/types';
import { candidateLine } from './members-format';

interface AssignMenuProps {
  /** The work's title, for the trigger and menu names. */
  title: string;
  candidates: readonly HandoverCandidateView[];
  /** User id → active engagements, for the standing line ("2 active"). */
  activeCounts: Readonly<Record<string, number>>;
  /**
   * Cases only: user id → client per-minute rate (minor units), shown after each standing line.
   * Absent on a project, which shows no rate.
   */
  rates?: Readonly<Record<string, number>>;
  /** The menu's note when there is nobody to offer; defaults to the invitation to add an expert. */
  emptyLabel?: string;
  /** The menu has closed; call `preventDefault` to keep focus off the trigger. */
  onCloseAutoFocus?: (event: Event) => void;
  /** A handover is in flight; the trigger is disabled until it settles. */
  busy: boolean;
  /** This row's handover is the one in flight; its trigger reads "Assigning…". */
  pending?: boolean;
  /** The trigger's DOM id, so focus can return to it once a neighbouring row is handed over. */
  triggerId?: string;
  onAssign: (candidate: HandoverCandidateView) => void;
}

const EMPTY_LABEL = 'Invite an approved expert to your team to hand this over';

function CandidateItem({
  candidate,
  activeCount,
  rateMinor,
  onAssign,
}: Readonly<{
  candidate: HandoverCandidateView;
  activeCount: number;
  rateMinor?: number;
  onAssign: (candidate: HandoverCandidateView) => void;
}>): React.JSX.Element {
  const handleSelect = useCallback(() => onAssign(candidate), [candidate, onAssign]);
  return (
    <DropdownMenuItem onSelect={handleSelect} className="min-h-11 items-start py-2 sm:min-h-9">
      <span className="flex flex-col gap-0.5">
        <span className="text-foreground flex items-center gap-1.5 text-sm font-semibold">
          {candidate.name}
          {candidate.isViewer && (
            <span className="bg-muted text-muted-foreground rounded-full px-1.5 py-px text-[11px] font-semibold">
              You
            </span>
          )}
        </span>
        <span className="text-muted-foreground text-xs leading-snug">
          {candidateLine(candidate.standing, activeCount, rateMinor)}
        </span>
      </span>
    </DropdownMenuItem>
  );
}

/**
 * The "Assign" control on a "Needs an expert" row: a menu of the approved experts on the team,
 * the viewer included, each with their standing. The list is a hint; the server re-checks who is
 * eligible. With nobody to offer, the menu invites the admin to add an expert in one disabled
 * item.
 */
export function AssignMenu({
  title,
  candidates,
  activeCounts,
  rates,
  emptyLabel = EMPTY_LABEL,
  onCloseAutoFocus,
  busy,
  pending = false,
  triggerId,
  onAssign,
}: Readonly<AssignMenuProps>): React.JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={busy}>
        <Button
          id={triggerId}
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Assign ${title}`}
          aria-busy={pending}
          className="min-h-11 sm:min-h-8"
        >
          {pending ? 'Assigning…' : 'Assign'}
          {!pending && <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={onCloseAutoFocus}
        aria-label={`Who takes over ${title}`}
        aria-labelledby={undefined}
        className="max-h-72 w-72 overflow-y-auto"
      >
        {candidates.length === 0 ? (
          <DropdownMenuItem disabled className="text-[13px]">
            {emptyLabel}
          </DropdownMenuItem>
        ) : (
          <>
            {candidates.map((candidate) => (
              <CandidateItem
                key={candidate.userId}
                candidate={candidate}
                activeCount={activeCounts[candidate.userId] ?? 0}
                rateMinor={rates?.[candidate.userId]}
                onAssign={onAssign}
              />
            ))}
            <p className="text-muted-foreground border-border mt-1 border-t px-2 pt-2 pb-1 text-xs">
              The client is told who takes over.
            </p>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
