import { pgEnum } from 'drizzle-orm/pg-core';
import { REQUEST_STARTER_ORIGINS, REQUEST_STARTER_STATUSES } from '@balo/shared/project-requests';

export const userModeEnum = pgEnum('user_mode', ['client', 'expert']);
export const userStatusEnum = pgEnum('user_status', ['active', 'inactive', 'suspended']);
export const companyRoleEnum = pgEnum('company_role', ['owner', 'admin', 'member']);
export const agencyRoleEnum = pgEnum('agency_role', ['owner', 'admin', 'expert']);
export const expertTypeEnum = pgEnum('expert_type', ['freelancer', 'agency']);
export const platformRoleEnum = pgEnum('platform_role', ['user', 'admin', 'super_admin']);
export const signupIntentEnum = pgEnum('signup_intent', ['client', 'expert']);

export const languageProficiencyEnum = pgEnum('language_proficiency', [
  'beginner',
  'intermediate',
  'advanced',
  'native',
]);

export const applicationStatusEnum = pgEnum('application_status', [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'rejected',
]);

export const consultationStatusEnum = pgEnum('consultation_status', ['confirmed', 'cancelled']);

/**
 * Request-level lifecycle. The stored, centrally-DERIVED max-progress rollup over the
 * request's live per-expert relationships (ADR-1025 / BAL-295), plus the admin-only
 * milestones no relationship can express.
 *
 * ⚠ `'closed'` (BAL-540 / ADR-1025 Amendment 1) IS APPENDED LAST, DELIBERATELY, and its
 * position is load-bearing in exactly the two ways `meetingStatusEnum`'s `'cancelled'` is:
 *
 *   1. IT MUST STAY LAST. Migration 0086 emits a BARE `ALTER TYPE … ADD VALUE 'closed'`
 *      with NO `BEFORE`/`AFTER` clause. Inserting a future label before it — or reordering
 *      this array — makes the generated SQL disagree with the deployed type's sort order.
 *      LAST is also what makes it the HIGHEST RANK for `deriveRequestStatus`'s
 *      `enumValues.indexOf` ordering (`_shared/derive-request-status.ts`).
 *   2. THE LITERAL MUST NOT APPEAR ANYWHERE ELSE IN 0086. Postgres permits `ADD VALUE`
 *      inside a transaction but forbids USING the new label in that same transaction, and
 *      drizzle wraps each migration file in one. So 0086 adds the label and NO DEFAULT, NO
 *      CHECK and NO INDEX PREDICATE names it — in particular the `status = 'closed' ⟺
 *      closed_at IS NOT NULL` coherence CHECK is an explicit FOLLOW-UP migration, and
 *      coherence until then is the `projectRequestsRepository.close()` path's job, pinned by
 *      `project-request-close.integration.test.ts`.
 *
 * ⚠ `'closed'` IS TERMINAL AND WINS OVER EVERY ROLLUP. `deriveRequestStatus` short-circuits
 * on it (rule 1) rather than relying on its rank, so a relationship advancing on a closed
 * request can never argue the request back out of it.
 */
export const projectRequestStatusEnum = pgEnum('project_request_status', [
  'draft',
  'requested',
  'exploratory_meeting_requested',
  'experts_invited',
  'eoi_submitted',
  'proposal_requested',
  'proposal_submitted',
  'accepted',
  'kickoff_approved',
  'closed',
]);
export const projectRequestSourceEnum = pgEnum('project_request_source', [
  'manual',
  'ai',
  'quickstart',
]);
export const projectRequestSendToEnum = pgEnum('project_request_send_to', ['direct', 'match']);

/**
 * Per-expert relationship status (request_expert_relationships). One row per
 * (request, expert), born at admin invite. Linear advance with a terminal
 * `declined` branch. The request-level status is the max-progress aggregate
 * across all relationships (see project-requests / request-origination).
 */
export const requestExpertRelationshipStatusEnum = pgEnum('request_expert_relationship_status', [
  'invited',
  'eoi_submitted',
  'proposal_requested',
  'proposal_submitted',
  'accepted',
  'declined',
]);

/**
 * Proposal lifecycle (A6 / BAL-287). The original minimal set
 * (`submitted`/`accepted`/`withdrawn`) plus three APPENDED values for the full
 * project-proposal model: `draft` (composer save-before-submit, written by A6.2),
 * `changes_requested` (client asked for revisions), and `resubmitted` (the OLD
 * version stamp when an expert submits a new version — the new version is a fresh
 * `submitted` row). Postgres can only APPEND enum values, so the three new labels
 * trail the originals; ordering carries no semantics (the transition map in
 * `repositories/proposals.ts` is the source of truth for legal moves).
 */
export const proposalStatusEnum = pgEnum('proposal_status', [
  'submitted',
  'accepted',
  'withdrawn',
  'draft',
  'changes_requested',
  'resubmitted',
  'declined',
]);

/**
 * BAL-540 — why a request was CLOSED. A brand-new standalone `CREATE TYPE`, so every label
 * commits atomically with the type and IS usable in the same migration (the one-transaction
 * hazard is `ALTER TYPE … ADD VALUE`-only). Nothing in 0086 uses them in a DEFAULT/CHECK
 * anyway — `close_reason` is NULL until a close happens.
 *
 * The client arm always writes `withdrawn` (they picked nothing — closing their own request
 * IS a withdrawal); the Balo arm picks one of the other three.
 */
export const projectRequestCloseReasonEnum = pgEnum('project_request_close_reason', [
  'withdrawn',
  'declined',
  'unfilled',
  'superseded',
]);

/**
 * BAL-540 / ADR-1030 — why ONE track ended. `request_closed` is the close cascade;
 * `client_declined` / `balo_declined` are a deliberate per-track decline by the client side;
 * `expert_declined` (BAL-604) is the delivering expert passing on the project
 * (`requestExpertRelationshipsRepository.passTrack`). The type was born a standalone
 * `CREATE TYPE` (migration 0086) with the first three labels.
 *
 * ⚠ `expert_declined` IS `ALTER TYPE … ADD VALUE`-BORN (migration 0110), so it IS subject to
 * the one-transaction hazard: drizzle-orm's migrator runs every pending migration in ONE
 * transaction, and a label added that way is unusable until that transaction commits. It must
 * therefore never appear in a CHECK, an index predicate or a column DEFAULT — in 0110 or in any
 * later migration (the `credit_duration_source` note below states the same rule). Literals at
 * QUERY time are always safe.
 *
 * ⚠ IT IS NOT A STATUS. `request_expert_relationship_status` keeps its single terminal
 * `declined`; this column says WHY, beside `declined_by_user_id` (WHO) and the existing
 * `declined_at` (WHEN). All three are written together, in one statement, on the
 * `→ declined` branch of `advanceRelationshipStatus`.
 */
export const relationshipDeclineReasonEnum = pgEnum('relationship_decline_reason', [
  'request_closed',
  'client_declined',
  'balo_declined',
  'expert_declined',
]);

/**
 * BAL-549 / ADR-1030 — why an expert APPLICATION was declined. A brand-new standalone
 * `CREATE TYPE`, so every label commits atomically with the type and IS usable in the same
 * migration (the one-transaction hazard is `ALTER TYPE … ADD VALUE`-only) — the
 * `project_request_close_reason` argument verbatim. Nothing in 0090 uses them in a
 * DEFAULT/CHECK/index predicate anyway: `decline_reason` is NULL until a decline happens.
 *
 * ⚠ IT IS NOT A STATUS. `application_status` keeps its existing terminal `'rejected'` (shipped
 * in migration 0000's original CREATE TYPE, already read by
 * `(apply)/expert/apply/review/page.tsx` and by BAL-551's Lookup). This column says WHY, beside
 * `decided_by_user_id` (WHO) and `decided_at` (WHEN). All four are written together, in ONE
 * statement, by `expertsRepository.decideApplication`.
 *
 * ⚠ THE STORED LABEL IS `rejected`; EVERY SURFACE SAYS "DECLINED" (orchestrator D2). That
 * divergence is DELIBERATE and DOCUMENTED — "declined" is the warmer word and is what the
 * admin UI, the applicant email, the notification event and the audit action all use. BAL-551's
 * Lookup sub-label was realigned to "application declined" in the same PR so the two staff
 * surfaces agree.
 */
export const expertDeclineReasonEnum = pgEnum('expert_decline_reason', [
  'experience_depth',
  'credentials_unverified',
  'application_incomplete',
  'not_a_fit',
]);

/**
 * Which terminal decision an `expert_application_decisions` row archives (BAL-557). Only a
 * DECLINE is archived today: `expertsRepository.reopenApplication` (`rejected → draft`) is the
 * one writer, and an approved application has no route back to `draft`. No default — the writer
 * always names it.
 */
export const expertApplicationDecisionEnum = pgEnum('expert_application_decision', ['declined']);

// ── A6 proposal model (BAL-287) ──────────────────────────────────────────

/**
 * Pricing method for a proposal / engagement. `fixed` = an agreed total split
 * into payment installments; `tm` = a deposit + billed-against-time at a rate.
 */
export const pricingMethodEnum = pgEnum('pricing_method', ['fixed', 'tm']);

/** T&M invoice cadence. */
export const proposalCadenceEnum = pgEnum('proposal_cadence', ['monthly', 'fortnightly']);

/**
 * Section a client change-request targets (the composer ChangesModal select). Mirrored by
 * `PROPOSAL_CHANGE_SECTIONS` in `@balo/shared/project-requests`, order included
 * (`proposal-change-sections-match-the-pgenum.test.ts`). APPEND-ONLY: a new value goes at the
 * END, and the migration that adds it must not use it (55P04).
 */
export const proposalChangeSectionEnum = pgEnum('proposal_change_section', [
  'general',
  'milestones',
  'pricing',
  'payment_terms',
  'timeline',
  'assumptions_exclusions',
  'terms',
]);

/**
 * Proposal-scoped attachment kind. `ref` is a reference / supporting document, and every live
 * document is one. `terms` is legacy: no writer since BAL-661, and every row was converted to
 * `ref`. The value stays because a Postgres enum value cannot be dropped in place.
 */
export const proposalDocumentKindEnum = pgEnum('proposal_document_kind', ['terms', 'ref']);

/**
 * The three typed lists a proposal carries (`proposal_clauses.kind`), copied to the engagement
 * at kickoff (`engagement_clauses.kind`). Mirrored by `PROPOSAL_CLAUSE_KINDS` in
 * `@balo/shared/project-requests`, order included
 * (`proposal-clause-kinds-match-the-pgenum.test.ts`). The order is also the reading order of
 * the lists. APPEND-ONLY.
 */
export const proposalClauseKindEnum = pgEnum('proposal_clause_kind', [
  'assumption',
  'exclusion',
  'additional_term',
]);

/**
 * BAL-611 — the lifecycle of ONE AI proposal-draft generation
 * (`schema/proposal-draft-generations.ts`).
 *
 *   pending   → the row exists; the worker has not finished. `completed_at` IS NULL.
 *   succeeded → TERMINAL. `output` holds the validated model answer.
 *   failed    → TERMINAL. `failure_reason` holds a `PROPOSAL_DRAFT_FAILURE_REASONS` literal.
 *
 * A timeout is not a label: a `pending` row past `DRAFT_DEADLINE_MS` is derived as failed when
 * it is read.
 *
 * ⚠ ENUM-LITERAL CAVEAT. The table's three biconditional CHECKs name these labels. That is safe
 * in the migration that creates this type (a standalone `CREATE TYPE`, so every label commits
 * atomically with it). A label added later by `ALTER TYPE … ADD VALUE` must not be USED in a
 * default, CHECK, index predicate or data statement in that same migration (memory
 * `reference_enum_default_same_tx_migration_hazard`). The live-row unique index predicates on
 * `deleted_at` only. APPEND-ONLY: a new label goes at the END.
 */
