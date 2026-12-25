import {
  pgTable,
  uuid,
  text,
  char,
  integer,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  unique,
  check,
  foreignKey,
  jsonb,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import {
  projectRequestStatusEnum,
  projectRequestSourceEnum,
  projectRequestSendToEnum,
  projectRequestCloseReasonEnum,
} from './enums';
import { companies } from './companies';
import { expertProfiles } from './experts';
import { users } from './users';
import { products } from './verticals';
import { projectTags } from './project-tags';
import { requestExpertRelationships } from './request-origination';
import { caseEngagements } from './case-engagements';
import { billingEntities, taxRules } from './billing-config';
import { timestamps, softDelete } from './helpers';

/**
 * Project requests — a buyer (company) sends a scoped project brief either
 * DIRECTLY to a target expert (`send_to = 'direct'`, from their public profile)
 * or to the platform to be MATCHED to an expert (`send_to = 'match'`, no expert
 * yet). Greenfield for BAL-253; realigned to Bubble parity + ADR-1022 rich text
 * in BAL-259.
 *
 * `description` holds server-side-sanitised HTML. Optional project-type tags,
 * products, and uploaded documents live in dedicated junction/child tables
 * below (one transactional multi-insert at submit).
 *
 * Designed so Quick Starts (BAL-254/255) instantiate the SAME row via
 * `source = 'quickstart'` — no second table, no fork.
 */
export const projectRequests = pgTable(
  'project_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // Buyer org that owns the request.
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    // Target expert. NULLABLE — `match` mode has no expert (the routing CHECK
    // below keeps the two modes mutually exclusive).
    expertProfileId: uuid('expert_profile_id').references(() => expertProfiles.id, {
      onDelete: 'cascade',
    }),

    // Creator (the user who submitted). Preserve attribution → restrict.
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),

    // Routing: 'direct' (this expert) | 'match' (platform finds one). Default
    // 'direct' (the public-profile entry path).
    sendTo: projectRequestSendToEnum('send_to').notNull().default('direct'),

    status: projectRequestStatusEnum('status').notNull().default('requested'),
    source: projectRequestSourceEnum('source').notNull().default('manual'),

    title: text('title').notNull(),
    description: text('description').notNull(),

    // Optional budget range. Money as integer minor units + currency, mirroring
    // `proposals` (request-origination.ts) and `expert_profiles.rate_cents` —
    // never floats. Both amounts NULLABLE: either side may be omitted for a
    // one-sided ("from"/"up to") or empty budget. Currency NOT NULL DEFAULT 'aud'
    // (the platform default; a future picker fills it without a second migration).
    budgetMinCents: integer('budget_min_cents'),
    budgetMaxCents: integer('budget_max_cents'),
    budgetCurrency: text('budget_currency').notNull().default('aud'),

    // Balo service margin (basis points; 2500 = 25%), stamped at request creation.
    // Proposals snapshot this value at create/resubmit; the marked-up client
    // figures are derived on read (applyBaloFee), never stored.
    baloFeeBps: integer('balo_fee_bps').notNull().default(2500),

    // Optional free-text timeline — genuinely unstructured business input
    // ("Target go-live: end of Q3"), not a date. NULLABLE.
    timeline: text('timeline'),

    // The client's answers to the AI refine step (BAL-725): confirmed or assumed choices
    // for the brief's quick questions. The deadline holds its basis only (the date and the
    // client's words live in `timeline`). NULL for every pre-BAL-725 and non-AI request.
    briefFacts: jsonb('brief_facts').$type<ProjectBriefFacts>(),

    // Reserved cap — per-request max number of proposals. NULL = no cap.
    // Enforcement intentionally deferred (column only, no logic anywhere yet).
    proposalCap: integer('proposal_cap'),

    // Reserved for BAL-254/255 (a quick-start/package origin). No FK yet — the
    // packages table does not exist; add the FK in the package work to avoid a
    // forward dependency. Typed uuid so the future FK is a no-op type change.
    packageId: uuid('package_id'),

    // ── Kickoff checklist state (BAL-291 / A6.5) ─────────────────────────────
    // Client billing details → Balo raises the upfront invoice → the invoice is paid.
    // The last step is COLLAPSED into the status transition (Balo confirming payment IS
    // the approval: `done ⟺ status === 'kickoff_approved'`), so it needs no column. A
    // deal with nothing due upfront (`upfrontDueCents === 0`, `@balo/shared`) skips the
    // invoice and is approved straight after billing. These live on the request (not
    // `engagements`) because the board renders during `accepted`, BEFORE the engagement
    // is materialised at approval. Nullable, no default — NULL = outstanding; a
    // timestamp is the "done at" audit.
    clientBillingConfirmedAt: timestamp('client_billing_confirmed_at', { withTimezone: true }),
    upfrontInvoiceRaisedAt: timestamp('upfront_invoice_raised_at', { withTimezone: true }),
    // The staffer who raised it (ADR-1030: a money-boundary act records WHO, not just
    // when). Written together with `upfront_invoice_raised_at`, which the pair CHECK below
    // enforces; the act is also audited (`project_request.upfront_invoice_raised`).
    upfrontInvoiceRaisedByUserId: uuid('upfront_invoice_raised_by_user_id').references(
      () => users.id,
      { onDelete: 'restrict' }
    ),
    // RETIRED — the expert "confirm payment terms" step was removed (the expert authored
    // those terms in the proposal the client accepted). Nothing reads or writes it; kept
    // only so the deployed build that still selects it survives the migration window.
    // Drop it in a follow-up migration once this change is deployed everywhere.
    expertTermsConfirmedAt: timestamp('expert_terms_confirmed_at', { withTimezone: true }),

    // ── Tax lock at kickoff (BAL-713, ADR-1066) ─────────────────────────────
    // Written once, when the `client_billing` gate confirms or staff use "Try again", by
    // `lockRequestTaxTx` (`repositories/_shared/lock-request-tax-tx.ts`), the only writer,
    // and only while every lock column is NULL. Later edits to tax rules or routing never
    // touch a locked request. The `project_requests_tax_lock_complete` CHECK keeps the lock
    // whole: all set or all NULL. The rate and label are copied from the rule, so the lock
    // still reads right after the rule changes. The upfront tax amount is never stored: it
    // is derived from the client price on read, which keeps the expert's fee concealed.
    //
    // The billing company that invoices this project. RESTRICT: a company in use is never
    // hard-deleted (billing companies are soft-deleted).
    billingEntityId: uuid('billing_entity_id').references(() => billingEntities.id, {
      onDelete: 'restrict',
    }),
    // The rule the lock was resolved from. RESTRICT, as above.
    taxRuleId: uuid('tax_rule_id').references(() => taxRules.id, { onDelete: 'restrict' }),
    // Basis points (1000 = 10%), copied from the rule. 0 is a real, GST-free lock.
    taxRateBps: integer('tax_rate_bps'),
    // "GST", "VAT", or the zero-rate label, copied from the rule.
    taxLabel: text('tax_label'),
    // The rule's invoice note, e.g. "GST-free: export of services". NULL when the rule has none.
    taxNote: text('tax_note'),
    // The normalised billing-details country the lock was resolved for.
    taxCountryCode: char('tax_country_code', { length: 2 }),
    taxLockedAt: timestamp('tax_locked_at', { withTimezone: true }),
    // True when the proposal's preview (the company's own country, no tax id, not delivered to
    // Australia) had a country and its rate differs from the locked rate, or it had no rule.
    // Comparing rates, not countries, keeps a US → CA move (both GST-free) from flagging.
    taxPreviewDiffered: boolean('tax_preview_differed').notNull().default(false),
    // The rate that preview resolved to, so staff can see the old upfront total beside the new
    // one. NULL when the company had no country or the preview had no rule.
    taxPreviewRateBps: integer('tax_preview_rate_bps'),

    // ── Delivered to a team in Australia (BAL-713) ──────────────────────────
    // Staff-set before the tax locks: an overseas client buying work for its Australian team
    // is billed GST as a domestic client. It feeds the resolver at lock time; once the tax has
    // locked `setDeliveredToAustralia` refuses to change it. The actor and timestamp record the
    // latest change (an untick keeps them, as the latest actor) and are set together (CHECK);
    // every change is also audited (`project_request.delivered_to_australia_set`).
    deliveredToAustralia: boolean('delivered_to_australia').notNull().default(false),
    deliveredToAustraliaSetByUserId: uuid('delivered_to_australia_set_by_user_id').references(
      () => users.id,
      { onDelete: 'restrict' }
    ),
    deliveredToAustraliaSetAt: timestamp('delivered_to_australia_set_at', { withTimezone: true }),

    // ── Terminal close (BAL-540 / ADR-1025 Amendment 1) ──────────────────────
    // All four NULL until the request is closed. Written together, in ONE statement, by
    // `projectRequestsRepository.close()` — the attribution house rule
    // (`repositories/_shared/meeting-audit.ts`, `schema/meeting-presence.ts`): a column
    // with no writer is a worse lie than its absence.
    //
    // ⚠ NO DEFAULT AND NO CHECK NAMES `'closed'`. That label arrives by
    // `ALTER TYPE … ADD VALUE` in the SAME migration (0086) and is unusable there (memory
    // `reference_enum_default_same_tx_migration_hazard`). The `status = 'closed' ⟺
    // closed_at IS NOT NULL` coherence CHECK is therefore an explicit FOLLOW-UP migration;
    // until it lands, coherence is the repository path's job and is pinned by
    // `repositories/project-request-close.integration.test.ts`.
    closedAt: timestamp('closed_at', { withTimezone: true }),
    // WHO closed it. Preserve attribution → restrict (the dominant `users` reference here,
    // matching `created_by_user_id` and `invited_by_user_id`).
    closedByUserId: uuid('closed_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    // WHY, as a category. Server-derived from the authorizing arm's input, never free text.
    closeReason: projectRequestCloseReasonEnum('close_reason'),
    /**
     * ⚠⚠ STAFF-ONLY FREE TEXT. NEVER serialised on a client or expert lens (orchestrator
     * D11): `mapRequestToDetailView` gates it on the PLATFORM capability
     * `close_any_request`, beside the existing fee-concealment assertions, and a negative
     * test pins that no non-staff lens emits it.
     *
     * ⚠ IT IS ALSO NEVER COPIED INTO A NOTIFICATION PAYLOAD OR AN AUDIT ROW. The
     * `project_request.closed` audit row records `hasNote: boolean` and nothing more — this
     * column is the note's ONLY home, so a leak has exactly one place to happen and one
     * place to be tested.
     */
    closeNote: text('close_note'),

    // ── Balo owner (BAL-541) ────────────────────────────────────────────────
    /**
     * WHO AT BALO owns this request. Nullable, and NULL is a real, reachable state:
     * NULL = unassigned = the CLEARED state. One column, one audit action
     * (`project_request.owner_assigned`), three affordances (assign / reassign / clear) —
     * clearing is the same act with `to: null`, not a separate one.
     *
     * RESTRICT, preserving attribution — the dominant `users` reference on this table
     * (`created_by_user_id`, `invited_by_user_id`, `closed_by_user_id`).
     *
     * ⚠ "MUST BE PLATFORM STAFF" IS A REPOSITORY RULE, NOT A CHECK. A CHECK cannot see
     * `users.platform_role`, and — more importantly — a DEMOTED staffer's past ownership must
     * stay READABLE, which a constraint would eventually make un-writable-around. So
     * `assignOwner` resolves the candidate's role IN-TRANSACTION via `platformRoleIsStaff`
     * (`@balo/shared/authz`, the one interpretation point) and refuses a non-staff candidate,
     * while the DISPLAY path NEVER re-filters on role.
     *
     * ⚠ ADMIN-AUDIENCE. Selected by `findByIdWithRelations` and `queryPortfolioRequests`, but
     * carried by NEITHER `mapRequestToDetailView` NOR `PortfolioRowView` — the id reaches a
     * Balo staffer only through `loadBaloPanel`, behind `assign_any_request_owner`. Pinned by
     * a sentinel leak test over both DTOs.
     */
    baloOwnerUserId: uuid('balo_owner_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),

    // ── Case provenance (BAL-589 / ADR-1025 amendment) ──────────────────────
    /**
     * The case this request was converted from. NULL ⇔ not converted from a case. It reaches
     * the eventual project through `project_engagements.project_request_id`, so no column is
     * needed on the engagement side.
     *
     * Written ONLY by `createProjectRequest`, in the same transaction as the
     * `project_request.converted_from_case` audit row, which carries `{ sourceCaseId }` — so
     * provenance survives this FK nulling. SET NULL, not CASCADE: a case hard-delete must never
     * take a request with it. The FK lives in the table extras with an explicit name.
     */
    sourceCaseId: uuid('source_case_id'),

    ...timestamps,
    ...softDelete,
  },
  (table) => [
    index('project_requests_company_idx').on(table.companyId),
    index('project_requests_expert_profile_idx').on(table.expertProfileId),
    index('project_requests_created_by_idx').on(table.createdByUserId),
    // FK-column rule (drizzle-schema skill: index every foreign key column).
    index('project_requests_closed_by_idx').on(table.closedByUserId),
    // Same FK-column rule (BAL-541). It ALSO serves the future "requests I own" queue
    // (ADR-1055) and the restrict FK's delete-time scan.
    index('project_requests_balo_owner_idx').on(table.baloOwnerUserId),
    // Same FK-column rule — also the restrict FK's delete-time scan.
    index('project_requests_upfront_invoice_raised_by_idx').on(table.upfrontInvoiceRaisedByUserId),
    // Same FK-column rule (BAL-589). NOT PARTIAL — the SET NULL FK's delete-time scan ignores
    // `deleted_at`.
    index('project_requests_source_case_idx').on(table.sourceCaseId),
    // Same FK-column rule (BAL-713) — also the restrict FKs' delete-time scans.
    index('project_requests_billing_entity_idx').on(table.billingEntityId),
    index('project_requests_tax_rule_idx').on(table.taxRuleId),
    index('project_requests_delivered_to_australia_set_by_idx').on(
      table.deliveredToAustraliaSetByUserId
    ),
    // The `billing.no_tax_rule` admin-alert finder (`listTaxLockBlockedForAlerts`): accepted,
    // billing confirmed, tax not locked, live — oldest confirmation first. Partial, so it holds
    // only the handful of held requests. `status` leads the key and is NOT in the predicate:
    // `'accepted'` arrived by `ALTER TYPE … ADD VALUE`, and naming it in DDL fails CI's
    // one-transaction migrate (`55P04`). The finder filters on the column at query time.
    index('project_requests_tax_lock_pending_idx')
      .on(table.status, table.clientBillingConfirmedAt)
      .where(
        sql`${table.clientBillingConfirmedAt} IS NOT NULL AND ${table.taxLockedAt} IS NULL AND ${table.deletedAt} IS NULL`
      ),
    foreignKey({
      columns: [table.sourceCaseId],
      foreignColumns: [caseEngagements.engagementId],
      name: 'project_requests_source_case_fk',
    }).onDelete('set null'),
    // Soft-delete-aware composite for the expert's future "incoming requests"
    // inbox: expert + status, partial predicate on live rows.
    index('project_requests_expert_status_idx')
      .on(table.expertProfileId, table.status)
      .where(sql`${table.deletedAt} IS NULL`),
    // ⚠ DO NOT DELETE THIS AS "REDUNDANT" — IT IS A COMPOSITE-FK TARGET (BAL-313).
    // `id` is already the primary key, so `(id, company_id)` can never hold a duplicate
    // and this constraint is trivially satisfied by any row set (which also makes the
    // index build safe on a non-empty table). It exists ONLY because Postgres requires a
    // matching UNIQUE CONSTRAINT on the referenced columns before it will accept a
    // COMPOSITE foreign key — and `representations` FKs `(project_request_id,
    // on_behalf_of_company_id)` here so a request-grain act-on-behalf grant is STRUCTURALLY
    // unable to name a request belonging to a different company (cross-tenant escalation).
    // A UNIQUE CONSTRAINT, not a uniqueIndex: composite FKs cannot reference an index.
    // Exactly the `engagement_id_type_uq` / `request_expert_relationship_id_request_uq`
    // pattern. ⚠ SIDE EFFECT, AND IT IS THE CORRECT ONE: `project_requests.company_id` can
    // no longer be UPDATEd while a representation references the row (ON UPDATE NO ACTION
    // on the child) — silently re-homing a request under another company must fail loudly.
    unique('project_request_id_company_uq').on(table.id, table.companyId),
    // Routing invariant — two-sided so the modes are mutually exclusive at the
    // DB layer: direct ⇒ an expert is set; match ⇒ no expert leaks in.
    check(
      'project_requests_direct_requires_expert',
      sql`(${table.sendTo} = 'direct' AND ${table.expertProfileId} IS NOT NULL)
          OR (${table.sendTo} = 'match' AND ${table.expertProfileId} IS NULL)`
    ),
    // Budget money invariants (mirror proposals' `proposal_price_cents_nonneg`):
    // each amount non-negative when present, and a coherent range when BOTH are
    // present (either side may be NULL for a one-sided/empty budget).
    check(
      'project_requests_budget_min_nonneg',
      sql`${table.budgetMinCents} IS NULL OR ${table.budgetMinCents} >= 0`
    ),
    check(
      'project_requests_budget_max_nonneg',
      sql`${table.budgetMaxCents} IS NULL OR ${table.budgetMaxCents} >= 0`
    ),
    check(
      'project_requests_budget_range',
      sql`${table.budgetMinCents} IS NULL OR ${table.budgetMaxCents} IS NULL
          OR ${table.budgetMaxCents} >= ${table.budgetMinCents}`
    ),
    check(
      'project_requests_balo_fee_bps_range',
      sql`${table.baloFeeBps} >= 0 AND ${table.baloFeeBps} <= 10000`
    ),
    // The raise and its actor are one fact: both set or both NULL.
    check(
      'project_requests_upfront_invoice_raised_pair',
      sql`(${table.upfrontInvoiceRaisedAt} IS NULL) = (${table.upfrontInvoiceRaisedByUserId} IS NULL)`
    ),
    // The tax lock is one fact: its six core fields are all set or all NULL. While unlocked
    // the note and the preview fields are empty too, so a half-written lock can't exist.
    check(
      'project_requests_tax_lock_complete',
      sql`(${table.billingEntityId} IS NULL AND ${table.taxRuleId} IS NULL
            AND ${table.taxRateBps} IS NULL AND ${table.taxLabel} IS NULL
            AND ${table.taxCountryCode} IS NULL AND ${table.taxLockedAt} IS NULL
            AND ${table.taxNote} IS NULL AND ${table.taxPreviewRateBps} IS NULL
            AND ${table.taxPreviewDiffered} = false)
          OR (${table.billingEntityId} IS NOT NULL AND ${table.taxRuleId} IS NOT NULL
            AND ${table.taxRateBps} IS NOT NULL AND ${table.taxLabel} IS NOT NULL
            AND ${table.taxCountryCode} IS NOT NULL AND ${table.taxLockedAt} IS NOT NULL)`
    ),
    check(
      'project_requests_tax_rate_range',
      sql`(${table.taxRateBps} IS NULL OR ${table.taxRateBps} BETWEEN 0 AND 10000)
          AND (${table.taxPreviewRateBps} IS NULL OR ${table.taxPreviewRateBps} BETWEEN 0 AND 10000)`
    ),
    // The flag's latest actor and timestamp are one fact: both set or both NULL.
    check(
      'project_requests_delivered_to_australia_set_pair',
      sql`(${table.deliveredToAustraliaSetByUserId} IS NULL) = (${table.deliveredToAustraliaSetAt} IS NULL)`
    ),
  ]
);

/**
 * project_request_tags — junction to the project-type taxonomy (project_tags).
 * `projectRequestId` CASCADE (children die with the request); `projectTagId`
 * RESTRICT (never hard-delete a tag in use — deactivate via isActive/deletedAt).
 */
export const projectRequestTags = pgTable(
  'project_request_tags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectRequestId: uuid('project_request_id')
      .notNull()
      .references(() => projectRequests.id, { onDelete: 'cascade' }),
    projectTagId: uuid('project_tag_id')
      .notNull()
      .references(() => projectTags.id, { onDelete: 'restrict' }),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    uniqueIndex('project_request_tag_unique_idx').on(t.projectRequestId, t.projectTagId),
    index('project_request_tag_request_idx').on(t.projectRequestId),
    index('project_request_tag_tag_idx').on(t.projectTagId),
  ]
);

