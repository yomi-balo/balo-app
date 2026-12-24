/**
 * BAL-540 (fix round) — the two request-lifecycle unions are IMPORTED from `@balo/shared`, never
 * re-spelled inline. `@balo/analytics` already depends on `@balo/shared`, and `@balo/shared` is
 * where they live precisely because a client island cannot value-import `@balo/db`.
 */
import type {
  DeclinableRelationshipStatus,
  PassableRelationshipStatus,
  ProjectRequestCloseReason,
  ProjectBriefFailureReason,
  ProjectRequestEntryPoint,
  ProposalClauseKind,
  AiInjectionSignal,
  ProjectBriefFactBasis,
  ProjectBriefFactKey,
  QuickQuestionFactKey,
  RequestRiskSignal,
} from '@balo/shared/project-requests';
import type { NoRuleReason } from '@balo/shared/tax';

export const PROJECT_EVENTS = {
  PROJECT_DRAWER_OPENED: 'project_drawer_opened',
  PROJECT_ENTRY_SELECTED: 'project_entry_selected',
  PROJECT_STEP_VIEWED: 'project_step_viewed',
  // Legacy ProjectDrawer UI event (manual path), keyed off expert_id — NOT the
  // persisted request_id — and predating the origination spine. project-drawer.tsx
  // is gone; the only fire site is now project-request-panel.tsx. BAL-582 (D2)
  // widened it to both mount modes — expert_id is now optional and entry_point was
  // added — but it stays SUPERSEDED by PROJECT_REQUEST_CREATED (zero fire sites
  // today): do NOT sum the two in one metric, and drop this fire when A1 wires
  // PROJECT_REQUEST_CREATED so one submit never emits both (else the creation
  // funnel ~2x double-counts).
  PROJECT_REQUEST_SUBMITTED: 'project_request_submitted',
  // Request origination contract (BAL-267 / BAL-266) — DEFINED here; FIRED by the
  // A1–A7 UI slices. PROJECT_REQUEST_CREATED is the CANONICAL "a project_requests
  // row was persisted" event and the single source of truth for the creation
  // funnel: fire it exactly once per created row, at the persisted-row boundary
  // (right after createProjectRequest resolves), keyed off request_id, for EVERY
  // source (manual | ai | quickstart). The rest key off persisted row ids too.
  PROJECT_REQUEST_CREATED: 'project_request_created',
  PROJECT_REQUEST_STATUS_TRANSITIONED: 'project_request_status_transitioned',
  PROJECT_EXPERT_INVITED: 'project_expert_invited',
  PROJECT_EOI_SUBMITTED: 'project_eoi_submitted',
  PROJECT_EOI_WITHDRAWN: 'project_eoi_withdrawn',
  PROJECT_PROPOSAL_REQUESTED: 'project_proposal_requested',
  // NOTE (BAL-357): PROJECT_PROPOSAL_SUBMITTED and PROJECT_PROPOSAL_ACCEPTED are
  // NOT client events — they moved to PROJECT_SERVER_EVENTS (emitted via
  // trackServer) so the Balo fee + client-charged price never transit the browser.
  // Firing either via the client `track()` is now a compile error, by design.
  // BAL-290 (A6.4) changes-requested loop + proposal versioning. CHANGES_REQUESTED
  // fires when the client requests changes on a submitted proposal (actor:'client');
  // PROPOSAL_RESUBMITTED fires when the expert resubmits as v(n+1).
  CHANGES_REQUESTED: 'project_changes_requested',
  PROPOSAL_RESUBMITTED: 'project_proposal_resubmitted',
  PROJECT_KICKOFF_APPROVED: 'project_kickoff_approved',
  // Balo marked the upfront invoice raised on the KickoffBoard — the checklist's middle
  // step. Fired client-side, once per raise (not on an idempotent repeat), so the kickoff
  // funnel can measure dwell (accept → billing → invoice raised → paid/approved). Client
  // billing has its own `billing_details_submitted` event; approval is
  // PROJECT_KICKOFF_APPROVED. Replaces the retired `project_kickoff_gate_confirmed`
  // (the expert payment-terms gate), whose payload no longer applies.
  PROJECT_UPFRONT_INVOICE_RAISED: 'project_upfront_invoice_raised',
  // Request-detail page (A1 / BAL-268) viewer-occurrence signals, fired from the
  // client analytics island. DETAIL_VIEWED on mount; PHASE_FLIPPED the first time
  // a viewer sees this request in Phase 2 (per request+lens, sessionStorage-guarded
  // — the true server transition is PROJECT_REQUEST_STATUS_TRANSITIONED); DETAIL_DWELL
  // on tab-hide / unload.
  PROJECT_REQUEST_DETAIL_VIEWED: 'project_request_detail_viewed',
  PROJECT_REQUEST_PHASE_FLIPPED: 'project_request_phase_flipped',
  PROJECT_REQUEST_DETAIL_DWELL: 'project_request_detail_dwell',
  // BAL-293: the @balo/db coherence guard rejected a committing proposal/engagement
  // transition (defence-in-depth behind the web readiness check). Fired CLIENT-side
  // by the submit/resubmit/accept islands when the action returns a `coherence`
  // payload — the raw `rule` discriminant is analytics-only and is NEVER rendered.
  PROPOSAL_COHERENCE_REJECTED: 'proposal_coherence_rejected',
  // BAL-294: estimated effort per deliverable + asymmetric T&M/Fixed total. Both
  // carry the `project_` feature prefix to match every constant in this file (the
  // ticket's bare names `milestone_effort_estimated` / `proposal_pricing_method_switched`
  // map to these prefixed values). MILESTONE_EFFORT_ESTIMATED fires CLIENT-side once
  // per submit (not per keystroke); PROPOSAL_PRICING_METHOD_SWITCHED fires on the
  // immediate pricing-method switch, and again (from/to reversed) when the toast's
  // Undo restores the previous method.
  MILESTONE_EFFORT_ESTIMATED: 'project_milestone_effort_estimated',
  PROPOSAL_PRICING_METHOD_SWITCHED: 'project_proposal_pricing_method_switched',
  // BAL-610: composer v2. MILESTONE_PRICING_TOGGLED fires on every "Price each
  // milestone" switch change (including the Undo that re-enables it); CHECKLIST_JUMPED
  // on every jump to a readiness item; PREVIEW_OPENED on entering the full-page preview.
  PROPOSAL_MILESTONE_PRICING_TOGGLED: 'project_proposal_milestone_pricing_toggled',
  PROPOSAL_CHECKLIST_JUMPED: 'project_proposal_checklist_jumped',
  PROPOSAL_PREVIEW_OPENED: 'project_proposal_preview_opened',
  // BAL-611: the expert cleared an AI-drafted section (Overview, or the suggested Milestones)
  // with its Clear control. Fired CLIENT-side by the composer.
  PROPOSAL_DRAFT_CLEARED: 'project_proposal_draft_cleared',
  // BAL-611: the expert started typing while a draft was still being generated, so the draft
  // was discarded before it arrived. Fired CLIENT-side by the composer, once per discard.
  PROPOSAL_DRAFT_DISCARDED: 'project_proposal_draft_discarded',
  // The expert pasted several lines into an assumptions / exclusions / additional-terms list and
  // they were split into one item per line. Fired CLIENT-side by the composer's list editor.
  PROPOSAL_CLAUSES_PASTED: 'project_proposal_clauses_pasted',
  // A clause body that reads like a price or rate was typed into a list item, so the editor showed
  // its "the client would see this without Balo's margin" warning. Once per item per mount.
  PROPOSAL_CLAUSE_AMOUNT_WARNING_SHOWN: 'project_proposal_clause_amount_warning_shown',
  // BAL-324: an admin sent a "complete your billing details" reminder from the
  // kickoff board while the client-billing gate was still outstanding. Feature
  // prefix `project_` matches every constant here (the ticket's bare
  // `billing_reminder_sent` would violate the project-domain naming regex). Fired
  // CLIENT-side by the RemindClientButton after the server action succeeds.
  BILLING_REMINDER_SENT: 'project_billing_reminder_sent',
  // BAL-540: a request was closed (client withdrawal, or Balo on the client's
  // behalf) or one track was declined. Both carry the `project_` feature prefix
  // to match every constant in this file. Fired CLIENT-side by the close
  // sheet / decline confirm island off the action's returned `analytics` object —
  // no money on either payload, unlike BAL-357's server-only proposal events.
  PROJECT_REQUEST_CLOSED: 'project_request_closed',
  PROJECT_TRACK_DECLINED: 'project_track_declined',
  // BAL-541: Balo staff assigned/cleared/reassigned themselves or a colleague as the
  // request's Balo owner, or wrote a staff-internal note. Both carry the `project_`
  // feature prefix — the third ticket in a row (BAL-294 / BAL-324 / BAL-540) whose
  // bare ticket-body name would fail this file's naming regex (`project.test.ts`).
  // Fired CLIENT-side from `balo-panel.tsx` after the Server Action returns success.
  REQUEST_OWNER_ASSIGNED: 'project_request_owner_assigned',
  INTERNAL_NOTE_CREATED: 'project_internal_note_created',
  // BAL-254 — the AI brief path. `project_` prefix like every constant in this file.
  PROJECT_AI_GENERATE_STARTED: 'project_ai_generate_started',
  PROJECT_AI_GENERATE_SUCCEEDED: 'project_ai_generate_succeeded',
  PROJECT_AI_GENERATE_FAILED: 'project_ai_generate_failed',
  PROJECT_AI_REGENERATE_CLICKED: 'project_ai_regenerate_clicked',
  PROJECT_AI_FIELDS_EDITED: 'project_ai_fields_edited',
  // BAL-724: the one follow-up question a first draft can come back with. SHOWN fires when the
  // question view first renders for a parse, ANSWERED when the client asks for the second draft
  // from it. Counts and flags only: never the question, an option or the typed answer.
  PROJECT_AI_FOLLOW_UP_SHOWN: 'project_ai_follow_up_shown',
  PROJECT_AI_FOLLOW_UP_ANSWERED: 'project_ai_follow_up_answered',
  // BAL-582 — a new hero search set an existing draft aside; the in-drawer notice's own
  // lifecycle. Evidence for whether "a new search takes precedence" is the right call: how often
  // visitors undo it vs. let it stand.
  PROJECT_NEW_REQUEST_NOTICE_SHOWN: 'project_new_request_notice_shown',
  PROJECT_NEW_REQUEST_UNDO_CLICKED: 'project_new_request_undo_clicked',
  PROJECT_NEW_REQUEST_DISMISSED: 'project_new_request_dismissed',
  // BAL-588 — routing follows the entry point. The first fires when a profile-mounted request
  // genuinely switches between Direct and Match; the second when the "expert isn't taking new
  // projects" notice first renders for an expert-bound mount.
  PROJECT_ROUTING_SWITCHED: 'project_routing_switched',
  PROJECT_EXPERT_UNAVAILABLE_SHOWN: 'project_expert_unavailable_shown',
  // The review step shows why Submit is disabled. Reachable mainly from the AI path, which lands
  // on review without passing the manual step's gate — so this measures how often a generated
  // draft arrives unsubmittable (e.g. a description over the 4,000-character cap).
  PROJECT_REVIEW_BLOCKED: 'project_review_blocked',
  // BAL-662 — the Balo Projects MSA. OPENED fires when a viewer opens the public terms page from
  // a terms block; PDF_DOWNLOADED when they open or download a frozen PDF of a published version.
  PROJECT_TERMS_OPENED: 'project_terms_opened',
  PROJECT_TERMS_PDF_DOWNLOADED: 'project_terms_pdf_downloaded',
  // BAL-725 — the refine step for an AI draft. FACT_CHANGED fires when the client picks or types
  // a fact answer; the quick-question trio tracks the question card's own lifecycle. Fact names
  // and counts only, never a value, a quoted phrase or brief text.
  PROJECT_BRIEF_FACT_CHANGED: 'project_brief_fact_changed',
  PROJECT_QUICK_QUESTION_SHOWN: 'project_quick_question_shown',
  PROJECT_QUICK_QUESTION_ANSWERED: 'project_quick_question_answered',
  PROJECT_QUICK_QUESTION_SKIPPED: 'project_quick_question_skipped',
  // BAL-726 — a client clicked one of the starter tiles in the Describe step. The starter's id,
  // its 1-based slot and whether a staff pin put it there: never its label or text.
  STARTER_SELECTED: 'project_starter_selected',
} as const;

