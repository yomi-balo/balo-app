// Shared refusal copy for the team-member Server Actions. A plain module, NOT 'use server': a
// 'use server' file may export only async functions, so these constants live here.

export const OWNER_ROLE_ERROR =
  'Every team keeps one owner. To hand ownership to someone else, contact Balo support.';
export const OWNER_ONLY_ERROR = 'Only the owner can change or remove an admin.';
export const NO_PERMISSION_ERROR = 'You do not have permission to do this.';
export const STALE_ERROR = 'Their access just changed. Refresh to see the latest.';
export const SELF_REMOVAL_ERROR = "You can't remove yourself from the team.";
export const REMOVE_FAILED_ERROR = 'Could not remove this person. Please try again.';
export const OWNER_CANNOT_LEAVE_ERROR =
  'Every team keeps one owner, so the owner can’t leave. To hand ownership to someone else, contact Balo support.';
export const LEAVE_FAILED_ERROR = 'Could not leave the team. Please try again.';

export const HANDOVER_CLOSED_ERROR = 'This work has closed or moved. The list has been updated.';
export const HANDOVER_STALE_ERROR = 'Someone just changed who has this. The list has been updated.';
export const HANDOVER_EXPERT_ON_TEAM_ERROR =
  "That work's expert is still on the team, so it can't be handed over here.";
export const HANDOVER_INELIGIBLE_ERROR = 'Only approved experts on your team can take this over.';
export const HANDOVER_HAS_REVIEWS_ERROR =
  "This work already has a review, so it can't be handed over.";
export const HANDOVER_CALL_IN_PROGRESS_ERROR =
  'A call is running on this work. Try again once it ends.';
export const HANDOVER_FAILED_ERROR = 'Could not hand this over. Please try again.';
export const HANDOVER_TEAMMATE_ON_REQUEST_ERROR =
  'That teammate is already on this request. Pick someone else.';
export const HANDOVER_PROPOSAL_CALL_IN_PROGRESS_ERROR =
  'A call on this proposal is happening now. Try again once it ends.';