/**
 * project_request_products — junction to the existing products taxonomy. Same
 * onDelete rationale as project_request_tags: request CASCADE, product RESTRICT.
 */
export const projectRequestProducts = pgTable(
  'project_request_products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectRequestId: uuid('project_request_id')
      .notNull()
      .references(() => projectRequests.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    uniqueIndex('project_request_product_unique_idx').on(t.projectRequestId, t.productId),
    index('project_request_product_request_idx').on(t.projectRequestId),
    index('project_request_product_product_idx').on(t.productId),
  ]
);

/**
 * project_request_documents — child rows for R2-uploaded attachments. A child
 * table (not jsonb) so each doc gets a real id for per-row soft-delete and R2
 * cleanup audit; the unique index on r2_key enforces "one R2 object referenced
 * once"; sizeBytes/contentType stay queryable for future quotas/analytics.
 */
export const projectRequestDocuments = pgTable(
  'project_request_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectRequestId: uuid('project_request_id')
      .notNull()
      .references(() => projectRequests.id, { onDelete: 'cascade' }),
    r2Key: text('r2_key').notNull(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    uniqueIndex('project_request_document_key_idx').on(t.r2Key),
    index('project_request_document_request_idx').on(t.projectRequestId),
  ]
);

export const projectRequestsRelations = relations(projectRequests, ({ one, many }) => ({
  company: one(companies, {
    fields: [projectRequests.companyId],
    references: [companies.id],
  }),
  expertProfile: one(expertProfiles, {
    fields: [projectRequests.expertProfileId],
    references: [expertProfiles.id],
  }),
  createdByUser: one(users, {
    fields: [projectRequests.createdByUserId],
    references: [users.id],
  }),
  tags: many(projectRequestTags),
  products: many(projectRequestProducts),
  documents: many(projectRequestDocuments),
  relationships: many(requestExpertRelationships),
}));

