import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  unique,
  foreignKey,
  check,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import {
  requestExpertRelationshipStatusEnum,
  relationshipDeclineReasonEnum,
  proposalStatusEnum,
  pricingMethodEnum,
  proposalCadenceEnum,
  proposalChangeSectionEnum,
  proposalDocumentKindEnum,
  proposalClauseKindEnum,
} from './enums';
import { projectRequests } from './project-requests';
import { expertProfiles } from './experts';
import { users } from './users';
import { timestamps, softDelete } from './helpers';

/**
 * Request origination spine (BAL-267 / epic BAL-266). The graph that sits behind
 * a submitted project request: per-expert relationships, expressions of interest,
 * and proposals.
 *
 * ⚠ MESSAGING LIVES IN `schema/conversations.ts` AS OF BAL-424, not here. The three
 * messaging tables shipped in this file anchored on `request_expert_relationships.id`,
 * which is exactly why a directory scan for "conversations" missed them. They are now
 * anchored on `conversations` through the polymorphic `conversation_contexts` seam, so a
 * Case — which has no relationship row anywhere — gets a thread too. A relationship's
 * thread is reached via `conversationsRepository.findByContext({ contextType:
 * 'relationship', contextId })`, never by an FK from here.
 *
 * `request_expert_relationships` is the per-expert spine: one row per
 * (request, expert), created `invited` — by an admin invite, or at submission for
 * the target expert of a direct request — carrying that single
 * expert's own status. EOIs and proposals FK to the relationship and carry a
 * denormalised `project_request_id` (and, where useful, `expert_profile_id`) for
 * indexed request-scoped reads.
 *
 * Rich text authored by users (`message`, `overview`, `body`) is server-sanitised
 * HTML — same contract as `project_requests.description`; sanitisation happens in
 * the web caller, never in @balo/db. Money is integer minor units (`price_cents`)
 * + `currency`, never floats. `proposals.rate_cents` is the T&M rate PER HOUR — unlike
 * `expert_profiles.rate_cents`, which is per minute; nothing derives one from the other.
 */

/**
 * request_expert_relationships — the per-expert spine. Born at admin invite, or at
 * submission for a direct request's target expert.
 * `projectRequestId`/`expertProfileId` CASCADE (children die with the request /
 * expert, mirroring project_requests.expert_profile_id); `invitedByUserId`
 * RESTRICT (preserve inviter attribution, mirrors created_by_user_id).
 */
