/**
 * project-requests — BAL-540's ONE definition of the two request-lifecycle string unions that
 * every layer of this feature needs, and the ONE narrowing for each.
 *
 * WHY HERE AND NOT `@balo/db` (which owns the pgEnums). `@balo/shared` must not import
 * `@balo/db`: a client component that value-imports `@balo/db` drags the `postgres` driver into
 * the browser bundle and fails `next build` (it cannot resolve Node builtins like `tls`). Both
 * unions are needed by CLIENT islands (`close-copy.ts`, `thread-actions.ts`, the close sheet and
 * the decline dialog), by `packages/shared`'s own notification payloads and by
 * `packages/analytics`' event map — none of which may depend on `@balo/db`. So this module
 * RESTATES the vocabulary, exactly as `meetings/recording-view.ts` restates
 * `MeetingRecordingStatus`, and `packages/db/src/schema/project-requests.ts` +
 * `repositories/request-expert-relationships.ts` carry `Exact<>` compile-time pins that turn a
 * drift between the two into a TYPE ERROR rather than a runtime surprise.
 *
 * ⚠ NO `.js` EXTENSIONS ON RELATIVE IMPORTS IN `packages/shared`. EVER
 * (memory `reference_balo_shared_no_js_extensions_in_reexports`).
 *
 * PURE. No I/O, no clock, no `server-only`.
 */

// BAL-254 — the AI-assisted brief parse's contract (caps, the closed failure vocabulary, and
// the two persisted shapes). Its own file rather than more lines here: `@balo/db`'s schema
// imports it TYPE-ONLY, `apps/api`'s worker imports it for values, and a client island imports
// the failure vocabulary — three consumers with nothing to do with the lifecycle unions below.
export * from './brief-parse';

// BAL-724 — the brief parse's one follow-up question: its topic list, caps, persisted shape and
// the single narrowing the worker (write) and the poll action (read) share.
export * from './brief-follow-up';

// BAL-725 — the four checkable facts of an AI-drafted brief (Stated / Assumed / Confirmed), their
// vocabulary, the model-output narrowing, the tolerant read, and the submit schema.
export * from './brief-facts';

// BAL-611 — the AI-drafted proposal's contract (caps, polling budget, the closed failure
// vocabulary, and the persisted output shape). Its own file for the same three-consumer reason
// as `brief-parse`: `@balo/db` imports it type-only, `apps/api` and `apps/web` for values.
export * from './proposal-draft';

// BAL-254 W9 — the draft-stage document-key boundary (Ruling A). Its own file, and here rather
// than in `apps/web`, because `apps/api`'s worker re-asserts the SAME predicate against the
// persisted row and cannot import from `apps/web`. See `document-key.ts`'s docblock.
export * from './document-key';

// BAL-592 — the single taxonomy-label normaliser. Here because `apps/api`'s brief-parse resolver
// and `packages/db`'s seed-integrity test must agree on it, and neither may import the other.
export * from './taxonomy-label';

// The proposal's three clause lists (assumptions, exclusions, additional terms): the kinds, the
// caps and the text clean-up shared by the db pin, the save actions and the composer.
export * from './clauses';

// The client-visibility rule: a client sees an expert only once their track has opened.
export * from './client-visibility';

// What an accepted proposal makes due before kickoff — shared by the accept modal, the kickoff
// checklist and `@balo/db`'s kickoff approval guard.
export * from './upfront-due';

/**
 * The relationship statuses a track can actually be declined FROM — i.e. exactly the sources
 * whose `RELATIONSHIP_STATUS_TRANSITIONS` entry carries a `'declined'` edge. NOT `accepted`
 * (refused by the repository's own transition guard) and NOT `declined` (already terminal).
 *
 * ⚠ AN ALLOW-LIST, NOT A COMPLEMENT — a seventh `request_expert_relationship_status` label is
 * therefore NOT declinable until somebody adds it here consciously. Pinned to the transitions
 * map by `packages/db/src/invariants/declinable-statuses-match-the-transitions.test.ts`, which
 * goes red if a new label gains a `'declined'` edge without joining this tuple.
 */
export const DECLINABLE_RELATIONSHIP_STATUSES = [
  'invited',
  'eoi_submitted',
  'proposal_requested',
  'proposal_submitted',
] as const;