export const proposalDraftGenerationStatusEnum = pgEnum('proposal_draft_generation_status', [
  'pending',
  'succeeded',
  'failed',
]);

/**
 * Engagement product type — the supertype discriminator (BAL-417 / ADR-1045 §1).
 * `engagements` is a SUPERTYPE; the concrete shape lives in a 1:1 child table keyed
 * on `engagement_id`. `project` → `project_engagements`, `case` → `case_engagements`.
 * `package` and `retainer` are DECLARED-BUT-UNBUILT: no child table, no writer, no
 * reader. They exist so the seam is visible and so adding one later is a new table,
 * NOT an ALTER TYPE (which would re-open the ADD-VALUE one-tx hazard).
 *
 * Standalone CREATE TYPE → every label is usable as a DEFAULT / CHECK / index
 * predicate literal in the SAME migration (no ADD-VALUE hazard).
 */
export const engagementTypeEnum = pgEnum('engagement_type', [
  'case',
  'project',
  'package',
  'retainer',
]);

/**
 * SUPERTYPE engagement lifecycle (BAL-417). Reduced from four labels to three:
 * `pending_acceptance` was a PROJECT sub-state and moved to
 * `project_delivery_status` on `project_engagements`.
 *
 * These three are the coarse, TYPE-AGNOSTIC states every engagement product
 * shares: `active` (the engagement exists and is not terminal), `completed`,
 * `cancelled`.
 *
 * ⚠ `active` HERE DOES NOT MEAN "MUTABLE". For a project, mutability is
 * `project_engagements.delivery_status = 'active'` — a project awaiting client
 * acceptance is `active` on this column and MUST NOT accept milestone writes.
 * `lockActiveEngagement` performs that second check; never re-derive it from this
 * column alone.
 *
 * ⚠ SHRINKING this enum required a hand-written DROP TYPE / CREATE TYPE block in
 * migration 0055 (drizzle's generated block omits the DROP DEFAULT / SET DEFAULT
 * pair and fails on an EMPTY database). See 0055's header comment.
 */
export const engagementStatusEnum = pgEnum('engagement_status', [
  'active',
  'completed',
  'cancelled',
]);

/**
 * PROJECT delivery lifecycle (BAL-330, relocated to `project_engagements` by
 * BAL-417). This is the FINE-GRAINED SSOT for a project's state; the supertype's
 * `engagement_status` is its COARSE PROJECTION (`active|pending_acceptance` →
 * `active`; `completed` → `completed`; `cancelled` → `cancelled`), written by the
 * same transaction via `projectDeliveryToEngagementStatus`.
 *
 * ⚠ The coarse projection is NOT sufficient for "may this engagement be mutated?".
 * `lockActiveEngagement` reads THIS column for a project (see
 * repositories/_shared/engagement-lock.ts) — a project in `pending_acceptance` is
 * `active` on the parent but is NOT mutable.
 *
 * The four labels are deliberately IDENTICAL to the pre-BAL-417
 * `engagement_status` labels so `PROJECT_DELIVERY_TRANSITIONS` and every delivery
 * surface's status switch survive the split as a FIELD-SOURCE change, not a
 * semantics change.
 */
export const projectDeliveryStatusEnum = pgEnum('project_delivery_status', [
  'active',
  'pending_acceptance',
  'completed',
  'cancelled',
]);

/**
 * Why a case was closed (BAL-417). `resolved` = a client-side member closed it
 * deliberately (`closed_by_user_id` NOT NULL). `auto_inactive` = the BAL-572
 * inactivity sweep closed it (`closed_by_user_id` NULL — no human actor; the
 * ADR-1030 system-actor attribution exemption, same ruling as BAL-387).
 * Enforced by CHECK `case_engagement_close_coherent`.
 */
export const caseCloseReasonEnum = pgEnum('case_close_reason', ['resolved', 'auto_inactive']);

/**
 * Delivery milestone lifecycle (BAL-330). Standalone `CREATE TYPE` — all values
 * commit atomically with the type, so `DEFAULT 'pending'` is safe in the same
 * migration (no ADD-VALUE one-tx hazard).
 */
export const engagementMilestoneStatusEnum = pgEnum('engagement_milestone_status', [
  'pending',
  'in_progress',
  'completed',
]);

/**
 * Change-order lifecycle on a live project. Standalone `CREATE TYPE`, so every value
 * commits with the type (no ADD-VALUE one-tx hazard).
 *
 *   requested → draft | declined (an answer without a change order)
 *   draft     → sent | withdrawn | requested (a discarded request-origin draft)
 *   sent      → approved | declined | withdrawn
 *
 * `approved`, `declined` and `withdrawn` are terminal. The transition map lives in
 * `engagementChangeOrdersRepository`.
 */
export const engagementChangeOrderStatusEnum = pgEnum('engagement_change_order_status', [
  'requested',
  'draft',
  'sent',
  'approved',
  'declined',
  'withdrawn',
]);

/** What one change-order line does to a milestone. Standalone `CREATE TYPE`. */
export const engagementChangeOrderLineOpEnum = pgEnum('engagement_change_order_line_op', [
  'add',
  'edit',
  'remove',
]);

/**
 * How an engagement's completion was accepted: by the `client`, or by the D7
 * auto-accept sweep (`auto`). NULL until the engagement reaches `completed`.
 */
export const engagementAcceptanceMethodEnum = pgEnum('engagement_acceptance_method', [
  'client',
  'auto',
]);

// ── Domain auto-join (BAL-344 / ADR-1031) ────────────────────────────────

/**
 * Party kind a domain mapping points at. Polymorphic target for
 * `party_domains.party_id` — `company` is the only value written this ticket;
 * `agency` is reserved (capture is party-agnostic) for a future agency-creation
 * seam.
 */
export const partyTypeEnum = pgEnum('party_type', ['company', 'agency']);

/**
 * How a `party_domains` row was created. `auto_captured` = derived from a
 * creator's verified corporate email at party creation; `admin_added` = manual
 * admin path (future). No column default — every writer states it explicitly.
 */
export const partyDomainSourceEnum = pgEnum('party_domain_source', [
  'auto_captured',
  'admin_added',
]);

// ── Domain auto-join match engine (BAL-345 / ADR-1031) ───────────────────

/**
 * How a party (company/agency) admits users whose verified email domain matches
 * a `party_domains` row. `auto` = create the membership immediately; `request` =
 * file a pending `party_join_requests` row an admin approves; `off` = do nothing.
 * Standalone `CREATE TYPE` — all values commit atomically with the type, so using
 * a value as a column DEFAULT in the same migration is safe.
 */
export const domainJoinModeEnum = pgEnum('domain_join_mode', ['auto', 'request', 'off']);

/**
 * Who is authoritative over a party's membership. `balo` = Balo's own join engine
 * governs membership (the only value the v1 engine acts on); `directory` = an
 * external directory (SCIM/SSO) owns membership and the engine stands down.
 */
export const membershipAuthorityEnum = pgEnum('membership_authority', ['balo', 'directory']);

/**
 * How a membership row (company_members / agency_members) originated.
 * `personal_workspace` = the auto-created workspace at signup (the ONLY existing
 * writer today); `invite` = future explicit invitation acceptance; `domain_match`
 * = BAL-345 auto-join OR an approved join request; `owner` = future founding owner
 * of a non-personal org. Standalone `CREATE TYPE` → safe as a column DEFAULT in
 * the same migration.
 */
export const joinMethodEnum = pgEnum('join_method', [
  'personal_workspace',
  'invite',
  'domain_match',
  'owner',
]);

/**
 * Lifecycle of a `party_join_requests` row. `pending` is the only non-terminal
 * status; `approved`/`declined`/`withdrawn` are terminal. Standalone `CREATE TYPE`
 * → the value `'pending'` is safe as a column DEFAULT and as a partial-index
 * predicate literal in the same migration. Ordering carries no semantics — the
 * transition map in `repositories/party-join-requests.ts` is the source of truth.
 */
export const partyJoinRequestStatusEnum = pgEnum('party_join_request_status', [
  'pending',
  'approved',
  'declined',
  'withdrawn',
]);

// ── Client Credit System (BAL-376 / ADR-1040) ────────────────────────────
//
// All FIVE enums below are standalone `CREATE TYPE`s (never `ALTER TYPE ... ADD
// VALUE`), so every value commits atomically with the type. Using a value as a
// column DEFAULT (`'notify_only'`, `'active'`) or as a partial-index predicate
// literal (`credit_holds` active-holds index) is SAFE in the SAME migration — the
// enum-default-same-txn hazard (memory `reference_enum_default_same_tx_migration_hazard`)
// applies ONLY to ADD-VALUE, which none of these are (plan Decision 5).

/**
 * A wallet's behaviour when its balance crosses the low-balance threshold.
 * `auto_topup` = reload off the stored mandate, AND allow overdraft grace (a
 * client who has consented to unattended reloads has consented to being carried
 * past zero on the same card); `keep_going` = allow overdraft grace, no reload;
 * `notify_only` = neither (the safe default — a brand-new wallet has no
 * card/mandate and therefore cannot auto-top-up).
 *
 * ⚠ BAL-523 — THE GRACE HALF OF THAT RULE IS NOW ENFORCED, not aspirational. Until BAL-523 the
 * money path read the mandate alone and this docblock was the only place the rule existed. Grace
 * ENTRY is now decided by walletAllowsOverdraftGrace (@balo/shared/credit), whose card-backed
 * allow-list is exactly {`auto_topup`, `keep_going`} — the two values this docblock grants grace
 * to. ⚠ R9: the predicate is CALLED once per metering pass in `meterSessionToNow`, which
 * snapshots the answer into `MeterParams.overdraftGraceAllowed`; `applyActiveTick` reads that
 * flag rather than calling it. The invariant lives in
 * packages/db/src/invariants/overdraft-grace-requires-card-backed-mode.test.ts.
 *
 * ⚠ The `open()` connect gate is NOT gated on this enum — deliberately, see the ⚠ BAL-523 note
 * on `creditSessionsRepository.open`. SETTLEMENT is not gated on it either (the asymmetry, see
 * `walletAllowsOverdraftGrace`'s docblock).
 */
export const lowBalanceModeEnum = pgEnum('low_balance_mode', [
  'auto_topup',
  'keep_going',
  'notify_only',
]);

/**
 * The coarse ledger bucket. `entry_type` is the category; `reason` (below) is the
 * granular sub-type. Both are stated explicitly by the driver — no column default.
 */
export const creditEntryTypeEnum = pgEnum('credit_entry_type', [
  'purchase',
  'consume',
  'refund',
  'expiry',
  'adjustment',
]);

/**
 * The granular ledger "why" (full set per ADR-1040, incl. promo). Maps onto
 * `credit_entry_type` (documented in the reason→entry_type table in the plan):
 * manual_purchase/auto_topup/overdraft_settlement → purchase; session_consume →
 * consume; dormancy_expiry → expiry; promo/adjustment → adjustment; topup_refund →
 * refund. Only session_consume + overdraft_settlement write a member-attributed audit row.
 *
 * APPEND-ONLY. `topup_refund` (BAL-714) arrived by `ALTER TYPE … ADD VALUE`: no default,
 * CHECK or index predicate names it, so the migration that adds it never uses it (55P04).
 */