export const requestExpertRelationships = pgTable(
  'request_expert_relationships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectRequestId: uuid('project_request_id')
      .notNull()
      .references(() => projectRequests.id, { onDelete: 'cascade' }),
    expertProfileId: uuid('expert_profile_id')
      .notNull()
      .references(() => expertProfiles.id, { onDelete: 'cascade' }),
    status: requestExpertRelationshipStatusEnum('status').notNull().default('invited'),
    // Who invited this expert: the admin, or the submitting client on a direct request.
    // Preserve attribution → restrict.
    invitedByUserId: uuid('invited_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    invitedAt: timestamp('invited_at', { withTimezone: true }).defaultNow().notNull(),
    declinedAt: timestamp('declined_at', { withTimezone: true }),
    /**
     * BAL-540 / ADR-1030 — WHO ended this track, and WHY. The two attribution halves of the
     * `declined` terminal, beside the WHEN that `declinedAt` already carried.
     *
     * ⚠ WRITTEN ONLY ON THE `→ declined` BRANCH OF `advanceRelationshipStatus`, IN THE SAME
     * `.set()` THAT STAMPS `declinedAt`. Both columns arrive WITH their writer in this PR —
     * the house rule at `repositories/_shared/meeting-audit.ts` / `schema/meeting-presence.ts`
     * is that an attribution column with no writer materialises a NULL on every row that a
     * downstream reader consumes as fact, which is a worse lie than the column's absence.
     * `advanceRelationshipStatus`'s input type is discriminated so `reason` is REQUIRED
     * exactly when `to === 'declined'` and impossible otherwise — a caller cannot forget it.
     *
     * ⚠ PRE-BAL-540 ROWS. BAL-540 ships the FIRST production writer of relationship
     * `declined` at all (resolver O5: `withdraw-eoi` soft-deletes the EOI and
     * `remove-invited-expert` soft-deletes the row — neither transitions status), so there
     * are no historical `declined` rows to backfill. NULL here therefore means "not
     * declined", not "declined by persons unknown".
     *
     * `restrict` on the user FK — preserve attribution, matching `invited_by_user_id` and
     * `project_requests.closed_by_user_id`.
     */
    declinedByUserId: uuid('declined_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    declineReason: relationshipDeclineReasonEnum('decline_reason'),
    // When the client requested a proposal (BAL-272). Stamped by the shared
    // transition on `eoi_submitted → proposal_requested`; survives later
    // transitions (unlike `updatedAt`) for the cap/swap mechanic, A6 "awaiting
    // since" surfaces, and reminder nudges. Read via the relationship row,
    // never filtered on → no index.
    proposalRequestedAt: timestamp('proposal_requested_at', { withTimezone: true }),
    // BAL-283 (Ruling 3) — when the expert last made themselves gettable on this
    // thread ("Propose times" = share availability + nudge the client; there is no
    // proposal state machine and no held slot).
    //
    // NULLABLE, no default: NULL means "never shared", which is every pre-BAL-283
    // row. Stamped by `stampAvailabilityShared`, which RETURNS the previous value —
    // that previous instant is the ONLY input to the notification rule's flat 24h
    // re-notify window and to the analytics `is_reshare` flag, so the write and the
    // read of the prior value must be ONE step (see the repository method).
    //
    // Like `proposalRequestedAt` above: survives later status transitions (unlike
    // `updatedAt`), and is read as part of an already-indexed point read
    // (`findById`) or of the relationship child rows of `findByIdWithRelations` —
    // never a WHERE/JOIN/ORDER BY predicate → NO INDEX.
    availabilitySharedAt: timestamp('availability_shared_at', { withTimezone: true }),
    /**
     * BAL-431 / ADR-1048 §5 (Ruling 2) — when this track was CLOSED BY AWARD, i.e. the
     * request's project engagement was materialised naming a DIFFERENT relationship.
     * NULL ⇒ never closed by award.
     *
     * ⚠ A STAMPED COLUMN, NOT A DERIVATION, AND THE REASON IS DURABILITY. "Not selected"
     * could be derived by joining `project_engagements` — but
     * `project_engagements.relationship_id` is NULLABLE and `ON DELETE SET NULL`
     * (`schema/project-engagements.ts:97-99`), so the derivation SILENTLY REVERTS every
     * losing track to "live" if that column is ever nulled. It also yields no INSTANT, and
     * historical-read is an inequality on instants (`sharedAt < closedAt`).
     *
     * ⚠ IT IS NOT A STATUS. `request_expert_relationship_status` has no `not_selected`
     * member and gains none: the enum is the EOI/proposal lifecycle, and a losing track's
     * proposal really did stay `submitted`.
     *
     * ⚠ IT DELIBERATELY DIVERGES FROM `deriveThreadStage`
     * (`apps/web/src/lib/project-request/conversation-view-types.ts:127-133`), which labels
     * a track "not selected" as soon as the REQUEST reaches `accepted`. That is a RENDER
     * label; this is the ACCESS instant, and it is stamped later, at kickoff approval,
     * because Ruling 2 requires closure and lineage to fire from ONE hook. During the
     * kickoff window (client billing, then the upfront invoice raised and paid — potentially
     * days) the two disagree BY DESIGN: the UI says "not selected" while files
     * still flow. Accepted in OSD-5 — do NOT "reconcile" them by adding a second stamp at
     * `proposalsRepository.accept` without a ruling; that is the "two mechanisms" Ruling 2
     * forbids.
     *
     * Written ONLY by `markNotSelectedByAward`, called from
     * `projectEngagementsRepository.materializeFromKickoff` inside its existing transaction.
     *
     * NO INDEX — read as part of the already-indexed per-request relationship list
     * (`listByRequest`, served by `request_expert_relationship_request_idx`), never a
     * WHERE/JOIN/ORDER BY predicate on its own. Same reasoning as `proposalRequestedAt`
     * and `availabilitySharedAt` above.
     */
    notSelectedAt: timestamp('not_selected_at', { withTimezone: true }),
    /**
     * When this track OPENED — its first move off `invited` onto an engaged status (the
     * expert's EOI, a direct request's automatic EOI, or Balo's BAL-315 proposal bypass).
     * NULL ⇒ the track never opened.
     *
     * ⚠ THE CLIENT-VISIBILITY FACT. A client can see, count, name and interact with an
     * expert only once the track has opened; until then the expert is invisible to them.
     * Read through `relationshipIsOpened` (`@balo/shared/project-requests`) — never a
     * second rule.
     *
     * ⚠ A STAMPED COLUMN, NOT `status`, BECAUSE DECLINE ERASES THE HISTORY. A track declined
     * straight from `invited` and one declined after an EOI both read `declined`; only this
     * column tells them apart, and the never-opened one must stay invisible to the client
     * forever (closed lists, file audiences, counts).
     *
     * Written ONLY by `advanceRelationshipStatus` (on the first non-decline move off
     * `invited`), which a direct request's automatic EOI also goes through. The CHECK below
     * pins it to `status`. NO INDEX — read with the per-request relationship list, never a
     * predicate on its own (same reasoning as `notSelectedAt`).
     */
    openedAt: timestamp('opened_at', { withTimezone: true }),
    /**
     * BAL-702 — when this track was HANDED OVER to a teammate after its expert left the agency
     * (`proposalHandoversRepository.handOverOpenProposal`). NULL ⇒ never handed over.
     *
     * ⚠ RETIRED, NOT DELETED. The row stays readable as history: the client's thread with the
     * former expert, the files that expert shared and the owner lookup behind past
     * `request_interaction` recaps all resolve through it. `deleted_at` stays NULL.
     *
     * ⚠ CLOSED FOR EVERYTHING ELSE. Every "live relationship" read in `@balo/db` filters
     * `handed_over_at IS NULL` beside `deleted_at IS NULL` (`_shared/relationship-live.ts`), so a
     * handed-over track takes no new call, hosts nothing, lists nowhere and feeds no rollup. Only
     * the reads named "retained" see it.
     *
     * ⚠ IT IS NOT A DECLINE. `status`, `declined_at` and `decline_reason` are untouched, so
     * `relationshipDeniesHosting` reads no decline evidence from a handed-over track.
     *
     * Written ONLY by the handover, in the same transaction that soft-deletes the track's
     * proposals and EOI at the same instant. NO INDEX: never a predicate on its own, only an
     * `IS NULL` recheck on reads already served by the request/status indexes.
     */
    handedOverAt: timestamp('handed_over_at', { withTimezone: true }),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    // `opened_at` agrees with `status`: never set on `invited`, always set on an engaged
    // status, either on `declined` (declined before vs after the track opened).
    check(
      'request_expert_relationship_opened_shape',
      sql`(${t.status} = 'invited' AND ${t.openedAt} IS NULL) OR ${t.status} = 'declined' OR (${t.status} NOT IN ('invited', 'declined') AND ${t.openedAt} IS NOT NULL)`
    ),
    // One LIVE relationship per (request, expert). PARTIAL on `deleted_at IS NULL`
    // (mirrors the status index below) so a removed (soft-deleted) expert can be
    // re-invited — the soft-deleted row no longer occupies the unique slot, while
    // live duplicates are still rejected.
    uniqueIndex('request_expert_relationship_unique_idx')
      .on(t.projectRequestId, t.expertProfileId)
      .where(sql`${t.deletedAt} IS NULL`),
    // Composite-FK targets (unique CONSTRAINTs, not just indexes) so proposals /
    // EOIs can pin their denormalised project_request_id / expert_profile_id to
    // THIS relationship's ids at the DB level. `id` is already unique, so these
    // composite uniques are trivially satisfied.
    unique('request_expert_relationship_id_request_uq').on(t.id, t.projectRequestId),
    unique('request_expert_relationship_id_expert_uq').on(t.id, t.expertProfileId),
    index('request_expert_relationship_request_idx').on(t.projectRequestId),
    index('request_expert_relationship_expert_idx').on(t.expertProfileId),
    index('request_expert_relationship_invited_by_idx').on(t.invitedByUserId),
    // FK-column rule (drizzle-schema skill: index every foreign key column).
    index('request_expert_relationship_declined_by_idx').on(t.declinedByUserId),
    // "Active relationships at stage X" lists — partial on live rows.
    index('request_expert_relationship_status_idx')
      .on(t.projectRequestId, t.status)
      .where(sql`${t.deletedAt} IS NULL`),
    // Status-led scans across all requests: `proposalsRepository.listReviewCandidates` and
    // `requestExpertRelationshipsRepository.listInvitationReminderCandidates`. A leading
    // `project_request_id` cannot serve a status-only filter.
    index('request_expert_relationship_live_status_idx')
      .on(t.status, t.projectRequestId)
      .where(sql`${t.deletedAt} IS NULL`),
  ]
);

/**
 * expressions_of_interest — an expert's pitch for a request. One live EOI per
 * relationship (unique on relationship_id). Denormalised request/expert ids for
 * direct request-scoped reads. All FKs CASCADE (the EOI is meaningless without
 * the relationship/request/expert).
 */
export const expressionsOfInterest = pgTable(
  'expressions_of_interest',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    relationshipId: uuid('relationship_id')
      .notNull()
      .references(() => requestExpertRelationships.id, { onDelete: 'cascade' }),
    projectRequestId: uuid('project_request_id')
      .notNull()
      .references(() => projectRequests.id, { onDelete: 'cascade' }),
    expertProfileId: uuid('expert_profile_id')
      .notNull()
      .references(() => expertProfiles.id, { onDelete: 'cascade' }),
    // Sanitised HTML pitch (rich text; same contract as request description).
    message: text('message').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).defaultNow().notNull(),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    // One LIVE EOI per relationship. PARTIAL on `deleted_at IS NULL` (mirrors
    // `request_expert_relationship_unique_idx` above) so a withdrawn
    // (soft-deleted) EOI frees the unique slot — `resubmit()` then inserts a
    // fresh live EOI cleanly, while a second LIVE EOI is still rejected.
    uniqueIndex('expression_of_interest_relationship_idx')
      .on(t.relationshipId)
      .where(sql`${t.deletedAt} IS NULL`),
    index('expression_of_interest_request_idx').on(t.projectRequestId),
    index('expression_of_interest_expert_idx').on(t.expertProfileId),
    // DB backstop (see proposals): the denormalised request/expert ids MUST equal
    // the relationship's own ids. The repo derives them from the locked
    // relationship; these composite FKs reject any divergent row from raw writes.
    foreignKey({
      columns: [t.relationshipId, t.projectRequestId],
      foreignColumns: [requestExpertRelationships.id, requestExpertRelationships.projectRequestId],
      name: 'eoi_rel_request_match_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.relationshipId, t.expertProfileId],
      foreignColumns: [requestExpertRelationships.id, requestExpertRelationships.expertProfileId],
      name: 'eoi_rel_expert_match_fk',
    }).onDelete('cascade'),
  ]
);

