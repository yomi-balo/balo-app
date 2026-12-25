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

/**
 * An agency member's expert standing, shown as a stat beside their role. `not_consulting` is a
 * member with no expert profile at all (BAL-699), never a draft or declined one.
 */
export type ExpertStanding =
  | { kind: 'rated'; rating: number; reviewCount: number }
  | { kind: 'new' }
  | { kind: 'applying' }
  | { kind: 'not_consulting' };

/** One member as the card renders them — an explicit projection, never a `users` row. */
export interface TeamMemberView {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: string;
  origin: MemberOrigin;
  /** Agency only; null for a company member, or an agency member whose profile is a draft or declined. */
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

/**
 * Everything the invite composer needs outside the Team page (the request-sent screen), loaded by
 * `loadCompanyInviteComposer`. It lives here because a `'use server'` file may export only async
 * functions.
 */
export interface InviteComposerData {
  partyId: string;
  partyName: string;
  joinMode: TeamMembersDto['joinMode'];
  domains: readonly string[];
  members: readonly { email: string; name: string }[];
  waitingEmails: readonly string[];
}

export type AgencyWorkKind = 'case' | 'project' | 'proposal';

/** One live work item an agency member delivers, as the departure confirm and band list it. */
export interface AgencyWorkItemView {
  id: string;
  kind: AgencyWorkKind;
  title: string;
  clientName: string;
  /** Where "Open" goes; null for a proposal, which a manager can't open. */
  href: string | null;
}

/** A work item whose expert has left the agency: the "Needs an expert" band row. */
export interface AwaitingWorkItemView extends AgencyWorkItemView {
  /** The departed expert's name, or a neutral fallback when it is unknown. */
  fromName: string;
  /**
   * Cases only: the departed expert's current client per-minute rate in AUD minor units (fee
   * applied on the server), for the confirm's "was" figure. Null for a project or when none is set.
   */
  clientRatePerMinuteMinor: number | null;
}

/** A teammate who can take over a piece of awaiting work: an approved expert on this agency. */
export interface HandoverCandidateView {
  userId: string;
  name: string;
  /** The viewer themselves — shown with a "You" tag; an owner or admin may assign it to themselves. */
  isViewer: boolean;
  standing: Extract<ExpertStanding, { kind: 'rated' | 'new' }>;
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
  /**
   * Agency only: the agency is an agency of one whose member consults (`isSoloAgency` over the
   * agency's expert standing), computed on the server. Absent or false reads as not solo, which is
   * the safe side: the list and invite controls show.
   */
  soloAgency?: boolean;
  viewer: TeamViewer;
  /**
   * Absent or null = no invite controls: the viewer cannot manage members, the team may not
   * invite (a personal workspace, directory authority, no live domain), or that read failed.
   */
  invites?: TeamInvitesDto | null;
  /**
   * Company managers only (BAL-690): user id → consultations that person booked for the next 15
   * days, for the removal confirm's caution line. Absent or null (including a failed read) means
   * no caution line; a person with none is absent from the record.
   */
  upcomingConsultations?: Readonly<Record<string, number>> | null;
  /**
   * Agency only: user id → active engagements that person delivers for this agency, for every
   * viewer. A member with none is absent from the record (read it as 0). Null = the read failed.
   */
  activeCounts?: Readonly<Record<string, number>> | null;
  /**
   * Agency only: user id → the live work that person delivers, for the departure confirm.
   * Managers get every member; anyone else gets only their own key. Null = the read failed.
   */
  liveWork?: Readonly<Record<string, readonly AgencyWorkItemView[]>> | null;
  /**
   * Agency only: the user ids whose login retires if they depart (their email is on one of the
   * agency's live domains). Null = a read it depends on failed, so the confirm makes no claim.
   */
  loginRetiringUserIds?: readonly string[] | null;
  /**
   * Agency managers only: live work whose expert has left, for the "Needs an expert" band. Absent
   * for everyone else; null = the read failed.
   */
  awaitingExpert?: readonly AwaitingWorkItemView[] | null;
  /**
   * Agency managers only: user id → the client per-minute rate (AUD minor units, fee applied on the
   * server) of each approved teammate who has set a rate; a teammate with none is absent. The raw
   * expert rate never reaches the browser.
   */
  clientRates?: Readonly<Record<string, number>> | null;
}
