import {
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  jsonb,
  index,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
// TYPE-ONLY. `@balo/db` already depends on `@balo/shared`; the reverse is forbidden (a client
// component that value-imports `@balo/db` drags the `postgres` driver into the browser bundle),
// which is why the contract lives on the shared side — the `admin-alerts.ts` posture exactly.
import type {
  ProjectBriefFollowUp,
  ProjectBriefParseResult,
  ProjectBriefParseSourceDocument,
} from '@balo/shared/project-requests';
import { companies } from './companies';
import { users } from './users';
import { caseEngagements } from './case-engagements';
import { timestamps, softDelete } from './helpers';

/**
 * project_brief_parses (BAL-254 / ADR-1022 amendment) — ONE ROW PER "draft the brief" attempt,
 * from EXACTLY ONE source: the requester's own input — uploaded documents, typed text
 * (BAL-724 `source_text`), or both — or (BAL-589) one case's history (`source_engagement_id`).
 * It is the async handoff between the web Server Action that validates the source, the BullMQ
 * worker that reads it and calls the model, and the panel that polls for the answer.
 * `project_brief_parses_requester_or_case_source` makes the source total.
 *
 * BAL-724 — a first draft may end `needs_detail` with ONE follow-up question (`follow_up`). The
 * client's answer opens a NEW row that points back at it (`parent_parse_id`) and carries the
 * answer (`follow_up_answer`); a row with an answer can never end `needs_detail`, so a client is
 * asked at most once.
 *
 * Rows are EPHEMERAL WORKING DATA, not a record of anything. Nothing downstream reads them
 * after the draft is populated; a submitted `project_requests` row carries no reference back.
 *
 * ── (1) NO `status` COLUMN AND NO pgEnum — D3 ─────────────────────────────────────────
 * State is THREE NULL FACTS, read in this order:
 *   `completed_at IS NULL`      ⇒ pending
 *   `result IS NOT NULL`        ⇒ succeeded
 *   `failure_reason IS NOT NULL`⇒ failed
 * and the two CHECKs below make that reading total. This is the `admin_alerts` precedent —
 * "open" IS `resolved_at IS NULL`, there is no status column there either — and it buys two
 * things. First, every constraint and index predicate stays ENUM-LITERAL-FREE, so nothing here
 * can trip the hazard memory `reference_enum_default_same_tx_migration_hazard` records: a
 * pgEnum created AND referenced inside one migration transaction fails from scratch. Second,
 * a fourth state — `timed_out` — is DERIVED at read from `created_at` + `PARSE_DEADLINE_MS`
 * and never stored, so no reaper job has to exist to keep the column honest.
 * The repository still hands callers a discriminated union, so nothing above the DB notices.
 *
 * ── (2) ⚠⚠ `source_documents` IS THE SECURITY-RELEVANT COLUMN (Ruling A) ──────────────
 * It is populated by the VALIDATED WRITE PATH AND NOTHING ELSE: both start actions (requester
 * and case) write it once, through `enqueueProjectBriefParse`. The requester action writes it
 * only after every `r2Key` has been re-derived against
 * `project-documents/{session.companyId}/{session.userId}/`, and writes `[]` for a text-only
 * source; the case action writes `[]` too. THE WORKER READS THE KEYS FROM HERE, NEVER FROM A JOB
 * PAYLOAD — which is precisely why the payload is `{ parseId }` alone and why no R2 key ever
 * crosses the wire. A writer that bypasses `enqueueProjectBriefParse` would silently undo the
 * whole gate; there must not be one. `parent_parse_id` is the same kind of column: the requester
 * action writes it only after `findForOwner` proved the parent is this requester's own
 * `needs_detail` row, so the question the worker repeats is always server-written.
 *
 * ⚠ `source_text`, `follow_up_answer` AND `follow_up` ARE CLIENT- OR MODEL-WRITTEN TEXT. They
 * reach the model only inside their own untrusted delimiters with every `<` escaped, reach a
 * client only as inert React text, and are NEVER LOGGED.
 *
 * ── (3) BOTH FKs CASCADE — `requested_by_user_id` DELIBERATELY SO ─────────────────────
 * A departure from this schema's dominant `users` reference (36 restrict / 6 cascade / 3 set
 * null). `admin_alerts.resolved_by_user_id` takes `restrict` because it is ATTRIBUTION on an
 * audit-shaped row. This is not attribution: it is a transient work item that should disappear
 * with its requester, and a hard user delete (which historically really happens) must not be
 * blocked by an abandoned draft parse. `company_id` cascades for the same reason.
 *
 * ── (4) NO RLS — A KNOWING DEVIATION, RECORDED ────────────────────────────────────────
 * NOT ONE schema file in this package CALLS `.enableRLS()` or `pgPolicy()`. Balo authenticates
 * with WorkOS + iron-session, so `auth.uid()` is always null and a Supabase-shaped policy would
 * be decoration; every reader is the admin `db` client (which bypasses RLS anyway) and the
 * boundary is the APPLICATION layer — here, the four gates in the plan's §12, of which Gate 4
 * lives in this package (`findForOwner` puts `company_id` AND `requested_by_user_id` in the
 * WHERE, so a cross-tenant `parseId` is a not-found). ⚠ This is a conscious deviation from the
 * `drizzle-schema` skill, which lists "Forgetting RLS on new tables" under What NOT to Do —
 * FLAG IT IN THE PR BODY, as `admin-alerts.ts` and `internal-notes.ts` both do.
 *
 * ── (5) NO `relations()` BLOCK ────────────────────────────────────────────────────────
 * Nothing needs a relational `with:`, and hydrating `users` for `requested_by_user_id` would
 * pull `workos_id` and the full PII row (memory
 * `reference_drizzle_with_hydration_leaks_secrets`). If a surface ever needs the requester's
 * name it LEFT JOINs `users` with an explicit three-column projection — but no surface can:
 * the only reader is the requester themselves.
 */
export const projectBriefParses = pgTable(
  'project_brief_parses',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    /** The buyer org. Ephemeral working data ⇒ cascade with the org. Half of Gate 4's WHERE. */
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    /**
     * Who asked for the parse. ⚠ CASCADE, NOT RESTRICT — see (3) in the table docblock. Also
     * the other half of Gate 4's WHERE, and the whole of Gate 5's (the API route resolves a
     * `userId` from the bearer and has no `companyId` to check).
     */
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    /**
     * ⚠⚠ THE SECURITY-RELEVANT COLUMN (Ruling A) — see (2) in the table docblock. Written
     * ONCE, through `enqueueProjectBriefParse`: by the requester action only after every
     * `r2Key` has been validated against `project-documents/{session.companyId}/{session.userId}/`
     * (`[]` for a text-only source), and as `[]` by the case action. The worker reads its keys
     * from HERE, never from a job payload.
     *
     * ⚠ HOLDS NO DATES, AND MUST NOT ACQUIRE ONE (memory `reference_jsonb_date_type_lie`: a
     * `Date` written into jsonb reads back as an ISO STRING while still typed `Date`).
     */
    sourceDocuments: jsonb('source_documents').$type<ProjectBriefParseSourceDocument[]>().notNull(),

    /**
     * BAL-724 — the requester's typed description, trimmed, at most
     * `MAX_PROJECT_DESCRIPTION_TEXT_LENGTH` characters (the start action rejects longer, the
     * worker refuses longer as `too_large`). NULL ⇔ none was typed. Never set on a case source
     * (CHECK). ⚠ NEVER LOGGED — see (2).
     */
    sourceText: text('source_text'),

    /**
     * The case whose history is the source (BAL-589). NULL ⇔ a requester source. The worker's
     * case gate re-checks that the case is live, is a `case`, and belongs to `company_id`.
     * The FK lives in the table extras with an explicit name (Drizzle's default would exceed
     * Postgres' 63-char identifier limit); CASCADE, because the row is ephemeral working data.
     */
    sourceEngagementId: uuid('source_engagement_id'),

    /**
     * BAL-724 — the needs_detail row this second draft answers. Written only by the requester
     * action, after `findForOwner` proved the parent is this requester's own `needs_detail` row.
     * The worker reads the question from the parent, never from the client. The FK lives in the
     * table extras: SET NULL, because retention can hard-delete the parent before the child.
     * ⚠ NO CHECK ties it to `follow_up_answer` — SET NULL would violate one — so "second draft"
     * is read from `follow_up_answer` alone. An empty answer with no parent marks a draft that never
     * asks (staff raise), so the worker cannot return `needs_detail` for it either.
     */
    parentParseId: uuid('parent_parse_id'),

    /**
     * BAL-724 — the client's answer to the parent's question, trimmed, at most
     * `MAX_FOLLOW_UP_ANSWER_LENGTH` characters. ⚠ NON-NULL ⇔ A SECOND DRAFT, which can never end
     * `needs_detail`. It may be `''`: an answer the client skipped is still a second draft.
     * ⚠ NEVER LOGGED — see (2).
     */
    followUpAnswer: text('follow_up_answer'),

    /**
     * The parse's answer. NULL ⇒ not succeeded (either still running or failed).
     * ⚠ HOLDS NO DATES either, for the same reason.
     */
    result: jsonb('result').$type<ProjectBriefParseResult>(),

    /**
     * A FIXED literal from `PROJECT_BRIEF_FAILURE_REASONS` (`@balo/shared/project-requests`).
     * ⚠ NEVER A MODEL OR VENDOR MESSAGE. `text`, not a pgEnum — see (1); the write sites
     * validate, Postgres does not, and `narrowToProjectBriefFailureReason` guards every read.
     * Never holds `'timed_out'` or `'not_found'`: those two are derived at read.
     */
    failureReason: text('failure_reason'),

    /**
     * BAL-724 — the one follow-up question, set only alongside `failure_reason = 'needs_detail'`
     * and only when it passed `narrowProjectBriefFollowUp`. NULL on a `needs_detail` row ⇒ the
     * panel asks `PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION`. Model-written — every read narrows
     * it again. ⚠ HOLDS NO DATES either.
     */
    followUp: jsonb('follow_up').$type<ProjectBriefFollowUp>(),

    /**
     * ⚠ THE STATE COLUMN. NULL ⇒ pending. Both `mark*` writes are CAS-guarded on
     * `completed_at IS NULL`, so a duplicate BullMQ delivery cannot overwrite a terminal row.
     */
    completedAt: timestamp('completed_at', { withTimezone: true }),

    // ── Provenance + budget observability (ADR-1013 audit parity; the ticket's cost budget) ──
    /** All six are NULL on a row that never reached the model (e.g. `enqueue_failed`). */
    modelId: text('model_id'),
    modelVersion: text('model_version'),
    promptId: text('prompt_id'),
    promptVersion: text('prompt_version'),
    /** D10 — the budget is ENFORCED as a byte ceiling and OBSERVED as these two counts. */
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),

    ...timestamps,
    ...softDelete,
  },
  (t) => [
    /**
     * THE OWNER READ (Gate 4's `findForOwner`, and `findForRequester`) plus the web-side abuse
     * counter `countCreatedSince`, which is a `(requested_by_user_id, created_at >= …)` count —
     * the `audit_events`-as-counter shape. Partial on `deleted_at IS NULL` because every read
     * in the repository carries that term.
     */
    index('project_brief_parses_owner_idx')
      .on(t.requestedByUserId, t.createdAt)
      .where(sql`${t.deletedAt} IS NULL`),

    /**
     * The `company_id` cascade FK's delete-time scan (drizzle-schema skill: index every FK
     * column). ⚠ NOT PARTIAL — the scan Postgres runs on a company delete ignores `deleted_at`,
     * so a partial index could not serve it. Same reasoning as `admin_alerts_resolved_by_idx`.
     * `requested_by_user_id`'s own cascade scan rides the leading column of the owner index
     * above, but that one IS partial — a user hard-delete therefore still seq-scans for
     * soft-deleted rows, which is acceptable on a table this size and on a path this rare.
     */
    index('project_brief_parses_company_idx').on(t.companyId),

    /** The `source_engagement_id` cascade FK's delete-time scan. NOT PARTIAL, for the same reason. */
    index('project_brief_parses_source_engagement_idx').on(t.sourceEngagementId),

    foreignKey({
      columns: [t.sourceEngagementId],
      foreignColumns: [caseEngagements.engagementId],
      name: 'project_brief_parses_source_case_fk',
    }).onDelete('cascade'),

    /**
     * BAL-724 — the self-FK's delete-time scan (a parent hard-delete sets its children's link to
     * NULL). NOT PARTIAL, for the same reason as the two FK indexes above.
     */
    index('project_brief_parses_parent_parse_idx').on(t.parentParseId),

    /** SET NULL, not CASCADE: a second draft outlives its parent when retention removes it first. */
    foreignKey({
      columns: [t.parentParseId],
      foreignColumns: [t.id],
      name: 'project_brief_parses_parent_parse_fk',
    }).onDelete('set null'),

    /**
     * ⚠ EXACTLY ONE SOURCE: the requester's own input (non-empty documents, typed text, or both)
     * XOR a case. An inequality of two boolean tests, neither of which can be NULL
     * (`source_documents` is NOT NULL; `IS NOT NULL` is never NULL), so it is total.
     */
    check(
      'project_brief_parses_requester_or_case_source',
      sql`((jsonb_array_length(${t.sourceDocuments}) > 0) OR (${t.sourceText} IS NOT NULL)) <> (${t.sourceEngagementId} IS NOT NULL)`
    ),

    /**
     * ⚠ A ROW IS NEVER BOTH SUCCEEDED AND FAILED. Written as a disjunction of two `IS NULL`
     * tests, so it is TOTAL — no three-valued-logic hole — and ENUM-LITERAL-FREE.
     */
    check(
      'project_brief_parses_single_outcome',
      sql`${t.result} IS NULL OR ${t.failureReason} IS NULL`
    ),

    /**
     * ⚠ COMPLETION ⇔ AN OUTCOME. A completed row carries exactly one (the CHECK above makes it
     * exactly one rather than at least one); a pending row carries neither. Written as an
     * equality of two boolean tests, so it is total, and it is what makes "`completed_at IS
     * NULL` ⇒ pending" a safe reading rather than a convention.
     */
    check(
      'project_brief_parses_completion_carries_an_outcome',
      sql`(${t.completedAt} IS NOT NULL) = (${t.result} IS NOT NULL OR ${t.failureReason} IS NOT NULL)`
    ),
  ]
);

// ── Type exports ───────────────────────────────────────────────────────

export type ProjectBriefParse = typeof projectBriefParses.$inferSelect;
export type NewProjectBriefParse = typeof projectBriefParses.$inferInsert;