export const creditLedgerReasonEnum = pgEnum('credit_ledger_reason', [
  'manual_purchase',
  'auto_topup',
  'overdraft_settlement',
  'session_consume',
  'dormancy_expiry',
  'promo',
  'adjustment',
  // BAL-714 — the credit portion of one Stripe refund of a cash-in charge (entry_type `refund`).
  'topup_refund',
]);

/**
 * Hold (reservation) lifecycle. `active` (default) reserves available balance;
 * `settled`/`released` are terminal. Standalone `CREATE TYPE` → the `'active'`
 * literal is safe in the `credit_holds` partial-index predicate.
 */
export const creditHoldStatusEnum = pgEnum('credit_hold_status', ['active', 'settled', 'released']);

/**
 * FX display-quote currencies (presentation only). NEVER referenced by any
 * balance/settlement path — display rates are last-write-wins per pair and never
 * enter balance math (invariant #8).
 */
export const fxDisplayQuoteEnum = pgEnum('fx_display_quote', ['GBP', 'EUR', 'USD']);

// ── Promo codes (BAL-384 / ADR-1042) ──────────────────────────────────────

/**
 * Promo-code admin lifecycle (BAL-384). ONLY the admin-controlled state:
 * `active` (mintable/redeemable, subject to window + cap) vs `deactivated`
 * (admin turned it off). `expired` / `exhausted` / `scheduled` are DERIVED at
 * read time from valid_until / redeemed_count / valid_from — never stored (a
 * stored `expired` would need a sweep job, out of scope, and duplicate
 * valid_until). Standalone CREATE TYPE → the `default('active')` in the same
 * migration is SAFE (the enum-default-same-txn hazard applies ONLY to ALTER TYPE
 * ADD VALUE, memory reference_enum_default_same_tx_migration_hazard).
 */
export const promoCodeStatusEnum = pgEnum('promo_code_status', ['active', 'deactivated']);

// ── Stripe provider layer (BAL-382) ──────────────────────────────────────

/**
 * Off-session mandate lifecycle (BAL-382 / Decision B). Standalone `CREATE TYPE`, but
 * the column that uses it (`credit_wallets.mandate_status`) is NULLABLE with NO default,
 * so no enum literal ever appears inside a `DEFAULT` in the same migration txn as the
 * `CREATE TYPE` — this deliberately sidesteps the enum-default-same-txn migration hazard
 * (memory `reference_enum_default_same_tx_migration_hazard`), so no `::text::enum` cast
 * fix is needed. Lifecycle: `null` (no mandate ever attempted) → `pending` (createSetupIntent)
 * → `active` (setup_intent.succeeded) or `failed` (setup_intent.setup_failed);
 * `requires_action` is reserved for a future SCA-during-setup surface. Ordering carries no
 * semantics.
 */
export const mandateStatusEnum = pgEnum('mandate_status', [
  'pending',
  'active',
  'requires_action',
  'failed',
]);

// ── Session consume & overdraft (BAL-378 / ADR-1040 Lane 2) ────────────────
//
// All FOUR enums below are standalone `CREATE TYPE`s (never `ALTER TYPE ... ADD
// VALUE`), so every value commits atomically with the type. Using a value as a
// column DEFAULT (`'pending'`, `'not_required'`, `'open'`) or as a partial-index
// predicate literal (`credit_sessions` meter/settling indexes; `credit_receivables`
// company-open index) is SAFE in the SAME migration — the enum-default-same-txn
// hazard (memory `reference_enum_default_same_tx_migration_hazard`) applies ONLY to
// ADD-VALUE, which none of these are (plan §4 / Decision 5).

/**
 * The credit-session (billing envelope) lifecycle. Default `pending` (opened + hold
 * placed, not yet connected). `active` = metering; `grace` = card-backed overdraft
 * after the balance hit zero WITH a mandate; `wrapped` = the ONE warm pause (ceiling
 * hit, 30-min grace bound, or no-mandate balance-used); `ended` = terminated (→ settle);
 * `cancelled` = a pending session that never connected. Ordering carries no semantics —
 * `repositories/credit-sessions.ts` holds the legal-transition source of truth.
 */
export const creditSessionStatusEnum = pgEnum('credit_session_status', [
  'pending',
  'active',
  'grace',
  'wrapped',
  'ended',
  'cancelled',
]);

/**
 * Settlement outcome for a session's terminal overdraft. Default `not_required` (no
 * overdraft, or not yet ended). `processing` = an off-session charge is in flight;
 * `settled` = the overdraft credit landed (webhook); `failed` = hard decline / async
 * payment_failed (→ receivable + soft hold); `requires_action` = SCA could not complete
 * off-session (→ receivable, recovery). Set at `end` / by the settlement webhook.
 */
export const creditSettlementStatusEnum = pgEnum('credit_settlement_status', [
  'not_required',
  'processing',
  'settled',
  'failed',
  'requires_action',
]);

/**
 * Receivable lifecycle. Default `open` (an unrecovered overdraft; the company is
 * soft-held while ANY open receivable exists — derived, not a column). `cleared` = the
 * overdraft was later settled (webhook) or written down by ops; `written_off` = a future
 * ops write-off. Ordering carries no semantics.
 */
export const creditReceivableStatusEnum = pgEnum('credit_receivable_status', [
  'open',
  'cleared',
  'written_off',
]);

/**
 * Why a receivable was opened. No column default — the writer states it: a hard/async
 * decline (`settlement_declined`) vs an SCA that could not complete off-session
 * (`settlement_requires_action`, which carries a recoverable PaymentIntent).
 */
export const creditReceivableReasonEnum = pgEnum('credit_receivable_reason', [
  'settlement_declined',
  'settlement_requires_action',
]);

// ── Case consultation billing slice (BAL-399 / ADR-1043) ───────────────────
//
// All THREE enums below are standalone `CREATE TYPE`s (never `ALTER TYPE ... ADD
// VALUE`), so every value commits atomically with the type. Two of them are used as
// column DEFAULTs — `credit_duration_source` DEFAULT 'live_capture' (credit_sessions)
// and `expert_payout_record_status` DEFAULT 'recorded' (expert_payout_records). Per the
// BAL-399 plan directive, the generated migration hand-casts BOTH defaults
// `::text::<enum>` (memory `reference_enum_default_same_tx_migration_hazard`) as a
// defensive measure for the from-scratch single-transaction migration run. The cast is
// semantically identical to the bare literal, so it is a safe no-op even though — as the
// BAL-378 enums above note — the enum-default-same-txn hazard strictly applies only to
// ADD-VALUE. `credit_finalization_path` has NO column default (every writer states the
// path), so it needs no cast.

/**
 * How a session's billable duration is established.
 *  `live_capture` → wall-clock metering (BAL-378) finalizes at hang-up.
 *  `external`     → held on an outside tool / bot failed; duration settled later via BAL-133.
 *  `presence`     → BAL-412 (ADR-1044 §7): the session's FINAL billable duration is
 *                   established from `meeting_presence` at settlement, with the 15-minute
 *                   billing floor applied. **Metered live exactly like `live_capture`** —
 *                   `findMeterable` includes it and the per-minute tick loop runs, because
 *                   the in-call balance panel, the grace/ceiling state machine and the
 *                   one-shot low/near-wrap notices are all tick-driven. What differs is only
 *                   how the TERMINAL figure is fixed: `settleFromPresence` tops the ticks up
 *                   to the floored figure over the SAME tick-sequence idempotency scheme.
 *                   Set at `open`, immutable, like the other two.
 *
 * ⚠ BAL-412 ADDED `'presence'` VIA `ALTER TYPE … ADD VALUE` (migration 0071), so the label is
 * subject to the one-transaction hazard — and drizzle-orm's migrator runs **every pending
 * migration in ONE transaction** (`pg-core/dialect.js`'s `migrate`), so on a FROM-SCRATCH run
 * that is every migration file, not just 0071. THE LABEL THEREFORE APPEARS IN NO INDEX
 * PREDICATE AND NO CHECK, in 0071 or in any later migration. The
 * `credit_sessions_presence_unsettled_idx` partial index carries `duration_source` as a KEY
 * COLUMN with a `billing_finalized_at IS NULL AND deleted_at IS NULL` predicate for exactly
 * this reason — see that index's comment on `schema/credit-sessions.ts`. Enum literals at
 * QUERY time are always safe; the restriction is index predicates, CHECKs and column defaults.
 *
 * ⚠ NO COLUMN DEFAULT MOVES. `credit_sessions.duration_source` keeps `DEFAULT 'live_capture'`
 * (an OLD label), so the default-to-a-just-added-value hazard (memory
 * `reference_enum_default_same_tx_migration_hazard`) does not arise.
 */
export const creditDurationSourceEnum = pgEnum('credit_duration_source', [
  'live_capture',
  'external',
  'presence',
]);

/**
 * Which path produced the finalized billing figure (recap-facing). No column default —
 * the writer states it: `live_capture` (wall-clock hang-up), `confirmed` / `disputed` /
 * `auto_confirmed` (the external BAL-133 duration-settlement paths), `presence` (BAL-412's
 * `meeting_presence`-derived settlement with the ADR-1044 §7 floor).
 *
 * ⚠ `'presence'` IS ALSO AN `ADD VALUE` LABEL (migration 0071) — same rule as
 * `credit_duration_source` above: it appears in no index predicate, no CHECK and no default.
 * This type has never had a column default (every writer states the path), so the cast the
 * BAL-399 note below describes is not needed for it.
 */
export const creditFinalizationPathEnum = pgEnum('credit_finalization_path', [
  'live_capture',
  'confirmed',
  'disputed',
  'auto_confirmed',
  'presence',
]);

/**
 * BAL-412 (ADR-1044 §7) — HOW A PRESENCE SETTLEMENT RESOLVED. Four shapes, and they are NOT
 * redundant with `meeting_outcome`:
 *
 *   `held`           → both sides present. Outcome `completed`. Billed
 *                      `ceil(max(expert-present, floor))`.
 *   `no_show_client` → expert present ≥ the floor, no client-side participant EVER arrived.
 *                      Outcome `no_show_client`. Billed the floor **FLAT** — the floor is the
 *                      WHOLE charge, not a minimum: an expert who waits 40 minutes bills 15,
 *                      and accrues 15 (owner ruling, 2026-08-21). The expert's excess wait is
 *                      deliberately not billed to a client who never arrived.
 *   `missed_call`    → the expert never joined. Outcome `missed_call`. ZERO, hold released.
 *   `abandoned_wait` → the expert joined, waited, and left BELOW the floor with no client
 *                      ever present (decision D2). ZERO, hold released.
 *
 * ⚠⚠ THE LAST TWO ARE WHY THIS TYPE EXISTS. `meeting_outcome` has only three labels and
 * **BAL-412 mints no fourth** — an `abandoned_wait` therefore lands on the meeting row as
 * `completed` with a zero settlement, which is indistinguishable from a `missed_call` (also
 * zero) and from a genuine completed call on `meetings.outcome` alone. "Never joined" vs
 * "joined and gave up" survives settlement ONLY on `credit_sessions.settlement_shape`.
 *
 * Standalone `CREATE TYPE` (never `ALTER TYPE … ADD VALUE`), so every label commits
 * atomically WITH the type and the one-transaction hazard cannot apply. No column default —
 * the column is NULL for any session never settled from presence.
 */
