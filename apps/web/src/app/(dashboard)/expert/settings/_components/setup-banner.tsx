import Link from 'next/link';
import { AlertTriangle, ArrowLeft, Clock, CheckCircle2, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  CHECKLIST_ITEMS,
  expertSettingsHrefFor,
  expertSettingsTabFor,
  type ChecklistGroupKey,
  type ChecklistItemKey,
} from '@/lib/constants/expert-checklist';
import type { ChecklistStatus } from '@/lib/actions/expert-checklist';

interface SetupBannerProps {
  readonly status: ChecklistStatus;
  /** The settings tab on screen (the page's resolved `?tab=`). */
  readonly activeTab: string;
  /** The page's validated `?setup=` — the checklist step the expert followed a link to do. */
  readonly setupStep: string | null;
}

interface SetupStep {
  readonly key: ChecklistItemKey;
  readonly label: string;
  /** 1-based position in `CHECKLIST_ITEMS`. */
  readonly position: number;
  /** The other incomplete items, so the count never includes `key` itself. */
  readonly otherOpenSteps: number;
  /** True when this is the `?setup=` step the expert arrived to do, not simply the next one. */
  readonly chosen: boolean;
  /** The agency this step waits on, when it is for the agency's owner or an admin to do. */
  readonly waitingOn: string | null;
}

/**
 * The setup stage the expert is in, which is the checklist group the banner points into: not in
 * search yet, in search but not bookable, or bookable with only payout details left.
 */
function currentStage(status: ChecklistStatus): ChecklistGroupKey {
  if (!status.searchable) return 'search';
  if (!status.bookable) return 'bookings';
  return 'paid';
}

/**
 * The step the banner names: the `?setup=` step while it is still incomplete, otherwise the
 * first incomplete item of the current stage's group, otherwise the first incomplete item in
 * `CHECKLIST_ITEMS` order. A `?setup=payouts` step is honoured only once the stage is `paid`,
 * because payouts gate neither search nor bookings. Counted from `items` against the real
 * checklist — never a hard-coded total — so a step being worked on is only ever reported as done
 * once `items[key]` says so.
 */
function findSetupStep(
  status: ChecklistStatus,
  stage: ChecklistGroupKey,
  setupStep: string | null
): SetupStep | null {
  const { items, payoutsWaitingOn } = status;
  const open = CHECKLIST_ITEMS.filter((item) => !items[item.key]);
  const chosen = open.find(
    (item) => item.key === setupStep && (item.key !== 'payouts' || stage === 'paid')
  );
  const inStage = open.find((item) => item.group === stage);
  const [first] = open;
  const step = chosen ?? inStage ?? first;
  if (step === undefined) return null;
  return {
    key: step.key,
    label: step.label,
    waitingOn: step.key === 'payouts' ? payoutsWaitingOn : null,
    position: CHECKLIST_ITEMS.findIndex((item) => item.key === step.key) + 1,
    otherOpenSteps: open.length - 1,
    chosen: chosen !== undefined,
  };
}

/** The opening clause of the banner per stage. */
const STAGE_LEAD = {
  search: 'Not visible to clients yet',
  bookings: 'In search, not bookable yet',
  paid: "You're in search and taking bookings",
} as const satisfies Record<ChecklistGroupKey, string>;