export const projectRequestTagsRelations = relations(projectRequestTags, ({ one }) => ({
  projectRequest: one(projectRequests, {
    fields: [projectRequestTags.projectRequestId],
    references: [projectRequests.id],
  }),
  projectTag: one(projectTags, {
    fields: [projectRequestTags.projectTagId],
    references: [projectTags.id],
  }),
}));

export const projectRequestProductsRelations = relations(projectRequestProducts, ({ one }) => ({
  projectRequest: one(projectRequests, {
    fields: [projectRequestProducts.projectRequestId],
    references: [projectRequests.id],
  }),
  product: one(products, {
    fields: [projectRequestProducts.productId],
    references: [products.id],
  }),
}));

export const projectRequestDocumentsRelations = relations(projectRequestDocuments, ({ one }) => ({
  projectRequest: one(projectRequests, {
    fields: [projectRequestDocuments.projectRequestId],
    references: [projectRequests.id],
  }),
}));

/** BAL-540 — the four close-reason labels, as a union (the `RepresentationScope` pattern). */
export type ProjectRequestCloseReason = (typeof projectRequestCloseReasonEnum.enumValues)[number];

// ── Type-agreement pin (BAL-540 fix round) ────────────────────────────────
//
// ⚠ TWO DEFINITIONS OF ONE VOCABULARY, PINNED TO EACH OTHER AT COMPILE TIME — the
// `meetingRecordingStatusAgreement` pattern in `schema/meeting-recordings.ts:304-329`, and for
// the same reason: `@balo/shared` must not import `@balo/db` (a client component that
// value-imports `@balo/db` drags the `postgres` driver into the bundle and fails `next build`),
// so the client-safe restatement in `packages/shared/src/project-requests/index.ts` cannot
// import this union. This makes a drift between the two a TYPE ERROR. `never` is a build
// failure — the assignment below is what gives `tsc` a reason to evaluate the alias at all.
import type {
  ProjectBriefFacts,
  ProjectRequestCloseReason as SharedProjectRequestCloseReason,
} from '@balo/shared/project-requests';