export const creditSettlementShapeEnum = pgEnum('credit_settlement_shape', [
  'held',
  'no_show_client',
  'missed_call',
  'abandoned_wait',
]);

/**
 * BAL-474 (ADR-1040 Amendment 7 §C, plan AD-5) — WHO OPENED a credit session.
 *
 *   `client` — a client company member acted: BAL-466's admission (and every row written before
 *              BAL-474, which is why it is the column default).
 *   `guest`  — a client-side, EMAIL-invited guest's admission opened it, ON BEHALF of the booker
 *              (`initiating_member_id` is the booker; the guest holds no `CONSUME_CREDITS`).
 *   `system` — a terminal path (the lifecycle sweep, a human End) or the durability backstop
 *              opened it — and settled it in the same transaction — ON BEHALF of the booker; or
 *              BILLING STARTED (BAL-474 Rule A: the presence seam and the meter-sweep pass open a
 *              session, audited `trigger: 'billing_start'`, when the expert and a client-side
 *              participant are together at or after the scheduled start and none exists). At billing
 *              start `initiating_member_id` is the earliest-joined client member who is PRESENT and still
 *              a live member of the company, falling back to the booker.
 *
 * The two on-behalf labels always carry a `credit_session.opened_on_behalf` audit row written in
 * the opening transaction; the booker is attribution only (D4), and booker-addressed notices on
 * such a session are gated on the booker's CURRENT membership (D5.7).
 *
 * Standalone `CREATE TYPE` (never `ALTER TYPE … ADD VALUE`), so every label commits atomically
 * WITH the type and the `DEFAULT 'client'` is usable in the same from-scratch migrator
 * transaction (the one-transaction hazard applies only to ADD VALUE). Restated in
 * `@balo/shared/credit` as `CREDIT_SESSION_OPENED_BY`, pinned — same set, same order — by
 * `invariants/credit-session-opened-by-labels.test.ts`. APPEND ONLY.
 */
export const creditSessionOpenedByEnum = pgEnum('credit_session_opened_by', [
  'client',
  'guest',
  'system',
]);

/**
 * Expert payout obligation lifecycle. `recorded` (default) = obligation booked (BAL-399).
 * `disbursing` / `paid` / `failed` are RESERVED for the future Airwallex payout-run
 * (BAL-202/203) — BAL-399 only ever writes `recorded`. Ordering carries no semantics.
 */
export const expertPayoutRecordStatusEnum = pgEnum('expert_payout_record_status', [
  'recorded',
  'disbursing',
  'paid',
  'failed',
]);

// ── Action items — first-class model (BAL-391 / ADR-1043) ──────────────────
//
// All THREE enums below are standalone `CREATE TYPE`s (never `ALTER TYPE ... ADD
// VALUE`), so every value commits atomically with the type. Using a value as a
// column DEFAULT (`'open'`) in the SAME migration is SAFE — the enum-default-same-txn
// hazard (memory `reference_enum_default_same_tx_migration_hazard`) applies ONLY to
// ADD-VALUE, which none of these are.

/** BAL-391 (ADR-1043) — action-item status. Standalone CREATE TYPE → default('open') safe. */
export const actionItemStatusEnum = pgEnum('action_item_status', ['open', 'done']);

/** BAL-391 — how the item was produced. 'ai_extracted' = pipeline (BAL-387); 'manual' = user add. */
export const actionItemSourceEnum = pgEnum('action_item_source', ['ai_extracted', 'manual']);

/**
 * BAL-391 — which SIDE of the engagement owns the item. null column value = unassigned.
 * Maps 1:1 to the engagement's concrete companyId (client) / expertProfileId (expert).
 */
export const actionItemAssigneePartyEnum = pgEnum('action_item_assignee_party', [
  'client',
  'expert',
]);

// ── Transcript pipeline (BAL-387 / ADR-1013 + ADR-1043) ────────────────────
//
// All THREE enums below are standalone `CREATE TYPE`s (never `ALTER TYPE ... ADD
// VALUE`), so every value commits atomically with the type. The ONLY value used as a
// column DEFAULT is `transcript_status` `'processing'` (on `transcripts.status`), which
// is SAFE in the SAME migration — the enum-default-same-txn hazard (memory
// `reference_enum_default_same_tx_migration_hazard`) applies ONLY to ADD-VALUE, which
// none of these are. NONE appears in an index predicate — every transcript partial index
// predicates on `deleted_at`/`meeting_id` only (the ADD-VALUE house rule).

/**
 * BAL-387 — the capture vendor a transcript was normalized FROM. `daily_deepgram` =
 * Balo Video's native Daily+Deepgram capture (speaker attribution via authenticated
 * `user_id`); `recall` = a Recall bot at an external venue (name-diarization). No column
 * default — every writer states the vendor explicitly.
 */
export const transcriptVendorEnum = pgEnum('transcript_vendor', ['daily_deepgram', 'recall']);

/**
 * BAL-387 — coarse transcript lifecycle. Default `processing` (raw persisted, pipeline
 * stages still running); `ready` = recap published; `failed` = a stage exhausted its
 * retries. Ordering carries no semantics — the pipeline's stage gates are the source of
 * truth for progress.
 */
export const transcriptStatusEnum = pgEnum('transcript_status', ['processing', 'ready', 'failed']);

/**
 * BAL-387 — which LLM-derived artifact a `transcript_artifacts` row holds. `cleaned` =
 * disfluency/ASR-normalized full text; `summary` = the concise recap. Raw is artifact #1
 * (the `transcripts.canonical` jsonb), not a `transcript_artifacts` kind. No column
 * default — every writer states the kind explicitly.
 */
export const transcriptArtifactKindEnum = pgEnum('transcript_artifact_kind', [
  'cleaned',
  'summary',
]);

// ── Meetings primitive (BAL-418 / ADR-1045 §2/§3/§6 + ADR-1043 §1/§2) ──────
//
// All four enums below were created by 0056 as standalone `CREATE TYPE`s, so every label
// they were BORN with commits atomically with the type. Using such a label as a column
// DEFAULT (`meetings.status = 'scheduled'`) or inside a CHECK (`meeting_outcome_requires_ended`,
// `meeting_context_admin_no_id`) in the SAME migration is SAFE — the enum-default-same-txn
// hazard (memory `reference_enum_default_same_tx_migration_hazard`) applies ONLY to
// ADD-VALUE. NONE appears in an INDEX PREDICATE (the house rule at `action-items.ts` /
// `transcripts.ts`).
//
// ⚠ ONE EXCEPTION, ADDED BY BAL-428: `meeting_status` gained `'cancelled'` through a bare
// `ALTER TYPE … ADD VALUE` in migration 0059. That label is therefore subject to the
// one-transaction hazard, and 0059 obeys it — see `meetingStatusEnum` below.

/**
 * BAL-134's meeting lifecycle (BAL-418 creates it; BAL-134 owns the transitions).
 * scheduled → waiting_for_participants → in_progress → ended, plus the terminal
 * `cancelled` (BAL-428).
 * WHY THE END-REASON IS NOT HERE: `missed_call` / `no_show_client` are *why* a meeting
 * ended, not a lifecycle state — BAL-134's own `meeting_ended` analytic already
 * carries `outcome`. See `meetingOutcomeEnum`.
 *
 * ⚠ `'cancelled'` (BAL-428 decision, Option C) IS APPENDED LAST, DELIBERATELY, and its
 * position is load-bearing in two ways:
 *
 *   1. IT MUST STAY LAST. Migration 0059 emits a BARE `ALTER TYPE … ADD VALUE 'cancelled'`
 *      with NO `BEFORE`/`AFTER` clause. Inserting a future label before it — or reordering
 *      this array — makes the generated SQL disagree with the deployed type's sort order.
 *   2. THE LITERAL MUST NOT APPEAR ANYWHERE ELSE IN 0059. Postgres permits `ADD VALUE`
 *      inside a transaction but forbids USING the new label in that same transaction, and
 *      drizzle wraps each migration file in one. So 0059 adds the label and nothing else
 *      touches it: `meeting_outcome_requires_ended` is NOT rewritten, and NO CHECK
 *      constraining the cancel transition is added there.
 *
 * WHY A LABEL RATHER THAN A `cancelled_at` COLUMN (BAL-428 F3): a nullable timestamp would
 * leave a dead meeting sitting at `status='scheduled'`, forcing EVERY future status reader
 * to remember an extra predicate. With the label,
 * `consultationTimestampsForEngagements`'s `status IN ('scheduled',
 * 'waiting_for_participants')` filter and `meeting_status_scheduled_start_idx` exclude a
 * cancelled meeting with ZERO code change. `status='ended' + outcome='cancelled'` was
 * rejected too — it overloads `ended` and reaches into BAL-412/BAL-134 semantics.
 *
 * ⚠⚠ EVERY `ADD VALUE` ON THIS TYPE MUST SWEEP THE READERS THAT BRANCH ON A LABEL, NOT JUST
 * THE WRITERS. "Zero code change" above is true of the two FILTERS named there; it is NOT
 * true of code that enumerates states. The readers that had to be revisited for `cancelled`,
 * and that the next label must be checked against:
 *
 *   · `repositories/_shared/consultation-projection.ts` — `consultationStatusForMeeting`
 *     maps the lifecycle onto `confirmed | cancelled`. A new label defaults to `confirmed`
 *     (it BLOCKS the slot). Confirm that is right for the label, or add a case.
 *   · `repositories/meetings.ts` — `cancel()` and `updateSchedule()` both gate on an
 *     explicit status set. A new pre-terminal label almost certainly belongs in
 *     `updateSchedule`'s `inArray([...])`.
 *   · `repositories/meeting-presence.ts` — `resolveClockCeiling` treats ONLY `ended` as
 *     supplying a ceiling; every other status measures to the wall clock. Read its
 *     `'cancelled'` residual paragraph before adding a terminal label.
 *   · `repositories/meeting-contexts.ts` — `consultationTimestampsForEngagements` names
 *     `scheduled | waiting_for_participants` (upcoming) and `ended`+`completed` (delivered).
 *     The "ZERO code change" exclusion above is PINNED as of BAL-425 by 'a CANCELLED future
 *     meeting is NOT upcoming' and composition case 7 in
 *     `repositories/meeting-contexts.integration.test.ts` — a new label that should also be
 *     excluded needs a sibling case there, not just a reading of this list. Its THIRD anchor,
 *     `lastSchedulingActivityAt` (BAL-572), is STATUS-BLIND on purpose: it reads the meeting's
 *     booked / rescheduled / cancelled audit rows whatever the status, so a new label needs no
 *     change there.
 *   · `repositories/_shared/consultation-count.ts` — the PUBLIC "sessions" stat, gated on
 *     `ended` + `outcome='completed'`.
 *
 * ── BAL-134 HAS LANDED: THE WRITERS THIS LIST MUST NOW ALSO SWEEP ─────────────────────
 *
 * BAL-134 owns the transition map, and `cancelled` is a terminal state to it. The four new
 * `meetingsRepository` methods each gate on an EXPLICIT status set, so a future label must
 * be checked against every one of them — none of them defaults a label into a bucket:
 *
 *   · `listLifecycleCandidates` — the sweep's candidate scan takes its `statuses` from the
 *     CALLER (`apps/api`'s lifecycle sweep passes the three non-terminal labels). A new
 *     PRE-TERMINAL label is therefore invisible to the sweep — and so unterminable — until
 *     that caller names it. Nothing here fails; the meeting simply never gets evaluated.
 *   · `markWaitingForParticipants` — CAS from `scheduled` only.
 *   · `markInProgress` — CAS from (`scheduled`, `waiting_for_participants`).
 *   · `endMeeting` — CAS from "NOT IN (`ended`, `cancelled`)", i.e. the ONE method written
 *     as an EXCLUSION rather than an inclusion. A new TERMINAL label must be added to that
 *     exclusion or `endMeeting` will happily re-end a meeting already in it.
 *
 * And the reader `resolveClockCeiling` (above) now genuinely reaches its `ended` + `ended_at`
 * branch for the first time, because `endMeeting` stamps `ended_at` in the SAME statement
 * that sets `status='ended'` — the residual that reader's docblock assigned to BAL-134.
 */
