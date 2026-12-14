'use client';

import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { GettingStartedChecklist } from './getting-started-checklist';
import { CelebrationCard } from './celebration-card';
import { EarningsCard } from './earnings-card';
import { GhostClientsCard } from './ghost-clients-card';
import { DashboardRefreshOnFocus } from './dashboard-refresh-on-focus';
import { track, EXPERT_SETUP_EVENTS } from '@/lib/analytics';
import { CHECKLIST_ITEMS } from '@/lib/constants/expert-checklist';
import { publicProfileHrefFor } from '@/lib/expert/live-status-view';
import type { ChecklistStatus } from '@/lib/actions/expert-checklist';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';

interface ExpertDashboardProps {
  checklistStatus: ChecklistStatus | null;
  /** BAL-706 — the live bookable-steps view for the checklist's "Take bookings" group. */
  bookableSteps?: BookableStepsView | null;
  userName: string;
  /** BAL-566 — the Up next slot (or the ghost card), streamed in via Suspense by `page.tsx`. */
  upNext: React.ReactNode;
  /** BAL-600 — the Your move rail, streamed in via Suspense by `page.tsx`. */
  yourMove: React.ReactNode;
}

export function ExpertDashboard({
  checklistStatus,
  bookableSteps = null,
  userName,
  upNext,
  yourMove,
}: Readonly<ExpertDashboardProps>): React.JSX.Element {
  const isAllComplete = checklistStatus?.allComplete ?? false;
  const isBookable = checklistStatus?.bookable ?? false;
  const liveCelebrationSeen = checklistStatus?.liveCelebrationSeen ?? false;
  // The card stamps "seen" as it mounts, and `DashboardRefreshOnFocus` then re-reads the status
  // with `liveCelebrationSeen: true`. Latch so the card is not pulled out mid-visit.
  const [celebrationLatched, setCelebrationLatched] = useState(false);
  const shouldCelebrate = isBookable && !liveCelebrationSeen;
  useEffect(() => {
    if (shouldCelebrate) setCelebrationLatched(true);
  }, [shouldCelebrate]);
  const showCelebration = isBookable && (!liveCelebrationSeen || celebrationLatched);
  const prevItems = useRef<ChecklistStatus['items'] | null>(null);
  const prevAllComplete = useRef<boolean | null>(null);

  // Track setup step completion events
  useEffect(() => {
    if (!checklistStatus) return;

    const { completedCount, allComplete, items } = checklistStatus;

    // Detect individual step completions (only newly completed steps)
    if (prevItems.current !== null) {
      const itemKeys = CHECKLIST_ITEMS.map((item) => item.key);
      for (const key of itemKeys) {
        const wasComplete = prevItems.current[key as keyof typeof items];
        const isNowComplete = items[key as keyof typeof items];
        if (isNowComplete && !wasComplete) {
          const stepIndex = itemKeys.indexOf(key);
          track(EXPERT_SETUP_EVENTS.SETUP_STEP_COMPLETED, {
            step: key,
            step_number: stepIndex + 1,
            completed_count: completedCount,
            total: 6,
          });
        }
      }
    }

    // Detect all-complete transition
    if (prevAllComplete.current === false && allComplete) {
      track(EXPERT_SETUP_EVENTS.SETUP_ALL_COMPLETE, {});
    }

    prevItems.current = items;
    prevAllComplete.current = allComplete;
  }, [checklistStatus]);

  return (
    <div>
      <DashboardRefreshOnFocus />
      {/* Page header */}
      <motion.div
        initial={{ y: 16, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        className="mb-6"
      >
        <h2 className="text-foreground text-2xl font-semibold">Welcome back, {userName}</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Here&apos;s what&apos;s happening with your expert account.
        </p>
      </motion.div>

      {/* Checklist or Celebration */}
      {checklistStatus && showCelebration && (
        <CelebrationCard
          publicProfileHref={publicProfileHrefFor(
            checklistStatus.username,
            checklistStatus.searchable
          )}
        />
      )}
      {checklistStatus && !isAllComplete && (
        <GettingStartedChecklist status={checklistStatus} bookableSteps={bookableSteps} />
      )}

      {/* Up next (or the ghost card) beside the earnings and Clients cards, then Your move. */}
      <div className="mb-4 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        {upNext}
        <div className="flex min-w-0 flex-col gap-4">
          <EarningsCard />
          <GhostClientsCard />
        </div>
      </div>

      {yourMove}
    </div>
  );
}