/** Viewer lens on a terms link. `anonymous` is a signed-out viewer (shared page, public page). */
export type ProjectTermsLens = 'client' | 'expert' | 'admin' | 'anonymous';
/** Where the terms page was opened from. */
export type ProjectTermsOpenSurface =
  | 'composer'
  | 'proposal'
  | 'accept_dialog'
  | 'delivery'
  | 'shared';
/** Where a terms PDF was opened or downloaded from. */
export type ProjectTermsPdfSurface = 'page' | 'proposal' | 'shared' | 'delivery';

/**
 * BAL-541 — MIRRORS `@balo/db`'s `internal_note_entity_type` pgEnum, which
 * `@balo/analytics` cannot import (it must stay free of `@balo/db`). ONE label
 * today; widen BOTH when the enum gains a second label.
 */
export type InternalNoteEntityType = 'project_request';

export type ProjectEntryMethod = 'manual' | 'ai';
// `'describe'` is the client mount's single input step (BAL-724). `'start'` and `'upload'` are the
// staff raise mount's entry choice and document step.
// BAL-725: `'refine'` and `'send'` replace `'review'` for an AI draft in the client's own flow.
export type ProjectStep =
  | 'start'
  | 'upload'
  | 'describe'
  | 'manual'
  | 'review'
  | 'refine'
  | 'send'
  | 'done';
