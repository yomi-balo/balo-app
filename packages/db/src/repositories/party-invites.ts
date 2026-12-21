import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  lte,
  notExists,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { mapWithConcurrency } from '@balo/shared/async';
import { isLookupUuid } from '@balo/shared/lookup';
import { partyInviteExpiresAt } from '@balo/shared/parties';
import { db } from '../client';
import {
  agencyMembers,
  companyMembers,
  partyInvites,
  users,
  type AuditEvent,
  type PartyInvite,
  type PartyType,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { auditEventsRepository } from './audit-events';
import { advanceJoinRequestStatus, partyJoinRequestsRepository } from './party-join-requests';
import { partyMembershipsRepository } from './party-memberships';

/**
 * party-invites (BAL-689 / ADR-1039) — own-domain invites to a company or agency. `@balo/db`
 * NEVER emits analytics or notifications: the `apps/web` caller maps each structured result to
 * PostHog and the notification engine AFTER the transaction commits (the `party-memberships.ts`
 * convention). Every method that reads or writes time takes `now`, so tests can inject one.
 *
 * Capability checks (`manage_members` for send/resend/cancel) and accept eligibility (the
 * party's live domains, its stand-down, the user's verified email) are the caller's. This layer
 * owns only the row's own invariants: one live unaccepted invite per (party, address), the
 * all-or-nothing send, and the accept transaction.
 */

/**
 * The `party_invites_live_unique_idx` predicate, restated for every ON CONFLICT arbiter. Column
 * references only — a bound parameter here stops Postgres inferring the partial index (42P10).
 */
const LIVE_UNACCEPTED_ARBITER = sql`${partyInvites.deletedAt} IS NULL AND ${partyInvites.acceptedAt} IS NULL`;

/** The inviter, LEFT JOINed with a first/last-name projection only (never a full `users` row). */
const inviter = alias(users, 'inviter');

// ── Result types ──────────────────────────────────────────────────────────

export interface CreatePartyInvitesInput {
  partyType: PartyType;
  partyId: string;
  /** Lowercased, deduplicated addresses (re-normalised here as a belt). */
  emails: readonly string[];
  invitedByUserId: string;
}

export interface CreatedPartyInvite {
  id: string;
  email: string;
  expiresAt: Date;
  /** The `party_invite.sent` audit row — the notification's correlation id. */
  auditEventId: string;
}

/** An invite staged by staff client setup (BAL-693): written, never sent. */
export interface UnsentCompanyInviteInput {
  companyId: string;
  email: string;
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  /** `'owner'` for the company's first contact; `null` means member. */
  grantsRole: 'owner' | null;
  invitedByUserId: string;
}

export interface UnsentCompanyInviteResult {
  inviteId: string;
  /** `false` ⇒ the address already had a live, unaccepted invite and that row was reused. */
  created: boolean;
  /** The row's own grant — on a reused invite that is the EXISTING row's, not the requested one. */
  grantsRole: 'owner' | null;
}

/** The company's oldest waiting owner invite (expiry ignored). */
export interface PendingOwnerInvite {
  inviteId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  createdAt: Date;
}

export type CreatePartyInvitesResult =
  | { outcome: 'created'; invites: CreatedPartyInvite[] }
  | { outcome: 'already_invited'; email: string };

/** One invite still waiting on the party's admin list. */
export interface WaitingPartyInviteRow {
  id: string;
  email: string;
  invitedByUserId: string;
  inviterFirstName: string | null;
  inviterLastName: string | null;
  lastSentAt: Date;
  createdAt: Date;
  expiresAt: Date;
}

/** A live member whose address is among those checked; `email` is lowercased (the match key). */
export interface PartyInviteMemberEmail {
  email: string;
  firstName: string | null;
  lastName: string | null;
}

/** A live account for an invited address; `email` is lowercased (the match key). */
export interface PartyInviteAccount {
  userId: string;
  email: string;
}

/** A live invite row plus its inviter's name (both null when the inviter is gone). */
export type PartyInviteWithInviter = PartyInvite & {
  inviterFirstName: string | null;
  inviterLastName: string | null;
};

export interface PartyInviteActionInput {
  inviteId: string;
  actorUserId: string;
}

export type ResendPartyInviteResult =
  | { outcome: 'resent'; invite: PartyInvite; previousSentAt: Date; auditEventId: string }
  | { outcome: 'not_found' };

export type CancelPartyInviteResult =
  | { outcome: 'cancelled'; invite: PartyInvite }
  | { outcome: 'not_found' };

/** Why an invite was cancelled by a flow other than the party admin's own cancel. */
export type PartyInviteCancelReason = 'contact_changed' | 'member_removed' | 'member_left';

export interface CancelInviteInTxInput extends PartyInviteActionInput {
  /** Recorded on the `party_invite.cancelled` audit; omitted by the admin's own cancel. */
  reason?: PartyInviteCancelReason;
}

/** The contact a pending owner invite is pointed at (BAL-694's proposal send). */
export interface OwnerInviteContact {
  /** Trimmed and lowercased here as a belt. */
  email: string;
  firstName: string;
  lastName: string;
}

export type RetargetOwnerInviteResult =
  /** `inviteId` is the invite to issue: the same one, or the new one for a changed address. */
  | { outcome: 'ready'; inviteId: string }
  /** The new address holds a live invite that does not grant owner. */
  | { outcome: 'address_taken' };

export type IssueInviteResult =
  | {
      outcome: 'issued';
      /** The invite as issued: `send_count` bumped, a fresh `expires_at`. */
      invite: PartyInvite;
      /** `true` ⇒ the invite was staged (`send_count` was 0) and this is its first send. */
      firstSend: boolean;
      /** The `party_invite.sent` (first send) or `party_invite.resent` audit row. */
      auditEventId: string;
    }
  | { outcome: 'not_found' };

export interface AcceptPartyInviteInput {
  inviteId: string;
  /** The joining user. */
  userId: string;
  /** The joining user's email as stored on `users` — compared case-insensitively. */
  email: string;
}

export type AcceptPartyInviteRefusal =
  | 'not_found'
  | 'email_mismatch'
  | 'already_member'
  | 'expired';

export type AcceptPartyInviteResult =
  | {
      outcome: 'joined';
      membershipId: string;
      /** The `party_membership.invite_joined` audit row — the notification's correlation id. */
      auditEventId: string;
      /** The invite as stamped accepted. */
      invite: PartyInvite;
      /** The pending join request this accept resolved as approved, if there was one. */
      resolvedJoinRequestId: string | null;
    }
  | { outcome: AcceptPartyInviteRefusal };

// ── Private helpers ─────────────────────────────────────────────────────

/**
 * Raised inside `createMany`'s transaction when an address already has a live, unexpired invite,
 * so the whole batch rolls back. Never escapes the repository.
 */
class InviteConflictError extends Error {
  constructor(public readonly email: string) {
    super('party invite conflicts with a live invite');
    this.name = 'InviteConflictError';
  }
}

function normaliseEmails(emails: readonly string[]): string[] {
  return [...new Set(emails.map((email) => email.trim().toLowerCase()))].filter(
    (email) => email.length > 0
  );
}

/**
 * The user ids holding a live membership of the party, as a subquery — the ONLY partyType branch
 * in this file (the `selectLiveMemberRows` shape in `party-memberships.ts`).
 */
function liveMemberUserIds(partyType: PartyType, partyId: string): SQLWrapper {
  if (partyType === 'company') {
    return db
      .select({ userId: companyMembers.userId })
      .from(companyMembers)
      .where(and(eq(companyMembers.companyId, partyId), isNull(companyMembers.deletedAt)));
  }
  return db
    .select({ userId: agencyMembers.userId })
    .from(agencyMembers)
    .where(and(eq(agencyMembers.agencyId, partyId), isNull(agencyMembers.deletedAt)));
}

/** A live `users` row that is a live member of the party, and whose email satisfies `emailMatch`. */
function liveMemberUserWhere(
  partyType: PartyType,
  partyId: string,
  emailMatch: SQL
): SQL | undefined {
  return and(
    isNull(users.deletedAt),
    emailMatch,
    inArray(users.id, liveMemberUserIds(partyType, partyId))
  );
}

/** Every invite matching `where`, newest send first, each with its inviter's name. */
async function findWithInviter(where: SQL | undefined): Promise<PartyInviteWithInviter[]> {
  const rows = await db
    .select({
      invite: partyInvites,
      inviterFirstName: inviter.firstName,
      inviterLastName: inviter.lastName,
    })
    .from(partyInvites)
    .leftJoin(inviter, and(eq(inviter.id, partyInvites.invitedByUserId), isNull(inviter.deletedAt)))
    .where(where)
    .orderBy(desc(partyInvites.lastSentAt));
  return rows.map((row) => ({
    ...row.invite,
    inviterFirstName: row.inviterFirstName,
    inviterLastName: row.inviterLastName,
  }));
}

/** The newest invite matching `where`, with its inviter's name. */
async function findOneWithInviter(
  where: SQL | undefined
): Promise<PartyInviteWithInviter | undefined> {
  const [first] = await findWithInviter(where);
  return first;
}

/** Lock the invite matching `where` FOR UPDATE (inside the caller's transaction). */
async function lockInvite(
  tx: DbExecutor,
  where: SQL | undefined
): Promise<PartyInvite | undefined> {
  const [row] = await tx.select().from(partyInvites).where(where).for('update');
  return row;
}

function liveInvite(inviteId: string): SQL | undefined {
  return and(eq(partyInvites.id, inviteId), isNull(partyInvites.deletedAt));
}

function liveUnacceptedInvite(inviteId: string): SQL | undefined {
  return and(liveInvite(inviteId), isNull(partyInvites.acceptedAt));
}

/**
 * An invite that has been SENT: `send_count > 0`. A staged invite (`send_count = 0`, written by
 * staff client setup via {@link insertUnsentCompanyInviteInTx}) is not yet issued — nobody has
 * been told about it, so it must not be offered, listed, resent or accepted until
 * {@link issueInviteInTx} (the proposal send, BAL-694) bumps the count. The one SQL definition
 * of "issued"; web's `evaluateInvite` treats
 * `sendCount === 0` as closed.
 */
export function issuedInvite(): SQL {
  return gt(partyInvites.sendCount, 0);
}

/**
 * A live, unaccepted invite to company `companyId` that grants `owner` — the one SQL definition
 * of a pending owner invite. Expiry is ignored: an expired first contact still counts.
 */
function pendingOwnerInviteOf(companyId: SQLWrapper | string): SQL | undefined {
  return and(
    eq(partyInvites.partyType, 'company'),
    eq(partyInvites.partyId, companyId),
    eq(partyInvites.grantsRole, 'owner'),
    isNull(partyInvites.deletedAt),
    isNull(partyInvites.acceptedAt)
  );
}

/**
 * EXISTS a live, unaccepted invite to company `companyId` for `email` that grants `owner` — the
 * one SQL definition of "the owner invite is still pending for this address" (BAL-694's
 * unopened-contact reminder). Takes column references, so it correlates with an outer query.
 * Expiry is ignored, as in {@link partyInvitesRepository.findPendingOwnerInvite}.
 */
export function pendingOwnerInviteExists(
  companyId: SQLWrapper | string,
  email: SQLWrapper | string
): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(partyInvites)
      .where(and(pendingOwnerInviteOf(companyId), eq(partyInvites.email, email)))
  );
}

