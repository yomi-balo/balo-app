import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  rolesWithCapability,
  roleIsOwner,
  CAPABILITIES,
  type Capability,
} from '@balo/shared/authz';
import type { EligibleCompany } from '@balo/shared/credit';
import { db } from '../client';
import {
  companies,
  agencies,
  companyMembers,
  companyRoleEnum,
  agencyMembers,
  agencyRoleEnum,
  expertProfiles,
  partyJoinRequests,
  users,
  type PartyType,
  type Company,
  type ApplicationStatus,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { auditEventsRepository } from './audit-events';
// Import cycle with party-invites.ts (it imports this module back). Value-safe: neither module
// touches the other at module init, only inside functions.
import {
  cancelLiveInvitesForEmailInTx,
  downgradePendingOwnerInvitesInTx,
  lockPendingOwnerInvitesInTx,
} from './party-invites';
import { insertPersonalWorkspaceInTx, usersRepository } from './users';

/**
 * party-memberships (BAL-345) — the membership-creation/removal helper that
 * handles BOTH company_members and agency_members by `partyType`. `@balo/db`
 * NEVER emits analytics/notifications — the `apps/web` caller maps the structured
 * result to PostHog / the notification engine AFTER the transaction commits.
 *
 * Duplication (Sonar >3% new-code gate): the ONLY table-specific code is the five
 * small private query helpers below, which branch once on `partyType`. Because the
 * company/agency branches use DIFFERENT identifiers (companyMembers/companyId vs
 * agencyMembers/agencyId) they are not token-identical clones. All shared
 * orchestration (audit write, outcome mapping) is written ONCE in the public
 * methods.
 */

type DomainJoinMode = Company['domainJoinMode'];
type MembershipAuthority = Company['membershipAuthority'];

/** Per-party constants: the audit entity type + the base (non-admin) role. */
const PARTY_MEMBERSHIP: Record<
  PartyType,
  { entityType: 'company_member' | 'agency_member'; baseRole: 'member' | 'expert' }
> = {
  company: { entityType: 'company_member', baseRole: 'member' },
  agency: { entityType: 'agency_member', baseRole: 'expert' },
};

/** An agency the actor holds a live membership in, projected to id + name. */
export interface EligibleAgency {
  id: string;
  name: string;
}

export interface DomainMembershipInput {
  partyType: PartyType;
  partyId: string;
  userId: string;
  /** The actor recorded on the audit row (the joining/removing user in v1). */
  actorUserId: string;
}

export type FindOrCreateMembershipResult =
  | { outcome: 'joined'; membershipId: string }
  | { outcome: 'already_member'; membershipId: string };

export type SoftRemoveMembershipResult = { outcome: 'removed' } | { outcome: 'not_found' };

export interface PartyJoinSettings {
  domainJoinMode: DomainJoinMode;
  membershipAuthority: MembershipAuthority;
  /** `companies.isPersonal` for a company; always `false` for an agency. */
  isPersonal: boolean;
}

type JoinMethod = (typeof companyMembers.$inferSelect)['joinMethod'];

/**
 * One live member as the Settings → Team list renders it (BAL-684). An explicit projection —
 * never a full `users` row — so nothing the card does not show (phone, workosId, …) can reach
 * a client component.
 */
export interface PartyMemberForSettings {
  membershipId: string;
  userId: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  avatarUrl: string | null;
  role: string;
  joinMethod: JoinMethod;
  joinedAt: Date;
  /** Set only for a `domain_match` member whose join came through an approved request. */
  approval: {
    approvedAt: Date;
    approverFirstName: string | null;
    approverLastName: string | null;
  } | null;
  /** Set only for an `invite` member whose inviter (a live `users` row) resolved. */
  invitedBy: { firstName: string | null; lastName: string | null } | null;
  /** Agency only (always null for a company): the member's expert profile standing, if any. */
  expert: {
    ratingAverage: string | null;
    ratingCount: number;
    applicationStatus: ApplicationStatus;
    /** The profile's own per-minute rate before any fee; null when none is set. Server-side only. */
    rateCents: number | null;
  } | null;
  /**
   * Agency only: whether the member has ANY expert profile row, at any agency and in any status.
   * False means the member does not consult; `expert` stays null for a draft or rejected profile
   * linked elsewhere, so only this flag tells those two apart. Always null for a company.
   */
  hasExpertProfile: boolean | null;
}

export interface ChangeRoleInput {
  partyType: PartyType;
  partyId: string;
  userId: string;
  fromRole: string;
  toRole: string;
  actorUserId: string;
}

export type ChangeRoleResult =
  | { outcome: 'changed'; membershipId: string; auditEventId: string }
  | { outcome: 'unchanged' }
  | { outcome: 'stale' }
  | { outcome: 'refused_owner' };

export interface EndCompanyMembershipInput {
  companyId: string;
  /** The member being removed. */
  userId: string;
  actorUserId: string;
  /** The role the caller gated on; a changed role makes the removal `stale`. */
  expectedRole: string;
}

export type EndCompanyMembershipResult =
  | {
      outcome: 'removed';
      membershipId: string;
      /** The `party_membership.removed` audit row — the notification's correlation id. */
      auditEventId: string;
      removedRole: string;
      joinMethod: JoinMethod;
      cancelledInviteIds: string[];
      /** Set when the removal left the person with no company and a personal one was created. */
      personalWorkspaceId: string | null;
    }
  | { outcome: 'not_found' }
  | { outcome: 'refused_owner' }
  | { outcome: 'stale' };

/** BAL-691 — a staff transfer of a party's ownership. See {@link transferPartyOwnershipInTx}. */
export interface TransferPartyOwnershipInput {
  partyId: string;
  /** The owner the caller rendered; a different live owner makes the transfer `stale_owner`. */
  fromUserId: string;
  toUserId: string;
  /** The staff member recorded on the audit row. */
  actorUserId: string;
  /** Why staff made the change; stored on the audit row. */
  reason: string;
}

/**
 * Why a transfer wrote nothing. `personal_workspace` and `solo_agency` are structural (there is
 * no one to transfer to); `stale_owner` and `target_not_member` mean the team changed since the
 * caller read it.
 */
export type TransferOwnershipRefusal =
  | 'personal_workspace'
  | 'solo_agency'
  | 'stale_owner'
  | 'target_not_member';

interface PersonName {
  firstName: string | null;
  lastName: string | null;
}

export type TransferOwnershipResult =
  | {
      ok: true;
      /** The `{company,agency}.ownership_transferred` audit row — the notification correlation id. */
      auditEventId: string;
      /** Live members (with a live `users` row) at the time of the transfer, both owners included. */
      memberCount: number;
      /** The new owner's role before the transfer. */
      targetPreviousRole: string;
      from: PersonName;
      to: PersonName;
    }
  | { ok: false; reason: TransferOwnershipRefusal };

/** BAL-703 — staff make a live member the owner of a company that has none. See {@link assignCompanyOwnerInTx}. */
export interface AssignCompanyOwnerInput {
  companyId: string;
  toUserId: string;
  /** The staff member recorded on the audit row. */
  actorUserId: string;
  /** Why staff made the change; stored on the audit row. */
  reason: string;
}

/**
 * Why an assignment wrote nothing. `personal_workspace` is structural; `has_owner` and
 * `target_not_member` mean the team changed since the caller read it.
 */
export type AssignOwnerRefusal = 'personal_workspace' | 'has_owner' | 'target_not_member';

export type AssignOwnerResult =
  | {
      ok: true;
      /** The `company.owner_assigned` audit row — the notification correlation id. */
      auditEventId: string;
      /** Live members (with a live `users` row) at the time of the assignment, the new owner included. */
      memberCount: number;
      /** The new owner's role before the assignment. */
      targetPreviousRole: string;
      to: PersonName;
      /** Pending owner invites to the company that now grant member instead. */
      downgradedOwnerInviteIds: string[];
    }
  | { ok: false; reason: AssignOwnerRefusal };

type MemberBaseRow = Omit<
  PartyMemberForSettings,
  'approval' | 'expert' | 'invitedBy' | 'hasExpertProfile'
> & {
  /** `invited_by_id` — resolved to `invitedBy` for `invite` rows, never returned as-is. */
  invitedById: string | null;
};

/**
 * An approval materialises its membership in ONE transaction (`party-join-requests.ts`
 * `approve`), so the request's `resolved_at` sits within moments of the member's `joined_at`.
 * The slack absorbs clock granularity; the lower bound is what stops an approval from an
 * EARLIER, since soft-removed membership being attributed to a later re-join.
 */
const APPROVAL_JOIN_SLACK_MS = 60_000;

// ── Table-specific query primitives (the ONLY partyType branches) ─────────

/**
 * INSERT a `domain_match` membership, ON CONFLICT DO NOTHING against the partial
 * live-unique arbiter `(party_id, user_id) WHERE deleted_at IS NULL` — the
 * predicate MUST match the §1.3 index verbatim. Returns the new row id, or
 * `undefined` when a live membership already exists (conflict).
 */
async function insertDomainMatchRow(
  exec: DbExecutor,
  partyType: PartyType,
  partyId: string,
  userId: string
): Promise<string | undefined> {
  if (partyType === 'company') {
    const [row] = await exec
      .insert(companyMembers)
      .values({ companyId: partyId, userId, role: 'member', joinMethod: 'domain_match' })
      .onConflictDoNothing({
        target: [companyMembers.companyId, companyMembers.userId],
        where: isNull(companyMembers.deletedAt),
      })
      .returning({ id: companyMembers.id });
    return row?.id;
  }
  const [row] = await exec
    .insert(agencyMembers)
    .values({ agencyId: partyId, userId, role: 'expert', joinMethod: 'domain_match' })
    .onConflictDoNothing({
      target: [agencyMembers.agencyId, agencyMembers.userId],
      where: isNull(agencyMembers.deletedAt),
    })
    .returning({ id: agencyMembers.id });
  return row?.id;
}

/** The single LIVE membership id for (party, user), or undefined. */
async function selectLiveMembershipId(
  exec: DbExecutor,
  partyType: PartyType,
  partyId: string,
  userId: string
): Promise<string | undefined> {
  if (partyType === 'company') {
    const [row] = await exec
      .select({ id: companyMembers.id })
      .from(companyMembers)
      .where(
        and(
          eq(companyMembers.companyId, partyId),
          eq(companyMembers.userId, userId),
          isNull(companyMembers.deletedAt)
        )
      )
      .limit(1);
    return row?.id;
  }
  const [row] = await exec
    .select({ id: agencyMembers.id })
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, partyId),
        eq(agencyMembers.userId, userId),
        isNull(agencyMembers.deletedAt)
      )
    )
    .limit(1);
  return row?.id;
}

