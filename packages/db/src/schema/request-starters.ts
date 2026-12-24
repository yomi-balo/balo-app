import {
  pgTable,
  uuid,
  text,
  integer,
  date,
  index,
  uniqueIndex,
  check,
  foreignKey,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { requestStarterOriginEnum, requestStarterStatusEnum } from './enums';
import { verticals } from './verticals';
import { projectRequests } from './project-requests';
import { timestamps, softDelete } from './helpers';

/*
 * Starter suggestions (BAL-726) — the options a client can start a project request from, and the
 * one-row-per-request record of which option each submitted request matched.
 *
 * Staff curate `request_starters` on `/admin/config/starters`; the matching job proposes new
 * `suggested` rows and writes `request_starter_matches`. Every write goes through
 * `requestStartersRepository`, which serialises one vertical's writers on that vertical's row.
 * Counts are always derived from `request_starter_matches`, never stored, so a merge or an undo
 * moves them without rewriting a single match.
 *
 * ── NO RLS — A KNOWING DEVIATION, RECORDED ────────────────────────────────────────────
 * The `billing-config.ts` deviation: Balo authenticates with WorkOS + iron-session, so
 * `auth.uid()` is always null and every reader is the admin `db` client, which bypasses RLS.
 * Nothing here is per-user or secret; a client only ever sees live labels and texts.
 *
 * ── FOREIGN KEY NAMES ─────────────────────────────────────────────────────────────────
 * `request_starter_matches.project_request_id`'s generated name runs past Postgres's 63-character
 * identifier limit, so it is declared with `foreignKey({ name })` and stored as declared (the
 * `inbound-email.ts` precedent).
 */

/**
 * request_starters — one row per starter option of a vertical.
 *
 * `status`: `suggested` awaits staff, `live` is shown to clients, `hidden` and `merged` are
 * retired. A retired row keeps its label reserved (the unique index ignores status), so the
 * matching job keeps seeing it and never proposes the same wording again.
 *
 * `previous_status` is set exactly while a row is retired, and is what Restore returns it to.
 * `merged_into_id` is set exactly while `status = 'merged'`. A pin is a pair of Sydney calendar
 * days, both inclusive, and only a live row may carry one (CHECKs).
 */
export const requestStarters = pgTable(
  'request_starters',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    /** RESTRICT: a vertical with starters is never hard-deleted out from under them. */
    verticalId: uuid('vertical_id')
      .notNull()
      .references(() => verticals.id, { onDelete: 'restrict' }),

    /** The tile's title. Stored trimmed; 1–40 characters (CHECK). */
    label: text('label').notNull(),

    /** The unfinished sentence the tile fills the box with. Stored trimmed; 1–300 (CHECK). */
    starterText: text('starter_text').notNull(),

    status: requestStarterStatusEnum('status').notNull().default('suggested'),

    origin: requestStarterOriginEnum('origin').notNull(),

    /** The live starter this one was merged into. RESTRICT keeps the count roll-up intact. */
    mergedIntoId: uuid('merged_into_id').references((): AnyPgColumn => requestStarters.id, {
      onDelete: 'restrict',
    }),

    /** The model's nearest existing starter for a suggestion. Advisory; SET NULL on delete. */
    closestStarterId: uuid('closest_starter_id').references((): AnyPgColumn => requestStarters.id, {
      onDelete: 'set null',
    }),

    /** What Restore returns a retired row to: `suggested` or `live` (CHECK). */
    previousStatus: requestStarterStatusEnum('previous_status'),

    /** Staff order among live starters, ascending. Kept through hide/merge and restore. */
    sortOrder: integer('sort_order').notNull().default(0),

    /** First pinned Sydney day (`YYYY-MM-DD`), inclusive. */
    pinStartDate: date('pin_start_date', { mode: 'string' }),

    /** Last pinned Sydney day (`YYYY-MM-DD`), inclusive. */
    pinEndDate: date('pin_end_date', { mode: 'string' }),

    ...timestamps,
    ...softDelete,
  },
  (t) => [
    index('request_starters_vertical_status_idx').on(t.verticalId, t.status),
    index('request_starters_merged_into_id_idx').on(t.mergedIntoId),
    index('request_starters_closest_starter_id_idx').on(t.closestStarterId),
    /** One live spelling per vertical, whatever the status; soft-deleting frees it. */
    uniqueIndex('request_starters_vertical_label_live_uidx')
      .on(t.verticalId, sql`lower(btrim(${t.label}))`)
      .where(sql`${t.deletedAt} IS NULL`),
    check('request_starters_label_length', sql`char_length(btrim(${t.label})) BETWEEN 1 AND 40`),
    check(
      'request_starters_text_length',
      sql`char_length(btrim(${t.starterText})) BETWEEN 1 AND 300`
    ),
    check(
      'request_starters_merged_has_target',
      sql`(${t.status} = 'merged') = (${t.mergedIntoId} IS NOT NULL)`
    ),
    check(
      'request_starters_not_merged_into_self',
      sql`${t.mergedIntoId} IS NULL OR ${t.mergedIntoId} <> ${t.id}`
    ),
    check(
      'request_starters_retired_has_previous_status',
      sql`(${t.status} IN ('hidden', 'merged')) = (${t.previousStatus} IS NOT NULL)`
    ),
    check(
      'request_starters_previous_status_restorable',
      sql`${t.previousStatus} IS NULL OR ${t.previousStatus} IN ('suggested', 'live')`
    ),
    check(
      'request_starters_pin_paired',
      sql`(${t.pinStartDate} IS NULL) = (${t.pinEndDate} IS NULL)`
    ),
    check(
      'request_starters_pin_ordered',
      sql`${t.pinStartDate} IS NULL OR ${t.pinStartDate} <= ${t.pinEndDate}`
    ),
    check(
      'request_starters_pin_only_when_live',
      sql`${t.pinStartDate} IS NULL OR ${t.status} = 'live'`
    ),
  ]
);