export const meetingStatusEnum = pgEnum('meeting_status', [
  'scheduled',
  'waiting_for_participants',
  'in_progress',
  'ended',
  'cancelled',
]);

/**
 * WHY a meeting ended. NULL unless `status = 'ended'` (CHECK `meeting_outcome_requires_ended`).
 * `completed` = it happened. `no_show_client` = expert present, no client-side participant ever
 * arrived (BAL-412 settles this). `missed_call` = the expert never joined (BAL-134, 2026-07-31).
 * `venue_unavailable` = the meeting's call room was never ready, so nobody could join (BAL-581's
 * fifth system rule). ⚠ Added by `ALTER TYPE … ADD VALUE` in 0101 — never name it in a CHECK,
 * DEFAULT or index predicate in the same migrate batch.
 * `no_answer` = a Call now ring that nobody answered, declined or the caller stopped, on a
 * meeting the ring created (BAL-649's seventh system rule). Nothing was delivered and nothing
 * bills: the meeting's `consultations` projection is cancelled in the same transaction, so the
 * expert's slot is released. ⚠ Added by `ALTER TYPE … ADD VALUE` in 0125 — the same prohibition
 * as `venue_unavailable`.
 *
 * Readers that branch on this label: `meetingRingsRepository.endRing` / `endNoAnswerMeeting`
 * (its only writers), `creditSessionsRepository.findSessionlessEndedCaseMeetings` (excludes it —
 * a call that never connected has nothing to settle), and `_shared/consultation-count.ts` (counts
 * `completed` only, so it needs no change).
 */
export const meetingOutcomeEnum = pgEnum('meeting_outcome', [
  'completed',
  'no_show_client',
  'missed_call',
  'venue_unavailable',
  'no_answer',
]);

/**
 * BAL-134 / ADR-1049 — WHO ended the meeting. NULL unless `status = 'ended'` (CHECK
 * `meeting_ended_by_requires_ended`). ORTHOGONAL to `meeting_outcome`, which says WHY:
 * ADR-1049's four-path taxonomy (plus the fifth, "abandoned wait", and the sixth, "venue
 * unavailable") crosses the two axes, and neither derives from the other.
 *
 *   `client_principal` — a client-side holder pressed End (D6: the membership arm of
 *                        `canEndMeeting`, resolved through `CONSUME_CREDITS` on the booking
 *                        company — the party whose money is being spent may stop the spend).
 *   `expert_host`      — the delivering expert (or their agency owner/admin) pressed End
 *                        (D7: `hasEngagementCapability(HOST_MEETINGS)`, ADR-1046).
 *   `system_idle`      — NOBODY pressed anything. The lifecycle sweep terminated the meeting
 *                        under one of the six SYSTEM rules (idle end, overrun stop, no-show,
 *                        missed call, abandoned wait, venue unavailable). ⚠ ONE LABEL FOR ALL SIX,
 *                        deliberately: which system rule fired is carried by `outcome`
 *                        (`completed` / `no_show_client` / `missed_call` / `venue_unavailable`
 *                        / NULL for an abandoned wait) and by the analytics event, so splitting
 *                        this axis would encode the same fact twice and let the two disagree.
 *                        `idle_end` and `overrun_stop` share `outcome='completed'`; the
 *                        `meeting.ended` audit row's `terminalRule` tells them apart.
 *
 * ⚠ WHY THE HUMAN PATHS CARRY NO `outcome` (D5). ADR-1049: "the ender never sets the
 * outcome" — BAL-412 resolves it from `meeting_presence`. `meeting_outcome_requires_ended`
 * is ONE-DIRECTIONAL (`outcome ⇒ ended`), so `ended` + `outcome IS NULL` is legal and is
 * exactly what a human end writes. The four system-terminated paths ARE DEFINED BY their
 * outcome (`completed` / `no_show_client` / `missed_call` / `venue_unavailable`) in ADR-1049's
 * own table, so the sweep writes it.
 *
 * ⚠ NULLABLE, AND THAT IS NOT A GAP. Every meeting that has NOT ended has no ender, and a
 * meeting that ends is stamped in the SAME statement that sets `status='ended'`
 * (`meetingsRepository.endMeeting`) — so `ended` with a NULL `ended_by` is unreachable
 * through the write path, while remaining representable for the rows migration 0066 found
 * already `ended`. Making the column NOT NULL would have required inventing an ender for
 * those rows, which is the "attribution column with no writer is a worse lie than its
 * absence" failure in reverse: a FABRICATED actor is worse still.
 *
 * STANDALONE `CREATE TYPE` in migration 0066 (never `ALTER TYPE … ADD VALUE`), so every
 * label commits atomically with the type and naming one in a DEFAULT or a CHECK in that same
 * migration would be safe (memory `reference_enum_default_same_tx_migration_hazard` binds
 * ADD-VALUE only). 0066 needs neither: the column takes NO DEFAULT (it is meaningless before
 * an end) and `meeting_ended_by_requires_ended` names no `meeting_ended_by` label — it
 * references `status = 'ended'`, a `meeting_status` label created back in 0056. It appears
 * in NO index predicate (the house rule at `action-items.ts` / `transcripts.ts`).
 */
export const meetingEndedByEnum = pgEnum('meeting_ended_by', [
  'client_principal',
  'expert_host',
  'system_idle',
]);

/**
 * ADR-1045 §2 — what a meeting is FOR. `context_id` is polymorphic:
 *   case              → engagements.id  (case_engagements.engagement_id IS engagements.id —
 *                       the child PK is the parent's identity, so there is no ambiguity)
 *   project_discovery → project_requests.id  (a discovery call held BEFORE kickoff
 *                       materialises the engagement)
 *   project_kickoff / package_session / retainer_checkin → engagements.id
 *   admin             → NULL (no subject; CHECK `meeting_context_admin_no_id`)
 *   request_interaction → request_expert_relationships.id   (BAL-413 / ADR-1046 amendment
 *                       2026-08-07)
 *   project_call      → engagements.id  (BAL-616, ADR-1045 §2 / ADR-1046 amendment
 *                       2026-10-23 — a client↔expert call on a project AFTER kickoff)
 * ADR-1045 §2 is the authoritative list (ADR-1043 §1 predates `retainer_checkin`).
 *
 * ⚠ THE TWO REQUEST-GRAIN LABELS ARE NOT INTERCHANGEABLE — this is the single most likely
 * future confusion, so it is written down rather than inferred:
 *   `project_discovery`   = the EXPLORATORY call (Balo admin triage), at REQUEST grain.
 *   `request_interaction` = CLIENT↔CANDIDATE calls, at RELATIONSHIP grain.
 * On a `direct`-routed request the two grains coincide and resolve to the same expert; on a
 * `match` request only `request_interaction` has a holder at all.
 *
 * ⚠ REQUEST GRAIN vs ENGAGEMENT GRAIN FOR THE SAME PAIR OF PARTIES. A call between the client
 * and the won expert is `request_interaction` (relationship grain) until kickoff materialises
 * the engagement, and `project_call` (engagement grain) from then on. The two labels name the
 * same people at different grains. Kickoff ATTACHES a `project_call` context to every live
 * `request_interaction` meeting of the won relationship
 * (`meetingContextsRepository.reanchorRequestCallsToEngagementTx`) and keeps the
 * `request_interaction` row, so a carried-over meeting carries BOTH and the engagement grain
 * wins on precedence. `project_kickoff` is the one kickoff meeting; `project_call` is any
 * other call on the project.
 *
 * ⚠ APPEND-ONLY. A label is added at the END of this array, never inserted mid-array — an
 * insert changes enum ordinals and makes drizzle recreate the type instead of emitting a
 * plain `ALTER TYPE … ADD VALUE`. See the runtime drift guard in
 * `src/invariants/meeting-context-type-labels.test.ts` for what a new label must sweep.
 */
export const meetingContextTypeEnum = pgEnum('meeting_context_type', [
  'case',
  'project_discovery',
  'project_kickoff',
  'package_session',
  'retainer_checkin',
  'admin',
  'request_interaction',
  'project_call',
]);

/**
 * BAL-424 / ADR-1045 §2 — what a CONVERSATION is anchored to (schema/conversations.ts).
 *
 * STANDALONE `CREATE TYPE` in migration 0062, so every label it is BORN with commits
 * atomically with the type; naming one inside a CHECK in that same migration would be safe
 * (memory `reference_enum_default_same_tx_migration_hazard` binds only `ALTER TYPE … ADD
 * VALUE`). It appears in NO index predicate — the house rule at `action-items.ts` /
 * `transcripts.ts`.
 *
 *   `relationship` — `request_expert_relationships.id`. The pre-sales thread.
 *   `engagement`   — `engagements.id` (the ADR-1045 SUPERTYPE, so one label serves case,
 *                    project, package and retainer). The delivery thread.
 *
 * ⚠ THE LABELS NAME THE ANCHOR TABLE, NOT A PURPOSE — DELIBERATELY UNLIKE
 * `meeting_context_type`, whose eight labels name what a MEETING IS FOR
 * (`case`/`project_discovery`/`project_kickoff`/…). A conversation has no purpose axis: it
 * is one continuous thread between two parties, and the only question the seam answers is
 * "whose thread is this". Collapsing the five engagement-grain meeting labels into one
 * `engagement` label here is what makes kickoff carry-over a single row rather than five.
 *
 * ⚠ NO `admin` LABEL, AND `context_id` IS THEREFORE `NOT NULL` (scope decision 1,
 * 2026-08-10). `meeting_contexts` carries an `admin` label with a NULLABLE `context_id`, a
 * biconditional CHECK and a second admin-only partial unique. THIS SEAM INHERITS NONE OF
 * THAT APPARATUS. There is no admin chat and none is ticketed —
 * `resolve-conversation-access.ts` denies admin observers in writing ("A4 has no admin
 * chat"). Copying the label would put every admin thread in ONE `context_id = NULL` bucket
 * that cannot name its counterparty, and would leave a dead enum label. Add it when a real
 * admin-chat feature exists AND can say what it points at.
 *
 * ⚠ NO `direct` LABEL — deferred to BAL-255 (scope decision 2). Cold-profile messaging has
 * no producer and no actor today: the expert profile's booking card renders "Send a message
 * first" unconditionally, its CTAs route to a "Coming soon" toast, `/experts/` is a PUBLIC
 * route so the CTA renders to LOGGED-OUT visitors (no authenticated actor, no company to
 * gate `PARTICIPATE` against), and `/messages` is an unwired placeholder. Structurally,
 * `(company, expert_profile)` is a PAIR and `context_id` is ONE uuid — `direct` needs its
 * own anchor table, which is a real design that must land with its consumer. BAL-255 must
 * also first reconcile its own wrinkle: its ask is anchored to a QUICK START PACKAGE, a
 * fifth context, not the `(company, expert_profile)` pair. Recorded here so the gap is not
 * rediscovered as an oversight.
 *
 * ⚠ APPEND-ONLY, for the same reason `meeting_context_type` is: a label goes at the END of
 * this array, never mid-array — an insert changes ordinals and makes drizzle recreate the
 * type instead of emitting a plain `ALTER TYPE … ADD VALUE`.
 */