/**
 * Soft-remove ONLY the live `domain_match` membership for (party, user) — never a
 * personal_workspace / invite / owner membership. Returns the removed row id, or
 * undefined when there is no live domain_match membership.
 */
async function softRemoveDomainMatchRow(
  exec: DbExecutor,
  partyType: PartyType,
  partyId: string,
  userId: string,
  actorUserId: string
): Promise<string | undefined> {
  if (partyType === 'company') {
    const [row] = await exec
      .update(companyMembers)
      .set({ deletedAt: new Date(), deletedByUserId: actorUserId })
      .where(
        and(
          eq(companyMembers.companyId, partyId),
          eq(companyMembers.userId, userId),
          isNull(companyMembers.deletedAt),
          eq(companyMembers.joinMethod, 'domain_match')
        )
      )
      .returning({ id: companyMembers.id });
    return row?.id;
  }
  const [row] = await exec
    .update(agencyMembers)
    .set({ deletedAt: new Date(), deletedByUserId: actorUserId })
    .where(
      and(
        eq(agencyMembers.agencyId, partyId),
        eq(agencyMembers.userId, userId),
        isNull(agencyMembers.deletedAt),
        eq(agencyMembers.joinMethod, 'domain_match')
      )
    )
    .returning({ id: agencyMembers.id });
  return row?.id;
}

/**
 * The live role for (party, user) as a plain string, or undefined.
 *
 * `exec` (BAL-417): run on the CALLER'S transaction when supplied, else the base
 * `db`. Required so a caller that reads membership as part of a write (e.g.
 * `caseEngagementsRepository.close`'s `closed_by_user_id`-must-be-a-live-member
 * invariant) is atomic with its own write — on a second pooled connection the read
 * would miss the transaction's own view (a TOCTOU against a concurrent
 * `removeMember`) and could block the outer transaction under pool pressure while it
 * holds row locks.
 */
async function selectLiveRole(
  partyType: PartyType,
  partyId: string,
  userId: string,
  exec?: DbExecutor
): Promise<string | undefined> {
  const runner = exec ?? db;
  if (partyType === 'company') {
    const [row] = await runner
      .select({ role: companyMembers.role })
      .from(companyMembers)
      .where(
        and(
          eq(companyMembers.companyId, partyId),
          eq(companyMembers.userId, userId),
          isNull(companyMembers.deletedAt)
        )
      )
      .limit(1);
    return row?.role;
  }
  const [row] = await runner
    .select({ role: agencyMembers.role })
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, partyId),
        eq(agencyMembers.userId, userId),
        isNull(agencyMembers.deletedAt)
      )
    )
    .limit(1);
  return row?.role;
}

/** Live member user ids whose role is in `adminRoles`. */
async function selectAdminUserIds(
  partyType: PartyType,
  partyId: string,
  adminRoles: string[]
): Promise<string[]> {
  if (adminRoles.length === 0) return [];
  if (partyType === 'company') {
    const rows = await db
      .select({ userId: companyMembers.userId })
      .from(companyMembers)
      .where(
        and(
          eq(companyMembers.companyId, partyId),
          inArray(sql`${companyMembers.role}`, adminRoles),
          isNull(companyMembers.deletedAt)
        )
      );
    return rows.map((r) => r.userId);
  }
  const rows = await db
    .select({ userId: agencyMembers.userId })
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, partyId),
        inArray(sql`${agencyMembers.role}`, adminRoles),
        isNull(agencyMembers.deletedAt)
      )
    );
  return rows.map((r) => r.userId);
}