function recordInviteAudit(
  tx: DbExecutor,
  action:
    | 'party_invite.sent'
    | 'party_invite.resent'
    | 'party_invite.cancelled'
    | 'party_invite.created',
  actorUserId: string,
  invite: Pick<PartyInvite, 'id' | 'partyType' | 'partyId' | 'email'>,
  extraMetadata: Record<string, unknown> = {}
): Promise<AuditEvent> {
  return auditEventsRepository.record(
    {
      actorUserId,
      action,
      entityType: 'party_invite',
      entityId: invite.id,
      metadata: {
        partyType: invite.partyType,
        partyId: invite.partyId,
        email: invite.email,
        ...extraMetadata,
      },
    },
    tx
  );
}

/**
 * The accept verdict for a locked row, in the decided order. A staged (never-sent) invite is
 * `not_found`. `already_member` precedes the accepted-row check, so a second accept by the person
 * who joined reads as `already_member`.
 */
function classifyForAccept(
  row: PartyInvite | undefined,
  email: string,
  isMember: boolean,
  now: Date
): { outcome: AcceptPartyInviteRefusal } | { outcome: 'ready'; invite: PartyInvite } {
  if (row?.partyType !== 'company') return { outcome: 'not_found' };
  // A staged invite (never sent) is closed — same outcome as no row, and it leaks nothing.
  if (row.sendCount === 0) return { outcome: 'not_found' };
  if (row.email !== email.toLowerCase()) return { outcome: 'email_mismatch' };
  if (isMember) return { outcome: 'already_member' };
  if (row.acceptedAt !== null) return { outcome: 'not_found' };
  if (row.expiresAt.getTime() <= now.getTime()) return { outcome: 'expired' };
  return { outcome: 'ready', invite: row };
}