export const conversationContextTypeEnum = pgEnum('conversation_context_type', [
  'relationship',
  'engagement',
]);

/**
 * Which SIDE a presence interval belongs to (BAL-134's two clocks).
 * `observer` = a Balo staffer / silent attendee: present, but NEVER makes a meeting billable.
 * Declared now so a staff join does not later require an ALTER TYPE … ADD VALUE.
 */
export const meetingParticipantPartyEnum = pgEnum('meeting_participant_party', [
  'expert',
  'client',
  'observer',
]);

/**
 * BAL-649 — the lifecycle of ONE Call now ring (`schema/meeting-rings.ts`).
 *
 *   ringing    → the callee is being rung. The only non-terminal label, and the only one a
 *                compare-and-set may move FROM.
 *   connected  → both parties were present before the ring ended; the meeting started.
 *   unanswered → the ring window elapsed with nobody answering.
 *   declined   → the callee declined.
 *   stopped    → the caller stopped ringing (or the call room could not be provisioned).
 *
 * Standalone `CREATE TYPE` in 0125, so every label commits with the type. `'ringing'` is named
 * in the column default, in CHECK `meeting_ring_ended_iff_not_ringing` and in two partial-index
 * predicates — all safe in the type's own migration. ⚠ A LATER label arrives by
 * `ALTER TYPE … ADD VALUE` and may not be named in a CHECK, default or predicate in its own
 * migrate batch (memory `reference_enum_default_same_tx_migration_hazard`). APPEND-ONLY.
 */
export const meetingRingStatusEnum = pgEnum('meeting_ring_status', [
  'ringing',
  'connected',
  'unanswered',
  'declined',
  'stopped',
]);

/**
 * BAL-649 — WHERE a ring sits. `new_meeting` = the ring created its own `case` meeting starting
 * now; that row doubles as the meeting's Call now marker (`meetings` carries no column for it).
 * `in_place` = the ring rides a same-day booked meeting, which an unanswered ring leaves exactly
 * as it was. Standalone `CREATE TYPE` in 0125. APPEND-ONLY.
 */
export const meetingRingPlacementEnum = pgEnum('meeting_ring_placement', [
  'new_meeting',
  'in_place',
]);

/**
 * BAL-649 — how the callee was reached. `app` = in-app only (the 45-second window). `sms` = an
 * SMS was sent as well (the longer window). Standalone `CREATE TYPE` in 0125; `'app'` is the
 * column default, safe in the type's own migration. APPEND-ONLY.
 */
export const meetingRingReachEnum = pgEnum('meeting_ring_reach', ['app', 'sms']);

/**
 * BAL-649 — which side placed a ring. Server-derived from the capability arm that authorized the
 * caller (membership `participate` → `client`, engagement `host_meetings` → `expert`), never
 * taken from request input. Standalone `CREATE TYPE` in 0125. APPEND-ONLY.
 */
export const meetingRingSideEnum = pgEnum('meeting_ring_side', ['client', 'expert']);

/**
 * BAL-420 / ADR-1047 Decision 4 — the lifecycle of ONE durable "publish this event later"
 * promise (`scheduled_notifications`).
 *
 *   pending   → the promise is live and will be claimed once `scheduled_for` passes.
 *   claimed   → a dispatch tick took it (the send-once gate). Reclaimable ONLY after the
 *               claim TTL, which is how a send that died mid-flight is reconciled.
 *   published → terminal, happy path: the event was handed to `publish()`.
 *   cancelled → terminal, driven internally by the code path that observes the
 *               condition-voiding fact. A `claimed` row is deliberately NOT cancellable.
 *   skipped   → terminal and NORMAL: the fire-time recheck said the notification is no
 *               longer warranted (`skip_reason`). NOT a failure.
 *   failed    → terminal FAILURE: attempts exhausted or an unregistered recheck name
 *               (`last_error`). Deliberately a different column from `skip_reason`.
 *
 * ⚠ `pending` and `claimed` APPEAR IN INDEX PREDICATES (see `scheduled-notifications.ts`),
 * a deliberate deviation from the `action-items.ts` / `transcripts.ts` house convention of
 * predicating on `deleted_at` alone. ADR Decision 4 requires it: without the
 * `status = 'pending'` half, the unique index would permit ONE notification per dedupe key
 * EVER, and a key could never be re-scheduled after it fires. The residual cost is bounded
 * and known: a future `ALTER TYPE … ADD VALUE` on this enum is still safe on its own, but
 * the new value may not be USED (in an index predicate, a default, or a data statement) in
 * the SAME migration transaction — split it across two migrations.
 */
export const scheduledNotificationStatusEnum = pgEnum('scheduled_notification_status', [
  'pending',
  'claimed',
  'published',
  'cancelled',
  'skipped',
  'failed',
]);

/**
 * What a second `schedule()` on a key that already has a LIVE pending row does.
 *
 *   first_wins      → the existing promise STANDS UNTOUCHED, keeping its original
 *                     `scheduled_for`, `payload`, `event` and `recheck`. The conservative
 *                     default.
 *   replace_pending → the new schedule SUPERSEDES all four.
 *
 * BOTH are expressed as `ON CONFLICT … DO UPDATE`, differing only in the `set`;
 * `first_wins`'s is the no-op self-assignment `updated_at = updated_at`. It is deliberately
 * NOT `DO NOTHING` — that returns zero rows on a conflict, so reporting `already_pending`
 * would need a second, racy query for the existing row. See the repository for the full
 * reasoning.
 *
 * BAL-420 ships BOTH and rules on NO window policy (ADR Decision 6) — a fixed window is
 * `first_wins`, a sliding debounce is `replace_pending`, and BAL-424 chooses. `mode` is
 * NOT used in any index predicate.
 *
 * ⚠ `replace_pending` is a SUPPRESSION primitive: a caller who can schedule key K can push
 * a pending Balo-facing alert arbitrarily far out. That is why scheduling is API-internal
 * only (ADR Decisions 10 and 11).
 */
export const scheduledNotificationModeEnum = pgEnum('scheduled_notification_mode', [
  'first_wins',
  'replace_pending',
]);

/**
 * BAL-390 — WHERE the review was captured.
 *   `end_of_call` — the in-app post-call control (BAL-389 mounts it; BAL-390 ships only
 *                   the pure resolver + the submit action + the reader).
 *   `recap`       — BAL-388's recap surface. Produced by BAL-587: the in-app rating card
 *                   inside the recap's wrap-up card once the case is closed.
 *   `email`       — the magic-link landing form.
 *   `project_workspace` — BAL-587: the rating card on a completed project's workspace.
 *   `case_surface`      — BAL-587: the rating card on a closed case's surface rail. Unrelated
 *                         to the same-named `RecapEntrySource` and case-close `source` values.
 *
 * APPEND-ONLY: Postgres enum values are added with `ALTER TYPE … ADD VALUE` and never
 * reordered or removed.
 */
export const reviewSurfaceEnum = pgEnum('review_surface', [
  'end_of_call',
  'recap',
  'email',
  'project_workspace',
  'case_surface',
]);

/**
 * BAL-390 — HOW the writer authenticated.
 *   `session`    — an authenticated iron-session request.
 *   `magic_link` — a `review_invite_tokens` bearer.
 *
 * ORTHOGONAL to `review_surface`, and deliberately NOT called `source`: a column named
 * `source` sitting next to a column named `surface` reads as two columns answering the
 * same question. This is the axis a security reviewer reads ("show me every review
 * written via a magic link"), and it is NOT derivable from the surface in the general
 * case — a future emailed recap link would be `surface='recap'`, `auth_method='magic_link'`.
 *
 * WHY IT SHIPS NOW rather than later: pre-launch with no live data, ADDING this column
 * later would be nearly free — but the DATA IS NOT BACKFILLABLE. You cannot retroactively
 * determine how an existing review was authenticated. Both values occur in v1
 * (end-of-call ⇒ `session`, email landing form ⇒ `magic_link`), so it populates
 * meaningfully from day one, and `magic_link` is precisely the value an incident response
 * would query against, because that token arrives in an inbox. Deferring the column would
 * lose that signal permanently.
 *
 * Both new enums are standalone `CREATE TYPE` in migration 0058, so their literals would
 * be safe inside a CHECK in that same migration (the one-transaction hazard applies only
 * to `ALTER TYPE … ADD VALUE` — the ruling at `engagements.ts` and `case-engagements.ts`).
 * NEITHER APPEARS IN AN INDEX PREDICATE — house rule.
 */
export const reviewAuthMethodEnum = pgEnum('review_auth_method', ['session', 'magic_link']);

/**
 * BAL-628 — who may read a review's note (`reviews.body`).
 *   `public`  — shown on the expert's profile with the review.
 *   `private` — sent to Balo only; never part of a public read.
 *
 * `@balo/shared/reviews` owns the TS union (`REVIEW_BODY_VISIBILITIES`) so client code can
 * use it without importing `@balo/db`; `NewReview`'s inferred column type keeps the two in
 * lockstep (see the note at the foot of `schema/reviews.ts`).
 *
 * A standalone `CREATE TYPE` in migration 0121, so using its labels as that migration's
 * column default is safe; the one-transaction hazard binds only `ALTER TYPE … ADD VALUE`.
 * APPEND-ONLY.
 */
export const reviewBodyVisibilityEnum = pgEnum('review_body_visibility', ['public', 'private']);

// ── BAL-408 / ADR-1044 — the guest participation model (schema/guests.ts) ──────────────
//
// ALL FOUR ENUMS BELOW ARE STANDALONE `CREATE TYPE`s IN MIGRATION 0061, so every label
// they are BORN with commits atomically with the type. Naming such a label inside a CHECK
// in that SAME migration is therefore SAFE — `meeting_guest_party_two_sided` and
// `meeting_guest_delegate_is_client_side` both do it, on the identical footing as
// `meeting_outcome_requires_ended` (0056). Memory
// `reference_enum_default_same_tx_migration_hazard` binds only `ALTER TYPE … ADD VALUE`,
// which 0061 performs on NO type. Any FUTURE label added to one of these inherits that
// prohibition: add it in one migration, use it in a default/CHECK in the next.
//
// NONE of the four appears in an INDEX PREDICATE (the house rule at `action-items.ts` /
// `transcripts.ts`) — the guest partial uniques predicate on `deleted_at` / `revoked_at`
// COLUMNS only.

/**
 * BAL-408 — guest vs delegate. A DELEGATE attends INSTEAD of the booker (replacement
 * semantics); a GUEST attends alongside.
 *
 * ⚠ EXPERT SUBSTITUTION IS OUT OF SCOPE AND IS MADE UNREPRESENTABLE, not merely
 * discouraged: `meeting_guest_delegate_is_client_side` refuses `participation_role =
 * 'delegate'` on the expert side at the DATABASE. An expert-side delegate IS substitution
 * by definition (the booker a delegate replaces is the client), so no future service
 * branch can reintroduce it by accident.
 *
 * NO `observer` / `co_host` LABEL. This axis answers "alongside or instead of", nothing
 * else — WHICH SIDE is `party`, and WHETHER THEY MAY HOST is ADR-1046's engagement axis,
 * which reads no participant table at all.
 */