type ExactCloseReason<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

/** Compile-time proof the schema-derived union and `@balo/shared`'s agree. */
export type ProjectRequestCloseReasonAgreement = ExactCloseReason<
  ProjectRequestCloseReason,
  SharedProjectRequestCloseReason
>;

export const projectRequestCloseReasonAgreement: ProjectRequestCloseReasonAgreement = true;

export type ProjectRequest = typeof projectRequests.$inferSelect;
export type NewProjectRequest = typeof projectRequests.$inferInsert;
export type ProjectRequestTag = typeof projectRequestTags.$inferSelect;
export type NewProjectRequestTag = typeof projectRequestTags.$inferInsert;
export type ProjectRequestProduct = typeof projectRequestProducts.$inferSelect;
export type NewProjectRequestProduct = typeof projectRequestProducts.$inferInsert;
export type ProjectRequestDocument = typeof projectRequestDocuments.$inferSelect;
export type NewProjectRequestDocument = typeof projectRequestDocuments.$inferInsert;

// NOTE: No `createInsertSchema` Zod export here. `drizzle-zod` is not a
// dependency of @balo/db and no existing schema file uses it — input validation
// for project requests lives in the Server Action's own Zod schema
// (apps/web/.../_actions/schemas.ts). Title/description constraints (min/max)
// are enforced there. The `notNull()` columns + DB-level types + the routing
// CHECK are the persistence-layer contract.
