import { mapWithConcurrency } from '@balo/shared/async';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import {
  REQUEST_STARTER_AUDIT_ACTIONS,
  REQUEST_STARTER_AUDIT_ENTITY_TYPE,
  REQUEST_STARTER_SLOTS,
  type RequestStarterAuditAction,
  type RequestStarterOrigin,
  type RequestStarterPin,
  type RequestStarterStatus,
} from '@balo/shared/project-requests';
import { db } from '../client';
import {
  companies,
  projectRequests,
  requestStarterMatches,
  requestStarters,
  verticals,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { auditEventsRepository } from './audit-events';

// ── Row shapes ─────────────────────────────────────────────────────────

/** One live (not soft-deleted) starter. `text` is the `starter_text` column. */
export interface RequestStarterRow {
  id: string;
  verticalId: string;
  label: string;
  text: string;
  status: RequestStarterStatus;
  origin: RequestStarterOrigin;
  mergedIntoId: string | null;
  closestStarterId: string | null;
  previousStatus: RequestStarterStatus | null;
  sortOrder: number;
  pin: RequestStarterPin | null;
  createdAt: Date;
}

/**
 * One starter's OWN match counts (not rolled up through merges; `rollUpStarterCounts` in
 * `@balo/shared/project-requests` does that). `companyCount` is all-time distinct companies.
 */
export interface RequestStarterMatchCounts {
  starterId: string;
  allTime: number;
  last90Days: number;
  companyCount: number;
}

/** One request a starter matched, for the admin page's "See the requests" list. */
export interface RequestStarterMatchedRequest {
  starterId: string;
  projectRequestId: string;
  title: string;
  companyName: string;
  /** `project_requests.created_at`: a request row is written when it is submitted. */
  submittedAt: Date;
}

/** What the matching job decided, already narrowed to ids by its interpreter. */
export type RequestStarterMatchDecision =
  | { kind: 'existing'; starterId: string }
  | { kind: 'new'; label: string; text: string; closestStarterId: string | null };

export interface RecordRequestStarterMatchInput {
  projectRequestId: string;
  verticalId: string;
  /** Every starter id the model was shown. */
  candidateIds: readonly string[];
  decision: RequestStarterMatchDecision;
  modelId: string;
  promptVersion: string;
}

export type RecordRequestStarterMatchResult =
  | { outcome: 'already_matched' }
  | { outcome: 'stale' }
  | { outcome: 'invalid_starter' }
  | { outcome: 'matched'; starterId: string }
  | { outcome: 'suggested'; starterId: string };

export interface CreateRequestStarterInput {
  verticalId: string;
  label: string;
  text: string;
  pin: RequestStarterPin | null;
  actorUserId: string;
}

export type CreateRequestStarterResult =
  | { outcome: 'label_taken' }
  | { outcome: 'created'; row: RequestStarterRow };

export interface UpdateRequestStarterInput {
  starterId: string;
  label: string;
  text: string;
  pin: RequestStarterPin | null;
  /** Also approve a suggested starter ("Save and approve"). */
  approve: boolean;
  actorUserId: string;
}

export type UpdateRequestStarterResult =
  | { outcome: 'not_found' }
  | { outcome: 'invalid_status' }
  | { outcome: 'label_taken' }
  | { outcome: 'unchanged'; row: RequestStarterRow }
  | { outcome: 'changed'; row: RequestStarterRow };

export type RequestStarterStatusAction = 'approve' | 'hide' | 'restore';

export interface SetRequestStarterStatusInput {
  starterId: string;
  action: RequestStarterStatusAction;
  actorUserId: string;
}

export type SetRequestStarterStatusResult =
  | { outcome: 'not_found' }
  | { outcome: 'invalid_transition' }
  | { outcome: 'below_minimum' }
  | { outcome: 'changed'; row: RequestStarterRow };

export interface MergeRequestStarterInput {
  starterId: string;
  targetId: string;
  actorUserId: string;
}

export type MergeRequestStarterResult =
  | { outcome: 'not_found' }
  | { outcome: 'invalid_target' }
  | { outcome: 'invalid_transition' }
  | { outcome: 'below_minimum' }
  | { outcome: 'changed'; row: RequestStarterRow; target: RequestStarterRow };

export interface MoveRequestStarterInput {
  starterId: string;
  direction: 'up' | 'down';
  actorUserId: string;
}

export type MoveRequestStarterResult =
  | { outcome: 'not_found' }
  | { outcome: 'at_edge' }
  | { outcome: 'changed' };

// ── Internals ──────────────────────────────────────────────────────────

/** The default length of each starter's "See the requests" list. */
const RECENT_REQUESTS_PER_STARTER = 10;

/**
 * The transaction handle, not `DbExecutor`: the base `db` handle is not assignable to it, so a
 * lock taken outside a transaction (where it would release at once) is a compile error. The
 * `_shared/request-lock.ts` narrowing.
 */
type StartersTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const STARTER_COLUMNS = {
  id: requestStarters.id,
  verticalId: requestStarters.verticalId,
  label: requestStarters.label,
  text: requestStarters.starterText,
  status: requestStarters.status,
  origin: requestStarters.origin,
  mergedIntoId: requestStarters.mergedIntoId,
  closestStarterId: requestStarters.closestStarterId,
  previousStatus: requestStarters.previousStatus,
  sortOrder: requestStarters.sortOrder,
  pinStartDate: requestStarters.pinStartDate,
  pinEndDate: requestStarters.pinEndDate,
  createdAt: requestStarters.createdAt,
};

type StarterSelect = Omit<RequestStarterRow, 'pin'> & {
  pinStartDate: string | null;
  pinEndDate: string | null;
};

function toRow({ pinStartDate, pinEndDate, ...rest }: StarterSelect): RequestStarterRow {
  return {
    ...rest,
    pin:
      pinStartDate === null || pinEndDate === null
        ? null
        : { startDate: pinStartDate, endDate: pinEndDate },
  };
}

/** `{ startDate, endDate }` in that key order, so audit metadata always reads the same way. */
function normalizePin(pin: RequestStarterPin | null): RequestStarterPin | null {
  return pin === null ? null : { startDate: pin.startDate, endDate: pin.endDate };
}

function samePin(a: RequestStarterPin | null, b: RequestStarterPin | null): boolean {
  if (a === null || b === null) return a === b;
  return a.startDate === b.startDate && a.endDate === b.endDate;
}

function isRestorable(status: RequestStarterStatus): boolean {
  return status === 'suggested' || status === 'live';
}

/**
 * Serialise every starter writer of one vertical: a row lock on the vertical, held to COMMIT.
 * It is what makes the minimum-of-four check, the next `sort_order` and the matching job's
 * stale-candidates check race-free.
 *
 * WHY A ROW LOCK AND NOT AN ADVISORY ONE. The data layer has exactly two advisory-lock classes,
 * pinned by `invariants/an-account-hold-outlives-only-an-unpaid-balance.test.ts`. `FOR NO KEY
 * UPDATE` gives the same per-vertical mutex without a third: it conflicts with itself, but not
 * with the `FOR KEY SHARE` an insert's foreign-key check takes on the vertical, so writers of
 * other vertical-scoped tables never wait on it.
 *
 * A missing vertical throws: every caller got the id from the vertical itself or from a starter
 * whose `vertical_id` is RESTRICT.
 */
async function acquireStartersLock(tx: StartersTx, verticalId: string): Promise<void> {
  const [vertical] = await tx
    .select({ id: verticals.id })
    .from(verticals)
    .where(eq(verticals.id, verticalId))
    .for('no key update');
  if (vertical === undefined) {
    throw new Error(`request starters: vertical ${verticalId} not found`);
  }
}

async function loadStarter(
  exec: DbExecutor,
  starterId: string
): Promise<RequestStarterRow | undefined> {
  const [row] = await exec
    .select(STARTER_COLUMNS)
    .from(requestStarters)
    .where(and(eq(requestStarters.id, starterId), isNull(requestStarters.deletedAt)));
  return row === undefined ? undefined : toRow(row);
}

/**
 * Take the starter's vertical lock, then read the starter fresh under it. The first read only
 * resolves `vertical_id`, which never changes, so reading it unlocked is safe.
 */
async function lockStarter(
  tx: StartersTx,
  starterId: string
): Promise<RequestStarterRow | undefined> {
  const unlocked = await loadStarter(tx, starterId);
  if (unlocked === undefined) return undefined;
  await acquireStartersLock(tx, unlocked.verticalId);
  return loadStarter(tx, starterId);
}

/** The vertical's live starters in staff order: `sort_order`, then id (`resolveShownStarters`). */
async function liveRows(exec: DbExecutor, verticalId: string): Promise<RequestStarterRow[]> {
  const rows = await exec
    .select(STARTER_COLUMNS)
    .from(requestStarters)
    .where(
      and(
        eq(requestStarters.verticalId, verticalId),
        eq(requestStarters.status, 'live'),
        isNull(requestStarters.deletedAt)
      )
    )
    .orderBy(asc(requestStarters.sortOrder), asc(requestStarters.id));
  return rows.map(toRow);
}

async function countLive(tx: StartersTx, verticalId: string): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`cast(count(*) as int)` })
    .from(requestStarters)
    .where(
      and(
        eq(requestStarters.verticalId, verticalId),
        eq(requestStarters.status, 'live'),
        isNull(requestStarters.deletedAt)
      )
    );
  return row?.count ?? 0;
}