/** Live member user ids whose role grants `capability` (role set derived, never a literal). */
async function selectUserIdsWithCapability(
  partyType: PartyType,
  partyId: string,
  capability: Capability
): Promise<string[]> {
  return selectAdminUserIds(partyType, partyId, rolesWithCapability(capability));
}

/** Live company member user ids whose role grants MANAGE_BILLING (the wallet billing admins). */
async function selectBillingUserIds(companyId: string): Promise<string[]> {
  return selectAdminUserIds('company', companyId, rolesWithCapability(CAPABILITIES.MANAGE_BILLING));
}

async function selectPartyJoinSettings(
  partyType: PartyType,
  partyId: string
): Promise<PartyJoinSettings | undefined> {
  if (partyType === 'company') {
    const [row] = await db
      .select({
        domainJoinMode: companies.domainJoinMode,
        membershipAuthority: companies.membershipAuthority,
        isPersonal: companies.isPersonal,
      })
      .from(companies)
      .where(eq(companies.id, partyId))
      .limit(1);
    return row;
  }
  const [row] = await db
    .select({
      domainJoinMode: agencies.domainJoinMode,
      membershipAuthority: agencies.membershipAuthority,
    })
    .from(agencies)
    .where(eq(agencies.id, partyId))
    .limit(1);
  // Agencies have no `isPersonal` column — they are never personal.
  return row === undefined ? undefined : { ...row, isPersonal: false };
}

/** Live members of a party inner-joined to their live `users` row. */
async function selectLiveMemberRows(
  partyType: PartyType,
  partyId: string
): Promise<MemberBaseRow[]> {
  if (partyType === 'company') {
    return db
      .select({
        membershipId: companyMembers.id,
        userId: companyMembers.userId,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        avatarUrl: users.avatarUrl,
        role: companyMembers.role,
        joinMethod: companyMembers.joinMethod,
        joinedAt: companyMembers.joinedAt,
        invitedById: companyMembers.invitedById,
      })
      .from(companyMembers)
      .innerJoin(users, eq(users.id, companyMembers.userId))
      .where(
        and(
          eq(companyMembers.companyId, partyId),
          isNull(companyMembers.deletedAt),
          isNull(users.deletedAt)
        )
      );
  }
  return db
    .select({
      membershipId: agencyMembers.id,
      userId: agencyMembers.userId,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      avatarUrl: users.avatarUrl,
      role: agencyMembers.role,
      joinMethod: agencyMembers.joinMethod,
      joinedAt: agencyMembers.joinedAt,
      invitedById: agencyMembers.invitedById,
    })
    .from(agencyMembers)
    .innerJoin(users, eq(users.id, agencyMembers.userId))
    .where(
      and(
        eq(agencyMembers.agencyId, partyId),
        isNull(agencyMembers.deletedAt),
        isNull(users.deletedAt)
      )
    );
}

type ApprovalRow = NonNullable<PartyMemberForSettings['approval']> & { userId: string };

/** Approved join requests for `userIds` in the party, newest resolution first, with approver names. */
async function selectApprovals(
  partyType: PartyType,
  partyId: string,
  userIds: string[]
): Promise<ApprovalRow[]> {
  if (userIds.length === 0) return [];
  const approver = alias(users, 'approver');
  const rows = await db
    .select({
      userId: partyJoinRequests.userId,
      resolvedAt: partyJoinRequests.resolvedAt,
      approverFirstName: approver.firstName,
      approverLastName: approver.lastName,
    })
    .from(partyJoinRequests)
    .leftJoin(
      approver,
      and(eq(approver.id, partyJoinRequests.resolvedByUserId), isNull(approver.deletedAt))
    )
    .where(
      and(
        eq(partyJoinRequests.partyType, partyType),
        eq(partyJoinRequests.partyId, partyId),
        eq(partyJoinRequests.status, 'approved'),
        isNull(partyJoinRequests.deletedAt),
        inArray(partyJoinRequests.userId, userIds)
      )
    )
    .orderBy(desc(partyJoinRequests.resolvedAt));
  const approvals: ApprovalRow[] = [];
  for (const row of rows) {
    if (row.resolvedAt === null) continue;
    approvals.push({
      userId: row.userId,
      approvedAt: row.resolvedAt,
      approverFirstName: row.approverFirstName,
      approverLastName: row.approverLastName,
    });
  }
  return approvals;
}

/** The latest approval that belongs to THIS membership, or null (see `APPROVAL_JOIN_SLACK_MS`). */
function approvalForMember(
  member: MemberBaseRow,
  approvals: readonly ApprovalRow[]
): PartyMemberForSettings['approval'] {
  if (member.joinMethod !== 'domain_match') return null;
  const earliest = member.joinedAt.getTime() - APPROVAL_JOIN_SLACK_MS;
  const match = approvals.find(
    (a) => a.userId === member.userId && a.approvedAt.getTime() >= earliest
  );
  if (match === undefined) return null;
  return {
    approvedAt: match.approvedAt,
    approverFirstName: match.approverFirstName,
    approverLastName: match.approverLastName,
  };
}

type InviterName = NonNullable<PartyMemberForSettings['invitedBy']>;

/** First and last name of each LIVE user in `userIds` — one read, names only. */
async function selectInviterNames(userIds: string[]): Promise<Map<string, InviterName>> {
  const byId = new Map<string, InviterName>();
  if (userIds.length === 0) return byId;
  const rows = await db
    .select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
    .from(users)
    .where(and(inArray(users.id, userIds), isNull(users.deletedAt)));
  for (const row of rows) {
    byId.set(row.id, { firstName: row.firstName, lastName: row.lastName });
  }
  return byId;
}

/** The inviter of an `invite` member, when it resolved; null for every other join method. */
function invitedByFor(
  member: MemberBaseRow,
  inviters: ReadonlyMap<string, InviterName>
): PartyMemberForSettings['invitedBy'] {
  if (member.joinMethod !== 'invite' || member.invitedById === null) return null;
  return inviters.get(member.invitedById) ?? null;
}

type ExpertFacts = NonNullable<PartyMemberForSettings['expert']>;

/** Prefer an approved profile, then the most-reviewed one. */
function betterExpertFacts(a: ExpertFacts, b: ExpertFacts): ExpertFacts {
  const aApproved = a.applicationStatus === 'approved';
  if (aApproved !== (b.applicationStatus === 'approved')) return aApproved ? a : b;
  return b.ratingCount > a.ratingCount ? b : a;
}