/**
 * request_starter_matches — which starter one submitted request matched. At most one row per
 * request, EVER: the full (not partial) unique index on `project_request_id` is the matching
 * job's idempotency key, so a retry can never count a request twice.
 *
 * `starter_id` is the starter the request ORIGINALLY matched and is never rewritten. A merge
 * re-points the starter (`merged_into_id`), not its matches, which is what makes undo exact.
 */
export const requestStarterMatches = pgTable(
  'request_starter_matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    /** CASCADE (`request_starter_matches_project_request_fk`): the match is a fact about the request. */
    projectRequestId: uuid('project_request_id').notNull(),

    /** RESTRICT: a starter with matches is retired (hidden or merged), never hard-deleted. */
    starterId: uuid('starter_id')
      .notNull()
      .references(() => requestStarters.id, { onDelete: 'restrict' }),

    /** The model that made the decision (`claude-…`). */
    modelId: text('model_id').notNull(),

    /** The prompt version that made the decision (`v1`, …). */
    promptVersion: text('prompt_version').notNull(),

    ...timestamps,
    ...softDelete,
  },
  (t) => [
    foreignKey({
      columns: [t.projectRequestId],
      foreignColumns: [projectRequests.id],
      name: 'request_starter_matches_project_request_fk',
    }).onDelete('cascade'),
    uniqueIndex('request_starter_matches_project_request_id_uidx').on(t.projectRequestId),
    index('request_starter_matches_starter_id_created_at_idx').on(t.starterId, t.createdAt),
  ]
);

// ── Relations ──────────────────────────────────────────────────────────

export const requestStartersRelations = relations(requestStarters, ({ one, many }) => ({
  vertical: one(verticals, {
    fields: [requestStarters.verticalId],
    references: [verticals.id],
  }),
  mergedInto: one(requestStarters, {
    fields: [requestStarters.mergedIntoId],
    references: [requestStarters.id],
    relationName: 'request_starter_merges',
  }),
  mergedFrom: many(requestStarters, { relationName: 'request_starter_merges' }),
  closestStarter: one(requestStarters, {
    fields: [requestStarters.closestStarterId],
    references: [requestStarters.id],
    relationName: 'request_starter_closest',
  }),
  matches: many(requestStarterMatches),
}));

export const requestStarterMatchesRelations = relations(requestStarterMatches, ({ one }) => ({
  projectRequest: one(projectRequests, {
    fields: [requestStarterMatches.projectRequestId],
    references: [projectRequests.id],
  }),
  starter: one(requestStarters, {
    fields: [requestStarterMatches.starterId],
    references: [requestStarters.id],
  }),
}));

export type RequestStarter = typeof requestStarters.$inferSelect;
export type NewRequestStarter = typeof requestStarters.$inferInsert;
export type RequestStarterMatch = typeof requestStarterMatches.$inferSelect;
export type NewRequestStarterMatch = typeof requestStarterMatches.$inferInsert;