/**
 * proposals — the expert's project proposal (A6 / BAL-287). Money as integer
 * minor units (`price_cents`) + `currency` (ISO 4217 lowercase, matches Stripe
 * convention).
 *
 * VERSIONING: `relationship_id` is NON-unique — every version of a proposal for a
 * relationship is its own row carrying a monotonic `version` (≥1). Exactly one
 * LIVE row per relationship has `is_current = true`, enforced by the PARTIAL
 * unique index `proposal_current_per_relationship_idx` (`WHERE deleted_at IS NULL
 * AND is_current`). The repo's `resubmit` flips the current row's `is_current` to
 * false BEFORE inserting the new current — same transaction — so the unique slot
 * is vacated first and never collides. Superseded (`is_current=false`) and
 * soft-deleted versions are outside the index, so the full history coexists.
 *
 * PRICING: `pricing_method` shapes the rest. `fixed` → an agreed total
 * (`price_cents`) split into `proposal_payment_installments` (% rows); `tm` → a
 * deposit + rate + cadence (the nullable `deposit_cents`/`rate_cents`/`cadence`
 * columns) with `price_cents` as a non-binding estimate. Method↔fields coherence
 * (T&M needs deposit/rate, Fixed needs installments summing to 100) is enforced at
 * SUBMIT time in the repo/Zod, NOT by a DB CHECK — drafts are saved incomplete.
 *
 * All FKs CASCADE; the two composite backstop FKs pin the denormalised
 * request/expert ids to the relationship's own ids.
 */