/** Expert-profile standing per user for an agency's members; one entry per user. */
async function selectExpertFactsByUser(
  agencyId: string,
  userIds: string[]
): Promise<Map<string, ExpertFacts>> {
  const byUser = new Map<string, ExpertFacts>();
  if (userIds.length === 0) return byUser;
  const rows = await db
    .select({
      userId: expertProfiles.userId,
      ratingAverage: expertProfiles.ratingAverage,
      ratingCount: expertProfiles.ratingCount,
      applicationStatus: expertProfiles.applicationStatus,
      rateCents: expertProfiles.rateCents,
    })
    .from(expertProfiles)
    .where(and(eq(expertProfiles.agencyId, agencyId), inArray(expertProfiles.userId, userIds)));
  for (const row of rows) {
    const facts: ExpertFacts = {
      ratingAverage: row.ratingAverage,
      ratingCount: row.ratingCount,
      applicationStatus: row.applicationStatus,
      rateCents: row.rateCents,
    };
    const existing = byUser.get(row.userId);
    byUser.set(row.userId, existing === undefined ? facts : betterExpertFacts(existing, facts));
  }
  return byUser;
}

/** The ids in `userIds` that own at least one expert profile row, at any agency and in any status. */
async function selectUserIdsWithExpertProfile(userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set<string>();
  const rows = await db
    .selectDistinct({ userId: expertProfiles.userId })
    .from(expertProfiles)
    .where(inArray(expertProfiles.userId, userIds));
  return new Set(rows.map((row) => row.userId));
}

/**
 * Compare-and-set the LIVE membership role: only a row still holding `fromRole` is written, so a
 * concurrent change makes this return `undefined` rather than clobber it. `toRole` is validated
 * against the party's pgEnum — a bad value fails here, loudly, not as a `22P02` at the database.
 */
async function updateLiveRoleRow(
  exec: DbExecutor,
  input: ChangeRoleInput
): Promise<string | undefined> {
  const { partyType, partyId, userId, fromRole, toRole } = input;
  if (partyType === 'company') {
    const next = companyRoleEnum.enumValues.find((role) => role === toRole);
    const from = companyRoleEnum.enumValues.find((role) => role === fromRole);
    if (next === undefined || from === undefined) {
      throw new Error(`changeRole: "${fromRole}" → "${toRole}" is not a company role change`);
    }
    const [row] = await exec
      .update(companyMembers)
      .set({ role: next })
      .where(
        and(
          eq(companyMembers.companyId, partyId),
          eq(companyMembers.userId, userId),
          isNull(companyMembers.deletedAt),
          eq(companyMembers.role, from)
        )
      )
      .returning({ id: companyMembers.id });
    return row?.id;
  }
  const next = agencyRoleEnum.enumValues.find((role) => role === toRole);
  const from = agencyRoleEnum.enumValues.find((role) => role === fromRole);
  if (next === undefined || from === undefined) {
    throw new Error(`changeRole: "${fromRole}" → "${toRole}" is not an agency role change`);
  }
  const [row] = await exec
    .update(agencyMembers)
    .set({ role: next })
    .where(
      and(
        eq(agencyMembers.agencyId, partyId),
        eq(agencyMembers.userId, userId),
        isNull(agencyMembers.deletedAt),
        eq(agencyMembers.role, from)
      )
    )
    .returning({ id: agencyMembers.id });
  return row?.id;
}

/** Lock the LIVE company membership for (company, user), whatever its join method. */
async function lockLiveCompanyMember(
  exec: DbExecutor,
  companyId: string,
  userId: string
): Promise<{ id: string; role: string; joinMethod: JoinMethod } | undefined> {
  const [row] = await exec
    .select({
      id: companyMembers.id,
      role: companyMembers.role,
      joinMethod: companyMembers.joinMethod,
    })
    .from(companyMembers)
    .where(
      and(
        eq(companyMembers.companyId, companyId),
        eq(companyMembers.userId, userId),
        isNull(companyMembers.deletedAt)
      )
    )
    .for('update');
  return row;
}

type LockedMemberRow = PersonName & { userId: string; role: string };

/**
 * Lock every LIVE membership row of the party whose `users` row is live too, with the person's
 * name. Only the membership rows are locked (`of`), never the `users` rows, and always in `id`
 * order, so two concurrent transfers of one party queue rather than deadlock. A concurrent role
 * change or removal of any member waits for the caller's transaction, then fails its own
 * compare-and-set.
 */