/** Whether `userId` already holds a live membership of the invite's company (read in `tx`). */
async function holdsLiveCompanyMembership(
  tx: DbExecutor,
  row: PartyInvite | undefined,
  userId: string
): Promise<boolean> {
  if (row?.partyType !== 'company') return false;
  const role = await partyMembershipsRepository.getMemberRole('company', row.partyId, userId, tx);
  return role !== undefined;
}

/**
 * The company role an accepted invite grants: `owner` for an invite staged with an owner grant
 * (staff client setup, BAL-693), `member` for every other invite.
 */
function inviteJoinRole(invite: Pick<PartyInvite, 'grantsRole'>): 'owner' | 'member' {
  return invite.grantsRole === 'owner' ? 'owner' : 'member';
}

/**
 * INSERT the invited `company_members` row with {@link inviteJoinRole}'s role, ON CONFLICT DO
 * NOTHING against the partial live-unique arbiter `(company_id, user_id) WHERE deleted_at IS
 * NULL` (the `insertDomainMatchRow` arbiter in `party-memberships.ts`). `undefined` ⇒ a live
 * membership appeared between the read and the insert.
 */
async function insertInvitedCompanyMember(
  tx: DbExecutor,
  invite: PartyInvite,
  userId: string,
  now: Date
): Promise<string | undefined> {
  const [row] = await tx
    .insert(companyMembers)
    .values({
      companyId: invite.partyId,
      userId,
      role: inviteJoinRole(invite),
      joinMethod: 'invite',
      invitedById: invite.invitedByUserId,
      joinedAt: now,
    })
    .onConflictDoNothing({
      target: [companyMembers.companyId, companyMembers.userId],
      where: isNull(companyMembers.deletedAt),
    })
    .returning({ id: companyMembers.id });
  return row?.id;
}

/**
 * Resolve the joiner's pending join request for this company with the bare transition writer — never `partyJoinRequestsRepository.approve`, which would also
 * write a `domain_match` membership and its `domain_joined` audit. Returns the request id, or
 * null when nothing was pending.
 */
async function approvePendingJoinRequest(
  tx: DbExecutor,
  invite: PartyInvite,
  userId: string,
  membershipId: string,
  now: Date
): Promise<string | null> {
  const pending = await partyJoinRequestsRepository.findPendingByUserAndParty(
    'company',
    invite.partyId,
    userId,
    tx
  );
  if (pending === undefined) return null;
  await advanceJoinRequestStatus(tx, {
    id: pending.id,
    to: 'approved',
    expectedFrom: 'pending',
    set: { resolvedByUserId: invite.invitedByUserId, resolvedAt: now },
  });
  await auditEventsRepository.record(
    {
      actorUserId: userId,
      action: 'party_join_request.approved',
      entityType: 'party_join_request',
      entityId: pending.id,
      metadata: {
        partyType: 'company',
        partyId: invite.partyId,
        userId,
        from: 'pending',
        to: 'approved',
        via: 'invite',
        inviteId: invite.id,
        membershipId,
        invitedByUserId: invite.invitedByUserId,
      },
    },
    tx
  );
  return pending.id;
}

