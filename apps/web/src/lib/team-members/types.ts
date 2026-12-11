import type { Company } from '@balo/db';
import type { Capability } from '@balo/shared/authz';

/**
 * BAL-684 — client-safe shapes for the Members card (company Team page + agency Team tab).
 * Type-only: nothing here may import a `@balo/db` value or a server module.
 */

/** Where a member's seat came from, as the card words it ("Joined …", "Approved by …"). */
export type MemberOrigin =
  | { kind: 'founded' | 'joined'; at: Date }
  | { kind: 'approved'; at: Date; byName: string }
  | { kind: 'invited'; at: Date; byName: string };

/** An agency member's expert standing, shown as a stat beside their role. */
export type ExpertStanding =
  | { kind: 'rated'; rating: number; reviewCount: number }
  | { kind: 'new' }
  | { kind: 'applying' };

/** One member as the card renders them — an explicit projection, never a `users` row. */
export interface TeamMemberView {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: string;
  origin: MemberOrigin;
  /** Agency only; null for a company member, or an agency member with no profile to show (none, draft or declined). */
  expert: ExpertStanding | null;
}

/** The viewer's resolved capabilities — only the two the card branches on. */
export interface TeamViewer {
  userId: string;
  capabilities: readonly Capability[];
}

/** One invite still waiting on the team, as the admin list shows it. */
export interface PartyInviteView {
  id: string;
  email: string;
  invitedByName: string;
  /** The latest send or resend. */
  sentAt: Date;
}

/** The invite controls' data. `waiting` is null when its own read failed (the list's error state). */
export interface TeamInvitesDto {
  /** The team's live domains, as the composer's hint and validation read them. */
  domains: readonly string[];
  waiting: PartyInviteView[] | null;
}

export interface TeamMembersDto {
  party: 'company' | 'agency';
  partyId: string;
  partyName: string;
  /** First live domain; null when there is none or the viewer cannot manage. */
  primaryDomain: string | null;
  /** Company managers only; null for everyone else and for agencies. */
  joinMode: Company['domainJoinMode'] | null;
  /** null = the read failed (the card's own error state). */
  members: TeamMemberView[] | null;
  viewer: TeamViewer;
  /**
   * Absent or null = no invite controls: the viewer cannot manage members, the team may not
   * invite (a personal workspace, directory authority, no live domain), or that read failed.
   */
  invites?: TeamInvitesDto | null;
}
