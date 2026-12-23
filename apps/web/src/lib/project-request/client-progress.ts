import type { ProjectRequestStatus } from './resolve-request-lens';

export interface ProgressStepView {
  label: string;
  hint?: string;
}

export const CLIENT_STEP_LABELS = [
  'Brief sent',
  'Under review',
  'Meet your experts',
  'Proposals',
  'Project starts',
] as const;

/**
 * Index of the CURRENT step in the five-step list; one past the end means every step is done.
 * A total `Record`, so a new status enum value fails the build until it is placed. `draft` is
 * 1, not 0: "Brief sent" always reads as done (unlike `StatusStepper`, which clamps to 0).
 * `closed` is `null` because a closed request has no progress to show.
 */
const CLIENT_STEP_AT: Record<ProjectRequestStatus, number | null> = {
  draft: 1,
  requested: 1,
  exploratory_meeting_requested: 1,
  experts_invited: 1,
  eoi_submitted: 2,
  proposal_requested: 3,
  proposal_submitted: 3,
  accepted: 4,
  kickoff_approved: 5,
  closed: null,
};

/** The same, for the four-step direct leg (the chosen expert is reviewing the brief). */
const DIRECT_STEP_AT: Record<ProjectRequestStatus, number | null> = {
  draft: 1,
  requested: 1,
  exploratory_meeting_requested: 1,
  experts_invited: 1,
  eoi_submitted: 1,
  proposal_requested: 2,
  proposal_submitted: 2,
  accepted: 3,
  kickoff_approved: 4,
  closed: null,
};

/** Statuses that say experts are in play; with none left, the client is back under review. */
const NEEDS_LIVE_EXPERT: ReadonlySet<ProjectRequestStatus> = new Set([
  'eoi_submitted',
  'proposal_requested',
  'proposal_submitted',
]);

const UNDER_REVIEW_AT = 1;

function directSteps(expertFirstName: string): ProgressStepView[] {
  return [
    { label: 'Brief sent' },
    { label: `${expertFirstName} is reviewing` },
    { label: 'Proposal' },
    { label: 'Project starts' },
  ];
}

/**
 * The client's progress steps and the index of the current one, or `null` for a closed request.
 * A non-null `directExpertFirstName` selects the four-step direct leg. On the five-step path,
 * `hasLiveExpert: false` holds a request whose status is ahead of its experts at "Under review".
 */
export function clientProgressFor(
  status: ProjectRequestStatus,
  directExpertFirstName: string | null,
  hasLiveExpert: boolean
): { steps: ProgressStepView[]; at: number } | null {
  if (directExpertFirstName !== null) {
    const at = DIRECT_STEP_AT[status];
    return at === null ? null : { steps: directSteps(directExpertFirstName), at };
  }
  const at =
    !hasLiveExpert && NEEDS_LIVE_EXPERT.has(status) ? UNDER_REVIEW_AT : CLIENT_STEP_AT[status];
  return at === null ? null : { steps: CLIENT_STEP_LABELS.map((label) => ({ label })), at };
}