export const proposals = pgTable(
  'proposals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    relationshipId: uuid('relationship_id')
      .notNull()
      .references(() => requestExpertRelationships.id, { onDelete: 'cascade' }),
    projectRequestId: uuid('project_request_id')
      .notNull()
      .references(() => projectRequests.id, { onDelete: 'cascade' }),
    expertProfileId: uuid('expert_profile_id')
      .notNull()
      .references(() => expertProfiles.id, { onDelete: 'cascade' }),
    // Default 'draft' (A6.2): the composer autosaves a draft proposal before
    // submit, so a freshly-inserted proposal starts as a `draft`. `createDraft()`
    // sets it explicitly; the default is belt-and-braces. (A6.1 had to keep this
    // at 'submitted' because the same migration that APPENDED the 'draft' enum
    // value couldn't also set it as the default — that constraint is now gone.)
    status: proposalStatusEnum('status').notNull().default('draft'),
    // First input — Fixed vs T&M. Default 'fixed' is backfill-safe; the repo
    // always sets it explicitly.
    pricingMethod: pricingMethodEnum('pricing_method').notNull().default('fixed'),
    // Monotonic per relationship; v2+ on resubmit.
    version: integer('version').notNull().default(1),
    // The current/superseded flag — exactly one live `is_current` per relationship
    // (partial unique index below).
    isCurrent: boolean('is_current').notNull().default(true),
    // Sanitised HTML main body (the design's "Overview"; renamed from `scope`).
    overview: text('overview').notNull(),
    // "~N weeks" estimate — a DURATION, not a date. Author-optional.
    timeframeWeeks: integer('timeframe_weeks'),
    priceCents: integer('price_cents').notNull(),
    currency: text('currency').notNull().default('aud'),
    // Balo service margin snapshot (basis points; 2500 = 25%). Snapshotted from
    // the request at proposal creation/resubmit and IMMUTABLE within a version —
    // the marked-up client figures are derived on read (applyBaloFee), never
    // stored. The expert's `priceCents` above stays the 100%-payout quote.
    baloFeeBps: integer('balo_fee_bps').notNull().default(2500),
    // ── T&M-only commercial terms (NULLABLE; only populated for `tm`) ──
    depositCents: integer('deposit_cents'),
    // T&M rate in integer cents PER HOUR (`deriveTmTotalCents`).
    rateCents: integer('rate_cents'),
    cadence: proposalCadenceEnum('cadence'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).defaultNow().notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    /**
     * WHO accepted (BAL-432 / ADR-1030). Written ONLY by `proposalsRepository.accept`, in a
     * local `tx.update` inside that method's existing transaction — never by the shared
     * `advanceProposalStatus`, which `promoteToSubmit`, `transitionStatus`, `requestChanges`,
     * `declineTrack` and `close` also route through. Of those, only `transitionStatus` has no
     * actor at all — the reason the shared writer stays un-widened is `declineTrack` / `close`,
     * whose actor is REQUEST-level and fans out over N proposals; attributing each cascaded
     * proposal to the closer would make this column assert something untrue.
     *
     * ⚠ THIS IS THE `proposals` TABLE'S FIRST `users` FOREIGN KEY OF ANY KIND. Every other uuid
     * column here points at `request_expert_relationships`, `project_requests` or
     * `expert_profiles`. The sibling tables in this file already carry actor FKs
     * (`proposal_documents.uploaded_by_user_id`, `proposal_change_requests.requested_by_user_id`),
     * so the convention is established — it simply had never reached this table.
     *
     * NULLABLE, AND THE NULLS ARE THE POINT. Every proposal accepted before BAL-432 has
     * `accepted_at` set and no actor; there is no source to backfill them from, and inventing
     * one would be a fabricated audit trail. NULL here means "accepted before attribution
     * existed", NOT "accepted by nobody". Post-BAL-432 `accept` is the only writer of
     * `accepted_at` and it always supplies an actor, so a row with `accepted_at IS NOT NULL AND
     * accepted_by_user_id IS NULL` is either historical or a bug. That coherence is NOT a CHECK
     * constraint — it cannot be, because the historical rows would violate it.
     *
     * `restrict` on the user FK — preserve attribution, matching
     * `project_requests.closed_by_user_id`, `request_expert_relationships.declined_by_user_id`
     * and `expert_profiles.decided_by_user_id`.
     *
     * ⚠ NAME COLLISION WITH `project_engagements.accepted_by_user_id` — READ THIS BEFORE
     * CONFLATING THEM. Both columns mean "a client accepted something", at OPPOSITE ENDS of the
     * lifecycle. THIS one is acceptance of the PROPOSAL (kickoff: the commercial terms are
     * agreed and the engagement can be materialised). THAT one
     * (`schema/project-engagements.ts:123-132`) is acceptance of the DELIVERED WORK
     * (`pending_acceptance → completed`), written by `acceptCompletion` on
     * `projectEngagementsRepository` and left NULL on the auto path. They are never the same
     * moment and neither substitutes for the other.
     *
     * NO `acceptedBy: one(users)` RELATION (see `proposalsRelations` below) — BAL-540 added none
     * for `declined_by_user_id` either. Keeping the column out of every relational `with:` graph
     * also keeps it clear of the full-`users`-row hydration hazard (`workos_id` and PII).
     */
    acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    /**
     * BAL-662 — the version of the Balo Projects MSA the client accepted with this proposal.
     * Written only by `proposalsRepository.accept`, in the same local update that stamps
     * `accepted_by_user_id`.
     *
     * The value is the agreement's ISO date version (e.g. `2025-07-23`) and names the frozen
     * copy at `apps/web/public/legal/balo-projects-msa-{version}.pdf`.
     *
     * NULL means the proposal is not accepted, or was accepted before versions were recorded
     * (pre-BAL-662). Nullable with no default and no CHECK: the historical accepted rows have no
     * version, and the web layer owns the list of valid versions.
     */
    acceptedTermsVersion: text('accepted_terms_version'),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    index('proposal_relationship_idx').on(t.relationshipId),
    index('proposal_request_idx').on(t.projectRequestId),
    index('proposal_expert_idx').on(t.expertProfileId),
    // FK-column rule (drizzle-schema skill: index every foreign key column).
    index('proposal_accepted_by_idx').on(t.acceptedByUserId),
    // Versioning invariant — exactly one LIVE current proposal per relationship.
    // PARTIAL on `deleted_at IS NULL AND is_current` so superseded live versions
    // (`is_current=false`) and soft-deleted versions are unconstrained — the full
    // version history coexists. `relationship_id` stays non-unique (history).
    uniqueIndex('proposal_current_per_relationship_idx')
      .on(t.relationshipId)
      .where(sql`${t.deletedAt} IS NULL AND ${t.isCurrent}`),
    check('proposal_price_cents_nonneg', sql`${t.priceCents} >= 0`),
    check('proposal_balo_fee_bps_range', sql`${t.baloFeeBps} >= 0 AND ${t.baloFeeBps} <= 10000`),
    check('proposal_version_positive', sql`${t.version} >= 1`),
    check(
      'proposal_deposit_cents_nonneg',
      sql`${t.depositCents} IS NULL OR ${t.depositCents} >= 0`
    ),
    check('proposal_rate_cents_nonneg', sql`${t.rateCents} IS NULL OR ${t.rateCents} >= 0`),
    check(
      'proposal_timeframe_positive',
      sql`${t.timeframeWeeks} IS NULL OR ${t.timeframeWeeks} >= 1`
    ),
    // DB backstop: the denormalised request/expert ids MUST equal the
    // relationship's own ids (the repo derives them from the locked relationship;
    // these composite FKs reject any divergent row from raw writes too).
    foreignKey({
      columns: [t.relationshipId, t.projectRequestId],
      foreignColumns: [requestExpertRelationships.id, requestExpertRelationships.projectRequestId],
      name: 'proposals_rel_request_match_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.relationshipId, t.expertProfileId],
      foreignColumns: [requestExpertRelationships.id, requestExpertRelationships.expertProfileId],
      name: 'proposals_rel_expert_match_fk',
    }).onDelete('cascade'),
  ]
);

