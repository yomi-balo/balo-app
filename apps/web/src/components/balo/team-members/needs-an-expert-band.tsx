'use client';

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { motion, useReducedMotion } from 'motion/react';
import { Briefcase, FileText, MessageSquare } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type {
  AgencyWorkKind,
  AwaitingWorkItemView,
  HandoverCandidateView,
} from '@/lib/team-members/types';
import { AssignMenu } from './assign-menu';
import { HandoverConfirm } from './handover-confirm';
import { handoverProposalLine, handoverRateLine } from './members-format';

const KIND: Readonly<Record<AgencyWorkKind, { label: string; Icon: LucideIcon }>> = {
  case: { label: 'Case', Icon: MessageSquare },
  project: { label: 'Project', Icon: Briefcase },
  proposal: { label: 'Proposal', Icon: FileText },
};

/** The DOM id of a row's confirm "Cancel", where focus lands once the menu has closed. */
function cancelId(itemId: string): string {
  return `handover-cancel-${itemId}`;
}

/** The DOM id of a row's Assign trigger, for moving focus to it. */
export function assignTriggerId(itemId: string): string {
  return `assign-trigger-${itemId}`;
}

interface AssignProps {
  /** Who can take the work over — the approved experts on the team, the viewer included. */
  candidates: readonly HandoverCandidateView[];
  /** User id → active engagements, for the menu's standing lines. */
  activeCounts: Readonly<Record<string, number>>;
  /** User id → client per-minute rate (minor units) of each teammate with a rate; cases need one. */
  clientRates?: Readonly<Record<string, number>> | null;
  /** A handover is in flight. */
  isBusy: boolean;
  /** The engagement whose handover is in flight; its trigger reads "Assigning…". */
  pendingId?: string | null;
  onAssign: (item: AwaitingWorkItemView, candidate: HandoverCandidateView) => void;
}

const NO_RATE_LABEL = 'Ask a teammate to set their rate in their expert settings';

function WorkRow({
  item,
  candidates,
  activeCounts,
  clientRates,
  isBusy,
  pendingId,
  onAssign,
}: Readonly<{ item: AwaitingWorkItemView } & AssignProps>): React.JSX.Element {
  const { label, Icon } = KIND[item.kind];
  const [choice, setChoice] = useState<HandoverCandidateView | null>(null);
  // A case bills at the new expert's rate, so only teammates with one are offered; a project or a
  // proposal has none.
  const rates = item.kind === 'case' ? (clientRates ?? {}) : undefined;
  const offered = rates === undefined ? candidates : candidates.filter((c) => c.userId in rates);
  const choiceRate = choice === null ? undefined : rates?.[choice.userId];

  const justChose = useRef(false);

  const handleChoose = useCallback((candidate: HandoverCandidateView) => {
    justChose.current = true;
    setChoice(candidate);
  }, []);
  const handleCancel = useCallback(() => {
    setChoice(null);
    document.getElementById(assignTriggerId(item.id))?.focus();
  }, [item.id]);
  // Closing the menu after a pick would hand focus back to the trigger; the confirm takes it.
  // Any other close (Escape, a click away) leaves focus on the trigger.
  const handleMenuClosed = useCallback(
    (event: Event) => {
      if (!justChose.current) return;
      justChose.current = false;
      const cancel = document.getElementById(cancelId(item.id));
      if (cancel === null) return;
      event.preventDefault();
      cancel.focus();
    },
    [item.id]
  );
  const handleConfirm = useCallback(() => {
    if (choice === null) return;
    setChoice(null);
    onAssign(item, choice);
  }, [choice, item, onAssign]);

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
        <span
          className="bg-warning/10 text-warning-strong flex h-9 w-9 flex-none items-center justify-center rounded-lg"
          aria-hidden="true"
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <div className="text-foreground truncate text-sm font-semibold">{item.title}</div>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
            <span>{`${label} for ${item.clientName}`}</span>
            <span aria-hidden="true">·</span>
            <span>{`Was ${item.fromName}’s`}</span>
          </div>
        </div>
        <div className="flex gap-2">
          {item.href !== null && (
            <Button asChild variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
              <Link href={item.href} aria-label={`Open ${item.title}`}>
                Open
              </Link>
            </Button>
          )}
          <AssignMenu
            title={item.title}
            candidates={offered}
            activeCounts={activeCounts}
            rates={rates}
            emptyLabel={candidates.length > 0 && rates !== undefined ? NO_RATE_LABEL : undefined}
            busy={isBusy}
            pending={pendingId === item.id}
            triggerId={assignTriggerId(item.id)}
            onCloseAutoFocus={handleMenuClosed}
            onAssign={handleChoose}
          />
        </div>
      </div>
      {choice !== null && (
        <HandoverConfirm
          title={item.title}
          name={choice.name}
          question={
            item.kind === 'proposal'
              ? `Hand ${item.fromName}’s proposal for ${item.title} to ${choice.name}`
              : undefined
          }
          clientName={item.clientName}
          proposalLine={
            item.kind === 'proposal'
              ? handoverProposalLine(item.fromName, item.clientName, choice.name)
              : undefined
          }
          rateLine={
            choiceRate === undefined
              ? undefined
              : handoverRateLine(choice.name, choiceRate, item.clientRatePerMinuteMinor)
          }
          cancelId={cancelId(item.id)}
          busy={isBusy}
          onCancel={handleCancel}
          onConfirm={handleConfirm}
        />
      )}
    </>
  );
}

/**
 * The "Needs an expert" band at the top of the agency Members card: live work and open proposals whose
 * expert has left, for the admins who can host and manage it in the meantime. Each row offers Open and an
 * Assign menu; picking a teammate opens a confirm, and only "Hand over" gives the work to them.
 * Renders nothing when there is none, because there is nothing to act on. Flat: a tinted border
 * and fill, no shadow. It fades in on mount; reduced motion is honoured through the transition
 * only, so the element tree and its `initial` style are identical for every viewer and hydration
 * matches.
 */
export function NeedsAnExpertBand({
  items,
  candidates,
  activeCounts,
  clientRates,
  isBusy,
  pendingId,
  headingRef,
  onAssign,
}: Readonly<
  {
    items: readonly AwaitingWorkItemView[];
    /** For moving focus to the heading after a row is handed over. */
    headingRef?: React.Ref<HTMLHeadingElement>;
  } & AssignProps
>): React.JSX.Element | null {
  const shouldReduceMotion = useReducedMotion();
  if (items.length === 0) return null;
  return (
    <motion.section
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.2 }}
      aria-label="Needs an expert"
      className="border-warning/30 bg-warning/5 mb-2 rounded-2xl border px-3.5 pt-3 pb-1"
    >
      <h3
        ref={headingRef}
        tabIndex={-1}
        className="text-warning-strong text-[12.5px] font-semibold outline-none"
      >
        Needs an expert
      </h3>
      <p className="text-muted-foreground mt-1 max-w-prose text-[13px] leading-relaxed">
        {items.every((item) => item.kind === 'proposal')
          ? 'Hand each proposal to a teammate. We’ll copy it across and tell the client.'
          : 'You and the other admins can host and manage this work in the meantime. Time can only be logged once an expert takes over.'}
      </p>
      <ul>
        {items.map((item, index) => (
          <li key={item.id} className={index === 0 ? undefined : 'border-warning/30 border-t'}>
            <WorkRow
              item={item}
              candidates={candidates}
              activeCounts={activeCounts}
              clientRates={clientRates}
              isBusy={isBusy}
              pendingId={pendingId}
              onAssign={onAssign}
            />
          </li>
        ))}
      </ul>
    </motion.section>
  );
}