function DashboardLink({ className }: Readonly<{ className: string }>): React.JSX.Element {
  return (
    <Link
      href="/dashboard"
      className={`${className} focus-visible:ring-ring/50 inline-flex h-11 items-center gap-1 self-start rounded-lg px-2 text-[13px] font-medium outline-none hover:underline focus-visible:ring-[3px] sm:h-8 sm:self-auto`}
    >
      <ArrowLeft className="size-3.5" aria-hidden="true" />
      Dashboard
    </Link>
  );
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * BAL-414 (D11) — the expert-settings listing-status surface, derived from the ALREADY-FETCHED
 * `ChecklistStatus` (no second query, no shape change).
 *
 * Three stages (ADR-1065), each with its own lead: not in search yet (amber), in search but not
 * bookable (amber), and bookable with only payout details left (neutral). The banner names a step
 * (invitation-framed — what to do, never what is missing) with a "Continue setup" link to that
 * step's tab. The link is hidden while that tab is already on screen, so it is never a no-op.
 * Arriving from the dashboard checklist (`?setup=`) names THAT step with its "step N of M"
 * position while it is still open, and adds a way back to the dashboard. Complete: a quiet
 * one-line confirmation.
 */
export function SetupBanner({
  status,
  activeTab,
  setupStep,
}: Readonly<SetupBannerProps>): React.JSX.Element | null {
  if (status.allComplete) {
    return (
      <p className="text-success-strong flex items-center gap-1.5 text-sm font-medium">
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        You&apos;re appearing in search.
      </p>
    );
  }

  // `allComplete` false with every item true is an inconsistent snapshot: say nothing rather
  // than name a step that is already done or claim a listing that is not live.
  const stage = currentStage(status);
  const step = findSetupStep(status, stage, setupStep);
  if (!step) return null;

  const lead = STAGE_LEAD[stage];
  const showDashboard = setupStep !== null;
  const showContinue = expertSettingsTabFor(step.key) !== activeTab;

  if (step.waitingOn !== null) {
    return (
      <NeutralBanner showDashboard={showDashboard}>
        {lead} — waiting on <strong className="font-semibold">{step.waitingOn}</strong> to add
        payout details before your first payout
      </NeutralBanner>
    );
  }

  if (stage === 'paid') {
    return (
      <NeutralBanner
        showDashboard={showDashboard}
        continueHref={showContinue ? expertSettingsHrefFor(step.key) : null}
      >
        {lead} — add payout details before your first payout
      </NeutralBanner>
    );
  }

  const stepNoun = step.otherOpenSteps === 1 ? 'step' : 'steps';
  const remainingCopy = step.chosen
    ? `${step.otherOpenSteps} other ${stepNoun} still to do`
    : `${step.otherOpenSteps} more ${stepNoun} after that`;

  return (
    <div className="border-warning/40 bg-warning/10 flex flex-col gap-3 rounded-[10px] border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="text-warning-strong mt-px h-4 w-4 shrink-0" aria-hidden="true" />
        <p className="text-warning-strong text-[13px] leading-[18px]">
          {lead} — {step.chosen ? `step ${step.position} of ${CHECKLIST_ITEMS.length}, ` : 'next, '}
          <strong className="font-semibold">{lowerFirst(step.label)}</strong>
          {step.otherOpenSteps > 0 && <span> ({remainingCopy})</span>}
        </p>
      </div>
      {(showDashboard || showContinue) && (
        <div className="ml-[26px] flex items-center gap-1 self-start sm:ml-0 sm:self-auto">
          {showDashboard && <DashboardLink className="text-warning-strong" />}
          {showContinue && (
            <Button
              asChild
              size="sm"
              className="bg-warning-strong hover:bg-warning-strong/90 dark:text-warning-foreground h-11 rounded-lg px-3.5 text-[13px] text-white has-[>svg]:px-3.5 sm:h-8"
            >
              <Link href={expertSettingsHrefFor(step.key)}>
                Continue setup
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The quiet banner for the payouts stage, where nothing blocks search or bookings. Its optional
 * `continueHref` renders a solid primary "Continue setup" link; the way back to the dashboard
 * shows when the expert followed a checklist link.
 */
function NeutralBanner({
  children,
  showDashboard,
  continueHref = null,
}: Readonly<{
  children: React.ReactNode;
  showDashboard: boolean;
  continueHref?: string | null;
}>): React.JSX.Element {
  return (
    <div className="border-paused-border bg-paused-surface flex flex-col gap-3 rounded-[10px] border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex items-start gap-2.5">
        <Clock className="text-foreground/75 mt-px h-4 w-4 shrink-0" aria-hidden="true" />
        <p className="text-foreground/75 text-[13px] leading-[18px]">{children}</p>
      </div>
      {(showDashboard || continueHref !== null) && (
        <div className="ml-[26px] flex items-center gap-1 self-start sm:ml-0 sm:self-auto">
          {showDashboard && <DashboardLink className="text-foreground/75" />}
          {continueHref !== null && (
            <Button asChild size="sm" className="h-11 rounded-lg px-3.5 text-[13px] sm:h-8">
              <Link href={continueHref}>
                Continue setup
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