/**
 * The `ready` arm of an accept: membership, accepted stamp, pending request, audit. Exported so
 * `usersRepository.createWithClaimedOwnerInvite` can join a brand-new account to the company in
 * the same transaction that creates it; the invite must come from a lock-and-classify step
 * ({@link acceptCompanyInviteInTx} or {@link lockClaimableOwnerInviteInTx}).
 */
export async function joinByInviteInTx(
  tx: DbExecutor,
  invite: PartyInvite,
  userId: string,
  now: Date
): Promise<AcceptPartyInviteResult> {
  const membershipId = await insertInvitedCompanyMember(tx, invite, userId, now);
  if (membershipId === undefined) return { outcome: 'already_member' };

  const [accepted] = await tx
    .update(partyInvites)
    .set({ acceptedAt: now, acceptedByUserId: userId, updatedAt: now })
    .where(eq(partyInvites.id, invite.id))
    .returning();
  if (accepted === undefined) {
    throw new Error(`Failed to stamp party invite accepted: ${invite.id}`);
  }

  const resolvedJoinRequestId = await approvePendingJoinRequest(
    tx,
    accepted,
    userId,
    membershipId,
    now
  );

  const audit = await auditEventsRepository.record(
    {
      actorUserId: userId,
      action: 'party_membership.invite_joined',
      entityType: 'company_member',
      entityId: membershipId,
      metadata: {
        partyType: 'company',
        partyId: accepted.partyId,
        userId,
        inviteId: accepted.id,
        invitedByUserId: accepted.invitedByUserId,
        joinMethod: 'invite',
        role: inviteJoinRole(accepted),
      },
    },
    tx
  );

  return {
    outcome: 'joined',
    membershipId,
    auditEventId: audit.id,
    invite: accepted,
    resolvedJoinRequestId,
  };
}

/**
 * Stage a COMPANY invite that has not been sent (BAL-693): `send_count = 0`, `last_sent_at` =
 * `now` (the column is NOT NULL), a fresh `expires_at`. ON CONFLICT on the live-unaccepted
 * arbiter does nothing; the existing live row's id is then returned with `created: false`. An
 * expired existing row is left alone — {@link issueInviteInTx} revives it. A reused row that is still
 * staged (`send_count = 0`) has its first/last name and job title refreshed from this setup. Audits `party_invite.created`
 * (never `party_invite.sent`, which correlates the invite email) only when a row was written.
 * Runs on the caller's executor so staff setup can compose it into one transaction.
 */
export async function insertUnsentCompanyInviteInTx(
  tx: DbExecutor,
  input: UnsentCompanyInviteInput,
  now: Date
): Promise<UnsentCompanyInviteResult> {
  const email = input.email.trim().toLowerCase();
  const [inserted] = await tx
    .insert(partyInvites)
    .values({
      partyType: 'company',
      partyId: input.companyId,
      email,
      invitedByUserId: input.invitedByUserId,
      lastSentAt: now,
      sendCount: 0,
      expiresAt: partyInviteExpiresAt(now),
      firstName: input.firstName,
      lastName: input.lastName,
      jobTitle: input.jobTitle,
      grantsRole: input.grantsRole,
    })
    // ⚠ The arbiter predicate is required — the unique index is partial (42P10 without it).
    .onConflictDoNothing({
      target: [partyInvites.partyType, partyInvites.partyId, partyInvites.email],
      where: LIVE_UNACCEPTED_ARBITER,
    })
    .returning();

  if (inserted === undefined) {
    const [existing] = await tx
      .select({
        id: partyInvites.id,
        grantsRole: partyInvites.grantsRole,
        sendCount: partyInvites.sendCount,
      })
      .from(partyInvites)
      .where(
        and(
          eq(partyInvites.partyType, 'company'),
          eq(partyInvites.partyId, input.companyId),
          eq(partyInvites.email, email),
          isNull(partyInvites.deletedAt),
          isNull(partyInvites.acceptedAt)
        )
      )
      .limit(1);
    if (existing === undefined) {
      throw new Error(`Failed to stage party invite for company: ${input.companyId}`);
    }
    // Still staged: the contact details on it come from the latest setup. A sent invite is left
    // alone — the recipient has already been told who it is for.
    if (existing.sendCount === 0) {
      await tx
        .update(partyInvites)
        .set({
          firstName: input.firstName,
          lastName: input.lastName,
          jobTitle: input.jobTitle,
          updatedAt: now,
        })
        .where(and(eq(partyInvites.id, existing.id), eq(partyInvites.sendCount, 0)));
    }
    return {
      inviteId: existing.id,
      created: false,
      grantsRole: existing.grantsRole === 'owner' ? 'owner' : null,
    };
  }

  await recordInviteAudit(tx, 'party_invite.created', input.invitedByUserId, inserted, {
    grantsRole: input.grantsRole,
  });
  return { inviteId: inserted.id, created: true, grantsRole: input.grantsRole };
}

/**
 * Send a (locked) invite now: restart its clock (`last_sent_at`, a fresh `expires_at` — which
 * revives an expired invite) and bump `send_count`. The inviter of record is unchanged.
 */
async function restartInviteClock(
  tx: DbExecutor,
  inviteId: string,
  now: Date
): Promise<PartyInvite> {
  const [invite] = await tx
    .update(partyInvites)
    .set({
      lastSentAt: now,
      sendCount: sql`${partyInvites.sendCount} + 1`,
      expiresAt: partyInviteExpiresAt(now),
      updatedAt: now,
    })
    .where(eq(partyInvites.id, inviteId))
    .returning();
  if (invite === undefined) {
    throw new Error(`Failed to send party invite: ${inviteId}`);
  }
  return invite;
}