/**
 * The stage a track was declined FROM. Named for the DOMAIN fact (a relationship status), not
 * for any one surface — the close sheet, the decline dialog, both Server Actions, both
 * notification payloads and the analytics event all take this exact type.
 */
export type DeclinableRelationshipStatus = (typeof DECLINABLE_RELATIONSHIP_STATUSES)[number];

/**
 * THE narrowing. `null` for `accepted` / `declined` / anything unrecognised — a value-returning
 * narrow, never a throw, because most call sites are display-only and render whatever row the
 * UI happens to hold. The one boundary that genuinely cannot proceed on `null`
 * (`_actions/_shared/decline-track-stage.ts`) wraps this and decides for itself.
 *
 * Cast-free by construction: `Array.prototype.find` over the literal tuple returns the union.
 */
export function narrowToDeclinableRelationshipStatus(
  status: string
): DeclinableRelationshipStatus | null {
  return DECLINABLE_RELATIONSHIP_STATUSES.find((candidate) => candidate === status) ?? null;
}

/**
 * BAL-604 — the relationship statuses an EXPERT may pass on a project FROM: every declinable
 * stage BEFORE the expert has put a proposal in front of the client. NOT `proposal_submitted`
 * (the client is now judging a live proposal), and never `accepted` / `declined` (terminal).
 *
 * ⚠ A SUBSET OF {@link DECLINABLE_RELATIONSHIP_STATUSES}, PINNED BY `satisfies`. A pass ends the
 * track through the same `→ declined` edge a client decline uses, so a stage that is not
 * declinable cannot be passable — naming one here is a compile error.
 *
 * One definition behind the repository's guard (`requestExpertRelationshipsRepository.passTrack`),
 * the Server Action, the request-detail mount, the notification payload and the analytics event.
 */
export const PASSABLE_RELATIONSHIP_STATUSES = [
  'invited',
  'eoi_submitted',
  'proposal_requested',
] as const satisfies readonly DeclinableRelationshipStatus[];

/** The stage an expert passed FROM. @see PASSABLE_RELATIONSHIP_STATUSES */
export type PassableRelationshipStatus = (typeof PASSABLE_RELATIONSHIP_STATUSES)[number];

/**
 * THE passable narrowing — `null` for `proposal_submitted` / `accepted` / `declined` / anything
 * unrecognised. Value-returning rather than throwing, for the same reason as
 * {@link narrowToDeclinableRelationshipStatus}: display call sites render whatever row they
 * hold, and the write boundaries decide for themselves what a `null` means.
 */
export function narrowToPassableRelationshipStatus(
  status: string
): PassableRelationshipStatus | null {
  return PASSABLE_RELATIONSHIP_STATUSES.find((candidate) => candidate === status) ?? null;
}

/**
 * Which part of a submitted proposal a client's change request targets. Mirrors the DB
 * `proposal_change_section` pgEnum (`packages/db/src/schema/enums.ts`), which is the source of
 * truth and which the `proposals.section` column enforces.
 *
 * ⚠ RE-DECLARED, NOT DERIVED FROM `@balo/db` — deliberately, for the same reason as the two
 * tuples below it: this module is value-imported from a client island
 * (`components/balo/project-request/proposal/changes-modal.tsx`), and a client component that
 * value-imports `@balo/db` breaks the web build. Keeping the tuple dependency-free is the price
 * of a single source that both apps and the browser bundle can reach.
 *
 * BAL-427 — before this tuple the five values were spelled SIX times (the pgEnum, the shared
 * notification payload as a bare `string`, the publish Zod arm, the Server Action's input gate,
 * and twice in the modal). Four of those now read from here.
 */
export const PROPOSAL_CHANGE_SECTIONS = [
  'general',
  'milestones',
  'pricing',
  'payment_terms',
  'timeline',
  'assumptions_exclusions',
  'terms',
] as const;

/** @see PROPOSAL_CHANGE_SECTIONS */
export type ProposalChangeSection = (typeof PROPOSAL_CHANGE_SECTIONS)[number];

/** The section as a noun phrase, for "asked for a change to ..." in emails and in-app copy. */
export const PROPOSAL_CHANGE_SECTION_PHRASE: Record<ProposalChangeSection, string> = {
  general: 'the proposal',
  milestones: 'the milestones',
  pricing: 'the pricing',
  payment_terms: 'the payment schedule',
  timeline: 'the timeline',
  assumptions_exclusions: 'the assumptions and exclusions',
  terms: 'the terms',
};