/**
 * proposal_milestones — ordered deliverables for a proposal. Feeds future
 * milestone-activation invoicing (BAL-201). `sortOrder` is repo-assigned (next =
 * index) and best-effort — NO unique on `(proposalId, sortOrder)`: gaps/reorders
 * during composer editing make a unique sort constraint hostile (swapping two rows
 * transiently collides). Ties broken by `id`. `valueCents` is Fixed-only and
 * NULLABLE. `proposalId` CASCADE (milestones die with the proposal).
 */
export const proposalMilestones = pgTable(
  'proposal_milestones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => proposals.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull(),
    title: text('title').notNull(),
    descriptionHtml: text('description_html'),
    acceptanceCriteria: text('acceptance_criteria'),
    valueCents: integer('value_cents'),
    // T&M-only estimated effort in MINUTES (integer; integer minor-unit convention,
    // NOT a float). NULLABLE, no default → existing rows backfill to NULL (additive,
    // backfill-safe). DISTINCT from the Fixed-only `valueCents`: the two columns are
    // mutually exclusive by `pricingMethod` (T&M force-nulls valueCents; Fixed
    // force-nulls estimatedMinutes). The derived T&M total falls out of
    // sum(estimatedMinutes)/60 × rateCents (BAL-294).
    estimatedMinutes: integer('estimated_minutes'),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    index('proposal_milestone_proposal_idx').on(t.proposalId),
    index('proposal_milestone_order_idx')
      .on(t.proposalId, t.sortOrder)
      .where(sql`${t.deletedAt} IS NULL`),
    check('proposal_milestone_value_nonneg', sql`${t.valueCents} IS NULL OR ${t.valueCents} >= 0`),
    // Mirrors `proposal_milestone_value_nonneg` exactly (same vacuous-on-NULL style)
    // — BAL-294.
    check(
      'proposal_milestone_estimated_minutes_nonneg',
      sql`${t.estimatedMinutes} IS NULL OR ${t.estimatedMinutes} >= 0`
    ),
    check('proposal_milestone_sort_nonneg', sql`${t.sortOrder} >= 0`),
  ]
);

