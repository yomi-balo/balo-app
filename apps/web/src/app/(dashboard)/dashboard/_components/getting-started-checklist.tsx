'use client';

import { possessive } from '@balo/shared/parties';
import { cn } from '@/lib/utils';
import { baloCardClassName } from '@/components/balo/card/balo-card';
import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'motion/react';
import {
  User,
  DollarSign,
  Calendar,
  Clock,
  CreditCard,
  Pause,
  Smartphone,
  Sparkles,
  Check,
  ArrowRight,
} from 'lucide-react';
import { IconBadge } from '@/components/balo/icon-badge';
import type { ChecklistStatus } from '@/lib/actions/expert-checklist';
import { BookableSteps } from '@/components/balo/bookable-steps/bookable-steps';
import { useBookableSteps } from '@/components/balo/bookable-steps/use-bookable-steps';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';
import {
  CHECKLIST_GROUPS,
  CHECKLIST_ITEMS,
  expertSettingsHrefFor,
  payoutsWaitingLabel,
  type ChecklistItemKey,
} from '@/lib/constants/expert-checklist';
import type { LucideIcon } from 'lucide-react';

interface ChecklistItemUI {
  key: ChecklistItemKey;
  icon: LucideIcon;
  color: string;
  label: string;
  description: string;
}

/** Icon, colour and description per item; order and labels come from `CHECKLIST_ITEMS`. */
const CHECKLIST_ITEM_PRESENTATION = {
  profile: { icon: User, color: '#2563EB', description: 'Add your photo, headline, and bio' },
  rate: { icon: DollarSign, color: '#059669', description: 'Choose your consulting rate' },
  calendar: { icon: Calendar, color: '#7C3AED', description: 'Sync to prevent double bookings' },
  availability: { icon: Clock, color: '#0891B2', description: "Tell clients when you're free" },
  phone: {
    icon: Smartphone,
    color: '#DB2777',
    description: 'So clients can reach you when a call starts',
  },
  payouts: {
    icon: CreditCard,
    color: '#D97706',
    description: 'Add your payout details to get paid',
  },
} as const satisfies Record<
  ChecklistItemKey,
  Pick<ChecklistItemUI, 'icon' | 'color' | 'description'>
>;

const CHECKLIST_ITEMS_UI: readonly (ChecklistItemUI & { group: string })[] = CHECKLIST_ITEMS.map(
  (item) => ({
    key: item.key,
    label: item.label,
    group: item.group,
    ...CHECKLIST_ITEM_PRESENTATION[item.key],
  })
);

/** Shown in place of the availability row while the expert has paused new work. */
const PAUSED_AVAILABILITY_UI: Pick<ChecklistItemUI, 'icon' | 'label' | 'description'> = {
  icon: Pause,
  label: 'Paused for new work',
  description: 'Turn availability back on in Schedule',
};

/**
 * Shown in place of the payouts row while it waits on the agency's owner or an admin. Like the
 * paused row it is neither done nor to do for this member, so it takes no number.
 */
function waitingPayoutsUI(agencyName: string): Pick<ChecklistItemUI, 'label' | 'description'> {
  return {
    label: payoutsWaitingLabel(agencyName),
    description: `${possessive(agencyName)} owner or an admin adds these`,
  };
}

type RowState = 'complete' | 'todo' | 'paused' | 'waiting';

interface ChecklistRow {
  item: ChecklistItemUI;
  state: RowState;
  href: string;
}

function resolveRow(baseItem: ChecklistItemUI, status: ChecklistStatus): ChecklistRow {
  const href = expertSettingsHrefFor(baseItem.key);
  if (baseItem.key === 'availability' && !status.availableForWork) {
    return { item: { ...baseItem, ...PAUSED_AVAILABILITY_UI }, state: 'paused', href };
  }
  if (baseItem.key === 'payouts' && !status.items.payouts && status.payoutsWaitingOn !== null) {
    return {
      item: { ...baseItem, ...waitingPayoutsUI(status.payoutsWaitingOn) },
      state: 'waiting',
      href,
    };
  }
  return { item: baseItem, state: status.items[baseItem.key] ? 'complete' : 'todo', href };
}

const containerVariants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.08 },
  },
};

const itemVariants = {
  hidden: { x: -12, opacity: 0 },
  visible: { x: 0, opacity: 1, transition: { duration: 0.3, ease: 'easeOut' as const } },
};

interface NumberedRow extends ChecklistRow {
  /** 1-based position among the rows still to do; `null` for every other state. */
  displayNumber: number | null;
}

/**
 * Resolves every item to its row and numbers the to-do rows without a gap. The paused
 * availability row and the payouts row waiting on the agency are their own states, neither done
 * nor to do, so they take no number and do not advance the count.
 */
function buildRows(status: ChecklistStatus): Map<string, NumberedRow[]> {
  const rowsByGroup = new Map<string, NumberedRow[]>();
  let incompleteIndex = 0;
  for (const baseItem of CHECKLIST_ITEMS_UI) {
    const row = resolveRow(baseItem, status);
    if (row.state === 'todo') incompleteIndex++;
    const numbered: NumberedRow = {
      ...row,
      displayNumber: row.state === 'todo' ? incompleteIndex : null,
    };
    rowsByGroup.set(baseItem.group, [...(rowsByGroup.get(baseItem.group) ?? []), numbered]);
  }
  return rowsByGroup;
}