/** One past the highest live `sort_order`, so an approved or added starter goes last. */
async function nextLiveSortOrder(tx: StartersTx, verticalId: string): Promise<number> {
  const [row] = await tx
    .select({ next: sql<number>`cast(coalesce(max(${requestStarters.sortOrder}), -1) + 1 as int)` })
    .from(requestStarters)
    .where(
      and(
        eq(requestStarters.verticalId, verticalId),
        eq(requestStarters.status, 'live'),
        isNull(requestStarters.deletedAt)
      )
    );
  return row?.next ?? 0;
}

/**
 * The vertical's starter with this label, compared exactly as the unique index does
 * (`lower(btrim(label))`), in any status.
 */
async function findByLabel(
  tx: StartersTx,
  verticalId: string,
  label: string
): Promise<{ id: string } | undefined> {
  const [row] = await tx
    .select({ id: requestStarters.id })
    .from(requestStarters)
    .where(
      and(
        eq(requestStarters.verticalId, verticalId),
        isNull(requestStarters.deletedAt),
        sql`lower(btrim(${requestStarters.label})) = lower(btrim(${label}))`
      )
    );
  return row;
}

const AUDITED_FIELDS = [
  'label',
  'text',
  'status',
  'previousStatus',
  'mergedIntoId',
  'sortOrder',
] as const;