export const meetingParticipationRoleEnum = pgEnum('meeting_participation_role', [
  'guest',
  'delegate',
]);

/**
 * BAL-408 / ADR-1044 — what a guest may READ afterwards.
 *
 *   `meeting`    — the safe default: this ONE meeting and its artefacts.
 *   `engagement` — the whole envelope, RETROSPECTIVELY (consultations held before the
 *                  guest was invited are included — that is the decision, and it is why
 *                  the invite UI carries an explicit disclosure sentence).
 *
 * ⚠ THE LABEL IS `engagement`, NOT `case`, DELIBERATELY. It names the ADR-1045 SUPERTYPE:
 * a guest on a `project_kickoff`, `package_session` or `retainer_checkin` meeting gets the
 * identical whole-envelope grant, and `case` is only one of four `engagement_type` values.
 * UI copy still renders "Whole case" when the engagement IS a case — a rendering concern,
 * not a schema one.
 *
 * ⚠ BAL-408 RECORDS THE GRANT; IT DOES NOT ENFORCE THE READ. The surfaces that would
 * enforce it do not exist for a guest yet (the recap is BAL-388; transcripts BAL-387 and
 * action items BAL-391 ship inert). The pure predicate BAL-388 must call is
 * `guestMayReadMeeting` in `@balo/shared/meetings`.
 */
export const guestAccessScopeEnum = pgEnum('guest_access_scope', ['meeting', 'engagement']);

/**
 * BAL-408 — HOW the guest reached the meeting.
 *   `email` ⇒ someone with rights named this address ⇒ trust-by-default (BAL-134).
 *   `link`  ⇒ the link was forwarded / shared ⇒ the waiting-to-join queue.
 * ORTHOGONAL to `admission`: the channel is the FACT, the admission is the DECISION.
 */
export const meetingGuestInviteChannelEnum = pgEnum('meeting_guest_invite_channel', [
  'email',
  'link',
]);

/**
 * BAL-408 — the admit/deny lifecycle.
 *   `pre_admitted` — an email-invited guest; no host decision is required or recorded.
 *   `pending`      — the waiting-to-join queue. ⚠ NO PRODUCER SHIPS IN BAL-408: the lobby
 *                    identity model (anonymous visitor → name capture, bot protection,
 *                    share-link proof) is BAL-132's design, so admit/deny ships INERT.
 *   `admitted` / `denied` — terminal. Both are stamped (`admission_decided_at`) and
 *                    attributed (`admitted_by_user_id`); `meeting_guest_admission_terminal_stamped`
 *                    makes an unstamped terminal state — and a stamped non-terminal one —
 *                    impossible.
 */
export const meetingGuestAdmissionEnum = pgEnum('meeting_guest_admission', [
  'pre_admitted',
  'pending',
  'admitted',
  'denied',
]);

// ── BAL-423 — meeting files (schema/meeting-files.ts) ──────────────────────────────────

/**
 * BAL-423 (D0) — WHICH IN-CALL ENTRY POINT produced a `meeting_files` row.
 *   `chat`      — the in-call chat paperclip.
 *   `files_tab` — the in-call Files tab drop-zone.
 * ONE store, TWO entry points. Between-call attachments are `conversation_files`, a
 * different table with a different anchor; BAL-421 merges the two on READ.
 *
 * Standalone `CREATE TYPE` in migration 0063, so every label it is BORN with commits
 * atomically with the type — naming one in a CHECK in that same migration would be safe
 * (`reference_enum_default_same_tx_migration_hazard` binds only ALTER TYPE … ADD VALUE).
 * It appears in NO index predicate — the action-items.ts / transcripts.ts house rule.
 * ⚠ APPEND-ONLY: a label goes at the END, never mid-array — an insert changes ordinals
 * and makes drizzle recreate the type instead of emitting a plain ALTER TYPE … ADD VALUE.
 */
export const meetingFileSourceEnum = pgEnum('meeting_file_source', ['chat', 'files_tab']);

// ── BAL-411 — expert-initiated reschedule proposals (schema/reschedule-proposals.ts) ────

/**
 * BAL-411 (§D1/§D3) — the lifecycle of ONE expert-initiated reschedule proposal.
 *
 *   pending   → live and answerable by the client until `expires_at`.
 *   accepted  → terminal: the client took one option and the meeting MOVED (the accept
 *               path's own `rescheduleMeeting` call is what actually moves it).
 *   declined  → terminal: the client kept the original time.
 *   withdrawn → terminal: the EXPERT pulled the proposal back before it was answered.
 *   expired   → terminal: the deadline passed unanswered.
 *
 * ⚠ `expired` IS PRODUCIBLE, NOT RESERVED, AND THAT IS THE WHOLE POINT. Expiry is
 * evaluated LAZILY (§D1) — no sweep, no bespoke job — so a lapsed proposal keeps
 * `status = 'pending'` in the row while reading as expired to
 * `deriveRescheduleProposalState`. The stored status is therefore a MONOTONE LOWER BOUND
 * on truth. That is safe everywhere except the "at most one pending proposal per meeting"
 * partial unique, whose predicate cannot mention `now()` (not IMMUTABLE); the gap is closed
 * at the WRITE path by `rescheduleProposalsRepository.expireStaleForMeeting`, which runs as
 * the first statement inside the propose transaction and is the only writer of this label.
 * A union member nothing can produce would be "coverage that does not exist"
 * (`packages/shared/src/engagements/case-surface.ts`); this one has a real writer.
 *
 * ⚠ `pending` APPEARS IN AN INDEX PREDICATE (`reschedule_proposal_one_pending_idx`), a
 * deliberate deviation from the `action-items.ts` / `transcripts.ts` house rule of
 * predicating on `deleted_at` alone, and the same deviation `scheduled_notifications` makes
 * for the same reason: without it the unique would permit ONE proposal per meeting EVER.
 * SAFE IN MIGRATION 0073 because this is a brand-new STANDALONE `CREATE TYPE` — every label
 * commits atomically with the type, so naming one in an index predicate in that same
 * migration is legal. The residual is the usual one (memory
 * `reference_enum_default_same_tx_migration_hazard`): a FUTURE label added by
 * `ALTER TYPE … ADD VALUE` may NOT be *used* in an index predicate, default, CHECK or data
 * statement in the same migration transaction — split it across two.
 * ⚠ APPEND-ONLY: a new label goes at the END, never mid-array.
 */
export const rescheduleProposalStatusEnum = pgEnum('reschedule_proposal_status', [
  'pending',
  'accepted',
  'declined',
  'withdrawn',
  'expired',
]);

// ── BAL-473 — meeting recordings (schema/meeting-recordings.ts) ─────────────────────────

/**
 * BAL-473 — the lifecycle of ONE recording SEGMENT of one meeting.
 *
 *   recording    → Daily is (believed to be) capturing. `capture_ended_at` IS NULL, and the
 *                  partial-unique `meeting_recording_capturing_idx` holds the meeting's ONE
 *                  capture slot while this label is set.
 *   source_ready → Daily finished and the source is downloadable. `recording-ingest` is owed.
 *   ingesting    → a Mux asset exists (`mux_asset_id` stamped); waiting on `video.asset.ready`.
 *   ready        → TERMINAL SUCCESS. `mux_playback_id` is stamped and the segment is playable.
 *   failed       → TERMINAL FAILURE. `failed_stage` + `failure_reason` say where and why.
 *
 * ⚠ A MEETING HAS 1:n SEGMENTS IN START ORDER (D2). Daily stops a cloud recording when the
 * room goes idle (`minIdleTimeOut`); a rejoin starts another. Segments are the truth, not a
 * defect to collapse.
 *
 * ⚠ `ready` IS NEVER OVERWRITTEN. `markFailed` compare-and-sets on `status <> 'ready'` — a
 * late vendor error must not un-publish a segment BAL-440 is already rendering.
 *
 * ⚠ APPEND-ONLY: a new label goes at the END, never mid-array. And a future NON-TERMINAL
 * capture label (e.g. a `paused`) MUST be added to `meeting_recording_capture_slot` in the
 * same change, or the capture-slot invariant silently stops meaning what it says.
 */
export const recordingStatusEnum = pgEnum('recording_status', [
  'recording',
  'source_ready',
  'ingesting',
  'ready',
  'failed',
]);

/**
 * BAL-433 (ADR-1044 amendment 2026-08-25, Ruling 1) — HOW ONE PARTY'S CALENDAR ENTRY WAS
 * DELIVERED, and the discriminator that makes "a provider write OR an ICS, NEVER BOTH" a
 * CONSTRAINT rather than a convention.
 *
 *  · `provider_event` — Balo wrote the event into a connected Google/Microsoft calendar
 *    through Apiroc. The row carries the connection, the calendar, the VENDOR-RETURNED event
 *    id and the tag.
 *  · `ics`            — no writable connection, so this party's entry is delivered as a
 *    Balo-organizer ICS instead. The row carries NONE of the four provider columns.
 *
 * ⚠ NOT `ics_fallback`. For the EXPERT party it is a fallback (Ruling 1); for the CLIENT
 * party (BAL-475) it is the only mode there will ever be — `calendar_connections` is keyed on
 * `expert_profile_id` and no client-side connection model exists anywhere in the repo.
 * ⚠ APPEND-ONLY: a new label goes at the END, never mid-array.
 */
export const meetingCalendarDeliveryModeEnum = pgEnum('meeting_calendar_delivery_mode', [
  'provider_event',
  'ics',
]);

/**
 * BAL-475 — the state of ONE calendar-invite send in `meeting_calendar_deliveries` (one row
 * per calendar event × recipient × SEQUENCE × method).
 *
 *  · `pending` — CLAIMED by a delivery job and not yet resolved. `claim_token` names the job
 *                holding the claim; once the lease lapses another job may take it over (a
 *                crashed holder).
 *  · `sent`    — the transport ACCEPTED the message. Never re-claimed, which is what makes "no
 *                duplicate ICS at the same SEQUENCE for the same recipient" hold.
 *  · `failed`  — the transport REJECTED it. Re-claimable by any job.
 *
 * ⚠ APPEND-ONLY: a new label goes at the END, and must NOT be USED in the migration that adds
 * it (memory `reference_enum_default_same_tx_migration_hazard`).
 */
export const meetingCalendarDeliveryOutcomeEnum = pgEnum('meeting_calendar_delivery_outcome', [
  'pending',
  'sent',
  'failed',
]);

// ── BAL-313 — representations (schema/representations.ts) ───────────────────────────────

/**
 * BAL-313 — the GRAIN of ONE act-on-behalf grant: ORG-wide, or scoped to ONE project request.
 * Paired with `project_request_id` by the `representation_scope_request_paired` CHECK, so the
 * label and the column can never disagree.
 *
 * ⚠ APPEND-ONLY: a new label goes at the END, and must NOT be USED in the migration that adds
 * it (memory `reference_enum_default_same_tx_migration_hazard`).
 */
export const representationScopeEnum = pgEnum('representation_scope', ['request', 'org']);