/**
 * proposal_clauses — the proposal's three typed, ordered lists: assumptions, exclusions ("Not
 * included") and the expert's additional terms. `body` is PLAIN TEXT, one line per clause,
 * rendered as a text child everywhere and never as HTML.
 *
 * `sortOrder` is the index WITHIN its kind, assigned by the repo (0..n per kind). There is no
 * unique on `(proposal_id, kind, sort_order)`, for the same reason as `proposal_milestones`:
 * a reorder transiently collides. Ties are broken by `id`.
 *
 * There is no length CHECK. The web schema owns the 500-character and 20-item limits, and the
 * migration that converted the legacy `proposals.exclusions` text truncates to them. The only
 * DB backstops are a non-negative order and a non-blank body.
 *
 * Copied to `engagement_clauses` at kickoff, which then outlives this row.
 *
 * NO RLS, like `proposal_milestones`: Balo authenticates with WorkOS + iron-session, every
 * reader is the admin `db` client, and the boundary is the application layer. ⚠ This deviates
 * from the `drizzle-schema` skill, as `engagement-time-entries.ts` records.
 */
export const proposalClauses = pgTable(
  'proposal_clauses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => proposals.id, { onDelete: 'cascade' }),
    kind: proposalClauseKindEnum('kind').notNull(),
    sortOrder: integer('sort_order').notNull(),
    body: text('body').notNull(),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    index('proposal_clause_proposal_idx').on(t.proposalId),
    // Predicate names only `deleted_at`, never an enum literal (the ADD VALUE hazard).
    index('proposal_clause_order_idx')
      .on(t.proposalId, t.kind, t.sortOrder)
      .where(sql`${t.deletedAt} IS NULL`),
    check('proposal_clause_sort_nonneg', sql`${t.sortOrder} >= 0`),
    check('proposal_clause_body_not_blank', sql`btrim(${t.body}) <> ''`),
  ]
);

