import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { pgSchema, text, uuid, type PgColumn } from 'drizzle-orm/pg-core';
import { normalizeDomain } from '@balo/shared/domains';
import { db } from '../client';
import { companies, companyMembers, partyDomains, users } from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { partyDomainsRepository, type DomainCaptureResult } from './party-domains';

/**
 * The write path of the one-off Bubble account loader (BAL-682). It writes `users`, `companies`,
 * `company_members` and domain claims from values the loader has already mapped, and it knows
 * nothing about Bubble's data model: every input is a Balo-shaped value.
 *
 * Re-runs are idempotent. A user is keyed by `users.legacy_bubble_id`; a company by
 * `bubble_migration.id_map`, which maps a Bubble id to the Balo id minted for it on the first run.
 * Every upsert only updates a row when a written column actually differs, so a re-run over
 * unchanged data leaves every row, `updated_at` included, as it was.
 *
 * Each write reports `'created' | 'updated' | 'unchanged'`. `created` is detected with
 * `xmax = 0` on the returned row: ON CONFLICT DO UPDATE locks the conflicting row before updating
 * it, so the new row version carries the updating transaction in `xmax`, while a freshly inserted
 * row has none. An empty RETURNING means the `setWhere` guard found nothing to change.
 *
 * Nothing here deletes a row, and nothing soft-deleted is revived: a soft-deleted user is left
 * alone, a member whose membership was soft-removed is not added back, and a domain the party once held and released is not claimed again. Each skip
 * is reported on `MigratedCompanyResult.skippedDeleted`.
 */

export type MigrationWriteOutcome = 'created' | 'updated' | 'unchanged';

export interface MigratedUserInput {
  /** The Balo user id. Used on insert only; an existing row keeps its id. */
  id: string;
  /** Used on insert only; an existing row keeps its `workos_id`. */
  workosId: string;
  legacyBubbleId: string;
  email: string;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  /** NULL is written as NULL, bypassing the column's `'UTC'` default. */
  timezone: string | null;
  /** NULL is written as NULL, bypassing the column's `'AUD'` default. */
  currency: string | null;
  countryCode: string | null;
  status: 'active';
  signupIntent: 'client' | 'expert' | null;
  createdAt: Date;
}

/** A target row matched by its Bubble id. Includes soft-deleted rows, flagged by `deleted`. */
export interface MigratedUserRow {
  id: string;
  workosId: string;
  legacyBubbleId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  emailVerified: boolean;
  deleted: boolean;
}

/** A live target row matched by email. `email` is lowercased. */
export interface LiveUserEmailRow {
  email: string;
  legacyBubbleId: string | null;
}

export interface MigratedMemberInput {
  userId: string;
  role: 'owner' | 'admin' | 'member';
  joinMethod: 'personal_workspace' | 'invite' | 'domain_match';
  /** Used on insert only. */
  joinedAt: Date;
  /** Point `users.active_company_id` at this company, but only while it is NULL. */
  setActiveWhenUnset: boolean;
}

export interface MigratedCompanyInput {
  /**
   * The id_map entity. `company` is keyed by the Bubble company id; `personal_workspace` by the
   * Bubble id of the user the extra workspace belongs to.
   */
  entity: 'company' | 'personal_workspace';
  bubbleId: string;
  name: string;
  isPersonal: boolean;
  /** Used on insert only. */
  createdAt: Date;
  /** At most one entry per user. */
  members: readonly MigratedMemberInput[];
  claimDomain: { domain: string; actorUserId: string } | null;
}

export interface MigratedCompanyResult {
  companyId: string;
  company: MigrationWriteOutcome;
  /**
   * One count per input member, plus one `updated` for a replaced owner who is no longer in the
   * input (demoted to `admin`, see `upsertCompanyWithMembers` step 3).
   */
  memberships: Record<MigrationWriteOutcome, number>;
  /** NULL when no domain claim was requested, or the claim was skipped (see `skippedDeleted`). */
  domain: DomainCaptureResult | null;
  /** What was left unwritten because the target holds a soft-deleted row for it. */
  skippedDeleted: {
    /** Members whose membership in this company was soft-removed. */
    memberships: number;
    /** The party held this domain once and released it. */
    domain: boolean;
  };
}