/** BAL-254 — which of the four AI-owned fields diverged from the last generated snapshot. */
export type ProjectAiField = 'title' | 'description' | 'tags' | 'products';
export type ProjectActor = 'client' | 'expert' | 'admin';
/** Viewer lens on the request-detail page (admin is the observer archetype). */
export type ProjectRequestLens = 'client' | 'expert' | 'admin';
export type ProjectRequestArchetype = 'participant' | 'observer';
// BAL-540 — `'closed'` added: a closed request is neither phase (the conversation is not
// "the live page", it's the historical record). Widened here rather than left `'phase1' |
// 'phase2'` so `RequestDetailAnalytics` (and any future consumer) gets a compile error to
// decide what a closed detail-page VIEW means, rather than silently mis-typing it as one of
// the two live phases.
export type ProjectRequestPhase = 'phase1' | 'phase2' | 'closed';

export interface ProjectEventMap {
  [PROJECT_EVENTS.STARTER_SELECTED]: {
    starter_id: string;
    position: 1 | 2 | 3 | 4;
    is_pinned: boolean;
  };
  [PROJECT_EVENTS.PROJECT_TERMS_OPENED]: {
    surface: ProjectTermsOpenSurface;
    lens: ProjectTermsLens;
  };
  [PROJECT_EVENTS.PROJECT_TERMS_PDF_DOWNLOADED]: {
    /** The `PROJECT_TERMS_VERSION` date of the PDF, e.g. `2025-07-23`. */
    version: string;
    surface: ProjectTermsPdfSurface;
  };
  // BAL-582 (D2): expert_id widened to optional and entry_point added on all four events below,
  // so they fire for context-free mounts (no expert bound) too, not just the profile mount.
  [PROJECT_EVENTS.PROJECT_DRAWER_OPENED]: {
    expert_id?: string;
    entry_point: ProjectRequestEntryPoint;
  };
  [PROJECT_EVENTS.PROJECT_ENTRY_SELECTED]: {
    expert_id?: string;
    entry_point: ProjectRequestEntryPoint;
    method: ProjectEntryMethod;
  };
  [PROJECT_EVENTS.PROJECT_STEP_VIEWED]: {
    expert_id?: string;
    entry_point: ProjectRequestEntryPoint;
    step: ProjectStep;
  };
  [PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED]: {
    expert_id?: string;
    entry_point: ProjectRequestEntryPoint;
    send_to: 'direct' | 'match';
    tag_count: number;
    product_count: number;
    document_count: number;
    method: ProjectEntryMethod;
    /** BAL-589 — present only on a case-mounted (`entry_point: 'case'`) submit. */
    source_case_id?: string;
    /**
     * BAL-589 — whether the submitted description still matches the last generated draft.
     * The active flow's `hasEditsSinceGenerate`: the case brief flow on a case mount, the
     * BAL-254 AI flow when `method === 'ai'`, and `false` when no AI draft ever landed.
     */
    brief_edited?: boolean;
    /**
     * BAL-592 — present only when the submitted products were prefilled by an AI brief parse in
     * this panel session; omitted otherwise. Counts and the prompt version only — never names or
     * labels. `ai_products_kept` = |suggested ∩ submitted|, `products_added` = |submitted −
     * suggested|, `products_removed` = |suggested − submitted|.
     */
    ai_products_suggested?: number;
    ai_products_kept?: number;
    products_added?: number;
    products_removed?: number;
    brief_prompt_version?: string;
    /**
     * BAL-725 — present only on a refine/send submit. Counts of the four brief facts by how they
     * stand at submit; `missing_count` is facts with no value. Never the values themselves.
     */
    assumed_count?: number;
    confirmed_count?: number;
    missing_count?: number;
  };
  [PROJECT_EVENTS.PROJECT_REQUEST_CREATED]: {
    request_id: string;
    send_to: 'direct' | 'match';
    source: 'manual' | 'ai' | 'quickstart';
  };
  [PROJECT_EVENTS.PROJECT_REQUEST_STATUS_TRANSITIONED]: {
    request_id: string;
    from: string;
    to: string;
    actor: ProjectActor;
    /**
     * ms from request creation → the FIRST admin action (status was `requested`).
     * Computed server-side in the action and attached client-side. Absent on
     * later transitions. Powers the "raised → first admin action" metric.
     */
    time_to_first_admin_action_ms?: number;
  };
  [PROJECT_EVENTS.PROJECT_EXPERT_INVITED]: {
    request_id: string;
    relationship_id: string;
    expert_id: string;
    actor: 'admin';
  };
  [PROJECT_EVENTS.PROJECT_EOI_SUBMITTED]: {
    request_id: string;
    relationship_id: string;
    expert_id: string;
    /**
     * ms from the relationship invite (`invitedAt`) → the EOI submit/resubmit.
     * Computed server-side in the action and attached client-side. Powers the
     * "invite → EOI" timing metric. Optional (absent if `invitedAt` is unavailable).
     */
    time_to_eoi_ms?: number;
    /**
     * BAL-706 — true when the EOI card showed the "Before you send" steps (the expert was not yet
     * bookable when the card loaded) and the expert then sent. It does not say which step was
     * finished or where: availability is always set in Settings, and a covering admin's teammate
     * finishes their own steps elsewhere. It measures "saw the gate, then sent".
     */
    became_bookable_in_flow: boolean;
  };
  [PROJECT_EVENTS.PROJECT_EOI_WITHDRAWN]: {
    request_id: string;
    relationship_id: string;
    expert_id: string;
  };
  [PROJECT_EVENTS.PROJECT_PROPOSAL_REQUESTED]: {
    request_id: string;
    relationship_id: string;
    expert_id: string;
    actor: 'client' | 'admin';
    /**
     * Which surface committed the request. The client commits from the desktop
     * thread header or the mobile rail (A5); BAL-315 adds `'admin'` for the
     * admin Pipeline-health control acting on the client's behalf.
     */
    surface: 'header' | 'rail' | 'admin';
    /**
     * Relationships at/after `proposal_requested` on this request, INCLUDING this
     * one. Its distribution per request_id feeds the proposal-cap decision.
     * Known approximation: computed from a pre-transition snapshot, so two
     * concurrent requests on different threads can each report the same count.
     */
    proposal_request_count: number;
    /**
     * ms from the request's earliest LIVE EOI → this proposal request. Computed
     * server-side in the action and attached client-side (the `time_to_eoi_ms`
     * pattern). Known approximation: a withdrawn-and-resubmitted EOI reports the
     * resubmit time. Absent when no live EOI timestamp resolves.
     */
    time_from_first_eoi_ms?: number;
    /**
     * Interaction depth of THIS thread at commit time (live rows only). Meetings
     * are deferred — add `meeting_count` when the Booking project replaces the
     * mock call seam (`conversation_call_cta_clicked` captures intent meanwhile).
     */
    message_count: number;
    file_count: number;
    /**
     * Open threads visible to the client's island at commit time. Optional
     * (BAL-315): the admin surface has no client thread island, so it omits this.
     */
    thread_count?: number;
  };
  [PROJECT_EVENTS.CHANGES_REQUESTED]: {
    request_id: string;
    relationship_id: string;
    expert_id: string;
    section: string;
    actor: string;
  };
  [PROJECT_EVENTS.PROPOSAL_RESUBMITTED]: {
    request_id: string;
    relationship_id: string;
    expert_id: string;
    version: number;
    price_cents: number;
    currency: string;
    assumption_count: number;
    exclusion_count: number;
    additional_term_count: number;
  };
  [PROJECT_EVENTS.PROJECT_KICKOFF_APPROVED]: {
    request_id: string;
    actor: 'admin';
  };
  [PROJECT_EVENTS.PROJECT_UPFRONT_INVOICE_RAISED]: {
    request_id: string;
    relationship_id: string;
    actor: 'admin';
  };
  [PROJECT_EVENTS.PROJECT_REQUEST_DETAIL_VIEWED]: {
    request_id: string;
    lens: ProjectRequestLens;
    archetype: ProjectRequestArchetype;
    status: string;
    phase: ProjectRequestPhase;
  };
  [PROJECT_EVENTS.PROJECT_REQUEST_PHASE_FLIPPED]: {
    request_id: string;
    lens: ProjectRequestLens;
    from_phase: 'phase1';
    to_phase: 'phase2';
  };
  [PROJECT_EVENTS.PROJECT_REQUEST_DETAIL_DWELL]: {
    request_id: string;
    lens: ProjectRequestLens;
    status: string;
    dwell_ms: number;
  };
  [PROJECT_EVENTS.PROPOSAL_COHERENCE_REJECTED]: {
    /** The `@balo/db` coherence-rule discriminant (e.g. `installments_not_100`). */
    rule: string;
    pricing_method: 'fixed' | 'tm';
    /**
     * Hardcoded `'web'` today; the union lets future non-web callers reuse the event.
     * ⚠ A DIFFERENT `entry_point` VOCABULARY from `ProjectRequestEntryPoint` above (this one
     * names the calling SYSTEM, not where a panel mount was opened FROM) — two different events
     * that happen to share a property name, not one widened union.
     */
    entry_point: 'web' | 'api' | 'slack' | 'worker';
    proposal_id: string;
    relationship_id: string;
  };
  // BAL-294: estimated effort per deliverable + asymmetric total derivation.
  [PROJECT_EVENTS.MILESTONE_EFFORT_ESTIMATED]: {
    proposal_id: string;
    milestone_count: number;
    total_estimated_minutes: number;
    pricing_method: 'fixed' | 'tm';
  };
  [PROJECT_EVENTS.PROPOSAL_PRICING_METHOD_SWITCHED]: {
    proposal_id: string;
    from_method: 'fixed' | 'tm';
    to_method: 'fixed' | 'tm';
    /** Whether a typed Fixed price existed at switch time. */
    had_typed_price: boolean;
  };
  // BAL-610: composer v2.
  [PROJECT_EVENTS.PROPOSAL_MILESTONE_PRICING_TOGGLED]: {
    proposal_id: string;
    enabled: boolean;
    milestone_count: number;
  };
  [PROJECT_EVENTS.PROPOSAL_CHECKLIST_JUMPED]: {
    proposal_id: string;
    /** A web `ReadinessIssueId`; typed `string` because analytics cannot import from web. */
    issue_id: string;
    source: 'rail' | 'cta' | 'mobile_bar' | 'shortcut';
  };
  [PROJECT_EVENTS.PROPOSAL_PREVIEW_OPENED]: {
    proposal_id: string;
    pricing_method: 'fixed' | 'tm';
    is_resubmit: boolean;
    milestone_count: number;
    milestones_priced: boolean;
  };
  // BAL-611: `relationship_id` (not a proposal id, which may not exist yet) joins these two to
  // PROJECT_PROPOSAL_SUBMITTED's `ai_draft_generated`.
  [PROJECT_EVENTS.PROPOSAL_DRAFT_CLEARED]: {
    section: 'overview' | 'milestones';
    relationship_id: string;
  };
  [PROJECT_EVENTS.PROPOSAL_DRAFT_DISCARDED]: {
    relationship_id: string;
  };
  [PROJECT_EVENTS.PROPOSAL_CLAUSES_PASTED]: {
    proposal_id: string;
    kind: ProposalClauseKind;
    line_count: number;
  };
  [PROJECT_EVENTS.PROPOSAL_CLAUSE_AMOUNT_WARNING_SHOWN]: {
    proposal_id: string;
    kind: ProposalClauseKind;
  };
  // BAL-324: admin-initiated client-billing reminder from the kickoff board.
  [PROJECT_EVENTS.BILLING_REMINDER_SENT]: {
    request_id: string;
    company_id: string;
    admin_user_id: string;
    /** 1 = owner only; 2 = owner + request creator (creator ≠ owner AND a company member). */
    recipient_count: number;
    /** Whole days since proposal acceptance; `null` when no acceptance timestamp resolves. */
    days_since_acceptance: number | null;
  };
  [PROJECT_EVENTS.PROJECT_REQUEST_CLOSED]: {
    request_id: string;
    reason: ProjectRequestCloseReason;
    actor_kind: 'client' | 'balo';
    /** The request status BEFORE the close. */
    stage_at_close: string;
    open_tracks: number;
    open_proposals: number;
  };
  [PROJECT_EVENTS.PROJECT_TRACK_DECLINED]: {
    request_id: string;
    relationship_id: string;
    stage: DeclinableRelationshipStatus;
    actor_kind: 'client' | 'balo';
    had_open_proposal: boolean;
  };
  [PROJECT_EVENTS.REQUEST_OWNER_ASSIGNED]: {
    request_id: string;
    /** Whether a Balo owner was already set before this assignment (reassignment vs first assignment). */
    previous_owner_present: boolean;
    /** The case the notification rule's `condition` suppresses — the actor assigned themselves. */
    self_assigned: boolean;
    /** The owner was CLEARED (set to nobody) — without this a clear is indistinguishable from a reassignment. */
    cleared: boolean;
  };
  [PROJECT_EVENTS.INTERNAL_NOTE_CREATED]: {
    entity_type: InternalNoteEntityType;
    entity_id: string;
  };
  // BAL-254 — the AI brief path. ⚠ None of these carry `expert_id` AT ALL, in either mount mode —
  // unlike DRAWER_OPENED / STEP_VIEWED / ENTRY_SELECTED / REQUEST_SUBMITTED above, which (as of
  // BAL-582/D2) fire in every mount mode and conditionally include `expert_id` only when one is
  // bound (a plain conditional spread, never an `expert_id: undefined` key).
  [PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED]: { document_count: number; is_regenerate: boolean };
  [PROJECT_EVENTS.PROJECT_AI_GENERATE_SUCCEEDED]: {
    document_count: number;
    is_regenerate: boolean;
    tag_count: number;
    product_count: number;
    unmatched_tag_count: number;
    unmatched_product_count: number;
    duration_ms: number;
  };
  [PROJECT_EVENTS.PROJECT_AI_GENERATE_FAILED]: {
    document_count: number;
    is_regenerate: boolean;
    /** The closed literal set (@balo/shared/project-requests) — never a raw model/vendor message. */
    failure_reason: ProjectBriefFailureReason;
  };
  [PROJECT_EVENTS.PROJECT_AI_REGENERATE_CLICKED]: { had_edits: boolean };
  [PROJECT_EVENTS.PROJECT_AI_FIELDS_EDITED]: { field: ProjectAiField };
  [PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_SHOWN]: {
    /** Options the model wrote; 0 on the fallback question. */
    option_count: number;
    used_fallback: boolean;
  };
  [PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_ANSWERED]: {
    /** Toggled options, "Something else" included. */
    selected_count: number;
    has_text: boolean;
  };
  [PROJECT_EVENTS.PROJECT_NEW_REQUEST_NOTICE_SHOWN]: {
    expert_id?: string;
    entry_point: ProjectRequestEntryPoint;
  };
  [PROJECT_EVENTS.PROJECT_NEW_REQUEST_UNDO_CLICKED]: {
    expert_id?: string;
    entry_point: ProjectRequestEntryPoint;
  };
  [PROJECT_EVENTS.PROJECT_NEW_REQUEST_DISMISSED]: {
    expert_id?: string;
    entry_point: ProjectRequestEntryPoint;
  };
  // BAL-588 — both fire only on expert-bound mounts, so `expert_id` is required.
  [PROJECT_EVENTS.PROJECT_ROUTING_SWITCHED]: {
    from: 'direct' | 'match';
    to: 'direct' | 'match';
    entry_point: ProjectRequestEntryPoint;
    expert_id: string;
  };
  // `profile_data`: the panel mounted already knowing the expert is unavailable.
  // `submit_rejected`: a Direct submit was refused because the expert became unavailable.
  [PROJECT_EVENTS.PROJECT_EXPERT_UNAVAILABLE_SHOWN]: {
    expert_id: string;
    entry_point: ProjectRequestEntryPoint;
    trigger: 'profile_data' | 'submit_rejected';
  };
  // BAL-725 — refine-step events; fact names and bases only.
  [PROJECT_EVENTS.PROJECT_BRIEF_FACT_CHANGED]: {
    fact: ProjectBriefFactKey;
    previous_basis: ProjectBriefFactBasis | 'missing';
    same_value: boolean;
  };
  [PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SHOWN]: { fact: QuickQuestionFactKey };
  [PROJECT_EVENTS.PROJECT_QUICK_QUESTION_ANSWERED]: { fact: QuickQuestionFactKey };
  [PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SKIPPED]: { fact: QuickQuestionFactKey };
  // Fires once per arrival on review with a blocker, and again only if the blocker changes.
  [PROJECT_EVENTS.PROJECT_REVIEW_BLOCKED]: {
    expert_id?: string;
    entry_point: ProjectRequestEntryPoint;
    reason: 'title' | 'description_too_short' | 'description_too_long' | 'budget_range';
    method: 'manual' | 'ai';
  };
}