/**
 * Issue a live, unaccepted invite (BAL-694): the one write that sends a staged invite for the
 * first time and sends an issued one again, so the invite email can go out. Locks the row,
 * restarts its clock (reviving it if expired) and bumps `send_count`, which makes a staged
 * invite {@link issuedInvite}. Audits `party_invite.sent` when the prior `send_count` was 0,
 * else `party_invite.resent`, with `{ via: 'proposal_to_contact' }` plus any `extraMetadata` (the
 * contact's own link refresh adds `trigger: 'contact_refresh'`). `not_found` for a
 * cancelled, accepted, unknown or malformed invite. Runs on the caller's executor so the
 * proposal send composes it into one transaction.
 */
export async function issueInviteInTx(
  tx: DbExecutor,
  input: PartyInviteActionInput,
  now: Date,
  extraMetadata: Record<string, unknown> = {}
): Promise<IssueInviteResult> {
  if (!isLookupUuid(input.inviteId)) return { outcome: 'not_found' };
  const current = await lockInvite(tx, liveUnacceptedInvite(input.inviteId));
  if (current === undefined) return { outcome: 'not_found' };
  const invite = await restartInviteClock(tx, current.id, now);
  const firstSend = current.sendCount === 0;
  const audit = await recordInviteAudit(
    tx,
    firstSend ? 'party_invite.sent' : 'party_invite.resent',
    input.actorUserId,
    invite,
    { via: 'proposal_to_contact', ...extraMetadata }
  );
  return { outcome: 'issued', invite, firstSend, auditEventId: audit.id };
}

/**
 * Cancel a live, unaccepted invite inside the caller's transaction: lock it, soft-delete it and
 * audit `party_invite.cancelled` (with `reason` when given). Returns the row as it was before
 * the cancel, or `undefined` when there is no such invite. The admin's own
 * {@link partyInvitesRepository.cancel} and the proposal send's contact change both run it.
 */
export async function cancelInviteInTx(
  tx: DbExecutor,
  input: CancelInviteInTxInput,
  now: Date
): Promise<PartyInvite | undefined> {
  const invite = await lockInvite(tx, liveUnacceptedInvite(input.inviteId));
  if (invite === undefined) return undefined;
  await tx
    .update(partyInvites)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(partyInvites.id, invite.id));
  await recordInviteAudit(
    tx,
    'party_invite.cancelled',
    input.actorUserId,
    invite,
    input.reason === undefined ? {} : { reason: input.reason }
  );
  return invite;
}

export interface CancelLiveInvitesForEmailInput {
  partyType: PartyType;
  partyId: string;
  /** Trimmed and lowercased here, the same normalisation the invite code stores. */
  email: string;
  actorUserId: string;
  reason: PartyInviteCancelReason;
}

/**
 * Cancel every live, unaccepted invite to (`partyType`, `partyId`) for `email`, inside the
 * caller's transaction (BAL-690: a removed member's open invites). A staged invite
 * (`send_count = 0`) counts as open — there is deliberately no `issuedInvite()` filter. Each row
 * goes through {@link cancelInviteInTx}, so it is audited `party_invite.cancelled` with `reason`.
 * The live-unique index allows at most one such row; the list shape is for safety, not volume.
 * Returns the rows as they were before the cancel.
 */
export async function cancelLiveInvitesForEmailInTx(
  tx: DbExecutor,
  input: CancelLiveInvitesForEmailInput,
  now: Date
): Promise<PartyInvite[]> {
  const locked = await tx
    .select({ id: partyInvites.id })
    .from(partyInvites)
    .where(
      and(
        eq(partyInvites.partyType, input.partyType),
        eq(partyInvites.partyId, input.partyId),
        eq(partyInvites.email, input.email.trim().toLowerCase()),
        isNull(partyInvites.deletedAt),
        isNull(partyInvites.acceptedAt)
      )
    )
    .for('update');
  const cancelled = await Promise.all(
    locked.map((row) =>
      cancelInviteInTx(
        tx,
        { inviteId: row.id, actorUserId: input.actorUserId, reason: input.reason },
        now
      )
    )
  );
  return cancelled.filter((invite): invite is PartyInvite => invite !== undefined);
}

/**
 * Lock company `companyId`'s live, unaccepted invite `inviteId` FOR UPDATE — but only if it grants
 * `owner` (BAL-694: the proposal send's pending contact). `undefined` otherwise, including for a
 * malformed id.
 */
export async function lockPendingOwnerInviteInTx(
  tx: DbExecutor,
  input: { inviteId: string; companyId: string }
): Promise<PartyInvite | undefined> {
  if (!isLookupUuid(input.inviteId)) return undefined;
  return lockInvite(
    tx,
    and(
      liveUnacceptedInvite(input.inviteId),
      eq(partyInvites.partyType, 'company'),
      eq(partyInvites.partyId, input.companyId),
      eq(partyInvites.grantsRole, 'owner')
    )
  );
}

/**
 * Lock every pending owner invite to company `companyId` ({@link pendingOwnerInviteOf}) FOR
 * UPDATE, in id order, inside the caller's transaction. Staff owner assignment takes these locks
 * before the membership rows so it locks in the same order as an invite accept (invite row, then
 * membership insert). Returns the locked ids.
 */