/**
 * The DDL of `bubble_migration.id_map`, applied by `ensureIdMap`. The table is migration
 * tooling, not product schema: it is created on the target by the loader, never by a Drizzle
 * migration, and has no `id`, `updated_at` or `deleted_at`.
 */
const ID_MAP_DDL = [
  'CREATE SCHEMA IF NOT EXISTS bubble_migration',
  `CREATE TABLE IF NOT EXISTS bubble_migration.id_map (
    entity text NOT NULL,
    bubble_id text NOT NULL,
    balo_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (entity, bubble_id)
  )`,
] as const;

/**
 * A query-builder handle on `ID_MAP_DDL`'s table, naming only the columns this file reads and
 * writes. drizzle-kit reads `src/schema/index.ts` alone, so declaring it here keeps it out of
 * every migration. Keep it in step with `ID_MAP_DDL`.
 */
const idMap = pgSchema('bubble_migration').table('id_map', {
  entity: text('entity').notNull(),
  bubbleId: text('bubble_id').notNull(),
  baloId: uuid('balo_id').notNull(),
});

/** `excluded.<column>`: the value the conflicting INSERT proposed. */
function excluded(column: PgColumn): SQL {
  return sql`excluded.${sql.identifier(column.name)}`;
}

const LIST_SEPARATOR = sql.raw(', ');

/** NULL-safe: true when any of `columns` differs from the proposed row. */
function differsFromProposed(columns: readonly PgColumn[]): SQL {
  const current = sql.join([...columns], LIST_SEPARATOR);
  const proposed = sql.join(columns.map(excluded), LIST_SEPARATOR);
  return sql`(${current}) IS DISTINCT FROM (${proposed})`;
}

/** Selected in RETURNING: true for a row this statement inserted, false for one it updated. */
const insertedFlag = sql<boolean>`(xmax = 0)`;

function outcomeOf(rows: readonly { inserted: boolean }[]): MigrationWriteOutcome {
  const [row] = rows;
  if (row === undefined) return 'unchanged';
  return row.inserted ? 'created' : 'updated';
}

/** The columns `upsertUser` refreshes on a re-run. Everything else is written on insert only. */
const USER_UPDATED_COLUMNS = [
  users.email,
  users.emailVerified,
  users.firstName,
  users.lastName,
  users.phone,
  users.timezone,
  users.currency,
  users.countryCode,
  users.status,
  users.signupIntent,
  users.createdAt,
] as const;

const COMPANY_UPDATED_COLUMNS = [companies.name, companies.isPersonal] as const;

const MEMBER_UPDATED_COLUMNS = [companyMembers.role, companyMembers.joinMethod] as const;

/** The Balo id mapped to a Bubble id, minted and recorded on first sight. Locks the map row. */
async function resolveMappedId(
  tx: DbExecutor,
  entity: MigratedCompanyInput['entity'],
  bubbleId: string
): Promise<string> {
  const [minted] = await tx
    .insert(idMap)
    .values({ entity, bubbleId, baloId: randomUUID() })
    .onConflictDoNothing({ target: [idMap.entity, idMap.bubbleId] })
    .returning({ baloId: idMap.baloId });
  if (minted !== undefined) return minted.baloId;

  const [existing] = await tx
    .select({ baloId: idMap.baloId })
    .from(idMap)
    .where(and(eq(idMap.entity, entity), eq(idMap.bubbleId, bubbleId)))
    .for('update');
  if (existing === undefined) throw new Error('bubble_migration.id_map row vanished after insert');
  return existing.baloId;
}

async function upsertCompanyRow(
  tx: DbExecutor,
  companyId: string,
  input: MigratedCompanyInput
): Promise<MigrationWriteOutcome> {
  const rows = await tx
    .insert(companies)
    .values({
      id: companyId,
      name: input.name,
      isPersonal: input.isPersonal,
      createdAt: input.createdAt,
    })
    .onConflictDoUpdate({
      target: companies.id,
      set: {
        name: excluded(companies.name),
        isPersonal: excluded(companies.isPersonal),
        updatedAt: new Date(),
      },
      setWhere: differsFromProposed(COMPANY_UPDATED_COLUMNS),
    })
    .returning({ inserted: insertedFlag });
  return outcomeOf(rows);
}

/**
 * The users among `userIds` whose only membership row in this company is soft-removed. A user
 * with a live row is not listed: that row is updated as usual.
 */