/**
 * Server-side project events (emitted via trackServer from RSC/Server Actions,
 * never the browser). project_request_access_denied fires at a request-detail
 * denial boundary when the would-be viewer is a DECLINED expert (BAL-276) — so we
 * can measure whether dropped/declined experts keep hitting the wall. NO PII:
 * only the request id, the denial reason, the attempted lens, and the distinct_id
 * (user UUID) — never the client's contact name/email.
 *
 * project_proposal_submitted / project_proposal_accepted are emitted SERVER-SIDE
 * (BAL-357) so the Balo service fee (`balo_fee_bps`) and the client-charged price
 * (`client_price_cents`) — from which the expert's exact payout could be backed out
 * — never transit the browser. This is an audience-boundary invariant: a client
 * must never be able to read the expert's fee/price in devtools, and vice versa.
 */
export const PROJECT_SERVER_EVENTS = {
  REQUEST_ACCESS_DENIED: 'project_request_access_denied',
  PROJECT_PROPOSAL_SUBMITTED: 'project_proposal_submitted',
  PROJECT_PROPOSAL_ACCEPTED: 'project_proposal_accepted',
  // BAL-358: an admin overrode a single request's Balo fee (basis points). Emitted
  // SERVER-SIDE only — the fee is an admin-audience figure that must never transit
  // the browser (same audience-boundary rationale as the proposal events above).
  ADMIN_PROJECT_FEE_OVERRIDDEN: 'admin_project_fee_overridden',
  // BAL-385: a client or admin downloaded the Balo-branded, client-facing proposal
  // PDF. Emitted SERVER-SIDE from the download Route Handler — proposal telemetry
  // stays off the browser (same audience-boundary rationale as the events above).
  // `audience` records WHO downloaded (client|admin); the PDF's serializer audience
  // is ALWAYS `client`, so the marked-up client figures are the only money it ever
  // carries — the fee/margin never reach this surface.
  PROJECT_PROPOSAL_PDF_DOWNLOADED: 'project_proposal_pdf_downloaded',
  // BAL-386: proposal sharing with an external colleague. All three are emitted
  // SERVER-SIDE (created/revoked in Server Actions, opened on the public server
  // page) — proposal telemetry stays off the browser (same audience-boundary
  // rationale as the events above). NEVER carry the full recipient email — the
  // create event records only the email DOMAIN.
  PROPOSAL_SHARE_CREATED: 'project_proposal_share_created',
  PROPOSAL_SHARE_OPENED: 'project_proposal_share_opened',
  PROPOSAL_SHARE_REVOKED: 'project_proposal_share_revoked',
  // BAL-604: the delivering expert passed on a project. SERVER-SIDE, from the Server Action.
  PROJECT_TRACK_PASSED: 'project_track_passed',
  // BAL-611: an AI proposal draft reached a terminal status. SERVER-SIDE, from the api worker
  // (or the web start action when the enqueue fails), fired only by the write that won the
  // row's compare-and-set, so a redelivered job never counts twice.
  PROPOSAL_DRAFT_GENERATED: 'project_proposal_draft_generated',
  // A proposal attachment was opened. SERVER-SIDE, from the download action once the gate has
  // passed and the signed URL is minted.
  PROPOSAL_ATTACHMENT_DOWNLOADED: 'project_proposal_attachment_downloaded',
  // BAL-708: an AI brief parse reached a terminal status. SERVER-SIDE, from the api worker (or
  // the web enqueue path when the hop fails), fired only by the write that won the row's
  // compare-and-set, so a redelivered job never counts twice. Carries counts, ids and model
  // metadata only: never a title, description, file name or label.
  BRIEF_PARSE_COMPLETED: 'project_brief_parse_completed',
  // BAL-710: a client's submitted request tripped the pure risk check and was put in the admin
  // queue. SERVER-SIDE, from the submit action. Carries the closed signal vocabulary only: never
  // the title, the description, a link or a contact detail.
  REQUEST_FLAGGED: 'project_request_flagged',
  // BAL-713: the client's tax locked onto a kickoff request, or the lock was held because no tax
  // rule applies. SERVER-SIDE, from the web layer once the gate or "Try again" has committed.
  // `distinct_id` is the acting user, or a `system:` id when the board's auto-skip confirmed the
  // gate. Rate and billing company only: never a tax number, address or company name.
  PROJECT_TAX_LOCKED: 'project_tax_locked',
  PROJECT_TAX_LOCK_BLOCKED: 'project_tax_lock_blocked',
  // BAL-702: an agency owner/admin handed a departed expert's open proposal to a teammate.
  // SERVER-SIDE, from the web action once the handover has committed. `distinct_id` is the
  // acting user. Counts, ids and a status only: never a name, a title or a client detail.
  PROPOSAL_EXPERT_REASSIGNED: 'project_proposal_expert_reassigned',
  // BAL-726: the starter-match job reached a terminal outcome for one submitted request.
  // SERVER-SIDE, from the worker. `distinct_id` is a system actor. Never request text, a label or
  // a title.
  REQUEST_STARTER_MATCHED: 'project_request_starter_matched',
} as const;