async function lockLiveMemberRows(
  exec: DbExecutor,
  partyType: PartyType,
  partyId: string
): Promise<LockedMemberRow[]> {
  if (partyType === 'company') {
    return exec
      .select({
        userId: companyMembers.userId,
        role: companyMembers.role,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(companyMembers)
      .innerJoin(users, eq(users.id, companyMembers.userId))
      .where(
        and(
          eq(companyMembers.companyId, partyId),
          isNull(companyMembers.deletedAt),
          isNull(users.deletedAt)
        )
      )
      .orderBy(asc(companyMembers.id))
      .for('update', { of: companyMembers });
  }
  return exec
    .select({
      userId: agencyMembers.userId,
      role: agencyMembers.role,
      firstName: users.firstName,
      lastName: users.lastName,
    })
    .from(agencyMembers)
    .innerJoin(users, eq(users.id, agencyMembers.userId))
    .where(
      and(
        eq(agencyMembers.agencyId, partyId),
        isNull(agencyMembers.deletedAt),
        isNull(users.deletedAt)
      )
    )
    .orderBy(asc(agencyMembers.id))
    .for('update', { of: agencyMembers });
}

/**
 * Everything that follows a removed company membership, on the same transaction: drop the
 * person's `active_company_id` when it named this company, give them a personal workspace when
 * they have no other live membership, and cancel their open invites to the company.
 */
async function settleRemovedCompanyMember(
  tx: DbExecutor,
  input: EndCompanyMembershipInput,
  now: Date
): Promise<{ cancelledInviteIds: string[]; personalWorkspaceId: string | null }> {
  // Serialise every removal of one person on their `users` row, BEFORE the other-live-membership
  // read below. Two admins of different companies removing the same person concurrently would
  // otherwise each see the other's uncommitted soft-delete as a live membership, and neither
  // would create the personal workspace, leaving the person with none.
  const [person] = await tx
    .select({ email: users.email, firstName: users.firstName })
    .from(users)
    .where(eq(users.id, input.userId))
    .for('update');
  if (person === undefined) {
    throw new Error('endCompanyMembership: removed member has no users row');
  }

  await tx
    .update(users)
    .set({ activeCompanyId: null })
    .where(and(eq(users.id, input.userId), eq(users.activeCompanyId, input.companyId)));

  const [otherMembership] = await tx
    .select({ id: companyMembers.id })
    .from(companyMembers)
    .where(and(eq(companyMembers.userId, input.userId), isNull(companyMembers.deletedAt)))
    .limit(1);
  const personalWorkspace =
    otherMembership === undefined
      ? await insertPersonalWorkspaceInTx(tx, {
          userId: input.userId,
          firstName: person.firstName,
        })
      : undefined;

  const cancelled = await cancelLiveInvitesForEmailInTx(
    tx,
    {
      partyType: 'company',
      partyId: input.companyId,
      email: person.email,
      actorUserId: input.actorUserId,
      reason: 'member_removed',
    },
    now
  );
  return {
    cancelledInviteIds: cancelled.map((invite) => invite.id),
    personalWorkspaceId: personalWorkspace?.company.id ?? null,
  };
}

/** The audit action of a committed ownership transfer, per party. */
const OWNERSHIP_TRANSFERRED_ACTION: Readonly<Record<PartyType, string>> = {
  company: 'company.ownership_transferred',
  agency: 'agency.ownership_transferred',
};

/** The role the previous owner moves to. Both parties name their admin role `admin`. */
const PREVIOUS_OWNER_ROLE = 'admin';
const OWNER_ROLE = 'owner';

type OwnershipTransferCheck =
  | { ok: true; from: LockedMemberRow; to: LockedMemberRow }
  | { ok: false; reason: TransferOwnershipRefusal };

/** The two locked rows the transfer swaps, or the refusal for the locked team. */
function checkOwnershipTransfer(
  partyType: PartyType,
  input: TransferPartyOwnershipInput,
  locked: readonly LockedMemberRow[]
): OwnershipTransferCheck {
  if (partyType === 'agency' && locked.length === 1) return { ok: false, reason: 'solo_agency' };
  const from = locked.find((row) => row.userId === input.fromUserId);
  if (from === undefined || !roleIsOwner(from.role)) return { ok: false, reason: 'stale_owner' };
  const to =
    input.toUserId === input.fromUserId
      ? undefined
      : locked.find((row) => row.userId === input.toUserId);
  if (to === undefined) return { ok: false, reason: 'target_not_member' };
  return { ok: true, from, to };
}

/**
 * Compare-and-set one live role during an ownership change. A zero-row UPDATE throws: a refusal
 * returned here could commit a half-made change, so the whole transaction rolls back instead.
 */
async function swapLiveRole(exec: DbExecutor, input: ChangeRoleInput): Promise<void> {
  const membershipId = await updateLiveRoleRow(exec, input);
  if (membershipId === undefined) {
    throw new Error(
      `partyOwnership: ${input.partyType} ${input.partyId} member ${input.userId} no longer holds "${input.fromRole}"`
    );
  }
}

/** Whether company `companyId` is a personal workspace (false for an unknown id). */
async function isPersonalCompany(exec: DbExecutor, companyId: string): Promise<boolean> {
  const [company] = await exec
    .select({ isPersonal: companies.isPersonal })
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);
  return company?.isPersonal === true;
}

/**
 * Whether company `companyId` has a live owner membership. Reads `company_members` alone, with no
 * `users` join, so an owner whose `users` row is soft-deleted still counts: that row still holds
 * `company_owner_unique_idx`, and a second owner would fail it.
 */
async function liveCompanyOwnerExists(exec: DbExecutor, companyId: string): Promise<boolean> {
  const [row] = await exec
    .select({ id: companyMembers.id })
    .from(companyMembers)
    .where(
      and(
        eq(companyMembers.companyId, companyId),
        eq(companyMembers.role, OWNER_ROLE),
        isNull(companyMembers.deletedAt)
      )
    )
    .limit(1);
  return row !== undefined;
}

/**
 * BAL-691 — move a party's ownership to another live member, on the caller's transaction. Staff
 * only (the caller holds `TRANSFER_PARTY_OWNERSHIP`); `@balo/db` emits no notification or event.
 *
 *   1. a personal workspace → `personal_workspace`
 *   2. lock every live membership row (live `users` row too)
 *   3. an agency of one → `solo_agency`
 *   4. `fromUserId` is not the live owner → `stale_owner` (a repeat of the same transfer lands
 *      here, so it writes no second audit row)
 *   5. the target is the owner or not a live member → `target_not_member`
 *   6. demote the owner to `admin`, THEN promote the target to `owner`, as two statements —
 *      Postgres checks the single-owner unique indexes row by row, so the reverse order, or
 *      both rows in one statement, would trip them
 *   7. audit `{company,agency}.ownership_transferred` with the reason
 *
 * Every refusal returns before the first write. After it, a failed write throws so the whole
 * transaction rolls back.
 */
export async function transferPartyOwnershipInTx(
  partyType: PartyType,
  input: TransferPartyOwnershipInput,
  tx: DbExecutor
): Promise<TransferOwnershipResult> {
  if (partyType === 'company' && (await isPersonalCompany(tx, input.partyId))) {
    return { ok: false, reason: 'personal_workspace' };
  }

  const locked = await lockLiveMemberRows(tx, partyType, input.partyId);
  const check = checkOwnershipTransfer(partyType, input, locked);
  if (!check.ok) return check;
  const { from, to } = check;

  const swap = { partyType, partyId: input.partyId, actorUserId: input.actorUserId };
  await swapLiveRole(tx, {
    ...swap,
    userId: from.userId,
    fromRole: from.role,
    toRole: PREVIOUS_OWNER_ROLE,
  });
  await swapLiveRole(tx, { ...swap, userId: to.userId, fromRole: to.role, toRole: OWNER_ROLE });

  const audit = await auditEventsRepository.record(
    {
      actorUserId: input.actorUserId,
      action: OWNERSHIP_TRANSFERRED_ACTION[partyType],
      entityType: partyType,
      entityId: input.partyId,
      metadata: {
        fromUserId: input.fromUserId,
        toUserId: input.toUserId,
        targetPreviousRole: to.role,
        reason: input.reason,
      },
    },
    tx
  );
  return {
    ok: true,
    auditEventId: audit.id,
    memberCount: locked.length,
    targetPreviousRole: to.role,
    from: { firstName: from.firstName, lastName: from.lastName },
    to: { firstName: to.firstName, lastName: to.lastName },
  };
}

/** The audit action of a committed staff owner assignment (company only). */
const OWNER_ASSIGNED_ACTION = 'company.owner_assigned';

/**
 * BAL-703 — make a live member the owner of a company that has no live owner, on the caller's
 * transaction. Staff only (the caller holds `TRANSFER_PARTY_OWNERSHIP`); `@balo/db` emits no
 * notification or event.
 *
 *   1. a personal workspace → `personal_workspace`
 *   2. lock the company's pending owner invites first. An owner-invite accept locks its invite
 *      row and then inserts the membership, so taking the invite locks before the membership
 *      locks keeps both paths in one order: a concurrent accept commits first (and step 4 sees
 *      its owner) instead of the two deadlocking
 *   3. lock every live membership row (live `users` row too), which queues a concurrent
 *      assignment or transfer of the same company behind this one
 *   4. a live owner exists → `has_owner`, read after the locks so an assignment or owner-invite
 *      accept that committed first is seen (a repeat of the same assignment lands here, so it
 *      writes no second audit row). An owner whose `users` row is soft-deleted counts too.
 *   5. the target is not a live member → `target_not_member`
 *   6. promote the target to `owner`
 *   7. turn the company's pending owner invites into member invites, so a later accept does not
 *      insert a second owner
 *   8. audit `company.owner_assigned` with the reason and the downgraded invite ids
 *
 * Every refusal returns before the first write. After it, a failed write throws so the whole
 * transaction rolls back.
 */
export async function assignCompanyOwnerInTx(
  input: AssignCompanyOwnerInput,
  tx: DbExecutor
): Promise<AssignOwnerResult> {
  const { companyId, toUserId, actorUserId, reason } = input;
  if (await isPersonalCompany(tx, companyId)) return { ok: false, reason: 'personal_workspace' };

  await lockPendingOwnerInvitesInTx(tx, companyId);
  const locked = await lockLiveMemberRows(tx, 'company', companyId);
  if (await liveCompanyOwnerExists(tx, companyId)) return { ok: false, reason: 'has_owner' };
  const to = locked.find((row) => row.userId === toUserId);
  if (to === undefined) return { ok: false, reason: 'target_not_member' };

  await swapLiveRole(tx, {
    partyType: 'company',
    partyId: companyId,
    actorUserId,
    userId: to.userId,
    fromRole: to.role,
    toRole: OWNER_ROLE,
  });
  const downgradedOwnerInviteIds = await downgradePendingOwnerInvitesInTx(
    tx,
    companyId,
    new Date()
  );

  const audit = await auditEventsRepository.record(
    {
      actorUserId,
      action: OWNER_ASSIGNED_ACTION,
      entityType: 'company',
      entityId: companyId,
      metadata: { toUserId, targetPreviousRole: to.role, reason, downgradedOwnerInviteIds },
    },
    tx
  );
  return {
    ok: true,
    auditEventId: audit.id,
    memberCount: locked.length,
    targetPreviousRole: to.role,
    to: { firstName: to.firstName, lastName: to.lastName },
    downgradedOwnerInviteIds,
  };
}

// ── Public repository ─────────────────────────────────────────────────────

export const partyMembershipsRepository = {
  /**
   * The owning party's join settings, plus `isPersonal` (company only; false for
   * agency). Returns `undefined` when the party row is absent — the match engine
   * MUST guard this and treat it as `no_match`.
   */
  getPartyJoinSettings: async (
    partyType: PartyType,
    partyId: string
  ): Promise<PartyJoinSettings | undefined> => {
    return selectPartyJoinSettings(partyType, partyId);
  },

  /**
   * Idempotent find-or-create of a `domain_match` membership (base role: company →
   * `member`, agency → `expert`). Runs in the caller's tx when `exec` is supplied,
   * else self-wraps. `INSERT ... ON CONFLICT DO NOTHING` on the partial live-unique
   * arbiter: a returned row → audit `party_membership.domain_joined` → `joined`;
   * a conflict → re-SELECT the live membership → `already_member` (no double
   * audit). Mirrors `partyDomainsRepository.capture`.
   */
  findOrCreateDomainMembership: async (
    input: DomainMembershipInput,
    exec?: DbExecutor
  ): Promise<FindOrCreateMembershipResult> => {
    const run = async (tx: DbExecutor): Promise<FindOrCreateMembershipResult> => {
      const { entityType } = PARTY_MEMBERSHIP[input.partyType];
      const insertedId = await insertDomainMatchRow(
        tx,
        input.partyType,
        input.partyId,
        input.userId
      );
      if (insertedId !== undefined) {
        await auditEventsRepository.record(
          {
            actorUserId: input.actorUserId,
            action: 'party_membership.domain_joined',
            entityType,
            entityId: insertedId,
            metadata: {
              partyType: input.partyType,
              partyId: input.partyId,
              userId: input.userId,
              joinMethod: 'domain_match',
            },
          },
          tx
        );
        return { outcome: 'joined', membershipId: insertedId };
      }
      // Conflict — a live membership already exists (any join_method). Resolve it.
      const existingId = await selectLiveMembershipId(
        tx,
        input.partyType,
        input.partyId,
        input.userId
      );
      if (existingId === undefined) {
        throw new Error('findOrCreateDomainMembership: conflict but no live membership found');
      }
      return { outcome: 'already_member', membershipId: existingId };
    };
    return exec ? run(exec) : db.transaction(run);
  },

  /**
   * Escape-hatch removal: soft-delete the live `domain_match` membership only
   * (never personal_workspace / invite / owner), stamping `deletedAt` +
   * `deletedByUserId`, then audit `party_membership.domain_removed`. Idempotent —
   * `not_found` when there is nothing to remove.
   *
   * NOTE: `domain_match` is written by BOTH auto-join AND approved-request
   * materialisation, so this also removes an approved-request membership. In v1
   * that is the intended "get me out of this party regardless of how I joined"
   * semantics; the reported opt-out `path` is derived by the orchestrator (§2.6),
   * not from join_method.
   */
  softRemoveDomainMembership: async (
    input: DomainMembershipInput,
    exec?: DbExecutor
  ): Promise<SoftRemoveMembershipResult> => {
    const run = async (tx: DbExecutor): Promise<SoftRemoveMembershipResult> => {
      const { entityType } = PARTY_MEMBERSHIP[input.partyType];
      const removedId = await softRemoveDomainMatchRow(
        tx,
        input.partyType,
        input.partyId,
        input.userId,
        input.actorUserId
      );
      if (removedId === undefined) return { outcome: 'not_found' };
      await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'party_membership.domain_removed',
          entityType,
          entityId: removedId,
          metadata: {
            partyType: input.partyType,
            partyId: input.partyId,
            userId: input.userId,
            joinMethod: 'domain_match',
          },
        },
        tx
      );
      return { outcome: 'removed' };
    };
    return exec ? run(exec) : db.transaction(run);
  },

  /**
   * The authz seam's single live-role lookup. MUST filter `isNull(deletedAt)` —
   * the composite unique is partial on live rows, so "≤1 live membership per
   * (party, user)" only holds when soft-removed rows are excluded. Without it a
   * soft-removed (escape-hatch'd) admin membership would still return its role and
   * pass the MANAGE_MEMBERS gate. Load-bearing.
   *
   * `exec` (BAL-417, OPTIONAL — every existing call site compiles unchanged): pass the
   * caller's `tx` so a membership read that gates a write in the SAME transaction runs
   * on that transaction's own connection. See `selectLiveRole`.
   */
  getMemberRole: async (
    partyType: PartyType,
    partyId: string,
    userId: string,
    exec?: DbExecutor
  ): Promise<string | undefined> => {
    return selectLiveRole(partyType, partyId, userId, exec);
  },

  /**
   * BAL-720 — whether this user has EVER held a `company_members` row for this company, live OR
   * soft-deleted. The missing `deleted_at` filter is INTENTIONAL: the one caller asks "was this
   * person ever on the client's side?" to tell a Balo-staff change request (never a member) from a
   * client's, and a client who has since left is still a client.
   */
  hasEverBeenCompanyMember: async (companyId: string, userId: string): Promise<boolean> => {
    const [row] = await db
      .select({ id: companyMembers.id })
      .from(companyMembers)
      .where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.userId, userId)))
      .limit(1);
    return row !== undefined;
  },

  /**
   * Live member user ids whose role grants `MANAGE_MEMBERS` — for notification
   * recipient fan-out (party admins). The admin-role set is derived from the pure
   * `@balo/shared/authz` map (NOT hardcoded `role IN ('owner','admin')`), keeping
   * the role→capability map the single place a role is interpreted.
   */
  listAdminUserIds: async (partyType: PartyType, partyId: string): Promise<string[]> => {
    return selectUserIdsWithCapability(partyType, partyId, CAPABILITIES.MANAGE_MEMBERS);
  },

  /**
   * Live member user ids whose role grants `capability`. The role set is derived from
   * `rolesWithCapability` (never a role literal), so the capability map stays the one place a
   * role is interpreted. `MANAGE_ORG` ⇒ the owner(s) — the BAL-684 owner-FYI recipient.
   */
  listUserIdsWithCapability: async (
    partyType: PartyType,
    partyId: string,
    capability: Capability
  ): Promise<string[]> => {
    return selectUserIdsWithCapability(partyType, partyId, capability);
  },

  /**
   * BAL-684 — the Settings → Team list: every LIVE member (live `users` row too) with the
   * facts the card shows. Four reads: members, the approvals that admitted `domain_match`
   * members, the inviters of `invite` members (BAL-689), and (agency only) their expert
   * profiles plus which members have any expert profile at all (BAL-699). Order is
   * unspecified — the caller sorts.
   */
  listForSettings: async (
    partyType: PartyType,
    partyId: string
  ): Promise<PartyMemberForSettings[]> => {
    const members = await selectLiveMemberRows(partyType, partyId);
    const userIds = members.map((m) => m.userId);
    const domainMatchIds = members
      .filter((m) => m.joinMethod === 'domain_match')
      .map((m) => m.userId);
    const inviterIds = [
      ...new Set(
        members.flatMap((m) =>
          m.joinMethod === 'invite' && m.invitedById !== null ? [m.invitedById] : []
        )
      ),
    ];
    const isAgency = partyType === 'agency';
    const [approvals, inviters, expertFacts, usersWithProfile] = await Promise.all([
      selectApprovals(partyType, partyId, domainMatchIds),
      selectInviterNames(inviterIds),
      isAgency
        ? selectExpertFactsByUser(partyId, userIds)
        : Promise.resolve(new Map<string, ExpertFacts>()),
      isAgency ? selectUserIdsWithExpertProfile(userIds) : Promise.resolve(new Set<string>()),
    ]);
    return members.map((member) => {
      // `invitedById` is resolved to a name below and never leaves this repository.
      const { invitedById: _invitedById, ...base } = member;
      return {
        ...base,
        approval: approvalForMember(member, approvals),
        invitedBy: invitedByFor(member, inviters),
        expert: expertFacts.get(member.userId) ?? null,
        hasExpertProfile: isAgency ? usersWithProfile.has(member.userId) : null,
      };
    });
  },

  /**
   * BAL-684 — move a live member between roles in ONE transaction: compare-and-set the role,
   * then audit `party_membership.role_changed`.
   *
   *   · the owner role on EITHER side → `refused_owner`, no write (ownership moves only through
   *     `transferPartyOwnershipInTx`; the owner unique indexes back this at the database)
   *   · a row still holding `fromRole` is updated → audit → `changed`
   *   · no row updated → re-read the live role (same tx): already `toRole` → `unchanged`
   *     (a repeat or double-click — no second audit row); anything else, including no
   *     membership at all, → `stale`
   */
  changeRole: async (input: ChangeRoleInput, exec?: DbExecutor): Promise<ChangeRoleResult> => {
    if (roleIsOwner(input.fromRole) || roleIsOwner(input.toRole)) {
      return { outcome: 'refused_owner' };
    }
    const run = async (tx: DbExecutor): Promise<ChangeRoleResult> => {
      const membershipId = await updateLiveRoleRow(tx, input);
      if (membershipId === undefined) {
        const live = await selectLiveRole(input.partyType, input.partyId, input.userId, tx);
        return live === input.toRole ? { outcome: 'unchanged' } : { outcome: 'stale' };
      }
      const audit = await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'party_membership.role_changed',
          entityType: PARTY_MEMBERSHIP[input.partyType].entityType,
          entityId: membershipId,
          metadata: {
            partyType: input.partyType,
            partyId: input.partyId,
            userId: input.userId,
            fromRole: input.fromRole,
            toRole: input.toRole,
          },
        },
        tx
      );
      return { outcome: 'changed', membershipId, auditEventId: audit.id };
    };
    return exec ? run(exec) : db.transaction(run);
  },

  /**
   * BAL-690 — end a company member's membership in ONE transaction; the person's account stays.
   * Locks the live row (any join method), then:
   *
   *   · no live row → `not_found` (a repeat or a concurrent duplicate; writes nothing)
   *   · the owner role → `refused_owner`; a role other than `expectedRole` → `stale`; no write
   *   · else soft-delete it (`deleted_at`, `deleted_by_user_id`), audit `party_membership.removed`,
   *     clear `users.active_company_id` when it named this company, create a personal workspace
   *     when no other live membership remains, and cancel the person's open invites to the
   *     company (`member_removed`) — then `removed`.
   *
   * The caller owns the capability checks and the post-commit notification and analytics.
   */
  endCompanyMembership: async (
    input: EndCompanyMembershipInput,
    exec?: DbExecutor
  ): Promise<EndCompanyMembershipResult> => {
    const run = async (tx: DbExecutor): Promise<EndCompanyMembershipResult> => {
      const member = await lockLiveCompanyMember(tx, input.companyId, input.userId);
      if (member === undefined) return { outcome: 'not_found' };
      if (roleIsOwner(member.role)) return { outcome: 'refused_owner' };
      if (member.role !== input.expectedRole) return { outcome: 'stale' };

      const now = new Date();
      await tx
        .update(companyMembers)
        .set({ deletedAt: now, deletedByUserId: input.actorUserId })
        .where(eq(companyMembers.id, member.id));
      const audit = await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'party_membership.removed',
          entityType: PARTY_MEMBERSHIP.company.entityType,
          entityId: member.id,
          metadata: {
            partyType: 'company',
            partyId: input.companyId,
            userId: input.userId,
            removedRole: member.role,
            joinMethod: member.joinMethod,
          },
        },
        tx
      );
      const settled = await settleRemovedCompanyMember(tx, input, now);
      return {
        outcome: 'removed',
        membershipId: member.id,
        auditEventId: audit.id,
        removedRole: member.role,
        joinMethod: member.joinMethod,
        ...settled,
      };
    };
    return exec ? run(exec) : db.transaction(run);
  },

  /**
   * Live member user ids of a party, any role. Branches once on `partyType`.
   */
  listMemberUserIds: async (partyType: PartyType, partyId: string): Promise<string[]> => {
    if (partyType === 'company') {
      const rows = await db
        .select({ userId: companyMembers.userId })
        .from(companyMembers)
        .where(and(eq(companyMembers.companyId, partyId), isNull(companyMembers.deletedAt)));
      return rows.map((r) => r.userId);
    }
    const rows = await db
      .select({ userId: agencyMembers.userId })
      .from(agencyMembers)
      .where(and(eq(agencyMembers.agencyId, partyId), isNull(agencyMembers.deletedAt)));
    return rows.map((r) => r.userId);
  },

  /**
   * The ids of every agency the user is a LIVE member of, oldest membership first
   * (`joined_at asc, id asc`). Not capability-filtered and not tied to an expert profile
   * (BAL-699): a member who does not consult has a membership and no profile. Empty when
   * the user belongs to no agency.
   */
  listLiveAgencyIds: async (userId: string): Promise<string[]> => {
    const rows = await db
      .select({ agencyId: agencyMembers.agencyId })
      .from(agencyMembers)
      .where(and(eq(agencyMembers.userId, userId), isNull(agencyMembers.deletedAt)))
      .orderBy(asc(agencyMembers.joinedAt), asc(agencyMembers.id));
    return rows.map((row) => row.agencyId);
  },

  /**
   * The user's LIVE AGENCY memberships whose role grants `capability`, projected to
   * `EligibleAgency` (id + name). The role set is derived from `rolesWithCapability`
   * intersected with `agencyRoleEnum.enumValues` (never a role literal). Liveness is the
   * membership's `deleted_at`. Ordered `name ASC, id ASC`; an empty role set returns `[]`
   * without querying.
   */
  listCapabilityEligibleAgencies: async (
    userId: string,
    capability: Capability
  ): Promise<EligibleAgency[]> => {
    const agencyRoles: readonly string[] = agencyRoleEnum.enumValues;
    const roles = rolesWithCapability(capability).filter((role) => agencyRoles.includes(role));
    if (roles.length === 0) {
      return [];
    }

    return db
      .select({ id: agencies.id, name: agencies.name })
      .from(agencyMembers)
      .innerJoin(agencies, eq(agencies.id, agencyMembers.agencyId))
      .where(
        and(
          eq(agencyMembers.userId, userId),
          isNull(agencyMembers.deletedAt),
          inArray(sql`${agencyMembers.role}`, roles)
        )
      )
      .orderBy(asc(agencies.name), asc(agencies.id));
  },

  /**
   * Live company member user ids whose role grants `MANAGE_BILLING` (owner/admin) — the
   * notification fan-out for credit dormancy-reminder / balance-expired notices (BAL-380).
   * Company-only: wallets are one-per-company. The billing-role set is derived from the
   * pure `@balo/shared/authz` map (NOT a hardcoded `role IN ('owner','admin')`), so the
   * role→capability map stays the single place a role is interpreted; `selectAdminUserIds`
   * filters `isNull(deletedAt)`, so a soft-removed owner/admin is excluded. A company with
   * zero owner/admin → `[]` → the dispatcher skips the fan-out.
   */
  listBillingUserIds: async (companyId: string): Promise<string[]> => {
    return selectBillingUserIds(companyId);
  },

  /**
   * BAL-400 (D1a) — the acting user's LIVE COMPANY memberships that grant `capability`,
   * projected to the narrow `EligibleCompany` shape (id + name + logo; NO `billingEmail`,
   * NO `isPersonal`, no other company column). Reuses BAL-401's shape deliberately so
   * BAL-466 inherits a matching one when the money path attaches.
   *
   * WHY THIS EXISTS AT ALL: `engagements.company_id` is NOT NULL and a case PINS the company
   * that every later consultation on it will bill, so the booking flow must resolve a
   * company even though BAL-400 moves no money (D1). `openSession`'s
   * `company_selection_required` 409 is unavailable — its resolver is a PRIVATE, unexported
   * function in `apps/api` and there is no "list my eligible companies" endpoint anywhere.
   *
   * ⚠⚠ THE ROLE SET COMES FROM `rolesWithCapability`, INTERSECTED WITH
   * `companyRoleEnum.enumValues`, AND THE INTERSECTION IS MANDATORY RATHER THAN TIDINESS.
   * `rolesWithCapability(CONSUME_CREDITS)` returns `['owner','admin','member','expert']` —
   * `'expert'` is an AGENCY label that shares the base-member bundle. Passing it to a
   * comparison against a `company_role` column is a `22P02 invalid input value for enum` AT
   * THE DATABASE, not a quiet empty result. (The `inArray(sql\`col\`, …)` spelling below,
   * inherited from `selectAdminUserIds`, casts the column to text and would tolerate it —
   * but that is an implementation detail of one helper, not a contract to lean on.)
   *
   * ⚠ NO ROLE STRING IS READ HERE (ADR-1029). `@balo/shared/authz` stays the single place a
   * role is interpreted into capabilities; this method derives its filter from that map and
   * never compares a role literal.
   *
   * ⚠ `companies` HAS NO `deleted_at` COLUMN (memory `reference_companies_table_no_deleted_at`)
   * — do NOT add a soft-delete guard on the joined table; it will not compile. Liveness is
   * the MEMBERSHIP's (`company_members.deleted_at IS NULL`), which is the right grain
   * anyway: losing your membership is what makes a company ineligible.
   *
   * ⚠ DELIBERATELY PARALLEL TO (not shared with) `open-session.ts`'s private
   * `resolveEligibleCompanies`. Both derive from the SAME
   * `rolesWithCapability(CONSUME_CREDITS)` over live company memberships, so they cannot
   * disagree about the ROLE RULE. A disagreement about the SET fails CLOSED anyway:
   * `openSession`'s `resolveEngagementForMeeting` re-checks
   * `engagement.companyId === chosenCompanyId`, so a company pinned here that the actor has
   * since lost is refused at billing time rather than mis-billed. Converging the two is a
   * follow-up; D1 keeps BAL-400 off the money path.
   *
   * ORDERED `name ASC, id ASC` — deterministic, so a picker with two identically-named
   * companies does not reshuffle between renders. An empty role set short-circuits to `[]`
   * WITHOUT touching the database.
   */
  listCapabilityEligibleCompanies: async (
    userId: string,
    capability: Capability
  ): Promise<EligibleCompany[]> => {
    const companyRoles: readonly string[] = companyRoleEnum.enumValues;
    const roles = rolesWithCapability(capability).filter((role) => companyRoles.includes(role));
    if (roles.length === 0) {
      return [];
    }

    return db
      .select({ id: companies.id, name: companies.name, logoUrl: companies.logoUrl })
      .from(companyMembers)
      .innerJoin(companies, eq(companies.id, companyMembers.companyId))
      .where(
        and(
          eq(companyMembers.userId, userId),
          isNull(companyMembers.deletedAt),
          inArray(sql`${companyMembers.role}`, roles)
        )
      )
      .orderBy(asc(companies.name), asc(companies.id));
  },

  /**
   * Best-effort display name of a company's FIRST billing admin (MANAGE_BILLING holder) —
   * the "Ask {name} to top up" copy in the member-lens drawdown notice (BAL-378). The single
   * home for both the apps/api service (`getSessionDrawdownState`) and the apps/web read
   * action, so the resolution never drifts (Sonar new-code duplication gate). Returns
   * `undefined` when the company has no billing admin or the admin has no set name.
   */
  resolveBillingAdminName: async (companyId: string): Promise<string | undefined> => {
    const [adminUserId] = await selectBillingUserIds(companyId);
    if (adminUserId === undefined) {
      return undefined;
    }
    const user = await usersRepository.findById(adminUserId);
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
    return name.length > 0 ? name : undefined;
  },
};