async function removedMemberIds(
  tx: DbExecutor,
  companyId: string,
  userIds: readonly string[]
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await tx
    .select({ userId: companyMembers.userId, deletedAt: companyMembers.deletedAt })
    .from(companyMembers)
    .where(
      and(eq(companyMembers.companyId, companyId), inArray(companyMembers.userId, [...userIds]))
    );
  const live = new Set(rows.filter((row) => row.deletedAt === null).map((row) => row.userId));
  return new Set(
    rows.filter((row) => row.deletedAt !== null && !live.has(row.userId)).map((row) => row.userId)
  );
}

/** True when this company held the domain before and released it, and holds no live claim now. */
async function domainWasReleased(
  tx: DbExecutor,
  companyId: string,
  domain: string
): Promise<boolean> {
  const normalised = normalizeDomain(domain);
  const rows = await tx
    .select({ deletedAt: partyDomains.deletedAt })
    .from(partyDomains)
    .where(
      and(
        eq(partyDomains.partyType, 'company'),
        eq(partyDomains.partyId, companyId),
        eq(partyDomains.domain, normalised)
      )
    );
  return rows.length > 0 && rows.every((row) => row.deletedAt !== null);
}

async function upsertMembers(
  tx: DbExecutor,
  companyId: string,
  members: readonly MigratedMemberInput[]
): Promise<Record<MigrationWriteOutcome, number>> {
  if (members.length === 0) return { created: 0, updated: 0, unchanged: 0 };

  // One statement for every member. The arbiter is the PARTIAL live-membership index, so
  // `targetWhere` must repeat its predicate exactly; a soft-removed membership never conflicts.
  const rows = await tx
    .insert(companyMembers)
    .values(
      members.map((member) => ({
        companyId,
        userId: member.userId,
        role: member.role,
        joinMethod: member.joinMethod,
        joinedAt: member.joinedAt,
      }))
    )
    .onConflictDoUpdate({
      target: [companyMembers.companyId, companyMembers.userId],
      targetWhere: isNull(companyMembers.deletedAt),
      set: {
        role: excluded(companyMembers.role),
        joinMethod: excluded(companyMembers.joinMethod),
      },
      setWhere: differsFromProposed(MEMBER_UPDATED_COLUMNS),
    })
    .returning({ inserted: insertedFlag });

  const created = rows.filter((row) => row.inserted).length;
  const updated = rows.length - created;
  return { created, updated, unchanged: members.length - rows.length };
}

/**
 * Demotes the company's live owner to `admin` when the input names someone else as owner, and
 * returns the demoted user's id. It runs as its own statement before `upsertMembers`: Postgres
 * checks `company_owner_unique_idx` row by row, so promoting the new owner in the same statement
 * fails whenever that row comes first, and an old owner who left the input is never written by
 * `upsertMembers` at all.
 */
async function demoteReplacedOwner(
  tx: DbExecutor,
  companyId: string,
  members: readonly MigratedMemberInput[]
): Promise<string | undefined> {
  const incoming = members.find((member) => member.role === 'owner');
  if (incoming === undefined) return undefined;
  const [demoted] = await tx
    .update(companyMembers)
    .set({ role: 'admin' })
    .where(
      and(
        eq(companyMembers.companyId, companyId),
        eq(companyMembers.role, 'owner'),
        isNull(companyMembers.deletedAt),
        ne(companyMembers.userId, incoming.userId)
      )
    )
    .returning({ userId: companyMembers.userId });
  return demoted?.userId;
}

/**
 * Counts the demotion as an `updated` membership. `upsertMembers` saw the demoted row already at
 * `admin`, so when the input also proposes `admin` it counted it `unchanged`; when the input
 * proposes `member` it already counted it `updated`; when the user left the input it counted
 * nothing.
 */
function countOwnerDemotion(
  counts: Record<MigrationWriteOutcome, number>,
  demotedUserId: string | undefined,
  members: readonly MigratedMemberInput[]
): Record<MigrationWriteOutcome, number> {
  if (demotedUserId === undefined) return counts;
  const proposed = members.find((member) => member.userId === demotedUserId);
  if (proposed === undefined) return { ...counts, updated: counts.updated + 1 };
  if (proposed.role === 'admin') {
    return { ...counts, updated: counts.updated + 1, unchanged: counts.unchanged - 1 };
  }
  return counts;
}

