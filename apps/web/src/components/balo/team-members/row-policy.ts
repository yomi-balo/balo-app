import {
  CAPABILITIES,
  assignableRoles,
  requiredCapabilityForRoleChange,
  roleIsOwner,
} from '@balo/shared/authz';
import type { TeamMembersDto, TeamViewer } from '@/lib/team-members/types';

export const OWNER_LOCK_REASON =
  'Every team keeps one owner. To hand ownership to someone else, contact Balo support.';
export const SELF_LOCK_REASON = 'Your own access is changed by the owner.';
export const ADMIN_LOCK_REASON = 'Only the owner can change or remove an admin.';

export type RowPolicy =
  | { mode: 'read' }
  | { mode: 'locked'; reason: string }
  | { mode: 'edit'; choices: readonly string[]; removable: boolean };

/**
 * What the viewer may do to one member's role. Every branch resolves through the shared
 * capability map (ADR-1029): there is no role literal here. Mirrors `changeMemberRole`, which
 * re-checks all of it live on the server — this only decides what the menu offers (including
 * "Remove from {company}").
 */
export function memberRowPolicy(input: {
  party: TeamMembersDto['party'];
  viewer: TeamViewer;
  member: { userId: string; role: string };
}): RowPolicy {
  const { party, viewer, member } = input;
  if (!viewer.capabilities.includes(CAPABILITIES.MANAGE_MEMBERS)) return { mode: 'read' };
  if (roleIsOwner(member.role)) return { mode: 'locked', reason: OWNER_LOCK_REASON };
  if (member.userId === viewer.userId) return { mode: 'locked', reason: SELF_LOCK_REASON };
  if (!viewer.capabilities.includes(requiredCapabilityForRoleChange(member.role))) {
    return { mode: 'locked', reason: ADMIN_LOCK_REASON };
  }
  // Reaching edit mode already implies the capability to remove this person:
  // `requiredCapabilityForRoleChange` is the rule `evaluateMemberRemoval` applies. Removal is on
  // for both parties, and an agency row that doesn't consult is as removable as any other.
  return { mode: 'edit', choices: assignableRoles(party), removable: true };
}

/**
 * Whether the viewer may leave from this row: their own, non-owner agency row. Leaving needs no
 * capability (a live membership is the only gate), so a read-only viewer qualifies. The owner is
 * interpreted through the shared role map, never a role literal.
 */
export function canLeave(input: {
  party: TeamMembersDto['party'];
  viewer: TeamViewer;
  member: { userId: string; role: string };
}): boolean {
  const { party, viewer, member } = input;
  return party === 'agency' && member.userId === viewer.userId && !roleIsOwner(member.role);
}