/** The before/after values of only the fields a change touched. */
function diffStarter(
  before: RequestStarterRow,
  after: RequestStarterRow
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const changedBefore: Record<string, unknown> = {};
  const changedAfter: Record<string, unknown> = {};
  for (const field of AUDITED_FIELDS) {
    if (before[field] !== after[field]) {
      changedBefore[field] = before[field];
      changedAfter[field] = after[field];
    }
  }
  if (!samePin(before.pin, after.pin)) {
    changedBefore.pin = normalizePin(before.pin);
    changedAfter.pin = normalizePin(after.pin);
  }
  return { before: changedBefore, after: changedAfter };
}

async function recordStarterAudit(
  tx: StartersTx,
  input: {
    actorUserId: string;
    action: RequestStarterAuditAction;
    starterId: string;
    metadata: Record<string, unknown>;
  }
): Promise<void> {
  await auditEventsRepository.record(
    {
      actorUserId: input.actorUserId,
      action: input.action,
      entityType: REQUEST_STARTER_AUDIT_ENTITY_TYPE,
      entityId: input.starterId,
      metadata: input.metadata,
    },
    tx
  );
}

/** Write `after` over the row and record the audit row for the fields that changed. */
async function writeStarterChange(
  tx: StartersTx,
  before: RequestStarterRow,
  after: RequestStarterRow,
  action: RequestStarterAuditAction,
  actorUserId: string
): Promise<RequestStarterRow> {
  await tx
    .update(requestStarters)
    .set({
      label: after.label,
      starterText: after.text,
      status: after.status,
      previousStatus: after.previousStatus,
      mergedIntoId: after.mergedIntoId,
      sortOrder: after.sortOrder,
      pinStartDate: after.pin?.startDate ?? null,
      pinEndDate: after.pin?.endDate ?? null,
      updatedAt: new Date(),
    })
    .where(eq(requestStarters.id, before.id));

  await recordStarterAudit(tx, {
    actorUserId,
    action,
    starterId: before.id,
    metadata: { verticalId: before.verticalId, ...diffStarter(before, after) },
  });
  return after;
}