async function setActiveCompanyWhereUnset(
  tx: DbExecutor,
  companyId: string,
  members: readonly MigratedMemberInput[]
): Promise<void> {
  const userIds = members.filter((member) => member.setActiveWhenUnset).map((m) => m.userId);
  if (userIds.length === 0) return;
  await tx
    .update(users)
    .set({ activeCompanyId: companyId, updatedAt: new Date() })
    .where(and(inArray(users.id, userIds), isNull(users.activeCompanyId), isNull(users.deletedAt)));
}

export const bubbleMigrationAccountsRepository = {
  /** Creates `bubble_migration.id_map` when it is missing. Safe to call on every run. */
  ensureIdMap: async (): Promise<void> => {
    const [schemaDdl, tableDdl] = ID_MAP_DDL;
    await db.execute(sql.raw(schemaDdl));
    await db.execute(sql.raw(tableDdl));
  },

  /**
   * The Balo company id each of these Bubble company ids landed as. Read-only: it never creates
   * the table, so a target that has not been loaded yet answers with an empty map. An `id_map`
   * row means the company landed, because `resolveMappedId` writes it in the same transaction as
   * the company row. Only `company` entries are read; a `personal_workspace` entry sharing a
   * Bubble id is never returned.
   */
  readCompanyIdMap: async (bubbleIds: readonly string[]): Promise<Map<string, string>> => {
    const map = new Map<string, string>();
    if (bubbleIds.length === 0) return map;
    const [present] = await db.execute<{ present: boolean }>(
      sql`SELECT to_regclass('bubble_migration.id_map') IS NOT NULL AS present`
    );
    if (present?.present !== true) return map;
    const rows = await db
      .select({ bubbleId: idMap.bubbleId, baloId: idMap.baloId })
      .from(idMap)
      .where(and(eq(idMap.entity, 'company'), inArray(idMap.bubbleId, [...bubbleIds])));
    for (const row of rows) map.set(row.bubbleId, row.baloId);
    return map;
  },

  /**
   * The `workos_id` of one live user, or `undefined` when the target has none: a row loaded from
   * Bubble first, then the oldest. The loader checks this id exists in the WorkOS environment its
   * key points at before writing anything.
   */
  findAnyLiveWorkosId: async (): Promise<string | undefined> => {
    const [row] = await db
      .select({ workosId: users.workosId })
      .from(users)
      .where(isNull(users.deletedAt))
      .orderBy(sql`${users.legacyBubbleId} IS NULL`, asc(users.createdAt), asc(users.id))
      .limit(1);
    return row?.workosId;
  },

  /** The rows already loaded for these Bubble ids, soft-deleted ones included. */
  findUsersByLegacyIds: async (legacyBubbleIds: readonly string[]): Promise<MigratedUserRow[]> => {
    if (legacyBubbleIds.length === 0) return [];
    const rows = await db
      .select({
        id: users.id,
        workosId: users.workosId,
        legacyBubbleId: users.legacyBubbleId,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        emailVerified: users.emailVerified,
        deletedAt: users.deletedAt,
      })
      .from(users)
      .where(inArray(users.legacyBubbleId, [...legacyBubbleIds]));
    return rows.flatMap(({ legacyBubbleId, deletedAt, ...row }) =>
      legacyBubbleId === null ? [] : [{ ...row, legacyBubbleId, deleted: deletedAt !== null }]
    );
  },

  /**
   * Live rows whose email matches one of `emails`, case-insensitively, with the Bubble id each
   * was loaded from (NULL for an account created on the platform).
   */
  findLiveUsersByEmails: async (emails: readonly string[]): Promise<LiveUserEmailRow[]> => {
    if (emails.length === 0) return [];
    const lowered = [...new Set(emails.map((email) => email.toLowerCase()))];
    const lowerEmail = sql<string>`lower(${users.email})`;
    return db
      .select({ email: lowerEmail, legacyBubbleId: users.legacyBubbleId })
      .from(users)
      .where(and(inArray(lowerEmail, lowered), isNull(users.deletedAt)));
  },

  /**
   * Inserts the user, or refreshes the row already loaded for `legacyBubbleId`.
   *
   * On insert it also fixes the columns a re-run never touches: `id`, `workos_id`,
   * `active_mode = 'client'`, `platform_role = 'user'`, `onboarding_completed = true` and
   * `accepted_user_terms_version = NULL`. So a re-run never undoes a later change to the mode,
   * and never repoints `workos_id`.
   *
   * A soft-deleted row is left exactly as it is and reported `unchanged`. A live row with the
   * same email but another Bubble id fails with 23505 on `users_email_lower_unique`.
   */
  upsertUser: async (input: MigratedUserInput): Promise<MigrationWriteOutcome> => {
    const rows = await db
      .insert(users)
      .values({
        id: input.id,
        workosId: input.workosId,
        legacyBubbleId: input.legacyBubbleId,
        email: input.email,
        emailVerified: input.emailVerified,
        firstName: input.firstName,
        lastName: input.lastName,
        phone: input.phone,
        timezone: input.timezone,
        currency: input.currency,
        countryCode: input.countryCode,
        status: input.status,
        signupIntent: input.signupIntent,
        createdAt: input.createdAt,
        activeMode: 'client',
        platformRole: 'user',
        onboardingCompleted: true,
        acceptedUserTermsVersion: null,
      })
      .onConflictDoUpdate({
        target: users.legacyBubbleId,
        set: {
          email: excluded(users.email),
          emailVerified: excluded(users.emailVerified),
          firstName: excluded(users.firstName),
          lastName: excluded(users.lastName),
          phone: excluded(users.phone),
          timezone: excluded(users.timezone),
          currency: excluded(users.currency),
          countryCode: excluded(users.countryCode),
          status: excluded(users.status),
          signupIntent: excluded(users.signupIntent),
          createdAt: excluded(users.createdAt),
          updatedAt: new Date(),
        },
        setWhere: and(isNull(users.deletedAt), differsFromProposed(USER_UPDATED_COLUMNS)),
      })
      .returning({ inserted: insertedFlag });
    return outcomeOf(rows);
  },

  /**
   * Writes one company with its members and optional domain claim, in one transaction:
   *
   *  1. Resolve the company id from `bubble_migration.id_map`, minting one on first sight.
   *  2. Upsert the `companies` row (name and `is_personal`). `domain`, `domain_join_mode` and
   *     `membership_authority` keep their column defaults.
   *  3. When the input names a different owner, demote the live owner to `admin` first, in its
   *     own statement, so the single-owner index never sees two owners. An old owner who is
   *     still in the input then takes the role the input gives them; one who left it stays
   *     `admin`.
   *  4. Upsert each member's live membership (role and join method; `joined_at` on insert only),
   *     except a member whose membership was soft-removed.
   *  5. Point `active_company_id` at this company for each written member with
   *     `setActiveWhenUnset`, only where it is NULL and the user is live.
   *  6. Claim the domain through `partyDomainsRepository.capture`, which skips a blocked domain and one
   *     another party already holds, unless this company claimed and released it before.
   *
   * Apart from that demotion, a membership that is no longer in the input is left in place.
   */
  upsertCompanyWithMembers: async (input: MigratedCompanyInput): Promise<MigratedCompanyResult> => {
    return db.transaction(async (tx) => {
      const companyId = await resolveMappedId(tx, input.entity, input.bubbleId);
      const company = await upsertCompanyRow(tx, companyId, input);
      const removed = await removedMemberIds(
        tx,
        companyId,
        input.members.map((member) => member.userId)
      );
      const members = input.members.filter((member) => !removed.has(member.userId));
      const demotedOwner = await demoteReplacedOwner(tx, companyId, members);
      const memberships = countOwnerDemotion(
        await upsertMembers(tx, companyId, members),
        demotedOwner,
        members
      );
      await setActiveCompanyWhereUnset(tx, companyId, members);
      const releasedDomain =
        input.claimDomain !== null &&
        (await domainWasReleased(tx, companyId, input.claimDomain.domain));
      const domain =
        input.claimDomain === null || releasedDomain
          ? null
          : await partyDomainsRepository.capture(
              {
                partyType: 'company',
                partyId: companyId,
                domain: input.claimDomain.domain,
                actorUserId: input.claimDomain.actorUserId,
              },
              tx
            );
      return {
        companyId,
        company,
        memberships,
        domain,
        skippedDeleted: { memberships: removed.size, domain: releasedDomain },
      };
    });
  },
};