/**
 * proposal_payment_installments — Fixed-price % splits ("Upfront 30 / On delivery
 * 70"). A variable-length LIST of `% / label` rows (not columns — columns would
 * cap the count and fight the composer add/remove UX). `pct` is a WHOLE percent
 * (integer 0–100) — the house convention is integer minor units everywhere and
 * integer sum-to-100 is exact. The per-installment amount is DERIVED
 * (`round(priceCents * pct / 100)`) at read time, never stored. Sum-to-100 is a
 * SUBMIT-time repo/Zod rule (drafts are partial); the per-row 0–100 CHECK is the
 * only DB backstop. `proposalId` CASCADE.
 */
export const proposalPaymentInstallments = pgTable(
  'proposal_payment_installments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => proposals.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull(),
    label: text('label').notNull(),
    pct: integer('pct').notNull(),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    index('proposal_installment_proposal_idx').on(t.proposalId),
    index('proposal_installment_order_idx')
      .on(t.proposalId, t.sortOrder)
      .where(sql`${t.deletedAt} IS NULL`),
    check('proposal_installment_pct_range', sql`${t.pct} >= 0 AND ${t.pct} <= 100`),
    check('proposal_installment_sort_nonneg', sql`${t.sortOrder} >= 0`),
  ]
);

/**
 * proposal_documents — the 3rd file scope (alongside request-brief attachments
 * and conversation files). Mirrors `conversation_files` (uploader attribution +
 * private presign-GET R2 model) plus a `kind` (`terms` supplement vs `ref` doc).
 * The storage util / download action are A6.2 — this models the table only.
 * `proposalId` CASCADE; `uploadedByUserId` RESTRICT (preserve attribution).
 *
 * `r2Key` unique is NON-partial — correct here (a fresh R2 key per upload is never
 * reused, so it is not a "reusable tuple" that the soft-delete partial-unique rule
 * targets), exactly as `conversation_file_key_idx` /
 * `project_request_document_key_idx`.
 */
export const proposalDocuments = pgTable(
  'proposal_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => proposals.id, { onDelete: 'cascade' }),
    uploadedByUserId: uuid('uploaded_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kind: proposalDocumentKindEnum('kind').notNull(),
    r2Key: text('r2_key').notNull(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    uniqueIndex('proposal_document_key_idx').on(t.r2Key),
    index('proposal_document_proposal_idx').on(t.proposalId),
    index('proposal_document_uploaded_by_idx').on(t.uploadedByUserId),
  ]
);

/**
 * proposal_change_requests — a client's structured request for revisions, raised
 * against a specific proposal version. `proposalVersion` is a SNAPSHOT int (the
 * version the change was raised against), NOT an FK to a specific proposal row, so
 * the change history reads correctly after the expert resubmits v2. `proposalId`
 * CASCADE; `requestedByUserId` RESTRICT (preserve authorship).
 */
export const proposalChangeRequests = pgTable(
  'proposal_change_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => proposals.id, { onDelete: 'cascade' }),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    section: proposalChangeSectionEnum('section').notNull().default('general'),
    note: text('note').notNull(),
    proposalVersion: integer('proposal_version').notNull(),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    index('proposal_change_request_proposal_idx').on(t.proposalId),
    index('proposal_change_request_requested_by_idx').on(t.requestedByUserId),
    index('proposal_change_request_created_idx')
      .on(t.proposalId, t.createdAt)
      .where(sql`${t.deletedAt} IS NULL`),
    check('proposal_change_request_version_positive', sql`${t.proposalVersion} >= 1`),
  ]
);

// ── Relations ──────────────────────────────────────────────────────────

export const requestExpertRelationshipsRelations = relations(
  requestExpertRelationships,
  ({ one, many }) => ({
    projectRequest: one(projectRequests, {
      fields: [requestExpertRelationships.projectRequestId],
      references: [projectRequests.id],
    }),
    expertProfile: one(expertProfiles, {
      fields: [requestExpertRelationships.expertProfileId],
      references: [expertProfiles.id],
    }),
    invitedBy: one(users, {
      fields: [requestExpertRelationships.invitedByUserId],
      references: [users.id],
    }),
    expressionsOfInterest: many(expressionsOfInterest),
    proposals: many(proposals),
    // ⚠ NO `conversationMessages` / `conversationFiles` / `conversationReadStates` EDGES
    // (BAL-424). The three messaging tables no longer FK this row — they hang off
    // `conversations`, reached through the polymorphic, FK-less `conversation_contexts`
    // seam, which Drizzle's relational `with:` cannot traverse. The two reads that used
    // those edges (`projectRequestsRepository.findByIdWithRelations` and
    // `projects-inbox.ts`'s `queryPortfolioRequests`) now graft the same shape back on from
    // `conversationsRepository.latestMessagesForRelationships`. Re-adding an edge here is
    // not possible and would not be correct: a conversation can outlive, precede, and be
    // shared by more than one anchor.
  })
);

