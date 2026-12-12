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