/** Why a would-be participant was denied. Extend as more terminal-negative
 *  relationship statuses (removed/withdrawn) gain analytics. */
export type ProjectRequestAccessDenialReason = 'declined_relationship';

/**
 * BAL-604: the entry point an expert passed from — the direct-request choice nudge, or the quiet
 * "Pass on this project" control on any other passable track.
 */
export const PROJECT_TRACK_PASS_SURFACES = ['nudge', 'control'] as const;
export type ProjectTrackPassSurface = (typeof PROJECT_TRACK_PASS_SURFACES)[number];

export interface ProjectServerEventMap {
  // BAL-604: `distinct_id` is the passing expert; `from_status` is the stage they passed from;
  // `surface` is the entry point they passed from.
  [PROJECT_SERVER_EVENTS.PROJECT_TRACK_PASSED]: {
    request_id: string;
    relationship_id: string;
    from_status: PassableRelationshipStatus;
    surface: ProjectTrackPassSurface;
    distinct_id: string;
  };
  [PROJECT_SERVER_EVENTS.REQUEST_ACCESS_DENIED]: {
    request_id: string;
    reason: ProjectRequestAccessDenialReason;
    lens_attempted: 'expert';
    distinct_id: string;
  };
  // BAL-357: emitted server-side from the expert's submit action — the fee +
  // client price never reach the browser. `distinct_id` is the acting expert.
  [PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_SUBMITTED]: {
    request_id: string;
    relationship_id: string;
    expert_id: string;
    price_cents: number;
    currency: string;
    /** Sum of milestone estimated_minutes (BAL-294). 0 for Fixed (effort is T&M-only). */
    total_estimated_minutes: number;
    /** The proposal's pricing method at submit (BAL-294). */
    pricing_method: 'fixed' | 'tm';
    /** Snapshotted Balo service margin, in basis points (BAL-357). 2500 = 25%. */
    balo_fee_bps: number;
    /** Client-charged price = applyBaloFee(price_cents, balo_fee_bps), derived
     *  SERVER-SIDE (BAL-357). `price_cents` above stays the expert's payout quote. */
    client_price_cents: number;
    /**
     * BAL-611: true iff a draft generation succeeded for this relationship, looked up at
     * submit. It records that a draft was generated, NOT that the expert adopted it: adoption
     * is the generated submits minus those whose `relationship_id` also carries
     * PROPOSAL_DRAFT_CLEARED or PROPOSAL_DRAFT_DISCARDED.
     */
    ai_draft_generated: boolean;
    /** How many items the proposal lists under each clause heading at submit. */
    assumption_count: number;
    exclusion_count: number;
    additional_term_count: number;
    distinct_id: string;
  };
  // BAL-357: emitted server-side from the client's accept action — the fee +
  // client price never reach the browser. `distinct_id` is the acting client.
  [PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_ACCEPTED]: {
    request_id: string;
    relationship_id: string;
    expert_id: string;
    proposal_id: string;
    /** Snapshotted Balo service margin, in basis points (BAL-357). 2500 = 25%. */
    balo_fee_bps: number;
    /** Client-charged price = applyBaloFee(proposal.price_cents, balo_fee_bps),
     *  derived SERVER-SIDE (BAL-357), never on the client. */
    client_price_cents: number;
    /** How many additional terms the client agreed to by accepting. */
    additional_term_count: number;
    /** BAL-662: the Projects MSA version recorded on the proposal at accept (an ISO date). */
    terms_version: string;
    /** BAL-712: the client's tax preview state at accept. Inlined: analytics must not import web. */
    tax_state: 'applies' | 'none' | 'unknown' | 'no_rule';
    distinct_id: string;
  };
  // BAL-358: emitted server-side from the admin fee-override action, ONLY on a real
  // change (a no-op override emits nothing). `distinct_id` is the acting admin.
  [PROJECT_SERVER_EVENTS.ADMIN_PROJECT_FEE_OVERRIDDEN]: {
    project_request_id: string;
    previous_bps: number;
    new_bps: number;
    distinct_id: string;
  };
  // BAL-385: emitted server-side from the client-facing proposal PDF Route Handler
  // on a successful download (cache hit or miss). `audience` is the DOWNLOADER's
  // lens (client|admin); the serializer that builds the PDF always runs with the
  // `client` audience, so no fee/margin/expert-quote figure is ever in the document.
  // `version` is the proposal version stamped on the PDF; `distinct_id` is the
  // downloader's user id. BAL-668: `accepted_copy` true means the frozen accepted
  // copy was served (the proposal was `accepted`), false means the versioned
  // read-through cache path.
  [PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_PDF_DOWNLOADED]: {
    proposal_id: string;
    version: number;
    audience: 'client' | 'admin';
    accepted_copy: boolean;
    distinct_id: string;
  };
  // BAL-386: a client member minted a share link for an external colleague. Emitted
  // server-side from the share Server Action. `recipient_email_domain` is the DOMAIN
  // only (never the full address); `distinct_id` is the sharing user.
  [PROJECT_SERVER_EVENTS.PROPOSAL_SHARE_CREATED]: {
    relationship_id: string;
    recipient_email_domain: string;
    distinct_id: string;
  };
  // BAL-386: an external colleague opened a valid share link. Emitted server-side
  // from the public shared-proposal page. `first_open` is true only on the first
  // valid hit; `distinct_id` is a synthetic per-link id (`share_{id}`) — no user.
  [PROJECT_SERVER_EVENTS.PROPOSAL_SHARE_OPENED]: {
    share_link_id: string;
    first_open: boolean;
    distinct_id: string;
  };
  // BAL-386: the sharer revoked a share link. Emitted server-side from the revoke
  // Server Action. `distinct_id` is the revoking user.
  [PROJECT_SERVER_EVENTS.PROPOSAL_SHARE_REVOKED]: {
    share_link_id: string;
    distinct_id: string;
  };
  // BAL-611: `latency_ms` is the row's `completed_at − created_at`; `milestone_count` is 0 on
  // a failure. `distinct_id` is the expert who opened the composer.
  // BAL-710: `suspected_injection` is the model's own flag and nothing else (analytics only);
  // `injection_signals` is the closed vocabulary from the plain-code scan.
  [PROJECT_SERVER_EVENTS.PROPOSAL_DRAFT_GENERATED]: {
    relationship_id: string;
    status: 'succeeded' | 'failed';
    latency_ms: number;
    milestone_count: number;
    suspected_injection: boolean;
    injection_signals: AiInjectionSignal[];
    distinct_id: string;
  };
  [PROJECT_SERVER_EVENTS.PROPOSAL_ATTACHMENT_DOWNLOADED]: {
    request_id: string;
    relationship_id: string;
    proposal_id: string;
    /** The viewer's side of the proposal: the client party, the delivering expert, or Balo staff. */
    lens: 'client' | 'expert' | 'admin';
    distinct_id: string;
  };
  // BAL-708: never carries a title, description, file name or label. `latency_ms` is the row's
  // `completed_at − created_at`; the counts are 0 on a failure.
  [PROJECT_SERVER_EVENTS.BRIEF_PARSE_COMPLETED]: {
    status: 'succeeded' | 'failed';
    failure_reason: ProjectBriefFailureReason | null;
    source: 'documents' | 'text' | 'text_and_documents' | 'case';
    /** Characters of typed description; 0 when there is none. Never the text itself. */
    text_length: number;
    document_count: number;
    text_document_count: number;
    tag_count: number;
    product_count: number;
    model_id: string | null;
    prompt_version: string | null;
    input_tokens: number | null;
    output_tokens: number | null;
    latency_ms: number;
    suspected_injection: boolean;
    injection_signals: AiInjectionSignal[];
    company_id: string;
    distinct_id: string;
  };
  [PROJECT_SERVER_EVENTS.REQUEST_FLAGGED]: {
    request_id: string;
    signals: RequestRiskSignal[];
    send_to: 'direct' | 'match';
    distinct_id: string;
  };
  [PROJECT_SERVER_EVENTS.PROJECT_TAX_LOCKED]: {
    request_id: string;
    billing_entity: string;
    rate_bps: number;
    preview_differed: boolean;
    delivered_to_australia: boolean;
    /** Whether the client's own billing confirmation locked it, or staff used "Try again". */
    source: 'billing_confirmed' | 'staff_retry';
    distinct_id: string;
  };
  [PROJECT_SERVER_EVENTS.PROJECT_TAX_LOCK_BLOCKED]: {
    request_id: string;
    /** Why no rule applied: the resolver's reason, or a gate confirmed with no billing row. */
    reason: NoRuleReason | 'no_billing_details';
    source: 'billing_confirmed' | 'staff_retry';
    distinct_id: string;
  };
  // BAL-702: `hours_waiting` is whole hours since the expert departed; `direct_request` is true
  // when the request named the expert and the handover repointed it.
  [PROJECT_SERVER_EVENTS.PROPOSAL_EXPERT_REASSIGNED]: {
    proposal_status: 'draft' | 'submitted' | 'changes_requested';
    hours_waiting: number;
    assigned_to_self: boolean;
    cancelled_call_count: number;
    direct_request: boolean;
    distinct_id: string;
  };
  // BAL-726: `latency_ms` is the job's run time, not its time in the queue.
  [PROJECT_SERVER_EVENTS.REQUEST_STARTER_MATCHED]: {
    /** `withheld` = a suggestion the safety checks refused. */
    outcome: 'matched' | 'suggested' | 'withheld' | 'failed';
    latency_ms: number;
    distinct_id: string;
  };
}