function ChecklistRowButton({
  row,
  onSelect,
}: Readonly<{ row: NumberedRow; onSelect: (href: string) => void }>): React.JSX.Element {
  const { item, state, href, displayNumber } = row;
  const isComplete = state === 'complete';
  const isNeutral = state === 'paused' || state === 'waiting';

  return (
    <motion.button
      variants={itemVariants}
      onClick={() => onSelect(href)}
      className="group hover:bg-muted/50 focus-visible:ring-ring flex w-full items-center gap-4 px-6 py-4 text-left transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
    >
      {/* Completion circle or number */}
      {isNeutral && <div aria-hidden="true" className="h-8 w-8 shrink-0" />}
      {isComplete && (
        <div
          className="from-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-r to-purple-500"
          style={{ animation: 'checkPop 0.3s ease-out' }}
        >
          <Check className="h-4 w-4 text-white" />
        </div>
      )}
      {state === 'todo' && (
        <div className="border-border text-muted-foreground flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-medium">
          {displayNumber}
        </div>
      )}

      {/* Icon badge */}
      <IconBadge
        icon={item.icon}
        color={item.color}
        size={36}
        iconSize={18}
        className={isComplete ? 'opacity-50' : ''}
      />

      {/* Label + description */}
      <div className="min-w-0 flex-1">
        <p
          className={
            isComplete
              ? 'text-muted-foreground text-sm line-through'
              : 'text-foreground text-sm font-medium'
          }
        >
          {item.label}
        </p>
        <p className="text-muted-foreground text-xs">{item.description}</p>
      </div>

      {/* Done badge, neutral Paused / Waiting badge, or arrow */}
      {isComplete && <span className="text-success text-xs font-medium">Done</span>}
      {isNeutral && (
        <span className="bg-paused-surface border-paused-border text-foreground/75 rounded-full border px-2 py-0.5 text-[11px] font-semibold">
          {state === 'paused' ? 'Paused' : 'Waiting'}
        </span>
      )}
      {(state === 'todo' || state === 'waiting') && (
        <ArrowRight className="text-muted-foreground h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" />
      )}
    </motion.button>
  );
}

/**
 * BAL-706 — the "Take bookings" group body while a bookable step is still missing: the shared
 * steps block, so the mobile number is verified in place and the calendar connects from here.
 * It sends no `returnTo`, so a calendar connect lands on Settings → Schedule.
 */
function BookingsGroupSteps({ view }: Readonly<{ view: BookableStepsView }>): React.JSX.Element {
  const state = useBookableSteps({ view, surface: 'dashboard' });
  return (
    <div className="px-6 py-4">
      <BookableSteps
        view={view}
        surface="dashboard"
        state={state}
        companyName=""
        returnTo={null}
        showCompleted
      />
    </div>
  );
}

interface GettingStartedChecklistProps {
  status: ChecklistStatus;
  /** BAL-706 — the live steps view; the bookings group renders it while any step is missing. */
  bookableSteps?: BookableStepsView | null;
}

export function GettingStartedChecklist({
  status,
  bookableSteps = null,
}: Readonly<GettingStartedChecklistProps>): React.JSX.Element {
  const router = useRouter();
  const { completedCount } = status;
  const progressPercent = (completedCount / CHECKLIST_ITEMS.length) * 100;
  const rowsByGroup = buildRows(status);
  const openHref = useCallback((href: string) => router.push(href), [router]);

  return (
    <motion.div
      initial={{ y: 16, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.4, delay: 0.1, ease: 'easeOut' }}
      className={cn(baloCardClassName(), 'mb-4 overflow-hidden')}
    >
      {/* Header section */}
      <div className="from-primary/5 dark:from-primary/10 bg-gradient-to-r to-purple-500/5 p-6 dark:to-purple-500/10">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <IconBadge icon={Sparkles} color="#7C3AED" size={36} iconSize={18} />
            <div>
              <h3 className="text-foreground text-base font-semibold">Getting Started</h3>
              <p className="text-muted-foreground text-sm">
                Appear in search, take bookings, then get paid.
              </p>
            </div>
          </div>
          <div className="text-right">
            <span className="from-primary bg-gradient-to-r to-purple-500 bg-clip-text text-2xl font-semibold text-transparent tabular-nums">
              {completedCount}/{CHECKLIST_ITEMS.length}
            </span>
          </div>
        </div>

        {/* Progress bar */}
        <div className="bg-muted mt-4 h-2 overflow-hidden rounded-full">
          <div
            className="from-primary h-full rounded-full bg-gradient-to-r to-purple-500"
            style={{
              width: `${progressPercent}%`,
              animation: 'progressFill 0.6s ease-out',
            }}
          />
        </div>
      </div>

      {/* Checklist items, one block per setup stage */}
      <motion.div
        className="divide-border divide-y"
        variants={containerVariants}
        initial="hidden"
        animate="visible"
      >
        {CHECKLIST_GROUPS.map((group) => (
          <section key={group.key} aria-labelledby={`checklist-group-${group.key}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-6 pt-4 pb-1">
              <h4
                id={`checklist-group-${group.key}`}
                className="text-muted-foreground text-xs font-semibold"
              >
                {group.heading}
              </h4>
              {group.note !== null && (
                <span className="text-muted-foreground text-xs">{group.note}</span>
              )}
            </div>
            {group.key === 'bookings' &&
            bookableSteps !== null &&
            bookableSteps.missing.length > 0 ? (
              <BookingsGroupSteps view={bookableSteps} />
            ) : (
              <div className="divide-border divide-y">
                {(rowsByGroup.get(group.key) ?? []).map((row) => (
                  <ChecklistRowButton key={row.item.key} row={row} onSelect={openHref} />
                ))}
              </div>
            )}
          </section>
        ))}
      </motion.div>
    </motion.div>
  );
}