/**
 * BAL-313 — the lifecycle of ONE act-on-behalf grant.
 *   active  → exercisable, SUBJECT to the lazy expiry predicate (a lapsed row still says
 *             `active`; the READ refuses it, and the next `grant()` for the same subject
 *             sweeps it to `expired` to free the partial-unique slot).
 *   revoked → a human ended it. `revoked_at` NOT NULL (biconditional CHECK).
 *   expired → it lapsed. Nobody acted, so `revoked_at` / `revoked_by_user_id` stay NULL
 *             (ADR-1030's system-actor attribution exemption); `expires_at` records when.
 *
 * ⚠ `expired` IS NOT DECORATION. `now()` is not IMMUTABLE and may not appear in an index
 * predicate, so the two partial uniques cannot know about expiry and a LAPSED grant still
 * occupies its (actor, company[, request]) slot. Without this label, re-granting after an
 * expiry would fail `23505` forever. Same defect, same fix as
 * `reschedule_proposal_status.expired`.
 *
 * ⚠ APPEND-ONLY: a new label goes at the END, and must NOT be USED in the migration that adds
 * it (memory `reference_enum_default_same_tx_migration_hazard`).
 */
export const representationStatusEnum = pgEnum('representation_status', [
  'active',
  'revoked',
  'expired',
]);

// ── BAL-431 — request-stage shared files (schema/request-files.ts) ──────────────────────
//
// BOTH enums below are standalone `CREATE TYPE`s (never `ALTER TYPE … ADD VALUE`), so every
// value commits atomically with the type — the same note as the transcript block above. That
// is ALSO why naming their literals in a CHECK created in the SAME migration (0079) is safe:
// the one-transaction hazard (memory `reference_enum_default_same_tx_migration_hazard`)
// applies ONLY to ADD-VALUE. Neither appears in any index predicate — every partial index on
// the two new tables predicates on `deleted_at` only (the `action-items.ts` house rule).

/**
 * BAL-431 / ADR-1048 — which SIDE of the request a shared file came from.
 *
 * ⚠ DERIVED FROM THE GATE'S RESOLVED SIDE, NEVER A REQUEST FIELD — the `meeting_files.party`
 * rule (`schema/meeting-files.ts:37-44`) verbatim.
 *
 * TWO LABELS, NO `observer`, and no CHECK narrowing a wider enum: unlike `meeting_files`, the
 * admin lens here is READ-ONLY by decision (design ref `request-file-audience.jsx:770-781`,
 * "Read model only here"), so a Balo staffer never uploads and the `ALTER TYPE … ADD VALUE`
 * hazard the `meeting_files` ruling guards against cannot arise. Precedent for a domain-local
 * two-label party enum: `action_item_assignee_party` above.
 */
export const requestFileSideEnum = pgEnum('request_file_side', ['client', 'expert']);

/**
 * BAL-431 / ADR-1048 §1 — the audience a shared file carries.
 *
 *   all_live_tracks — DYNAMIC. Evaluated at READ time, never snapshotted: a track invited
 *                     later inherits it; a CLOSED track keeps only what was shared before it
 *                     closed (historical-read, ADR-1048 §2).
 *   grants          — explicit `request_file_grants` rows, file → relationship.
 *   own_track       — an EXPERT upload. Structurally fixed to the uploader's own track;
 *                     there is no picker expert-side.
 *
 * ⚠ IMMUTABLE AFTER CREATION. There is no `updateAudience` path anywhere: narrowing a
 * broadly-shared file is `delete + re-share as grants` (ADR-1048 §4), and per-track exclusion
 * from an `all_live_tracks` share is deliberately unmodelled in v1.
 */
export const requestFileAudienceEnum = pgEnum('request_file_audience', [
  'all_live_tracks',
  'grants',
  'own_track',
]);

/**
 * BAL-522 — how the company's billing email got there. `seeded` = captured from the first
 * purchaser at `ensureCustomer`; `set` = an explicit change from /settings/billing. NULL until
 * seeded. Deliberately NO column default: `reference_enum_default_same_tx_migration_hazard` —
 * a default referencing a just-added enum value fails a from-scratch (single-transaction)
 * migration. Null-until-seeded avoids it structurally.
 */
export const billingEmailSourceEnum = pgEnum('billing_email_source', ['seeded', 'set']);

/**
 * BAL-541 — WHICH KIND OF ENTITY a staff-internal note is written about
 * (`schema/internal-notes.ts`).
 *
 * ⚠ ONE LABEL TODAY, AND THAT IS THE DESIGN. A note on a company, an expert or an engagement
 * later is a NEW LABEL HERE, never a new table — the ticket puts a second notes table out of
 * scope, and the `internal_notes` row shape (subject + body + author) is already
 * entity-agnostic.
 *
 * ⚠ APPEND-ONLY: a new label goes at the END. This is a standalone `CREATE TYPE` (0087), so
 * every value it ships with commits atomically with the type; a LATER label arrives by
 * `ALTER TYPE … ADD VALUE`, which is unusable in its own migration (memory
 * `reference_enum_default_same_tx_migration_hazard`). That hazard is structurally avoided
 * here: this enum appears in NO column default, NO CHECK and NO index predicate anywhere —
 * `internal_notes`'s partial index predicates on `deleted_at` only (the `action-items.ts` /
 * `meeting-files.ts` house rule) — so a future ADD VALUE migration has nothing to trip on.
 */
export const internalNoteEntityTypeEnum = pgEnum('internal_note_entity_type', ['project_request']);

/**
 * BAL-592 — what a `product_aliases` row says about its product (`schema/verticals.ts`).
 * `feature` = something the product INCLUDES (a module, tool or capability, e.g. Journey Builder
 * → Engagement); `alt_name` = another name the product itself is CALLED (an abbreviation, a former
 * or newer brand, e.g. ExactTarget → Engagement). The prompt renders the two as separate
 * "includes" and "also called" segments; resolution treats them alike.
 *
 * APPEND-ONLY, and absent from every column default, CHECK and index predicate, so a later
 * `ALTER TYPE … ADD VALUE` has nothing to trip on (memory
 * `reference_enum_default_same_tx_migration_hazard`).
 */
export const productAliasKindEnum = pgEnum('product_alias_kind', ['feature', 'alt_name']);

/**
 * BAL-697 / ADR-1064 — who sent a client email reply filed on a request
 * (`inbound_email_replies.sender_class`, `schema/inbound-email.ts`). Classified at ingest, in
 * precedence order: `contact` = the address the proposal email was sent to; `member` = a live
 * member of the request's company; `domain` = an address on one of the company's verified
 * domains; `outside` = anyone else. Only `outside` is held for staff review.
 *
 * APPEND-ONLY, and absent from every column default, CHECK and index predicate, so a later
 * `ALTER TYPE … ADD VALUE` has nothing to trip on (memory
 * `reference_enum_default_same_tx_migration_hazard`).
 */
export const inboundEmailSenderClassEnum = pgEnum('inbound_email_sender_class', [
  'contact',
  'member',
  'domain',
  'outside',
]);

/**
 * BAL-697 — what ingest did with a client email reply (`inbound_email_replies.status`).
 * `filed` = from the contact, a member or the company's domain; `held` = from an outside address.
 * Both are filed on the request and both are staff-only; `held` only changes how staff see it.
 *
 * APPEND-ONLY, and absent from every column default, CHECK and index predicate.
 */
export const inboundEmailReplyStatusEnum = pgEnum('inbound_email_reply_status', ['filed', 'held']);

/**
 * BAL-697 — where one attachment of a filed reply is in its copy into private R2
 * (`inbound_email_attachments.status`). `pending` until the attachment job runs; then `stored`
 * (bytes in R2, `r2_key` set) or `failed` (too large, expired download token, retries exhausted).
 * `pending → stored | failed` only, by compare-and-set in the repository.
 *
 * ⚠ APPEND-ONLY. `pending` is the column default and `stored` appears in the table's CHECK; both
 * ship in this type's own `CREATE TYPE`, so they commit with it. A LATER label arrives by
 * `ALTER TYPE … ADD VALUE` and must not be used in the migration that adds it (memory
 * `reference_enum_default_same_tx_migration_hazard`).
 */
export const inboundEmailAttachmentStatusEnum = pgEnum('inbound_email_attachment_status', [
  'pending',
  'stored',
  'failed',
]);

/**
 * BAL-717 — what a public contact-form message is about (`contact_messages.topic`). The DB source
 * of truth; `@balo/shared/contact` restates the tuple as `CONTACT_TOPICS` (it must not import
 * `@balo/db`), and `ContactMessageTopicAgreement` in `schema/contact-messages.ts` pins the two
 * together at compile time.
 *
 * APPEND-ONLY, and absent from every column default, CHECK and index predicate.
 */
export const contactMessageTopicEnum = pgEnum('contact_message_topic', [
  'help',
  'ae',
  'expert',
  'other',
]);

// ── BAL-711 / ADR-1066 — billing companies and tax rules ─────────────────────────────────
//
// The DB source of truth for the billing-config vocabulary. `@balo/shared/tax` restates each
// tuple (it must not import `@balo/db`), and the type-agreement pins in
// `schema/billing-config.ts` hold the two together at compile time.
//
// APPEND-ONLY. `inactive` is `billing_entities.status`'s default and appears in its CHECK; both
// ship in this type's own `CREATE TYPE`, so they commit with it. A LATER label arrives by
// `ALTER TYPE … ADD VALUE` and must not be used in the migration that adds it (55P04).

/** The Balo company that issues an invoice (`billing_entities.code`). */
export const billingEntityCodeEnum = pgEnum('billing_entity_code', ['AU', 'IE']);

/** Whether a billing company may be routed to and issue invoices (`billing_entities.status`). */
export const billingEntityStatusEnum = pgEnum('billing_entity_status', ['active', 'inactive']);

/** The client region invoices are routed by (`billing_entity_routing.region`). */
export const billingRegionEnum = pgEnum('billing_region', ['AU', 'EU', 'EUROPE_OTHER', 'ROW']);

/** Where a client sits relative to the issuing billing company (`tax_rules.client_scope`). */
export const taxClientScopeEnum = pgEnum('tax_client_scope', ['domestic', 'eu_other', 'foreign']);

/** Which client tax-id state a rule applies to (`tax_rules.tax_id_condition`). */
export const taxIdConditionEnum = pgEnum('tax_id_condition', [
  'any',
  'valid',
  'invalid_or_missing',
]);

// ── BAL-714 — tax documents on credit top-ups ─────────────────────────────────────────────
//
// Restated as `TAX_DOCUMENT_KINDS` in `@balo/shared/tax`; the type-agreement pin in
// `schema/tax-documents.ts` holds the two together. A standalone `CREATE TYPE`, so its literals
// are safe in the same migration's CHECKs and partial-index predicates. APPEND-ONLY.

/** The legal document a taxed top-up carries (`tax_documents.kind`, `tax_document_sequences.kind`). */
export const taxDocumentKindEnum = pgEnum('tax_document_kind', ['tax_invoice', 'adjustment_note']);

// ── BAL-726 — starter suggestions ────────────────────────────────────────────────────────
//
// Built FROM `@balo/shared/project-requests`' tuples rather than restating them: the shared side
// is the source (a client island needs the vocabulary and cannot import `@balo/db`), so there is
// one list and nothing to drift. Both are standalone `CREATE TYPE`s, so their literals are safe
// in the same migration's CHECKs. APPEND-ONLY: a later label arrives by `ALTER TYPE … ADD VALUE`
// and must not be used in the migration that adds it (55P04).

/** `request_starters.status` and `.previous_status`. */
export const requestStarterStatusEnum = pgEnum('request_starter_status', REQUEST_STARTER_STATUSES);

/** `request_starters.origin`: who first wrote the starter. */
export const requestStarterOriginEnum = pgEnum('request_starter_origin', REQUEST_STARTER_ORIGINS);