/**
 * The starter a decision resolves to, or `invalid_starter`. A `new` label equal to an existing
 * starter's (in any status) resolves to that starter, so the same wording is never suggested
 * twice and a hidden or merged starter keeps its matches. Otherwise inserts one `suggested` row.
 */
async function resolveDecision(
  tx: StartersTx,
  input: RecordRequestStarterMatchInput,
  currentIds: ReadonlySet<string>
): Promise<RecordRequestStarterMatchResult> {
  const { decision } = input;
  if (decision.kind === 'existing') {
    return currentIds.has(decision.starterId)
      ? { outcome: 'matched', starterId: decision.starterId }
      : { outcome: 'invalid_starter' };
  }

  const label = decision.label.trim();
  const sameLabel = await findByLabel(tx, input.verticalId, label);
  if (sameLabel !== undefined) {
    return { outcome: 'matched', starterId: sameLabel.id };
  }

  const closestStarterId =
    decision.closestStarterId !== null && currentIds.has(decision.closestStarterId)
      ? decision.closestStarterId
      : null;
  const [inserted] = await tx
    .insert(requestStarters)
    .values({
      verticalId: input.verticalId,
      label,
      starterText: decision.text.trim(),
      status: 'suggested',
      origin: 'ai',
      closestStarterId,
    })
    .returning({ id: requestStarters.id });
  if (inserted === undefined) {
    throw new Error('request_starters insert returned no row');
  }
  return { outcome: 'suggested', starterId: inserted.id };
}

async function approve(
  tx: StartersTx,
  before: RequestStarterRow,
  actorUserId: string
): Promise<SetRequestStarterStatusResult> {
  if (before.status !== 'suggested') return { outcome: 'invalid_transition' };
  const sortOrder = await nextLiveSortOrder(tx, before.verticalId);
  const row = await writeStarterChange(
    tx,
    before,
    { ...before, status: 'live', sortOrder },
    REQUEST_STARTER_AUDIT_ACTIONS.APPROVED,
    actorUserId
  );
  return { outcome: 'changed', row };
}

async function hide(
  tx: StartersTx,
  before: RequestStarterRow,
  actorUserId: string
): Promise<SetRequestStarterStatusResult> {
  if (!isRestorable(before.status)) return { outcome: 'invalid_transition' };
  if (
    before.status === 'live' &&
    (await countLive(tx, before.verticalId)) <= REQUEST_STARTER_SLOTS
  ) {
    return { outcome: 'below_minimum' };
  }
  const row = await writeStarterChange(
    tx,
    before,
    { ...before, status: 'hidden', previousStatus: before.status, pin: null },
    REQUEST_STARTER_AUDIT_ACTIONS.HIDDEN,
    actorUserId
  );
  return { outcome: 'changed', row };
}

