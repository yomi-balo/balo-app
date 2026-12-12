import type { AgencyDashboardView } from './load-agency-dashboard';

/**
 * BAL-699 — the "Get {agency} ready" list for an agency member who does not consult. Pure: the
 * view in, three steps out. Copy follows the design reference; the review step is a fact about
 * Balo's queue, never a countdown.
 */

export type AgencyReadyStepKey = 'invite' | 'review' | 'payouts';
export type AgencyReadyStepState = 'done' | 'todo' | 'waiting' | 'locked';

export interface AgencyReadyStep {
  readonly key: AgencyReadyStepKey;
  readonly state: AgencyReadyStepState;
  readonly title: string;
  readonly body: string;
  readonly action: { readonly label: string; readonly href: string } | null;
}

export const AGENCY_TEAM_HREF = '/expert/settings?tab=team';
export const AGENCY_PAYOUTS_HREF = '/expert/settings?tab=payouts';

type ReadyStepFacts = Pick<
  AgencyDashboardView,
  | 'agencyName'
  | 'domain'
  | 'memberCount'
  | 'waitingInviteCount'
  | 'approvedCount'
  | 'inReviewCount'
  | 'firstApprovedName'
  | 'hasPayoutDetails'
  | 'managesBilling'
>;

function inviteStep(view: ReadyStepFacts): AgencyReadyStep {
  const invitedCount = Math.max(view.memberCount - 1, 0) + view.waitingInviteCount;
  const invited = invitedCount > 0;
  const joinByDomain =
    view.domain === null
      ? ''
      : ` Anyone with an @${view.domain} email can also join, by applying or by saying they won't consult.`;
  return {
    key: 'invite',
    state: invited ? 'done' : 'todo',
    title: 'Invite your consultants',
    body: invited
      ? `${invitedCount} invited.${joinByDomain}`
      : 'They each apply as an expert, and Balo reviews every application.',
    action: { label: 'Invite', href: AGENCY_TEAM_HREF },
  };
}

function reviewBody(view: ReadyStepFacts): string {
  if (view.approvedCount > 0) {
    return `${view.firstApprovedName ?? 'An expert'} @ ${view.agencyName} was approved.`;
  }
  if (view.inReviewCount > 0) {
    const noun = view.inReviewCount === 1 ? 'application' : 'applications';
    return `${view.inReviewCount} ${noun} in review. Reviews usually take 2–3 business days.`;
  }
  return 'Nothing to review yet. This starts when someone applies.';
}

function reviewStep(view: ReadyStepFacts): AgencyReadyStep {
  const approved = view.approvedCount > 0;
  return {
    key: 'review',
    state: approved ? 'done' : 'waiting',
    title: approved ? 'Your first expert is approved' : 'Balo reviews their applications',
    body: reviewBody(view),
    action: null,
  };
}

function payoutsState(view: ReadyStepFacts): AgencyReadyStepState {
  if (view.hasPayoutDetails) return 'done';
  return view.approvedCount > 0 ? 'todo' : 'locked';
}

function payoutsStep(view: ReadyStepFacts): AgencyReadyStep {
  const state = payoutsState(view);
  const approved = view.approvedCount > 0;
  const who = view.firstApprovedName ?? 'Your first expert';
  return {
    key: 'payouts',
    state,
    title: 'Add payout details',
    body: approved
      ? `${who} can't appear in search until ${view.agencyName} has payout details.`
      : 'You can add them once one of your experts is approved.',
    action:
      state === 'todo' && view.managesBilling
        ? { label: 'Add details', href: AGENCY_PAYOUTS_HREF }
        : null,
  };
}

export function buildAgencyReadySteps(view: ReadyStepFacts): AgencyReadyStep[] {
  return [inviteStep(view), reviewStep(view), payoutsStep(view)];
}