/** The phrase for a stored section string; anything unrecognised reads as the whole proposal. */
export function proposalChangeSectionPhrase(section: string): string {
  const known = PROPOSAL_CHANGE_SECTIONS.find((candidate) => candidate === section);
  return PROPOSAL_CHANGE_SECTION_PHRASE[known ?? 'general'];
}

/**
 * Why a request was CLOSED (`project_request_close_reason`). `withdrawn` is the CLIENT arm's
 * only reason — closing your own request IS a withdrawal, so it is stated rather than chosen;
 * the Balo arm picks one of the other three.
 */
export const PROJECT_REQUEST_CLOSE_REASONS = [
  'withdrawn',
  'declined',
  'unfilled',
  'superseded',
] as const;

/** @see PROJECT_REQUEST_CLOSE_REASONS */
export type ProjectRequestCloseReason = (typeof PROJECT_REQUEST_CLOSE_REASONS)[number];

/**
 * The three reasons only BALO may pick — the full set minus the client's own `withdrawn`. One
 * definition behind the admin close sheet's picker, the admin action's Zod enum and its result
 * type. `satisfies` makes an invented reason a compile error here rather than a runtime 400.
 */
export const BALO_CLOSE_REASONS = [
  'declined',
  'unfilled',
  'superseded',
] as const satisfies readonly ProjectRequestCloseReason[];

/** @see BALO_CLOSE_REASONS */
export type BaloCloseReason = (typeof BALO_CLOSE_REASONS)[number];

/**
 * THE close-reason narrowing, for the two places a reason arrives as `unknown` (the merged
 * notification payload the api templates read). `null` for anything unrecognised — the caller
 * decides what to degrade to, rather than this module guessing on its behalf.
 */
export function narrowToProjectRequestCloseReason(
  value: unknown
): ProjectRequestCloseReason | null {
  if (typeof value !== 'string') return null;
  return PROJECT_REQUEST_CLOSE_REASONS.find((candidate) => candidate === value) ?? null;
}

/**
 * BAL-582 — THE ONE definition of where a `ProjectRequestPanel` mount was opened FROM. Moved
 * here (BAL-540 precedent, same file) from `panel/use-project-draft.ts` because it is now needed
 * by `@balo/analytics`'s `ProjectEventMap` (D2: every panel funnel event carries `entry_point`),
 * which must not depend on `apps/web`. `use-project-draft.ts` re-exports this rather than
 * declaring its own union; `panel/index.ts` and `project-request-panel.tsx` keep re-exporting it
 * from there, so no import site outside this package needs to change.
 *
 * `'home'` is the context-free Match-mode mount opened from the marketing home hero (BAL-582);
 * its draft key is `balo:project-draft:entry:home`.
 *
 * `'case'` is the "Convert to project" mount on a case (BAL-589), bound to the case's expert;
 * its draft key is `balo:project-draft:case:{caseId}`, checked before the expert key.
 *
 * `'projects'` is the context-free Match-mode mount opened from the `/projects` portfolio inbox
 * (empty-state CTA and "New request"); its draft key is `balo:project-draft:entry:projects`.
 *
 * `'engagement'` is the context-free Match-mode mount opened from a completed engagement's
 * "Start your next project"; its draft key is `balo:project-draft:entry:engagement`.
 *
 * `'admin_raise'` is the staff raise mode (BAL-693): the same context-free Match mount, opened from
 * Admin › Requests to raise a request for a client who isn't on Balo yet; its draft key is
 * `balo:project-draft:entry:admin_raise`.
 */
export type ProjectRequestEntryPoint =
  | 'profile'
  | 'search'
  | 'card'
  | 'direct'
  | 'home'
  | 'case'
  | 'projects'
  | 'engagement'
  | 'admin_raise';

export * from './proposal-review';
export * from './proposal-contact-unopened';
export * from './proposal-contact-link';
export * from './expert-invitation';

// BAL-710 — the prompt-injection signal vocabulary, the whole-phrase matcher both scans share,
// and the pure submit-time risk check on a client's request.
export * from './phrase-match';
export * from './ai-injection-signals';
export * from './request-risk-signals';

// BAL-726 — the starter suggestions clients see in the Describe step: vocabulary, seed rows, and
// the pure pin / shown-starters / merge-rollup rules shared by the db, api and both web surfaces.
export * from './request-starters';