async function restore(
  tx: StartersTx,
  before: RequestStarterRow,
  actorUserId: string
): Promise<SetRequestStarterStatusResult> {
  if (
    (before.status !== 'hidden' && before.status !== 'merged') ||
    before.previousStatus === null
  ) {
    return { outcome: 'invalid_transition' };
  }
  const row = await writeStarterChange(
    tx,
    before,
    { ...before, status: before.previousStatus, previousStatus: null, mergedIntoId: null },
    REQUEST_STARTER_AUDIT_ACTIONS.RESTORED,
    actorUserId
  );
  return { outcome: 'changed', row };
}

// ── Repository ─────────────────────────────────────────────────────────

/**
 * requestStartersRepository (BAL-726) — the only access path to `request_starters` and
 * `request_starter_matches`.
 *
 * Every write is ONE transaction that first takes the vertical's starter lock
 * (`acquireStartersLock`), so writers of one vertical never interleave. Staff writes record a
 * `request_starter.*` audit row in the same transaction (ADR-1030) with the changed fields'
 * before/after values. A business outcome is returned, never thrown; a DB fault (including a
 * CHECK the caller failed to pre-validate, such as an over-long label) throws and rolls back.
 *
 * Every read filters `deleted_at IS NULL`, except `recordMatch`'s idempotency check (see there).
 */