export const expressionsOfInterestRelations = relations(expressionsOfInterest, ({ one }) => ({
  relationship: one(requestExpertRelationships, {
    fields: [expressionsOfInterest.relationshipId],
    references: [requestExpertRelationships.id],
  }),
  projectRequest: one(projectRequests, {
    fields: [expressionsOfInterest.projectRequestId],
    references: [projectRequests.id],
  }),
  expertProfile: one(expertProfiles, {
    fields: [expressionsOfInterest.expertProfileId],
    references: [expertProfiles.id],
  }),
}));

export const proposalsRelations = relations(proposals, ({ one, many }) => ({
  relationship: one(requestExpertRelationships, {
    fields: [proposals.relationshipId],
    references: [requestExpertRelationships.id],
  }),
  projectRequest: one(projectRequests, {
    fields: [proposals.projectRequestId],
    references: [projectRequests.id],
  }),
  expertProfile: one(expertProfiles, {
    fields: [proposals.expertProfileId],
    references: [expertProfiles.id],
  }),
  milestones: many(proposalMilestones),
  clauses: many(proposalClauses),
  paymentInstallments: many(proposalPaymentInstallments),
  documents: many(proposalDocuments),
  changeRequests: many(proposalChangeRequests),
}));

export const proposalMilestonesRelations = relations(proposalMilestones, ({ one }) => ({
  proposal: one(proposals, {
    fields: [proposalMilestones.proposalId],
    references: [proposals.id],
  }),
}));

export const proposalClausesRelations = relations(proposalClauses, ({ one }) => ({
  proposal: one(proposals, {
    fields: [proposalClauses.proposalId],
    references: [proposals.id],
  }),
}));

export const proposalPaymentInstallmentsRelations = relations(
  proposalPaymentInstallments,
  ({ one }) => ({
    proposal: one(proposals, {
      fields: [proposalPaymentInstallments.proposalId],
      references: [proposals.id],
    }),
  })
);

export const proposalDocumentsRelations = relations(proposalDocuments, ({ one }) => ({
  proposal: one(proposals, {
    fields: [proposalDocuments.proposalId],
    references: [proposals.id],
  }),
  uploadedBy: one(users, {
    fields: [proposalDocuments.uploadedByUserId],
    references: [users.id],
  }),
}));

export const proposalChangeRequestsRelations = relations(proposalChangeRequests, ({ one }) => ({
  proposal: one(proposals, {
    fields: [proposalChangeRequests.proposalId],
    references: [proposals.id],
  }),
  requestedBy: one(users, {
    fields: [proposalChangeRequests.requestedByUserId],
    references: [users.id],
  }),
}));

// ── Type exports ───────────────────────────────────────────────────────

/** BAL-540 — the three track-decline reasons, as a union (the `RepresentationScope` pattern). */
export type RelationshipDeclineReason = (typeof relationshipDeclineReasonEnum.enumValues)[number];

export type RequestExpertRelationship = typeof requestExpertRelationships.$inferSelect;
export type NewRequestExpertRelationship = typeof requestExpertRelationships.$inferInsert;
export type ExpressionOfInterest = typeof expressionsOfInterest.$inferSelect;
export type NewExpressionOfInterest = typeof expressionsOfInterest.$inferInsert;
export type Proposal = typeof proposals.$inferSelect;
export type NewProposal = typeof proposals.$inferInsert;
export type ProposalMilestone = typeof proposalMilestones.$inferSelect;
export type NewProposalMilestone = typeof proposalMilestones.$inferInsert;
export type ProposalClause = typeof proposalClauses.$inferSelect;
export type NewProposalClause = typeof proposalClauses.$inferInsert;
export type ProposalPaymentInstallment = typeof proposalPaymentInstallments.$inferSelect;
export type NewProposalPaymentInstallment = typeof proposalPaymentInstallments.$inferInsert;
export type ProposalDocument = typeof proposalDocuments.$inferSelect;
export type NewProposalDocument = typeof proposalDocuments.$inferInsert;
export type ProposalChangeRequest = typeof proposalChangeRequests.$inferSelect;
export type NewProposalChangeRequest = typeof proposalChangeRequests.$inferInsert;
// The six conversation message/file/read-state types MOVED to `schema/conversations.ts`
// with their tables (BAL-424).