export async function lockPendingOwnerInvitesInTx(
  tx: DbExecutor,
  companyId: string
): Promise<string[]> {
  const rows = await tx
    .select({ id: partyInvites.id })
    .from(partyInvites)
    .where(pendingOwnerInviteOf(companyId))
    .orderBy(asc(partyInvites.id))
    .for('update');
  return rows.map((row) => row.id);
}

/**
 * Turn every pending owner invite to company `companyId` ({@link pendingOwnerInviteOf}: staged or
 * sent, expired or not) into a member invite, inside the caller's transaction (BAL-703: staff
 * made a live member the owner). The invitee can still join, as a member. Left as an owner
 * invite, its accept would insert a second live owner and fail `company_owner_unique_idx`.
 * Writes no audit row: the caller records the returned ids on its own.
 */
export async function downgradePendingOwnerInvitesInTx(
  tx: DbExecutor,
  companyId: string,
  now: Date
): Promise<string[]> {
  const rows = await tx
    .update(partyInvites)
    .set({ grantsRole: null, updatedAt: now })
    .where(pendingOwnerInviteOf(companyId))
    .returning({ id: partyInvites.id });
  return rows.map((row) => row.id);
}

/**
 * Point a locked pending owner invite (from {@link lockPendingOwnerInviteInTx}) at the contact
 * staff confirmed, and return the id to issue (BAL-694). The same address keeps the invite and
 * refreshes its names when they changed. A new address cancels it (`contact_changed`) and stages
 * an owner invite for that address carrying the old job title, through
 * {@link insertUnsentCompanyInviteInTx} — the one grant writer. When the new address already
 * holds a live invite that does not grant owner, the result is `address_taken` and the CALLER
 * must roll its transaction back: the cancel has been written.
 */
export async function retargetOwnerInviteInTx(
  tx: DbExecutor,
  invite: PartyInvite,
  input: { contact: OwnerInviteContact; actorUserId: string },
  now: Date
): Promise<RetargetOwnerInviteResult> {
  const email = input.contact.email.trim().toLowerCase();
  const { firstName, lastName } = input.contact;
  if (invite.email === email) {
    if (invite.firstName !== firstName || invite.lastName !== lastName) {
      await tx
        .update(partyInvites)
        .set({ firstName, lastName, updatedAt: now })
        .where(eq(partyInvites.id, invite.id));
      await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'party_invite.updated',
          entityType: 'party_invite',
          entityId: invite.id,
          metadata: {
            partyType: invite.partyType,
            partyId: invite.partyId,
            fieldsChanged: [
              ...(invite.firstName === firstName ? [] : ['firstName']),
              ...(invite.lastName === lastName ? [] : ['lastName']),
            ],
          },
        },
        tx
      );
    }
    return { outcome: 'ready', inviteId: invite.id };
  }

  await cancelInviteInTx(
    tx,
    { inviteId: invite.id, actorUserId: input.actorUserId, reason: 'contact_changed' },
    now
  );
  const staged = await insertUnsentCompanyInviteInTx(
    tx,
    {
      companyId: invite.partyId,
      email,
      firstName,
      lastName,
      jobTitle: invite.jobTitle,
      grantsRole: 'owner',
      invitedByUserId: input.actorUserId,
    },
    now
  );
  return staged.grantsRole === 'owner'
    ? { outcome: 'ready', inviteId: staged.inviteId }
    : { outcome: 'address_taken' };
}

/**
 * Accept a COMPANY invite inside the caller's transaction: lock the live row, classify it and,
 * when it is `ready`, join through {@link joinByInviteInTx}. The body of
 * {@link partyInvitesRepository.acceptForCompany}, which documents the outcomes.
 */
export async function acceptCompanyInviteInTx(
  tx: DbExecutor,
  input: AcceptPartyInviteInput,
  now: Date
): Promise<AcceptPartyInviteResult> {
  if (!isLookupUuid(input.inviteId)) return { outcome: 'not_found' };
  const row = await lockInvite(tx, liveInvite(input.inviteId));
  const isMember = await holdsLiveCompanyMembership(tx, row, input.userId);
  const verdict = classifyForAccept(row, input.email, isMember, now);
  if (verdict.outcome !== 'ready') return verdict;
  return joinByInviteInTx(tx, verdict.invite, input.userId, now);
}

/**
 * Lock invite `inviteId` FOR UPDATE and return it only when a brand-new account for `email` may
 * claim it (BAL-695): a live company invite that grants `owner` and that the accept rule calls
 * `ready` — sent (`send_count > 0`), for this address, unaccepted and unexpired. `undefined`
 * otherwise, including for a malformed id.
 *
 * No domain or join-eligibility check: an owner invite is staff-staged for the contact, who may
 * use a personal address on a company that holds no domain. The account does not exist yet, so
 * it cannot already be a member.
 */
export async function lockClaimableOwnerInviteInTx(
  tx: DbExecutor,
  input: { inviteId: string; email: string },
  now: Date
): Promise<PartyInvite | undefined> {
  if (!isLookupUuid(input.inviteId)) return undefined;
  const row = await lockInvite(tx, liveInvite(input.inviteId));
  if (row === undefined || inviteJoinRole(row) !== 'owner') return undefined;
  const verdict = classifyForAccept(row, input.email, false, now);
  return verdict.outcome === 'ready' ? verdict.invite : undefined;
}

// ── Public repository ─────────────────────────────────────────────────────