export const requestStartersRepository = {
  /**
   * Every starter of the vertical, in every status: the admin page and the matching job's
   * candidates. Ordered `sort_order`, then oldest first.
   */
  listForVertical: async (
    verticalId: string,
    exec: DbExecutor = db
  ): Promise<RequestStarterRow[]> => {
    const rows = await exec
      .select(STARTER_COLUMNS)
      .from(requestStarters)
      .where(and(eq(requestStarters.verticalId, verticalId), isNull(requestStarters.deletedAt)))
      .orderBy(
        asc(requestStarters.sortOrder),
        asc(requestStarters.createdAt),
        asc(requestStarters.id)
      );
    return rows.map(toRow);
  },

  /** The vertical's live starters in staff order. Pass them to `resolveShownStarters`. */
  listLiveForVertical: async (verticalId: string): Promise<RequestStarterRow[]> =>
    liveRows(db, verticalId),

  /**
   * Each starter's own match counts: all time, and on requests submitted at or after `since`.
   * Soft-deleted requests and matches are not counted. Starters with no match are absent.
   */
  countOwnMatches: async (
    verticalId: string,
    since: Date
  ): Promise<RequestStarterMatchCounts[]> => {
    return db
      .select({
        starterId: requestStarterMatches.starterId,
        allTime: sql<number>`cast(count(*) as int)`,
        last90Days: sql<number>`cast(count(*) filter (where ${gte(projectRequests.createdAt, since)}) as int)`,
        companyCount: sql<number>`cast(count(distinct ${projectRequests.companyId}) as int)`,
      })
      .from(requestStarterMatches)
      .innerJoin(requestStarters, eq(requestStarters.id, requestStarterMatches.starterId))
      .innerJoin(projectRequests, eq(projectRequests.id, requestStarterMatches.projectRequestId))
      .where(
        and(
          eq(requestStarters.verticalId, verticalId),
          isNull(requestStarters.deletedAt),
          isNull(requestStarterMatches.deletedAt),
          isNull(projectRequests.deletedAt)
        )
      )
      .groupBy(requestStarterMatches.starterId);
  },

  /**
   * Up to `perStarter` of each starter's most recently submitted matched requests, newest first,
   * with the requesting company's name. Soft-deleted requests are left out.
   */
  listRecentMatchedRequests: async (
    starterIds: readonly string[],
    perStarter: number = RECENT_REQUESTS_PER_STARTER
  ): Promise<RequestStarterMatchedRequest[]> => {
    if (starterIds.length === 0 || perStarter <= 0) return [];

    const ranked = db
      .select({
        starterId: requestStarterMatches.starterId,
        projectRequestId: projectRequests.id,
        title: projectRequests.title,
        companyName: companies.name,
        submittedAt: projectRequests.createdAt,
        rn: sql<number>`row_number() over (partition by ${requestStarterMatches.starterId} order by ${projectRequests.createdAt} desc, ${projectRequests.id} desc)`.as(
          'rn'
        ),
      })
      .from(requestStarterMatches)
      .innerJoin(projectRequests, eq(projectRequests.id, requestStarterMatches.projectRequestId))
      .innerJoin(companies, eq(companies.id, projectRequests.companyId))
      .where(
        and(
          inArray(requestStarterMatches.starterId, [...starterIds]),
          isNull(requestStarterMatches.deletedAt),
          isNull(projectRequests.deletedAt)
        )
      )
      .as('ranked');

    return db
      .select({
        starterId: ranked.starterId,
        projectRequestId: ranked.projectRequestId,
        title: ranked.title,
        companyName: ranked.companyName,
        submittedAt: ranked.submittedAt,
      })
      .from(ranked)
      .where(lte(ranked.rn, perStarter))
      .orderBy(asc(ranked.starterId), desc(ranked.submittedAt), desc(ranked.projectRequestId));
  },

  /** The starter a request matched, if it has been matched. */
  findMatchForRequest: async (
    projectRequestId: string
  ): Promise<{ starterId: string } | undefined> => {
    const [row] = await db
      .select({ starterId: requestStarterMatches.starterId })
      .from(requestStarterMatches)
      .where(
        and(
          eq(requestStarterMatches.projectRequestId, projectRequestId),
          isNull(requestStarterMatches.deletedAt)
        )
      );
    return row;
  },

  /**
   * Record the matching job's decision for one request. Under the vertical lock:
   *
   *   1. The request already has a match → `already_matched`. This check deliberately does NOT
   *      filter `deleted_at`: the unique index it guards is full, so a soft-deleted match still
   *      holds the request's one slot, and an insert would only fail on it.
   *   2. The vertical has a starter (any status) the model was not shown → `stale`. A
   *      suggestion was written after the job read its candidates; the job retries with them.
   *   3. `existing` naming a starter that is not the vertical's → `invalid_starter`.
   *   4. `new` with a label equal to a starter's (trimmed, case-insensitive) → `matched` to it.
   *   5. Otherwise insert a `suggested` starter (`origin = 'ai'`); a `closestStarterId` that is
   *      not a current starter is dropped → `suggested`.
   *
   * Then insert the match. It never updates an existing starter row.
   */
  recordMatch: async (
    input: RecordRequestStarterMatchInput
  ): Promise<RecordRequestStarterMatchResult> => {
    return db.transaction(async (tx) => {
      await acquireStartersLock(tx, input.verticalId);

      const [prior] = await tx
        .select({ id: requestStarterMatches.id })
        .from(requestStarterMatches)
        .where(eq(requestStarterMatches.projectRequestId, input.projectRequestId));
      if (prior !== undefined) return { outcome: 'already_matched' };

      const current = await tx
        .select({ id: requestStarters.id })
        .from(requestStarters)
        .where(
          and(eq(requestStarters.verticalId, input.verticalId), isNull(requestStarters.deletedAt))
        );
      const candidates = new Set(input.candidateIds);
      if (current.some((starter) => !candidates.has(starter.id))) return { outcome: 'stale' };

      const resolved = await resolveDecision(
        tx,
        input,
        new Set(current.map((starter) => starter.id))
      );
      if (resolved.outcome !== 'matched' && resolved.outcome !== 'suggested') return resolved;

      await tx.insert(requestStarterMatches).values({
        projectRequestId: input.projectRequestId,
        starterId: resolved.starterId,
        modelId: input.modelId,
        promptVersion: input.promptVersion,
      });
      return resolved;
    });
  },

  /** Add a live starter at the end of the staff order. → `request_starter.created`. */
  create: async (input: CreateRequestStarterInput): Promise<CreateRequestStarterResult> => {
    return db.transaction(async (tx) => {
      await acquireStartersLock(tx, input.verticalId);

      const label = input.label.trim();
      if ((await findByLabel(tx, input.verticalId, label)) !== undefined) {
        return { outcome: 'label_taken' };
      }

      const sortOrder = await nextLiveSortOrder(tx, input.verticalId);
      const pin = normalizePin(input.pin);
      const [inserted] = await tx
        .insert(requestStarters)
        .values({
          verticalId: input.verticalId,
          label,
          starterText: input.text.trim(),
          status: 'live',
          origin: 'admin',
          sortOrder,
          pinStartDate: pin?.startDate ?? null,
          pinEndDate: pin?.endDate ?? null,
        })
        .returning(STARTER_COLUMNS);
      if (inserted === undefined) {
        throw new Error('request_starters insert returned no row');
      }
      const row = toRow(inserted);

      await recordStarterAudit(tx, {
        actorUserId: input.actorUserId,
        action: REQUEST_STARTER_AUDIT_ACTIONS.CREATED,
        starterId: row.id,
        metadata: {
          verticalId: row.verticalId,
          after: {
            label: row.label,
            text: row.text,
            status: row.status,
            sortOrder: row.sortOrder,
            pin: row.pin,
          },
        },
      });
      return { outcome: 'created', row };
    });
  },

  /**
   * Edit a suggested or live starter's label, text and pin; with `approve`, also make a
   * suggested one live at the end of the staff order. A pin on a suggested starter needs
   * `approve` (only a live row may carry one). → `request_starter.updated`, or
   * `request_starter.approved` when approving.
   */
  update: async (input: UpdateRequestStarterInput): Promise<UpdateRequestStarterResult> => {
    return db.transaction(async (tx) => {
      const before = await lockStarter(tx, input.starterId);
      if (before === undefined) return { outcome: 'not_found' };
      const allowed = input.approve ? before.status === 'suggested' : isRestorable(before.status);
      if (!allowed || (before.status === 'suggested' && input.pin !== null && !input.approve)) {
        return { outcome: 'invalid_status' };
      }

      const label = input.label.trim();
      const text = input.text.trim();
      const pin = normalizePin(input.pin);
      if (
        !input.approve &&
        label === before.label &&
        text === before.text &&
        samePin(before.pin, pin)
      ) {
        return { outcome: 'unchanged', row: before };
      }

      const sameLabel = await findByLabel(tx, before.verticalId, label);
      if (sameLabel !== undefined && sameLabel.id !== before.id) {
        return { outcome: 'label_taken' };
      }

      const after: RequestStarterRow = input.approve
        ? {
            ...before,
            label,
            text,
            pin,
            status: 'live',
            sortOrder: await nextLiveSortOrder(tx, before.verticalId),
          }
        : { ...before, label, text, pin };
      const row = await writeStarterChange(
        tx,
        before,
        after,
        input.approve
          ? REQUEST_STARTER_AUDIT_ACTIONS.APPROVED
          : REQUEST_STARTER_AUDIT_ACTIONS.UPDATED,
        input.actorUserId
      );
      return { outcome: 'changed', row };
    });
  },

  /**
   * Approve (suggested → live, last in order), hide (suggested or live → hidden) or restore
   * (hidden or merged → its previous status, keeping its old `sort_order`). Hiding clears the
   * pin. Hiding a live starter when only `REQUEST_STARTER_SLOTS` are live → `below_minimum`.
   * → `request_starter.approved` / `.hidden` / `.restored`.
   */
  setStatus: async (
    input: SetRequestStarterStatusInput
  ): Promise<SetRequestStarterStatusResult> => {
    return db.transaction(async (tx) => {
      const before = await lockStarter(tx, input.starterId);
      if (before === undefined) return { outcome: 'not_found' };
      switch (input.action) {
        case 'approve':
          return approve(tx, before, input.actorUserId);
        case 'hide':
          return hide(tx, before, input.actorUserId);
        case 'restore':
          return restore(tx, before, input.actorUserId);
      }
    });
  },

  /**
   * Merge a suggested or live starter into a live starter of the same vertical. Its matches stay
   * pointed at it and count toward the target through `merged_into_id`, so Restore undoes the
   * merge exactly. Clears the pin. Merging a live starter when only `REQUEST_STARTER_SLOTS` are
   * live → `below_minimum`. → `request_starter.merged`.
   */
  merge: async (input: MergeRequestStarterInput): Promise<MergeRequestStarterResult> => {
    return db.transaction(async (tx) => {
      const before = await lockStarter(tx, input.starterId);
      if (before === undefined) return { outcome: 'not_found' };

      const target =
        input.targetId === before.id ? undefined : await loadStarter(tx, input.targetId);
      if (
        target === undefined ||
        target.verticalId !== before.verticalId ||
        target.status !== 'live'
      ) {
        return { outcome: 'invalid_target' };
      }
      if (!isRestorable(before.status)) return { outcome: 'invalid_transition' };
      if (
        before.status === 'live' &&
        (await countLive(tx, before.verticalId)) <= REQUEST_STARTER_SLOTS
      ) {
        return { outcome: 'below_minimum' };
      }

      const row = await writeStarterChange(
        tx,
        before,
        {
          ...before,
          status: 'merged',
          previousStatus: before.status,
          mergedIntoId: target.id,
          pin: null,
        },
        REQUEST_STARTER_AUDIT_ACTIONS.MERGED,
        input.actorUserId
      );
      return { outcome: 'changed', row, target };
    });
  },

  /**
   * Swap a live starter with its live neighbour in the staff order, then renumber the live
   * starters 0…n-1 (writing only rows whose `sort_order` changes), so a tie left by a restore
   * can never make a move a no-op. A starter that is not live → `not_found`.
   * → `request_starter.moved`, on the moved starter.
   */
  move: async (input: MoveRequestStarterInput): Promise<MoveRequestStarterResult> => {
    return db.transaction(async (tx) => {
      const before = await lockStarter(tx, input.starterId);
      if (before?.status !== 'live') return { outcome: 'not_found' };

      const live = await liveRows(tx, before.verticalId);
      const from = live.findIndex((row) => row.id === before.id);
      const to = input.direction === 'up' ? from - 1 : from + 1;
      const moved = live[from];
      const neighbour = live[to];
      if (moved === undefined || neighbour === undefined) return { outcome: 'at_edge' };

      const reordered = [...live];
      reordered[from] = neighbour;
      reordered[to] = moved;
      const changed = reordered.flatMap((row, sortOrder) =>
        row.sortOrder === sortOrder ? [] : [{ id: row.id, sortOrder }]
      );
      await mapWithConcurrency(changed, 1, (row) =>
        tx
          .update(requestStarters)
          .set({ sortOrder: row.sortOrder, updatedAt: new Date() })
          .where(eq(requestStarters.id, row.id))
      );

      await recordStarterAudit(tx, {
        actorUserId: input.actorUserId,
        action: REQUEST_STARTER_AUDIT_ACTIONS.MOVED,
        starterId: before.id,
        metadata: {
          verticalId: before.verticalId,
          direction: input.direction,
          swappedWithId: neighbour.id,
          before: { sortOrder: before.sortOrder },
          after: { sortOrder: to },
        },
      });
      return { outcome: 'changed' };
    });
  },
};