export const partyInvitesRepository = {
  /**
   * Send invites to `emails` in ONE transaction, all or nothing. A multi-row INSERT … ON CONFLICT
   * DO UPDATE on the live-unaccepted arbiter: an address whose live invite has EXPIRED is revived
   * in place (new inviter, `last_sent_at`, `send_count + 1`, a fresh `expires_at`); an address
   * with a live UNEXPIRED invite fails `setWhere`, comes back missing from RETURNING, and rolls
   * the whole batch back as `already_invited` — no rows and no audits. Otherwise one
   * `party_invite.sent` audit per row, invites returned in input order.
   */
  createMany: async (
    input: CreatePartyInvitesInput,
    now: Date = new Date()
  ): Promise<CreatePartyInvitesResult> => {
    const emails = normaliseEmails(input.emails);
    if (emails.length === 0) return { outcome: 'created', invites: [] };
    const expiresAt = partyInviteExpiresAt(now);

    try {
      return await db.transaction(async (tx): Promise<CreatePartyInvitesResult> => {
        const rows = await tx
          .insert(partyInvites)
          .values(
            emails.map((email) => ({
              partyType: input.partyType,
              partyId: input.partyId,
              email,
              invitedByUserId: input.invitedByUserId,
              lastSentAt: now,
              expiresAt,
            }))
          )
          .onConflictDoUpdate({
            target: [partyInvites.partyType, partyInvites.partyId, partyInvites.email],
            // ⚠ Removing this breaks EVERY send with 42P10 — the unique index is partial.
            targetWhere: LIVE_UNACCEPTED_ARBITER,
            set: {
              invitedByUserId: input.invitedByUserId,
              lastSentAt: now,
              sendCount: sql`${partyInvites.sendCount} + 1`,
              expiresAt,
              // ⚠ An owner grant is staff-setup only (`insertUnsentCompanyInviteInTx`): reviving an
              // expired staged invite through the ordinary path must never re-issue it.
              grantsRole: null,
              updatedAt: now,
            },
            // Only an EXPIRED live invite is revived; an unexpired one is a conflict.
            setWhere: lte(partyInvites.expiresAt, now),
          })
          .returning();

        const byEmail = new Map(rows.map((row) => [row.email, row]));
        const ordered: PartyInvite[] = [];
        for (const email of emails) {
          const row = byEmail.get(email);
          if (row === undefined) throw new InviteConflictError(email);
          ordered.push(row);
        }

        const invites = await mapWithConcurrency(ordered, 1, async (row) => {
          const audit = await recordInviteAudit(
            tx,
            'party_invite.sent',
            input.invitedByUserId,
            row
          );
          return { id: row.id, email: row.email, expiresAt: row.expiresAt, auditEventId: audit.id };
        });
        return { outcome: 'created', invites };
      });
    } catch (error) {
      if (error instanceof InviteConflictError) {
        return { outcome: 'already_invited', email: error.email };
      }
      throw error;
    }
  },

  /**
   * Invites still waiting on the party: live, sent (`send_count > 0` — a staged invite is not yet
   * issued), unaccepted, unexpired, and NOT held by an address
   * that is already a live member of the party (any route — auto-join, approval, the agency
   * application's `joinExisting`) — so a joined invitee drops out by derivation, with no write.
   * Oldest first.
   */
  listWaitingForParty: async (
    partyType: PartyType,
    partyId: string,
    now: Date = new Date()
  ): Promise<WaitingPartyInviteRow[]> => {
    return db
      .select({
        id: partyInvites.id,
        email: partyInvites.email,
        invitedByUserId: partyInvites.invitedByUserId,
        inviterFirstName: inviter.firstName,
        inviterLastName: inviter.lastName,
        lastSentAt: partyInvites.lastSentAt,
        createdAt: partyInvites.createdAt,
        expiresAt: partyInvites.expiresAt,
      })
      .from(partyInvites)
      .leftJoin(
        inviter,
        and(eq(inviter.id, partyInvites.invitedByUserId), isNull(inviter.deletedAt))
      )
      .where(
        and(
          eq(partyInvites.partyType, partyType),
          eq(partyInvites.partyId, partyId),
          isNull(partyInvites.deletedAt),
          isNull(partyInvites.acceptedAt),
          issuedInvite(),
          gt(partyInvites.expiresAt, now),
          notExists(
            db
              .select({ one: sql`1` })
              .from(users)
              .where(
                liveMemberUserWhere(
                  partyType,
                  partyId,
                  sql`lower(${users.email}) = ${partyInvites.email}`
                )
              )
          )
        )
      )
      .orderBy(asc(partyInvites.createdAt));
  },

  /**
   * Live members of the party whose address (case-insensitively) is in `emails`. `exec` lets a
   * caller read inside its own transaction.
   */
  findLiveMemberEmails: async (
    partyType: PartyType,
    partyId: string,
    emails: readonly string[],
    exec: DbExecutor = db
  ): Promise<PartyInviteMemberEmail[]> => {
    const lowered = normaliseEmails(emails);
    if (lowered.length === 0) return [];
    return exec
      .select({
        email: sql<string>`lower(${users.email})`,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(users)
      .where(liveMemberUserWhere(partyType, partyId, inArray(sql`lower(${users.email})`, lowered)));
  },

  /**
   * Live, email-verified accounts for `emails` (case-insensitive, served by
   * `users_email_lower_unique`) — so the caller can add the in-app copy of an invite for an
   * address whose owner has proven it. An unverified account on the address gets only the email.
   */
  findAccountsByEmails: async (emails: readonly string[]): Promise<PartyInviteAccount[]> => {
    const lowered = normaliseEmails(emails);
    if (lowered.length === 0) return [];
    return db
      .select({ userId: users.id, email: sql<string>`lower(${users.email})` })
      .from(users)
      .where(
        and(
          isNull(users.deletedAt),
          eq(users.emailVerified, true),
          inArray(sql`lower(${users.email})`, lowered)
        )
      );
  },

  /**
   * A live (not cancelled) invite by id, in ANY accepted state, with its inviter's name. A
   * malformed id reads as absent rather than reaching Postgres as a `22P02`.
   */
  findById: async (inviteId: string): Promise<PartyInviteWithInviter | undefined> => {
    if (!isLookupUuid(inviteId)) return undefined;
    return findOneWithInviter(liveInvite(inviteId));
  },

  /**
   * Every live, sent (`send_count > 0`), unaccepted, unexpired COMPANY invite for `email`, newest
   * send first (the onboarding lookup, which takes the first one that is still acceptable). A
   * staged invite is not offered before BAL-694 sends it.
   */
  listWaitingCompanyInvitesForEmail: async (
    email: string,
    now: Date = new Date()
  ): Promise<PartyInviteWithInviter[]> => {
    return findWithInviter(
      and(
        eq(partyInvites.email, email.trim().toLowerCase()),
        eq(partyInvites.partyType, 'company'),
        isNull(partyInvites.deletedAt),
        isNull(partyInvites.acceptedAt),
        issuedInvite(),
        gt(partyInvites.expiresAt, now)
      )
    );
  },

  /**
   * Send a live, unaccepted, already-sent invite again: lock it, restart its clock (`last_sent_at`, a fresh
   * `expires_at`), bump `send_count`, audit `party_invite.resent`. The inviter of record is
   * unchanged. `not_found` for a cancelled, accepted, unknown or still-staged (never sent) invite.
   */
  resend: async (
    input: PartyInviteActionInput,
    now: Date = new Date()
  ): Promise<ResendPartyInviteResult> => {
    if (!isLookupUuid(input.inviteId)) return { outcome: 'not_found' };
    return db.transaction(async (tx): Promise<ResendPartyInviteResult> => {
      const current = await lockInvite(
        tx,
        and(liveUnacceptedInvite(input.inviteId), issuedInvite())
      );
      if (current === undefined) return { outcome: 'not_found' };
      const invite = await restartInviteClock(tx, current.id, now);
      const audit = await recordInviteAudit(tx, 'party_invite.resent', input.actorUserId, invite);
      return {
        outcome: 'resent',
        invite,
        previousSentAt: current.lastSentAt,
        auditEventId: audit.id,
      };
    });
  },

  /**
   * Cancel a live, unaccepted invite: soft-delete it and audit `party_invite.cancelled`. Returns
   * the row as it was before the cancel, or `not_found`.
   */
  cancel: async (
    input: PartyInviteActionInput,
    now: Date = new Date()
  ): Promise<CancelPartyInviteResult> => {
    if (!isLookupUuid(input.inviteId)) return { outcome: 'not_found' };
    return db.transaction(async (tx): Promise<CancelPartyInviteResult> => {
      const invite = await cancelInviteInTx(tx, input, now);
      return invite === undefined ? { outcome: 'not_found' } : { outcome: 'cancelled', invite };
    });
  },

  /**
   * The company's oldest live, unaccepted invite that grants `owner`, or `undefined`. Expiry is
   * ignored, so an expired first contact still counts as the pending owner.
   */
  findPendingOwnerInvite: async (
    companyId: string,
    exec: DbExecutor = db
  ): Promise<PendingOwnerInvite | undefined> => {
    const [row] = await exec
      .select({
        inviteId: partyInvites.id,
        email: partyInvites.email,
        firstName: partyInvites.firstName,
        lastName: partyInvites.lastName,
        createdAt: partyInvites.createdAt,
      })
      .from(partyInvites)
      .where(pendingOwnerInviteOf(companyId))
      .orderBy(asc(partyInvites.createdAt))
      .limit(1);
    return row;
  },

  /**
   * Accept a COMPANY invite in ONE transaction. Locks the live row, then classifies it:
   * `not_found` (no row, an agency invite, a staged never-sent invite, or already accepted by
   * someone no longer a member),
   * `email_mismatch`, `already_member`, `expired` — each writes nothing. A `ready` invite inserts
   * a `company_members` row (`role 'owner'` when the invite's `grants_role` is `owner`, else
   * `'member'`; `join_method 'invite'`; `invited_by_id` = the inviter), stamps the invite
   * accepted, resolves any pending join request as approved by the inviter, and audits
   * `party_membership.invite_joined` with that `role`. It never writes a `domain_match` row
   * or a `party_membership.domain_joined` audit, and never reads the join mode or opt-outs.
   */
  acceptForCompany: async (
    input: AcceptPartyInviteInput,
    now: Date = new Date()
  ): Promise<AcceptPartyInviteResult> => {
    if (!isLookupUuid(input.inviteId)) return { outcome: 'not_found' };
    return db.transaction(
      (tx): Promise<AcceptPartyInviteResult> => acceptCompanyInviteInTx(tx, input, now)
    );
  },

  /**
   * The company role accepting `invite` grants: `owner` for a staff-staged owner invite, else
   * `member`. The one reading of the invite's grant outside this file, so callers that need to
   * know whether an invite makes its acceptor the owner never read the grant column themselves.
   */
  joinRoleOf: (invite: Pick<PartyInvite, 'grantsRole'>): 'owner' | 'member' =>
    inviteJoinRole(invite),
};
