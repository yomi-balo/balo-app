/**
 * Cross-app notification event payloads shared by apps/api (engine) and apps/web (publisher).
 * BAL-290 establishes this shared home; older event payloads still mirror across the two files —
 * migrate opportunistically.
 */

/**
 * BAL-412 (F17) — the settlement shapes are IMPORTED, never re-spelled inline.
 *
 * CLAUDE.md forbids a repeated string union: `credit_settlement_shape` (`enums.ts`) is the source
 * of truth and `MeetingSettlementShape` (`../credit`) is its one dependency-free derivation —
 * already in THIS package, so the import costs no new dependency and cannot drag `@balo/db`
 * anywhere. `PaymentChargedPayload` and `PayoutRecordedPayload` both spelled the four labels out
 * by hand; a fifth shape would have had to be added in two more places, silently.
 *
 * ⚠ Relative, EXTENSION-LESS (memory `reference_balo_shared_no_js_extensions_in_reexports`) —
 * packages/shared is consumed as raw TS by Turbopack, so a `.js` suffix here 404s the web build
 * while every local gate stays green. Opposite rule to `apps/api`.
 */
import type { DebtCoveringCreditReason, MeetingSettlementShape } from '../credit';
import { htmlToPlainText } from '../rich-text';
import type { ReminderStepFields } from './reminder-sequences';
/**
 * BAL-540 (fix round) — the two request-lifecycle unions are IMPORTED, never re-spelled inline,
 * for the same reason the settlement shapes above are. `../project-requests` is this package's
 * own dependency-free home for them (a client island cannot value-import `@balo/db`).
 */
import type {
  DeclinableRelationshipStatus,
  PassableRelationshipStatus,
  ProjectRequestCloseReason,
  ProposalChangeSection,
} from '../project-requests';

// ── Preview text (BAL-424) ─────────────────────────────────────────────────────────────
//
// HOISTED HERE FROM `apps/web` BECAUSE BOTH APPS NOW NEED IT AND NEITHER MAY IMPORT THE
// OTHER. `apps/web` derives a message preview at publish time; `apps/api`'s
// `conversation_unread` recheck REBUILDS one at fire time from the newest unread body it
// just read. Two copies would be two truncation rules — and would trip the SonarCloud
// new-code duplication gate. `apps/web`'s `conversation-view-types.ts` and
// `rich-text/plain-text.ts` both delegate here rather than keeping their own copies.

// `htmlToPlainText` / `stripHtmlTags` are defined in `../rich-text` and re-exported here unchanged.
export { htmlToPlainText, stripHtmlTags } from '../rich-text';

/** Preview length cap — the single source of the 140-char truncation rule. */
export const PREVIEW_MAX_CHARS = 140;

/** Truncate plain text to the preview rule: ≤140 chars, ellipsis on overflow. */
export function previewOfPlainText(text: string): string {
  if (text.length <= PREVIEW_MAX_CHARS) return text;
  return `${text.slice(0, PREVIEW_MAX_CHARS - 1).trimEnd()}…`;
}

/**
 * Sanitised-HTML → notification preview, in one hop: the shape both the web publisher and the
 * API recheck need. Returns `''` for an effectively empty body.
 */
export function previewOfHtmlBody(bodyHtml: string): string {
  return previewOfPlainText(htmlToPlainText(bodyHtml));
}

// BAL-386 — a file attachment carried by a notification email. The engine resolves
// the bytes at delivery time (the worker reads from R2 by key), keeping the BullMQ
// payload light. `source: 'r2'` is the only backend today; the discriminant leaves
// room for others without breaking existing carriers.
export interface EmailAttachmentSpec {
  source: 'r2';
  key: string; // R2 object key, e.g. proposals/{proposalId}/client-{layoutVersion}.pdf
  filename: string; // download filename shown to the recipient
}

// BAL-386 — a client member shared a submitted proposal with an external colleague.
// External `email_address` path (the BAL-341 / expert.referral_invited precedent):
// there is no Balo user row to hydrate, so the address rides in the payload.
// `correlationId` = the proposal_share_links row id (dedup + external dispatch key).
// `recipientEmail` + `shareToken` are the deliberate PII-in-queue exception —
// `shareToken` is the RAW ≥256-bit magic-link token and appears ONLY inside the
// emailed URL (never stored, never logged). The attached PDF is already
// client-priced, so the email carries NO expert-facing figures.
export interface ProposalSharedPayload {
  correlationId: string; // = proposal_share_links.id → BullMQ jobId dedup
  recipientEmail: string; // external target (delivery + dedup identity)
  shareToken: string; // raw ≥256-bit token → `${APP_URL}/shared/proposals/{shareToken}`
  sharerName: string; // retrospective person ("Dana Okafor")
  sharerOrgLabel: string; // client company name ("Acme Industrial")
  proposalTitle: string; // email subject/body
  note?: string; // optional sharer note (plain text)
  expiresOn: string; // pre-formatted UTC date ("13 August 2026") — helpful-fact expiry
  attachments: EmailAttachmentSpec[]; // current client PDF
}

// BAL-694 / BAL-697 — the identity an email is sent under: the From display name (the address is
// unchanged) and where replies go. Exactly one of the two Reply-To fields is set: the Balo user
// whose address becomes Reply-To (resolved at send time), or an exact per-send reply address that
// routes the reply onto the request. Only the standard email adapter reads it; every other email
// keeps the plain "Balo" sender and no Reply-To.
export type ProposalSenderIdentity =
  | { displayName: string; replyToUserId: string; replyToAddress?: never }
  | { displayName: string; replyToAddress: string; replyToUserId?: never };

// BAL-694 — the three-line summary box in the contact's email. Every figure is CLIENT price.
export interface ProposalContactEmailSummary {
  total: string;
  timeline: string;
  payment: string;
}

// BAL-694 — staff sent (or resent) a submitted proposal to the pending owner contact of a
// company nobody has joined. External `email_address` path, the `proposal.shared` precedent:
// `recipientEmail` + `shareToken` are the same deliberate PII-in-queue exception, and
// `correlationId` = the contact's proposal_share_links row id. The email carries client price
// only; `noteHtml` is sanitised by the publisher.
export interface ProposalSentToContactPayload {
  correlationId: string; // = proposal_share_links.id → BullMQ jobId dedup
  recipientEmail: string;
  shareToken: string; // raw token → `${APP_URL}/shared/proposals/{shareToken}`
  contactFirstName: string;
  ownerName: string;
  ownerFirstName: string;
  senderIdentity: ProposalSenderIdentity;
  proposalTitle: string;
  expertName: string;
  expertOrgName: string | null;
  summary: ProposalContactEmailSummary;
  noteHtml?: string;
  attachments: EmailAttachmentSpec[];
  // BAL-697 — true when the Reply-To is a per-send reply address, so the email can say replies
  // are saved with the proposal. Optional so a web build and an API build deployed at different
  // times both parse the payload.
  repliesFiled?: boolean;
}

// BAL-694 — the contact opened their link on Balo for the first time. Targets the Balo owner
// in-app via `recipientUserId`.
export interface ProposalContactOpenedPayload {
  correlationId: string; // = proposal_share_links.id (first open happens once)
  recipientUserId: string;
  contactFirstName: string;
  proposalTitle: string;
  projectRequestId: string;
  relationshipId: string;
}

// BAL-696 — someone other than the contact (a verified colleague who joined the company from
// the emailed proposal) accepted the proposal. Targets the contact and the request's Balo owner.
// `recipientEmail` is the same deliberate PII-in-queue exception as `proposal.sent_to_contact`;
// it is set only while the contact holds no account in the company. `userId` is never set:
// the `'self'` recipient reads it before `recipientUserId`.
export interface ProposalAcceptedByColleaguePayload {
  correlationId: string; // = proposalId — one fresh accept, one notification
  projectRequestId: string;
  relationshipId: string;
  proposalTitle: string;
  companyName: string;
  expertName: string;
  acceptorName: string;
  contactFirstName: string;
  recipientEmail?: string; // contact has no account in the company → email_address path
  ownerUserId?: string; // the contact's user id once they hold the company → owner path
  recipientUserId?: string; // the request's Balo owner → in-app via 'self'
}

// BAL-290 (A6.4) changes-requested loop. The CLIENT requested changes on the
// expert's submitted proposal — targets the EXPERT (via `expertProfileId`, the
// resolver hydrates data.expert exactly like project.proposal_accepted), carrying
// the requester's section + note for the email/in-app body. BAL-720: Balo staff raise it too,
// on a company nobody has joined (`requestedBy: 'balo'`).
export interface ProjectChangesRequestedPayload {
  correlationId: string; // proposalId — distinct row per round, naturally unique
  projectRequestId: string;
  relationshipId: string;
  expertProfileId: string; // → resolver hydrates data.expert; recipient:'expert'
  clientName: string; // requester display name — email/in-app body; "{first} @ Balo" when staff raised it
  projectTitle: string; // request title — email/in-app body
  section: ProposalChangeSection; // which part of the proposal needs work
  note: string; // the requester's change note — email/in-app body
  requestedBy?: 'client' | 'balo'; // BAL-720 — absent means client, so in-flight jobs keep working
}

// BAL-323 client billing captured. The CLIENT (a company owner/admin) submitted
// their company's billing identity for the first time, auto-confirming the
// `client_billing` kickoff gate — targets the ADMINS (in-app "ready to invoice"
// ops nudge, fanned out over `data.adminUserIds`). `correlationId` = companyId so
// the "confirmed" nudge is deduped to once ever per company (billing is a
// company-level, once-ever concern).
export interface BillingDetailsConfirmedPayload {
  correlationId: string; // = companyId — once-ever-per-company dedup
  companyId: string;
  companyName: string; // in-app body — "…confirmed for {companyName} — ready to invoice."
  projectRequestId: string; // deep link to the kickoff board
}

// BAL-290 (A6.4) proposal versioning. The EXPERT resubmitted as v(n+1) — targets
// the CLIENT (via `recipientId` = client user id, drives recipient:'client'
// resolution exactly like project.proposal_submitted).
export interface ProjectProposalResubmittedPayload {
  correlationId: string; // "<v2ProposalId>--v<version>" — uuid + version suffix
  projectRequestId: string;
  relationshipId: string;
  recipientId?: string; // = client user id → resolves recipient:'client'; absent while nobody has joined (BAL-720)
  expertName: string; // resubmitting expert's display name — email/in-app body
  projectTitle: string; // request title — email/in-app body
  version: number; // the new proposal version (≥2)
  priceCents: number; // updated proposal price — email/in-app body
  currency: string; // e.g. 'aud' — email/in-app body
  companyId?: string; // BAL-720 — the resolver reads the company's membership to decide the Balo alert
  baloOwnerUserId?: string | null; // BAL-720 — the request's Balo owner; null ⇒ every admin is alerted
  clientCompanyName?: string; // BAL-720 — "Review it and send it to {clientCompanyName}"; 'the client' fallback
  submitterLabel?: string; // BAL-720 — "{first} @ {agency}", or the first name alone when independent
}

// BAL-332 (D2) expert milestone completed. The delivering EXPERT marked a milestone
// complete on a live engagement — fans out to the CLIENT company owner
// (recipient:'client' via `recipientId`; email + in-app) and the Balo ADMINS
// (recipient:'admin_users' fan-out; in-app). `correlationId =
// `${milestoneId}:${completedAtEpochMs}`` — idempotent per completion, yet a genuine
// revert→re-complete cycle gets a fresh `completedAt` → a new key → re-notifies.
// `recipientId` is absent for a retainer / owner-miss (the client rules skip; admins
// still fire). Copy uses BAL-329 conventions (PROSPECTIVE names the PARTY,
// RETROSPECTIVE names the PERSON "@ agency" first mention).
export interface EngagementMilestoneCompletedPayload {
  correlationId: string; // `${milestoneId}:${completedAtEpochMs}` — idempotent per completion
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  milestoneId: string;
  recipientId?: string; // client company owner user id → recipient:'client'; absent for retainers/no-owner
  expertPartyLabel: string; // {Expert} — email subject (prospective party)
  actorExpertLabel: string; // {actorExpert} — email/in-app body (retrospective person)
  projectTitle: string; // {title} — subject + admin in-app body
  milestoneTitle: string;
  completedOn: string; // "30 Jun 2026" (server, UTC en-GB)
  completionNote?: string; // verbatim when present
  completedCount: number; // {n} — completed live milestones incl. this one
  totalCount: number; // {m} — total live milestones
}

// BAL-624 first crossing of a milestone's estimate by logged time. Fans out to the CLIENT
// company owner (email + in-app) and the Balo ADMINS (in-app); the expert gets nothing.
// `correlationId = `${milestoneId}:estimate_exceeded:${estimatedMinutes}`` — one notice per
// milestone per estimate, yet a raised estimate that is crossed again notifies again. Labels carry
// hours, never money. `recipientId` is absent for a retainer / owner-miss (client rules skip;
// admins still fire).
export interface EngagementMilestoneEstimateExceededPayload {
  correlationId: string; // `${milestoneId}:estimate_exceeded:${estimatedMinutes}`
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  milestoneId: string;
  recipientId?: string; // client company owner user id → recipient:'client'
  expertPartyLabel: string; // prospective party label
  actorExpertLabel: string; // retrospective person label
  projectTitle: string;
  milestoneTitle: string;
  loggedHoursLabel: string; // e.g. "8.5 hrs"
  estimatedHoursLabel: string; // e.g. "8 hrs"
  // Optional so a Vercel-ahead or Railway-ahead deploy still validates.
  expertProfileId?: string; // delivering expert profile; no rule reads it (agency admins resolve from the engagement's pin)
  actorUserId?: string; // exclusion only (never `userId`, which would trigger data.user / self)
  deliveringExpertName?: string; // full person name
}

// BAL-626 (D15b) someone other than a time entry's author edited or removed it. Goes to the
// entry's AUTHOR alone (recipient:'self' via `userId`; email + in-app — these are their billable
// hours). The never-self guard lives in the rule condition (`actorUserId !== userId`), so the
// publisher need not pre-filter. `correlationId = `${timeEntryId}:${change}:${updatedAtEpochMs}``.
// `hoursLabel` is the hours after an edit, and the removed hours on a removal.
export interface EngagementTimeEntryChangedPayload {
  correlationId: string; // `${timeEntryId}:${change}:${updatedAtEpochMs}`
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  timeEntryId: string;
  userId: string; // entry author → recipient:'self'
  actorUserId: string;
  change: 'edited' | 'removed';
  actorExpertLabel: string; // retrospective Person @ Agency
  projectTitle: string;
  workedOnLabel: string; // e.g. "14 Oct"
  hoursLabel: string; // e.g. "2.5 hrs"
}

// BAL-332 (D2) expert milestone reverted. The delivering EXPERT moved a completed
// milestone back to in progress — fans out to the CLIENT company owner and the Balo
// ADMINS (in-app both; reverts are never silent). `correlationId =
// `${milestoneId}:reverted:${updatedAtEpochMs}``. `recipientId` absent → client rule
// skips; admins still fire.
export interface EngagementMilestoneRevertedPayload {
  correlationId: string; // `${milestoneId}:reverted:${updatedAtEpochMs}`
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  milestoneId: string;
  recipientId?: string; // client owner user id → recipient:'client'
  actorExpertLabel: string; // {actorExpert} — in-app body
  milestoneTitle: string;
}

// BAL-333 (D3) expert delivery-plan scope changed. The delivering EXPERT adjusted the
// delivery plan on a live engagement — added a milestone, materially/cosmetically
// edited one, or removed one. Fans out to the CLIENT company owner (recipient:'client'
// via `recipientId`; email + in-app — the client is TOLD, not asked; the price is
// unchanged, stated in copy) and the Balo ADMINS (recipient:'admin_users' fan-out;
// in-app). One event covers add/edit/remove (the subject/body/CTA are identical — only
// `changeSummary` differs); `changeKind` is carried for observability + a future
// divergence seam. Idempotency/debounce lives in `correlationId` (Decision D):
// `${milestoneId}:added|:removed` (one-shot) | `${id}:edited:${updatedAtMs}` (material,
// always re-notifies) | `${id}:edited:${bucket}` (cosmetic title-only, debounced).
// `recipientId` is absent for a retainer / owner-miss (the client rules skip; admins
// still fire). Copy uses BAL-329 conventions (RETROSPECTIVE names the PERSON "@ agency"
// on first mention).
/**
 * The three shapes an expert-side milestone scope change can take. Declared ONCE here
 * rather than spelled out as an inline union at each use, so the notification payload
 * below and the web action that builds its `changeSummary` cannot drift apart.
 */
export const MILESTONE_CHANGE_KINDS = ['added', 'edited', 'removed'] as const;

/** @see MILESTONE_CHANGE_KINDS */
export type MilestoneChangeKind = (typeof MILESTONE_CHANGE_KINDS)[number];

export interface EngagementScopeChangedPayload {
  correlationId: string; // dedup/debounce key — see Decision D
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  milestoneId?: string; // the affected milestone
  recipientId?: string; // client company owner user id → recipient:'client'; absent → client rules skip
  actorExpertLabel: string; // {actorExpert} — retrospective person ("Priya" / "Priya @ CloudPeak")
  projectTitle: string; // {title} — subject + admin in-app body
  changeKind: MilestoneChangeKind;
  changeSummary: string; // "added 'Data migration dry-run'" | "removed 'X'" | "updated 'Y'"
  /**
   * A short before/after of the wording (at most 320 characters), set only when the edit
   * changes a milestone that came from the accepted proposal.
   */
  changeDetail?: string;
}

// BAL-334 (D4) expert requested project completion (active → pending_acceptance).
// The delivering EXPERT marked the whole project complete — it now sits under the
// client's review. Fans out to the CLIENT company owner (recipient:'client' via
// `recipientId`; email = VARIANT 1 `CompletionRequestEmail` + in-app — the client is
// ASKED to review) and the Balo ADMINS (recipient:'admin_users' fan-out; in-app ops
// signal). `correlationId = `${engagementId}:completion_requested:${requestedAtMs}``
// so a withdraw→re-request legitimately re-notifies (fresh `requestedAt`), while a
// dispatcher retry of the SAME request is deduped by jobId. `recipientId` is absent
// for a retainer / owner-miss (the client rules skip; admins still fire). Copy uses
// BAL-329 conventions (PROSPECTIVE names the PARTY; RETROSPECTIVE names the PERSON
// "@ agency" first mention). All dates are pre-formatted UTC strings.
export interface EngagementCompletionRequestedPayload {
  correlationId: string; // `${engagementId}:completion_requested:${requestedAtMs}`
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  recipientId?: string; // client company owner user id → recipient:'client'; absent → client rules skip
  clientCompanyName: string; // {clientCompany} — prospective party (email body)
  expertPartyLabel: string; // {expertParty} — prospective party (email subject/body)
  actorExpertLabel: string; // {actorExpert} — retrospective person (email/in-app body)
  projectTitle: string; // {title} — subject + summary + admin in-app body
  milestonesTotal: number; // {m} — total live milestones (email summary)
  requestedDate: string; // "4 Jul" (pre-formatted, UTC)
  autoDate: string; // "11 Jul" (pre-formatted, UTC) — the auto-accept date
  reviewDays: number; // AUTO_ACCEPT_DAYS — the review window length
  // Optional on both the TS and Zod sides so a Vercel-ahead or Railway-ahead deploy still validates.
  isResubmission?: boolean; // true when at least one change-request round precedes this request
  priorChangeRounds?: number; // live change-request rounds before this request (0 on a first submission)
}

// BAL-334 (D4) expert withdrew the completion request (pending_acceptance → active).
// IN-APP ONLY to the CLIENT company owner and the Balo ADMINS — a withdraw is never
// silent, but it isn't email-worthy. `correlationId =
// `${engagementId}:completion_withdrawn:${nowMs}``. `recipientId` absent → the client
// rule skips; admins still fire.
export interface EngagementCompletionWithdrawnPayload {
  correlationId: string; // `${engagementId}:completion_withdrawn:${nowMs}`
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  recipientId?: string; // client company owner user id → recipient:'client'
  actorExpertLabel: string; // {actorExpert} — retrospective person (in-app body)
  projectTitle: string; // {title} — in-app body
}

// BAL-334 (D4) admin cancelled the engagement (active | pending_acceptance →
// cancelled). Fans out to BOTH parties (email + in-app each): the CLIENT company owner
// (recipient:'client' via `recipientId`) and the delivering EXPERT (recipient:'expert'
// via `expertProfileId` → resolver hydrates data.expert). No admin recipient (the
// admin is the actor). `correlationId = `${engagementId}:cancelled`` — a cancel is a
// one-shot terminal transition, so a single deterministic key deduplicates retries.
export interface EngagementCancelledPayload {
  correlationId: string; // `${engagementId}:cancelled`
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  recipientId?: string; // client company owner user id → recipient:'client'
  expertProfileId: string; // → resolver hydrates data.expert → recipient:'expert'
  projectTitle: string; // {title} — email subject/body + in-app body
  cancelledOn: string; // "9 Jul 2026" (pre-formatted, UTC)
  reason: string; // verbatim cancellation reason (email body block)
  // Optional so a Vercel-ahead or Railway-ahead deploy still validates.
  actorUserId?: string; // exclusion only (never `userId`, which would trigger data.user / self)
  deliveringExpertName?: string; // full person name
  clientCompanyName?: string; // agency notice copy
  actorLabel?: string; // retrospective person label, e.g. "MJ @ Balo"
}

// BAL-338 (D7) client accepted the project (pending_acceptance → completed, method
// 'client'). The CLIENT explicitly accepted — fans out to the delivering EXPERT
// (recipient:'expert' via `expertProfileId`; email + in-app — congratulations, Balo
// handles the final invoice) and the Balo ADMINS (recipient:'admin_users' fan-out;
// email + in-app — THE MONEY TRIGGER: "Ready to invoice: final installment"). No client
// recipient (they just acted). `correlationId = `${engagementId}:accepted`` — accept is
// a one-shot terminal transition, so a single deterministic key deduplicates retries.
// Copy uses BAL-329 conventions (RETROSPECTIVE names the PERSON "@ company" first
// mention). Dates pre-formatted UTC.
//
// BAL-390 EXTENSION — the accepting client now gets a record of their own acceptance,
// fused with the star-rating ask. Recipient 'self' via the new `userId`, MIRRORING
// `payment.charged`: actor-gets-a-receipt is the house pattern at money moments
// (`credit.topup.completed` and `promo.redeemed` do the same), and acceptance is the
// trigger for the final invoice — so the client should hold written evidence of it
// without having to log in. This DELIBERATELY OVERTURNS BAL-338's "No client recipient
// (they just acted)" ruling, which is the outlier. The auto-accept path legitimately
// differs (recipient 'client' via `recipientId`, because nobody acted) — that asymmetry
// is correct; do not harmonise it.
//
// ⚠ Every BAL-390 field is OPTIONAL so the shipped `accept-project.ts` publisher keeps
// compiling until it is taught to supply them; the new client rule is gated on `userId`
// being present, so the email cannot fire half-populated in the meantime.
export interface EngagementAcceptedPayload {
  correlationId: string; // `${engagementId}:accepted`
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  expertProfileId: string; // → resolver hydrates data.expert → recipient:'expert' (+ admin fan-out)
  actorClientLabel: string; // {actorClient} — retrospective person ("Dana @ Northwind Industrial")
  projectTitle: string; // {title} — subject + body
  acceptedOn: string; // "11 Jul 2026" (pre-formatted, UTC)
  milestonesTotal: number; // {n} — total live milestones
  userId?: string; // BAL-390: the ACCEPTING member → recipient 'self'; absent ⇒ the client rule skips
  clientCompanyName?: string; // BAL-390: {Client} — prospective party (email body)
  expertPartyLabel?: string; // BAL-390: {Expert} — prospective party (email body)
  reviewToken?: string; // BAL-390: RAW review-invite token; absent ⇒ no star block
  // BAL-390: this member has ALREADY rated this expert on this engagement, so the email
  // may thank them for it. ⚠ NOT inferable from `reviewToken === undefined`: the token
  // is also absent when the mint FAILED, and a mint failure must never break an accept,
  // so the token's absence means "no star block", never "they rated". Only the publisher
  // knows which of the two happened — it says so here.
  alreadyRated?: boolean;
}

// BAL-338 (D7) client requested changes instead of accepting (pending_acceptance →
// active). Fans out to the delivering EXPERT (recipient:'expert' via `expertProfileId`;
// email + in-app — the client's note verbatim + "the {days}-day review window restarts
// when you re-request") and the Balo ADMINS (recipient:'admin_users' fan-out; in-app
// only). `correlationId = `${engagementId}:changes_requested:${changeRequestedAtMs}``
// so a subsequent review cycle legitimately re-notifies while a dispatcher retry of the
// same request is deduped by jobId. Copy uses BAL-329 conventions (RETROSPECTIVE names
// the PERSON "@ company" first mention).
export interface EngagementChangesRequestedPayload {
  correlationId: string; // `${engagementId}:changes_requested:${changeRequestedAtMs}`
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  expertProfileId: string; // → resolver hydrates data.expert → recipient:'expert' (+ admin fan-out)
  actorClientLabel: string; // {actorClient} — retrospective person ("Dana @ Northwind Industrial")
  projectTitle: string; // {title} — subject + body + admin in-app body
  note: string; // the client's change note, verbatim — email body
  reviewDays: number; // {days} = AUTO_ACCEPT_DAYS — "the {days}-day review window restarts"
  reviewCycle: number; // {n} — admin in-app body ("review cycle {n}")
  // Optional on both the TS and Zod sides so a Vercel-ahead or Railway-ahead deploy still validates.
  roundNumber?: number; // change-request round ordinal (count of live rounds, this one included)
  taggedMilestoneTitles?: string[]; // titles in sort order the client tagged; empty = untagged round
  actorUserId?: string; // exclusion only (never `userId`, which would trigger data.user / self)
  deliveringExpertName?: string; // full person name
}

// BAL-622 change orders on a live project. Six events share one base: the order, its
// engagement and the project title. `correlationId = `${changeOrderId}:<event>`` so each
// transition is deduped by jobId and a retry of the same transition cannot double-notify.
// Payloads carry PRE-FORMATTED labels (the web publisher formats with the engagement
// currency), never raw cents. FEE CONCEALMENT: `sent` is read by the CLIENT and carries
// client figures only; `approved` is read by the EXPERT and carries expert figures only. No
// admin template reads either label. Retrospective copy names the PERSON "@ org" first
// mention; prospective copy names the party. Keys beyond the minimum are optional so a
// Vercel-ahead or Railway-ahead deploy still validates.
interface ChangeOrderPayloadBase {
  correlationId: string; // `${changeOrderId}:<event>`
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  changeOrderId: string;
  projectTitle: string;
}

// The client asked for a change. Fans out to the delivering EXPERT (recipient:'expert' via
// `expertProfileId`; email + in-app — the client's note verbatim) and the Balo ADMINS
// (recipient:'admin_users' fan-out; in-app only).
export interface ChangeOrderRequestedPayload extends ChangeOrderPayloadBase {
  expertProfileId: string; // → resolver hydrates data.expert → recipient:'expert' (+ admin fan-out)
  actorClientLabel: string; // retrospective person ("Dana @ Northwind")
  note: string; // the client's request note, verbatim — email body
  expertPartyLabel?: string; // prospective party the request is addressed to — admin in-app body
}

// The expert sent a proposed change. Fans out to the CLIENT owner (recipient:'client' via
// `recipientId`; email + in-app), the REQUESTER when distinct (recipient:'requester' via
// `requestedByUserId`) and the Balo ADMINS (in-app only; no amounts).
export interface ChangeOrderSentPayload extends ChangeOrderPayloadBase {
  recipientId?: string; // client owner; absent ⇒ the client rules skip
  actorExpertLabel: string; // retrospective person ("Charles @ CloudPeak"; independent: bare name)
  clientCompanyName: string; // prospective party — "waiting on {Northwind}"
  summary: string; // the expert's "what's changing and why", verbatim
  pricingMethod: 'fixed' | 'tm';
  linesAdded: number;
  linesEdited: number;
  linesRemoved: number;
  clientPriceChangeLabel?: string; // fixed price, or the T&M cap when it moved — CLIENT figures
  estimateChangeLabel?: string; // tm: "56 hrs → 66 hrs (+10 hrs)"
  requestedByUserId?: string; // the requester when the order answers a request ⇒ a second recipient
}

// The client approved. Fans out to the delivering EXPERT (email + in-app) and the Balo ADMINS
// (EMAIL only; the email carries no amounts — the figures live on the project page).
export interface ChangeOrderApprovedPayload extends ChangeOrderPayloadBase {
  expertProfileId: string;
  actorClientLabel: string;
  clientCompanyName: string;
  pricingMethod: 'fixed' | 'tm';
  approvedOn: string; // pre-formatted UTC date
  expertPriceChangeLabel?: string; // fixed price, or the T&M cap when it moved — EXPERT figures
  estimateChangeLabel?: string; // tm
  expertPartyLabel?: string; // admin email body — "a change from {expertParty}"
}

// The client declined a sent change. Fans out to the delivering EXPERT (email + in-app — the
// reason verbatim) and the Balo ADMINS (in-app only).
export interface ChangeOrderDeclinedPayload extends ChangeOrderPayloadBase {
  expertProfileId: string;
  actorClientLabel: string;
  reason: string; // verbatim
  clientCompanyName?: string; // prospective party — admin in-app body
}

// The expert answered a client request without a change order. Notifies the CLIENT owner only
// (recipient:'client' via `recipientId`; email + in-app).
export interface ChangeOrderAnsweredPayload extends ChangeOrderPayloadBase {
  recipientId?: string;
  requestedByUserId?: string; // the requester ⇒ a second recipient when not the owner
  actorExpertLabel: string;
  answer: string; // verbatim
}

// The expert withdrew a sent change. Notifies the CLIENT owner only (in-app).
export interface ChangeOrderWithdrawnPayload extends ChangeOrderPayloadBase {
  recipientId?: string;
  requestedByUserId?: string; // the requester ⇒ a second recipient when not the owner
  actorExpertLabel: string;
}

// BAL-338 (D7) auto-accept: the review window elapsed with no client decision, so the
// D7 sweep closed the project out as delivered (pending_acceptance → completed, method
// 'auto', `accepted_by` NULL). SERVER-ONLY (published from the API sweep, never the web
// route). Fans out to the CLIENT company owner (recipient:'client' via `recipientId`;
// email = VARIANT 3 `AutoAcceptedEmail` verbatim + in-app), the delivering EXPERT
// (recipient:'expert' via `expertProfileId`; email + in-app), and the Balo ADMINS
// (recipient:'admin_users' fan-out; email + in-app — the money trigger, "accepted
// automatically ({days}-day window)"). `correlationId = `${engagementId}:auto_accepted``
// — one-shot terminal. `recipientId` absent for a retainer / owner-miss (the client
// rule skips; expert + admins still fire). Copy uses BAL-329 conventions (PROSPECTIVE
// names the PARTY). Dates pre-formatted UTC.
//
// BAL-390 EXTENSION — `reviewToken` fuses the star-rating ask into THIS existing email
// (D7). No second project email is added on the auto path: `AutoAcceptedEmail` renders
// the star row after its green window block when the token is present, and omits the
// block ENTIRELY (not greyed — gone) when it is absent, which is what "already rated"
// looks like. The rule for this event is UNCHANGED.
export interface EngagementAutoAcceptedPayload {
  correlationId: string; // `${engagementId}:auto_accepted`
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  recipientId?: string; // client company owner user id → recipient:'client'; absent → client rule skips
  expertProfileId: string; // → resolver hydrates data.expert → recipient:'expert' (+ admin fan-out)
  clientCompanyName: string; // {Client} — prospective party (email/in-app body)
  expertPartyLabel: string; // {Expert} — prospective party (email subject/body)
  projectTitle: string; // {title} — subject + summary + in-app body
  milestonesTotal: number; // {m} — total live milestones (email summary)
  requestedDate: string; // "4 Jul" (pre-formatted, UTC) — when completion was requested
  autoDate: string; // "11 Jul" (pre-formatted, UTC) — the auto-accept date
  reviewDays: number; // AUTO_ACCEPT_DAYS — the review window length
  reviewToken?: string; // BAL-390: RAW review-invite token; absent ⇒ already rated ⇒ no review block
}

// BAL-338 (D7) T-2 review reminder: a `pending_acceptance` engagement nears its
// auto-accept date and the client hasn't decided — one friendly nudge. SERVER-ONLY
// (published by the reminder-sequence dispatch tick: the `delivery_review` sequence, BAL-665 /
// ADR-1060). Targets the CLIENT company owner (recipient:'client' via `recipientId`; email =
// VARIANT 2 `ReviewReminderEmail` verbatim + in-app). `correlationId` is a fresh uuid per
// promise; the sequence's registry key (engagement id + step + owner + request timestamp)
// is what dedupes, so a genuine re-request (fresh `completionRequestedAt`) re-reminds. The
// recheck refreshes the dates, `daysLeft` and display fields at fire time. Copy uses BAL-329
// conventions. Dates pre-formatted UTC.
export interface EngagementReviewReminderPayload extends ReminderStepFields {
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  recipientId: string; // client company owner user id → recipient:'client' (= recipientUserId)
  clientCompanyName: string; // {clientCompany} — prospective party (email body)
  expertPartyLabel: string; // {expertParty} — prospective party (email body)
  projectTitle: string; // {title} — subject + summary + in-app body
  milestonesTotal: number; // {m} — total live milestones (email summary)
  requestedDate: string; // "4 Jul" (pre-formatted, UTC)
  autoDate: string; // "11 Jul" (pre-formatted, UTC) — the auto-accept date
  daysLeft: number; // {daysLeft} — whole days remaining until autoDate (email window block)
}

/**
 * What the `delivery_review` sequence stores on a scheduled row. {expertParty}, {title} and
 * {clientCompany} are party names (a personal workspace is named after its owner), so a row
 * never carries them: the recheck merges them in from live state at fire time, which is when the
 * published `EngagementReviewReminderPayload` becomes whole.
 */
export type StoredEngagementReviewReminderPayload = Omit<
  EngagementReviewReminderPayload,
  'expertPartyLabel' | 'projectTitle' | 'clientCompanyName'
>;

// BAL-369 / ADR-1038 — a corporate + verified owner PROMOTED their personal
// workspace into a typed COMPANY organization at the onboarding Intent step.
// Published post-commit by the web action ONLY on the fresh `promoted` outcome
// (never on a domain-conflict personal-fallback). `correlationId` is the stable
// `companyId` → BullMQ jobId dedup key, so a retry after a partial failure never
// double-notifies. `ownerUserId` is the promoting owner (subject + recipient). The
// engine rule + template are deferred to S3/BAL-371 — publishing with no rule yet
// is a correct no-op (the `agency.provisioned` precedent). Lives here (not mirrored
// across the api/web files) per this module's "migrate opportunistically" note.
export interface CompanyProvisionedPayload {
  correlationId: string; // = companyId → BullMQ jobId dedup
  companyId: string;
  ownerUserId: string; // the promoting owner (subject + recipient)
}

// BAL-374 onboarding-completion reminder (server-only, published by the API
// repeatable sweep). Recipient is the un-onboarded user (recipient 'self' via
// `userId`; the resolver's existing `payload.userId → data.user` hydration names
// the recipient in the template, falling back to 'there' when name-less).
// SERVER-ONLY — no web-mirror entry, no publishBodySchema arm (mirrors
// engagement.review_reminder). `correlationId = `${userId}:onboarding_reminder:${step}``
// → per-(user, step) BullMQ jobId dedup, so a repeated publish for the same
// (user, step) collapses to one delivery. Defined ONCE here (not inlined in the
// api + web catalogs) per this module's shared-home convention.
export interface OnboardingReminderPayload {
  correlationId: string; // `${userId}:onboarding_reminder:${step}`
  userId: string; // subject + recipient 'self'; resolver hydrates data.user
  cadenceStep: 1 | 2 | 3; // drives the CTA `?step=N` + analytics; NOT shown as copy
}

// BAL-380 (ADR-1040 Lane 3) — credit dormancy reminder. The daily dormancy sweep
// matched a wallet whose rolling `expires_at` sits in the 60d or 30d pre-expiry band —
// a warm, non-countdown nudge that the balance is still there. SERVER-ONLY (published
// by the API sweep). Fans out to the company's MANAGE_BILLING holders (recipient
// 'company_billing_admins' → the resolver hydrates `data.billingUserIds` from
// `companyId`). `window` selects the copy + analytics; `balanceMinor`/`expiresAt` are
// display facts CAPTURED AT SWEEP TIME (carried in the payload, not re-hydrated) so the
// figure is as-of the sweep — matching the engagement-payload precedent. `correlationId
// = `${walletId}:dormancy_reminder:${window}:${expiresAtDate}`` → per-(wallet, window,
// expiry-date) BullMQ jobId dedup; a new dormancy cycle a year later (activity rolled
// `expires_at`) re-reminds because `expiresAtDate` changed. Defined ONCE here to avoid
// Sonar new-code duplication across the api + web catalogs.
export interface CreditDormancyReminderPayload {
  correlationId: string; // `${walletId}:dormancy_reminder:${window}:${expiresAtDate}`
  walletId: string;
  companyId: string; // → resolver hydrates data.billingUserIds (fan-out) + data.company
  window: 60 | 30; // selects copy + analytics
  balanceMinor: number; // display fact, captured at sweep time — "A$347.00"
  expiresAt: string; // ISO — display "12 July 2027"
}

// BAL-383 (ADR-1040) — promo code redeemed. A retrospective, warm milestone
// confirmation addressed to the ACTOR who redeemed (recipient 'self' via `userId`; the
// resolver hydrates `data.user` and the delivery worker greets by name). It is NOT a
// wallet-state notice, so it does NOT use the `company_billing_admins` fan-out (which
// BAL-380 reserves for the impersonal, party-wide dormancy/expiry notices). Published
// from the web redeem Server Action ONLY on a fresh `redeemed` outcome (never on
// `already_redeemed`). `correlationId = promo_redemptions.id` → BullMQ jobId dedup, so a
// retried publish never double-notifies (and `redeem()` is idempotent, so a re-run
// returns the SAME redemption id). `grantedLabel` is pre-formatted (`formatMinorAud`) —
// NO minor units in the payload. Defined ONCE here to avoid the api/web lockstep Sonar
// new-code duplication.
export interface PromoRedeemedPayload {
  correlationId: string; // = promo_redemptions.id → BullMQ jobId dedup
  userId: string; // = redeemedByUserId → recipient 'self' + resolver hydrates data.user
  code: string; // normalized code — email/in-app body ("WELCOME50")
  grantedLabel: string; // "A$50.00" — pre-formatted (formatMinorAud); no minor units in the payload
  companyName: string; // party context — "added to {companyName}"
}

// BAL-380 (ADR-1040 Lane 3) — credit balance expired. The expiry sweep posted the
// zeroing `entry_type='expiry' / reason='dormancy_expiry'` ledger entry, so the wallet
// reached its rolling expiry date. SERVER-ONLY (published by the API sweep). Fans out to
// the company's MANAGE_BILLING holders (recipient 'company_billing_admins'). Soft-toned,
// provisional copy (no balance figure — it is 0 post-expiry). `correlationId` IS the
// ledger idempotency key `dormancy_expiry:${walletId}:${asOf}` — one entry, one notice,
// re-published idempotently on a crash-after-post replay. `expiredMinor` is analytics
// only (never shown in the expired copy). Defined ONCE here (shared-home convention).
export interface CreditBalanceExpiredPayload {
  correlationId: string; // = dormancy_expiry:${walletId}:${asOf} (the ledger idempotency key)
  walletId: string;
  companyId: string; // → fan-out
  expiresAt: string; // ISO — the expiry date reached
  expiredMinor: number; // analytics only; NOT shown in the expired copy
}

// BAL-379 (ADR-1040) — a between-session auto-top-up reload was CHARGED and CREDITED. The
// wallet's resting balance finalized below the configured threshold when a session settled,
// so the reload chunk was charged on the company's stored off-session mandate and the
// `payment_intent.succeeded` webhook credited it. SERVER-ONLY (published from the API Stripe
// webhook post-commit — no web mirror, no `publishBodySchema` arm). Fans out to the company's
// MANAGE_BILLING holders (recipient 'company_billing_admins' → the resolver hydrates
// `data.billingUserIds` from `companyId`). `correlationId` IS the ledger idempotency key
// `auto_topup:{walletId}:{triggeringEntryId}` → per-crossing BullMQ jobId dedup, so a replayed
// webhook never re-notifies. Every amount is the AUD reload FACE value (no fee/margin/overdraft
// — fee-concealment posture). Defined ONCE here (shared-home convention — avoids the Sonar
// new-code duplication gate across the api + web catalogs).
export interface CreditAutoTopupExecutedPayload {
  correlationId: string; // = auto_topup:{walletId}:{triggeringEntryId} (ledger key) → jobId dedup
  walletId: string;
  companyId: string; // → resolver hydrates data.billingUserIds (fan-out)
  reloadedMinor: number; // ex-tax AUD reload credited; no fee/margin
  balanceAfterMinor: number; // wallet balance after the reload (the client's own balance)
  expiresAt: string; // ISO rolled expiry (rolling-expiry reassurance)
  // BAL-714 — all optional so a queued job from the previous build still validates.
  taxMinor?: number; // tax charged on top of the credit; absent/0 when none
  taxLabel?: string; // e.g. 'GST'
  taxDocumentId?: string; // the tax invoice to link; absent until one exists
}

// BAL-379 (ADR-1040) — a between-session auto-top-up reload charge could NOT complete
// (SCA/`requires_action` or a hard decline). SERVER-ONLY. Fans out to the company's
// MANAGE_BILLING holders. NO receivable, NO account hold — an auto-top-up failure is not
// money owed; the company keeps spending its existing balance. Calm, actionable copy ("update
// the card to keep auto-top-up on"), never dunning/countdown. `correlationId` is the ledger
// key with a `:failed` suffix — the SYNC engine and the ASYNC `payment_intent.payment_failed`
// belt publish with the SAME correlationId ⇒ one notice per crossing (BullMQ jobId dedup).
// `attemptedMinor` is the AUD reload face value we tried to charge. Defined ONCE here.
export interface CreditAutoTopupFailedPayload {
  correlationId: string; // = auto_topup:{walletId}:{triggeringEntryId}:failed → jobId dedup
  walletId: string;
  companyId: string; // → fan-out
  reason: 'declined' | 'requires_action';
  attemptedMinor: number; // AUD reload face value we tried to charge (no trigger-balance in copy)
  attemptedTaxMinor?: number; // BAL-714: tax we tried to charge on top; optional for queue skew
  taxLabel?: string; // BAL-714: e.g. 'GST'; optional for queue skew
}

// BAL-535 (ADR-1040 Amendment 6 §F) — a cash-funded credit (`manual_purchase` / `auto_topup`)
// returned the wallet to a non-negative cash-backed balance and cleared every open receivable on
// it, releasing the company's soft account hold. SERVER-ONLY (published from the API Stripe
// webhook post-commit — no web mirror, no `publishBodySchema` arm). Fans out to the company's
// MANAGE_BILLING holders (recipient 'company_billing_admins' → the resolver hydrates
// `data.billingUserIds` from `companyId`). Defined ONCE here (shared-home convention).
//
// ⚠ ONE NOTICE PER CLEAR OPERATION, NOT PER ROW (fix round N4). A wallet can hold several open
// receivables, so `correlationId` is keyed on the LEDGER ENTRY that covered them — one per
// operation, itself idempotency-keyed, so a webhook replay collapses onto the same BullMQ jobId.
// BAL-474 (D8.4): the key's suffix is an OPERATION id — the ledger entry on a credit arm, the
// first cleared receivable id on a heal (a receivable clears once) — never a per-wallet key.
//
// ⚠ `balanceAfterMinor` IS THE DISPLAY FIGURE — the TRUE final balance, promo grant included
// (M3), because the same MANAGE_BILLING holder gets the top-up receipt seconds later and the two
// must not disagree. The predicate's own pre-promo / promo-discounted figures live on the
// `audit_events` row, never in this payload.
export interface CreditReceivableClearedPayload {
  correlationId: string; // = receivable_cleared:{operationId} — one notice per WRITE (D8.4)
  companyId: string;
  walletId: string;
  receivableCount: number; // how many open receivables this operation cleared (>= 1)
  clearedMinor: number; // what those consultations' extra time came to (AUD minor)
  balanceAfterMinor: number; // the TRUE final wallet balance the client is shown (AUD minor)
  // BAL-474 (ADR-1040 Amendment 7 §F, D8.4) — how it was covered: a debt-covering credit reason
  // (a cash top-up, or a session's own settlement charge) or `'coverage_heal'` (a covered-but-held
  // wallet whose clear had not run was healed under the wallet lock). DERIVED, never restated.
  clearedBy: DebtCoveringCreditReason | 'coverage_heal';
}

// BAL-378 (ADR-1040 Lane 2) — in-session drawdown / settlement notification payloads.
// ALL published SERVER-SIDE (meter driver / endSession service / settlement webhook / nudge
// route) — none has a web mirror or a `publishBodySchema` arm. Defined ONCE here (never
// inlined in the api + web catalogs) to avoid the SonarCloud new-code duplication gate. Each
// carries `correlationId` first (the BullMQ jobId dedup key). `self`/SMS events carry
// `userId` → the resolver's `payload.userId → data.user` hydration makes the `phoneVerifiedAt`
// SMS condition work exactly like `booking-confirmed-sms`; fan-out events carry `companyId` →
// `data.billingUserIds`. The word "overdraft" NEVER appears in any rendered copy (billing
// admins are client-side too) — "extra time" is its warm name.

/**
 * A funded session dropped below the low-runway threshold (meter set `lowWarnedAt` newly).
 * Self-only, in-app. One-shot per session via the deterministic `correlationId`.
 */
export interface SessionLowBalancePayload {
  correlationId: string; // `${sessionId}:low_balance`
  sessionId: string;
  userId: string; // the in-session member (recipient 'self')
  companyId: string;
  minutesRemaining: number;
  balanceMinor: number;
  ratePerMinuteMinor: number;
}

/**
 * A session entered card-backed grace (meter moved active → grace). Self (in-app + SMS) plus
 * an async in-app ping to the company billing admins. One-shot per session.
 */
export interface SessionGraceEnteredPayload {
  correlationId: string; // `${sessionId}:grace_entered`
  sessionId: string;
  // BAL-474 (D5.7): OMITTED for an on-behalf session (`openedBy !== 'client'`) whose booker has
  // since left the company — the billing-admin ping still goes out; the self arm is skipped.
  userId?: string; // the in-session member (recipient 'self' + SMS)
  companyId: string; // → data.billingUserIds (admin ping)
  graceRemainingMinutes: number;
  ceilingRoomMinor: number;
}

/**
 * A session in grace is approaching the wrap (meter set `nearWrapWarnedAt` newly). Self-only,
 * in-app + SMS. One-shot per session.
 */
export interface SessionNearWrapPayload {
  correlationId: string; // `${sessionId}:near_wrap`
  sessionId: string;
  userId: string; // the in-session member (recipient 'self' + SMS)
  companyId: string;
  graceRemainingMinutes: number;
}

/**
 * A session settled — either in-credit at `end` (no charge) OR the `overdraft_settlement`
 * webhook succeeded. Fans out to the company billing admins (email + in-app) as a receipt.
 */
export interface SessionSettledPayload {
  correlationId: string; // `${sessionId}:settled`
  sessionId: string;
  companyId: string; // → data.billingUserIds
  walletId: string;
  overdraftSettledMinor: number; // ex-tax AUD overdraft credit; 0 when in-credit
  expertName: string;
  settledOn: string; // pre-formatted UTC date
  // BAL-714 — all optional so a queued job from the previous build still validates. Same shape as
  // the top-up receipts: tax is charged on top of `overdraftSettledMinor`, never added to the balance.
  taxMinor?: number; // tax charged on top of the overdraft credit; absent/0 when none
  taxLabel?: string; // e.g. 'GST'
  taxDocumentId?: string; // the tax invoice to link; absent until one exists
}

/**
 * BAL-474 (ADR-1040 Amendment 7 §G, D6.2, D7.1) — the company's balance needs a top-up to lift its
 * soft account hold. WALLET grain, not session grain: ONE notice states the TOTAL top-up that
 * clears the hold (`amountNeededToClearHold`), neutral about how many consultations ran over. Fans
 * out to the billing admins (email + in-app) as dunning.
 *
 * Published for EVERY new receivable (never throttled) and once per daily reminder cadence; the
 * notice is CLAIMED under the wallet advisory lock (figure read + daily stamp in one transaction)
 * and published post-commit, so the figure is always one consistent snapshot and is never 0 — a
 * covered-but-held wallet is healed instead of warned about.
 */
export interface SessionSettlementFailedPayload {
  correlationId: string; // hold_dunning:{receivableId} | hold_dunning:{walletId}:{epochMs} — per WRITE
  companyId: string; // → data.billingUserIds + data.company (name)
  walletId: string;
  topUpNeededMinor: number; // amountNeededToClearHold — always > 0 (0 is healed, never published)
  promoGrantedSinceDebtMinor: number; // > 0 ⇒ the "anything beyond what's owed stays in your balance" sentence
  confirmationWasRequested: boolean; // a PAST fact: an earlier settlement attempt stopped at requires_action
  asOfIso: string; // the claim transaction's `now` — every figure is dated AND timed
  trigger: 'receivable_opened' | 'daily_reminder';
}

/**
 * A member clicked the in-session nudge asking the billing admins to top up. In-app fan-out
 * to the company billing admins. Re-notifiable per click via the now-stamped key.
 */
export interface SessionTopupNudgePayload {
  correlationId: string; // `${sessionId}:topup_nudge:${nowMs}`
  sessionId: string;
  companyId: string; // → data.billingUserIds
  requestedByUserId: string;
  requestedByName: string;
}

// BAL-377 (ADR-1040 Lane 1) — a manual top-up charged successfully and was credited.
// SERVER-ONLY (published from the API Stripe webhook, post-commit — the shipped BAL-382
// webhook is the single authoritative crediting path; this notice is a courtesy receipt).
// Recipient is the PURCHASER (recipient 'self' via `userId`; the resolver's existing
// `payload.userId → data.user` hydration names + targets them). Email + in-app. All
// figures are display facts CAPTURED AT WEBHOOK TIME (carried in the payload, not
// re-hydrated) — matching the dormancy-payload precedent. `correlationId` IS the ledger
// idempotency key `manual_purchase:${piId}` → per-purchase BullMQ jobId dedup, so a
// webhook replay collapses to one receipt. NO fee field (BAL-357): a top-up buys AUD at
// FACE VALUE — the Balo fee lives in the per-minute consume rate, never here; `creditedMinor`
// is the ex-tax credit (BAL-714: GST, when charged, sits on top and is carried in `taxMinor`). Defined
// ONCE here to avoid Sonar new-code duplication across the api + web catalogs.
export interface CreditTopupCompletedPayload {
  correlationId: string; // = manual_purchase:${piId} → BullMQ jobId dedup
  userId: string; // the purchaser → recipient 'self'; resolver hydrates data.user
  companyId: string; // context (the wallet's company)
  creditedMinor: number; // ex-tax AUD credited to the wallet
  chargedCurrency: string; // presentment currency, lowercase (e.g. 'usd', 'aud')
  chargedAmountMinor: number; // presentment minor units (what the card was billed)
  promoGrantedMinor: number; // 0 when no promo redeemed at settlement
  balanceAfterMinor: number; // wallet balance after the credit (+ any promo grant)
  expiresAt: string; // ISO — rolled expiry (rolling-expiry reassurance line)
  // BAL-714 — all optional so a queued job from the previous build still validates.
  taxMinor?: number; // tax charged on top of the credit; absent/0 when none
  taxLabel?: string; // e.g. 'GST'
  taxDocumentId?: string; // the tax invoice to link; absent until one exists
}

// BAL-391 (ADR-1043) — an action item was assigned to a SIDE of the engagement. One
// event, two conditioned rules keyed on `assigneeParty` (the conversation.message_posted
// routing precedent — renamed off `project.` by BAL-424): 'client' → recipient:'client'
// via `recipientId` (the client
// company owner); 'expert' → recipient:'expert' via `expertProfileId` → the resolver
// hydrates data.expert. Email + in-app to the assigned side; NO admin fan-out. Defined
// ONCE here (not inlined in the api + web catalogs) to avoid the SonarCloud new-code
// duplication gate. `correlationId = `${actionItemId}:assigned:${assignedAtMs}`` — a
// reassign re-notifies (fresh ms) while a dispatcher retry dedups by jobId.
// `recipientId` absent (client party, no owner) → the client rule skips gracefully.
// `actionItemBody` is PLAIN TEXT (the template caps length); `actorLabel` is the
// retrospective person who assigned (BAL-329). `dueOn` is pre-formatted UTC.
export interface ActionItemAssignedPayload {
  correlationId: string; // `${actionItemId}:assigned:${assignedAtMs}` → BullMQ jobId dedup
  engagementId: string; // CTA / actionUrl → /engagements/{id}
  actionItemId: string;
  assigneeParty: 'client' | 'expert'; // routes the two conditioned rules
  recipientId?: string; // client company owner user id → recipient:'client'; set when assigneeParty==='client'
  expertProfileId?: string; // → resolver hydrates data.expert → recipient:'expert'; set when assigneeParty==='expert'
  actorLabel: string; // {actor} — retrospective person who assigned ("Dana @ Northwind Industrial")
  projectTitle: string; // subject + body
  actionItemBody: string; // the item text — email/in-app body (plain text)
  dueOn?: string; // "9 Jul 2026" (pre-formatted UTC) when a due date is set — helpful fact
}

// BAL-377 / BAL-381 — a company member WITHOUT MANAGE_BILLING nudged the billing
// holder(s) to top up. Published from the web `nudgeBillingAdminAction` (publishable).
// Fans out to the company's MANAGE_BILLING holders (recipient 'company_billing_admins' →
// the resolver hydrates `data.billingUserIds` from `companyId`). `correlationId` is an
// HOUR-BUCKETED anti-abuse key `topup-nudge:${companyId}:${userId}:${hourBucket}` (NOT a uuid,
// NOT a stable domain id) — a burst of re-nudges inside one hour collapses to a single BullMQ
// jobId (no email-bomb), while a genuine nudge in a later hour still fans out. `requestedByUserId`
// names the nudging member (context/audit; never a recipient — they lack MANAGE_BILLING, so the
// billing fan-out naturally excludes them). Defined ONCE here (shared-home convention).
export interface CreditTopupRequestedPayload {
  correlationId: string; // topup-nudge:{companyId}:{userId}:{hourBucket} — one dispatch/hour
  companyId: string; // → resolver hydrates data.billingUserIds (fan-out) + data.company
  requestedByUserId: string; // the nudging member (context/audit only)
}

// BAL-399 (ADR-1040 / ADR-1043) — Case consultation billing-slice notifications. Both are
// SERVER-ONLY (published from `finalizeBilling`, gated on the payout-record `created` flag so each
// fires EXACTLY ONCE per session). Defined ONCE here to avoid the api/web lockstep Sonar new-code
// duplication (memory `reference_notification_event_dup_shared_home`). Fee concealment holds at
// the template layer too: `payment.charged` carries ONLY the client all-in (no expert figure /
// margin); `payout.recorded` carries ONLY the expert's own earnings (no client charge / markup).

/**
 * A consultation's billing finalized and the CLIENT was charged. Recipient 'self' = the acting
 * in-session member (`userId = initiatingMemberId`) — a PERSONAL consultation receipt, DISTINCT
 * from the billing-admin `session.settled` fan-out (a person who is both simply gets both; no
 * suppression, Owner Decision O1). Email + in-app. `amountAudMinor` is the all-in charge
 * (connectedMinutes × client rate) — NO expert rate / accrual / fee anywhere.
 */
export interface PaymentChargedPayload {
  correlationId: string; // `${sessionId}:payment_charged` → BullMQ jobId dedup
  userId: string; // = initiatingMemberId → recipient 'self'; resolver hydrates data.user
  companyId: string; // context (the wallet's company)
  sessionId: string;
  amountAudMinor: number; // connectedMinutes × clientRateMinorPerMinute (the all-in charge)
  durationMinutes: number;
  expertName: string; // display only (resolveExpertName)
  chargedOn: string; // pre-formatted UTC date
  // ── BAL-412 (ADR-1044 §7) additions — OPTIONAL, so the shipped `live_capture` path (which
  // never sets these) is unaffected. Durations/labels, never a SECOND figure — fee-safe.
  /** How the presence settlement resolved. Present only on a presence-settled session. */
  settlementShape?: MeetingSettlementShape;
  /** Minutes ACTUALLY delivered, PRE-floor. */
  actualMinutes?: number;
  /** The floor in force at settlement, whole minutes. */
  billingFloorMinutes?: number;
}

/**
 * A consultation's expert payout obligation was booked. Payouts belong to the agency (ADR-1034,
 * BAL-688): when `agencyId` is a string the notice goes to that payee agency's billing holders
 * (recipient `agency_billing_admins`, the delivering expert kept if they hold the capability).
 * With no payee agency (`null`) it falls back to recipient 'expert' via `expertProfileId` → the
 * resolver hydrates `data.expert` → the dispatcher resolves the expert's user id. Email +
 * in-app. `amountAudMinor` is the expert's OWN earnings (= expertAccruedMinor) — NO client
 * charge / markup / margin.
 */
export interface PayoutRecordedPayload {
  correlationId: string; // `${sessionId}:payout_recorded` → BullMQ jobId dedup
  expertProfileId: string; // → data.expert → recipient 'expert' (the `agencyId: null` fallback)
  /** The payee agency booked on the payout record (`null` when none was known at booking). */
  agencyId: string | null;
  /** The delivering expert's display name, for the agency copy ("session by {name} @ {agency}"). */
  expertName: string;
  sessionId: string;
  amountAudMinor: number; // = expertAccruedMinor (own earnings)
  durationMinutes: number;
  recordedOn: string; // pre-formatted UTC date
  // ── BAL-412 (ADR-1044 §7) additions — OPTIONAL, mirroring PaymentChargedPayload's.
  settlementShape?: MeetingSettlementShape;
  actualMinutes?: number;
  billingFloorMinutes?: number;
}

/**
 * BAL-688 (ADR-1034) — an expert was approved while their agency has no payout details, so
 * they cannot appear in search until the agency adds them. Published best-effort by the admin
 * approval action. Recipient `agency_billing_admins` on `agencyId`, minus `memberUserId` (the
 * approved expert is told in-product, not by this notice). `memberUserId` is deliberately NOT
 * named `userId`, so neither the `self` recipient nor the auto `payload.userId → data.user`
 * hydration fires. `correlationId` is the approval's audit event id → BullMQ jobId dedup.
 */
export interface AgencyPayoutDetailsNeededPayload {
  correlationId: string; // = the approval audit event id → BullMQ jobId dedup
  agencyId: string; // → data.agencyBillingUserIds → recipient 'agency_billing_admins'
  expertProfileId: string;
  memberUserId: string; // the approved expert; excluded from the recipients
}

/**
 * BAL-412 (ADR-1044 §7) — the expert never joined. Nothing was charged and the credit hold is
 * released in full. TWO conditioned rules on ONE event (the `recap.ready` pattern): the acting
 * member (recipient 'self', APOLOGETIC — Balo failed them; NEUTRAL when nobody joined, see
 * `clientSideEverPresent`) and the delivering expert (recipient 'expert' via `expertProfileId`,
 * FACTUAL — no penalty in v1, but they should know it was recorded). SERVER-ONLY — published
 * exclusively by `apps/api`'s presence-settlement service (`finalizeBilling`, gated on
 * `settlementShape === 'missed_call'`), never from apps/web, so it has NO `publishBodySchema`
 * arm; adding one would be a `StraySchemaArm` and fail `tsc`.
 *
 * ⚠ CARRIES NO FIGURE AT ALL — nothing was charged, so concealment is trivial (both templates
 * read the same payload safely).
 *
 * ⚠ `abandoned_wait` publishes NOTHING (D2) — see `finalize-billing.ts`'s gate. This event is
 * ONLY for `missed_call` (the expert never joined at all).
 *
 * ⚠ `missed_call` says nothing about the CLIENT side: a session opens when the call page mints a
 * join grant, before anyone connects, so the acting member may never have joined either.
 * `clientSideEverPresent` is `summarisePresence(...).clientSideEverPresent` over the meeting's
 * presence rows, read at publish time — `null` when that read failed. Only a KNOWN `false`
 * switches the client templates to the copy that names nobody as absent; `true` and `null` keep
 * the copy that names the expert.
 */
export interface SessionMissedCallPayload {
  correlationId: string; // `${sessionId}:missed_call` → BullMQ jobId dedup
  sessionId: string;
  meetingId: string;
  // BAL-474 (D5.7): OMITTED for an on-behalf session (`openedBy !== 'client'`) whose booker has
  // since left the company — the expert arm still goes out; the client self arm is skipped.
  userId?: string; // the acting member → recipient 'self'; resolver hydrates data.user
  companyId: string;
  expertProfileId: string; // → data.expert → recipient 'expert'
  // BAL-687: the session's engagement, when it has one. The resolver reads it to reroute the
  // expert rules to the delivering agency's owners and admins once the expert's membership of the
  // pinned agency has ended. OMITTED for a session with no engagement.
  engagementId?: string;
  expertName: string;
  scheduledOn: string; // pre-formatted UTC date, matching the credit-email convention
  clientSideEverPresent: boolean | null; // null ⇒ the presence read failed ⇒ expert-naming copy
}

// BAL-387 (ADR-1013 + ADR-1043) — a transcript recap is ready. SERVER-ONLY (published from the
// pipeline worker post-`markRecapPublished`; no web mirror, no `publishBodySchema` arm). One
// event, two conditioned rules keyed on recipient presence (the two-party `engagement.cancelled`
// pattern): the CLIENT company owner (recipient:'client' via `recipientId`; skips gracefully when
// absent) + the delivering EXPERT (recipient:'expert' via `expertProfileId` → the resolver
// hydrates data.expert). Email + in-app to each; NO admin fan-out. Defined ONCE here to avoid the
// SonarCloud new-code duplication gate. `correlationId = `${transcriptId}:recap_ready`` → BullMQ
// jobId dedup (a second layer atop the `recap_ready_published_at` stage gate). LENS-SAFE: carries
// NO money at all (the money block is BAL-399's separate `payment.charged` / `payout.recorded`),
// so concealment is trivial. `summaryHeadline` is a short, plain-text, party-safe one-liner (no
// fee content). BAL-473 dropped `recordingRef` (`transcripts.recording_ref`) — it never had
// a producer; the recording itself is `meeting_recordings`, a separate anchored artefact
// BAL-440 renders from, not a field on this payload.
export interface RecapReadyPayload {
  correlationId: string; // `${transcriptId}:recap_ready` → BullMQ jobId dedup
  engagementId: string; // context for the resolver / rules — NOT the CTA (BAL-388: the CTA is the recap)
  transcriptId: string;
  meetingId: string; // BAL-418: REQUIRED — transcripts.meeting_id is a NOT NULL FK → meetings.id
  recipientId?: string; // client company owner user id → recipient:'client'; absent → client rule skips
  expertProfileId: string; // → resolver hydrates data.expert → recipient:'expert'
  actionItemCount: number; // display fact (lens-safe)
  summaryHeadline?: string; // short plain-text one-liner (shared meeting context — no fee content)
}

/**
 * BAL-390 — the star-rating nudge (+24h / +7d off the terminal anchor).
 *
 * ⚠ DELIBERATELY NOT `engagement.review_reminder`: that key is BAL-338/D7's project
 * ACCEPTANCE nudge ("review the delivered work before it auto-accepts") and carries
 * `EngagementReviewReminderPayload`. Different meaning, different payload, different
 * template (`engagement-review-reminder-client`). Do NOT consolidate them.
 *
 * SERVER-ONLY (published by the API sweep). EMAIL ONLY, recipient 'self' via `userId`
 * (the `onboarding.reminder` shape) — the ask IS the in-email star row, and an in-app
 * copy would carry neither stars nor token.
 *
 * ⚠ PUBLISHED ONCE PER RECIPIENT, NEVER FANNED OUT. `reviewToken` is per-reviewer and
 * the dispatcher shares ONE payload across a whole fan-out, so a fan-out recipient kind
 * would put one person's magic-link token in everyone else's email. That is a
 * correctness constraint, not a style preference.
 *
 * `reviewToken` is the RAW token: the deliberate secret-in-queue exception, exactly the
 * `ProposalSharedPayload.shareToken` precedent. It appears ONLY inside the emailed URL —
 * never stored, never logged.
 */
export interface ReviewReminderPayload {
  correlationId: string; // `${engagementId}:${userId}:review_nudge:${step}`
  engagementId: string; // CTA target → `${APP_URL}/review/{reviewToken}`
  userId: string; // the reviewer → recipient 'self'; the resolver hydrates data.user
  reviewToken: string; // RAW ≥256-bit token → `${APP_URL}/review/{reviewToken}?r={1..5}`
  cadenceStep: 1 | 2; // drives the copy; there is no step 3 (window math forbids one)
  engagementKind: 'project' | 'case';
  engagementTitle: string;
  expertPartyLabel: string; // retrospective attribution (BAL-329)
  clientCompanyName: string;
  anchorDate: string; // pre-formatted UTC, "4 Jul"
  consultationCount?: number; // OPTIONAL — feeds step 2's regrounding. No producer today.
  // CASE ONLY — `case_engagements.close_reason`. Step 2's regrounding paragraph states
  // WHY the case closed, so it must not assert "things went quiet" over a deliberate
  // `resolved` close (`CaseClosedEmail` already branches this way; the nudge now
  // matches). OPTIONAL by design: the project arm never has one, and a job enqueued
  // before this field existed still validates — the template falls back to the
  // reason-blind wording when it is absent.
  closeReason?: 'resolved' | 'auto_inactive';
}

/**
 * BAL-390 (D4) — a case was closed; the fused close-confirmation + rating email.
 *
 * ⚠ LIVE AS OF BAL-388. The recap's `resolveCaseAction` is web's `resolved` publisher: a
 * `@balo/db` repository structurally cannot publish, so `close()` gets its publish line at
 * the caller's layer. BAL-572's hourly `case-inactivity-sweep` (`apps/api`) is the second
 * publisher, for the `auto_inactive` arm — both live, neither inert.
 *
 * ⚠ THIS EVENT IS **PUBLISHABLE**, NOT SERVER-ONLY. BAL-421's caller is a web Server
 * Action, which publishes over HTTP → `apps/api/src/routes/notifications/schema.ts`.
 * Adding it to `ServerOnlyNotificationEvent` would leave it with no Zod arm and make
 * BAL-421 physically unable to publish it.
 *
 * `reviewToken` ABSENT ⇒ no star block; `resolved` renders a thank-you line, `auto_inactive`
 * renders nothing.
 */
export interface EngagementCaseClosedPayload {
  correlationId: string; // `${engagementId}:case_closed` → BullMQ jobId dedup
  engagementId: string; // context for the resolver / rules — NOT the CTA (see meetingId)
  /**
   * ⚠ THE CTA / actionUrl SUBJECT (BAL-388). `/engagements/{id}` 404s BY CONSTRUCTION for a
   * CASE — `engagements/[id]`'s loader filters `engagement_type = 'project'` — so both the
   * email button and the in-app deep link point at `/meetings/{meetingId}` instead. OPTIONAL
   * because a future auto-close sweep may have no anchoring meeting; when it is absent the
   * templates render NO link at all rather than a dead one.
   */
  meetingId?: string;
  recipientId?: string; // client-side reviewer → recipient 'client'; absent ⇒ the rule skips
  expertProfileId: string; // → resolver hydrates data.expert; the BAL-572 expert rule sits
  // on this arm too (recipient 'expert', gated to closeReason === 'auto_inactive')
  clientCompanyName: string; // {Client} — prospective party
  expertPartyLabel: string; // {Expert} — prospective party (BAL-329)
  caseTitle: string; // subject + body + in-app body
  closedDate: string; // pre-formatted UTC
  closeReason: 'resolved' | 'auto_inactive';
  consultationCount?: number; // OPTIONAL — regrounding copy; every publisher (the sweep, the
  // recap and the case-surface actions) supplies it via summariseCaseCloseAnchors
  reviewToken?: string; // RAW review-invite token; absent ⇒ no star block (see the docblock)
}

/**
 * BAL-705 — `case.opened_by_message`: a client opened a case by messaging an expert from their
 * profile. No meeting, no hold, no ordinary `conversation.message_posted`: this event is the one
 * thing that tells the expert and Balo staff. Published by the web Server Action after the case
 * and its first message commit.
 */
export interface CaseOpenedByMessagePayload {
  correlationId: string; // the engagementId → BullMQ jobId dedup
  engagementId: string; // the CTA subject: `/cases/{engagementId}`
  expertProfileId: string; // → resolver hydrates the expert recipient
  companyId: string; // the messaging client's company
  clientUserId: string; // the sender
  clientName: string; // retrospective copy names the person
  clientCompanyName: string | null; // "{clientName} @ {clientCompanyName}"; null for a personal workspace (the person alone)
  expertName: string;
  expertAgencyName: string | null; // the delivering agency, when the expert works through one
  caseTitle: string; // the client's subject line
  messagePreview: string; // plain text, at most 160 characters
  expertSignedIn: boolean; // false ⇒ the email adds the "we moved to a new Balo" note
  expertHasCalendar: boolean; // feeds the admin email's "No calendar" tag
}

/**
 * An agency owner or admin handed an engagement to a teammate after its delivering expert left.
 * PUBLISHABLE over HTTP (the web action publishes it), so it carries a `publishBodySchema` arm.
 *
 * Two audiences from one event: the client side (`meeting_party_participants`, over the
 * publisher-resolved `recipientUserIds`) and the NEW expert (`expertProfileId` → `data.expert`).
 * The new expert is skipped when they assigned themselves (`assignedToSelf`). The urgent SMS arm
 * keys on `hoursToNextConsultation`, which is fractional and never rounded; it is omitted when
 * no consultation is upcoming. `clientRatePerMinuteMinor` is the new expert's marked-up client
 * rate, sent only for a case, and only the client-side copy shows it.
 */
export interface EngagementExpertReassignedPayload {
  correlationId: string; // the handover audit id → BullMQ jobId dedup
  engagementId: string; // the resolver's departed-expert reroute key (the new expert is live)
  engagementType: 'case' | 'project';
  title: string; // case or request title — email/in-app/SMS body
  agencyName: string; // the assigning agency
  clientCompanyName: string; // the client side's company
  expertProfileId: string; // the NEW expert → resolver hydrates data.expert → recipient 'expert'
  expertName: string; // the NEW expert's display name
  recipientUserIds: string[]; // client side, publisher-resolved → 'meeting_party_participants'
  assignedToSelf: boolean; // the actor assigned themselves → no notice to the new expert
  hoursToNextConsultation?: number;
  clientRatePerMinuteMinor?: number; // AUD minor units, client-facing; present only on a case
  actorUserId: string;
}

/**
 * An agency owner or admin handed a departed expert's open proposal to a teammate. PUBLISHABLE
 * over HTTP (the web action publishes it), so it carries a `publishBodySchema` arm.
 *
 * Two audiences from one event: the client side (`meeting_party_participants`, over the
 * publisher-resolved `recipientUserIds`) and the NEW expert (`expertProfileId` → `data.expert`).
 * The new expert is skipped when they assigned themselves (`assignedToSelf`). The departed expert
 * is not told. `relationshipId` is the NEW relationship; the old one is soft-deleted.
 * `cancelledCallStartsIso` lists the start of each pre-kickoff call the handover cancelled and
 * `shareLinksRevoked` is true when at least one live share link was revoked; both feed lines in
 * the client-side copy.
 */
export interface ProposalExpertReassignedPayload {
  correlationId: string; // the handover audit id → BullMQ jobId dedup
  projectRequestId: string; // deep-link target: /projects/{projectRequestId}
  relationshipId: string; // the NEW relationship
  title: string; // the request title — email/in-app body
  agencyName: string; // the assigning agency
  companyId: string; // the client side's company → the resolver's awaiting-claim gate
  clientCompanyName: string; // the client side's company
  expertProfileId: string; // the NEW expert → resolver hydrates data.expert → recipient 'expert'
  expertName: string; // the NEW expert's display name
  formerExpertName: string; // the departed expert's display name
  proposalStatus: 'draft' | 'submitted' | 'changes_requested';
  cancelledCallStartsIso: string[]; // ISO instants, at most 25
  shareLinksRevoked: boolean; // a link the client side shared was revoked
  /**
   * Staff-sent proposal links the handover revoked (at most 5). Non-empty → the Balo owner is told
   * to send the proposal again from the new track; the client copy also says that link stopped
   * working. Recipient addresses ride in the payload (the `proposal.shared` PII-in-queue
   * precedent), because the owner needs to know who to re-send to.
   */
  revokedStaffLinks: { recipientEmail: string; recipientFirstName: string | null }[];
  /** The request's Balo owner → 'admin_users' (falls back to every platform admin). */
  baloOwnerUserId: string | null;
  recipientUserIds: string[]; // client side, publisher-resolved → 'meeting_party_participants'
  assignedToSelf: boolean; // the actor assigned themselves → no notice to the new expert
  actorUserId: string;
}

/**
 * BAL-408 / ADR-1044 — a guest was invited to a meeting.
 *
 * EXTERNAL `email_address` path (the `expert.referral_invited` / `proposal.shared`
 * precedent): there is no Balo user row to hydrate, so the address rides in the payload.
 * `recipientEmail` + `joinToken` are the deliberate PII-in-queue exception — `joinToken` is
 * the RAW ≥256-bit magic-link token and appears ONLY inside the emailed URL
 * (`${APP_URL}/join/{joinToken}`); it is never stored, never logged, never recoverable.
 *
 * ⚠ SERVER-ONLY: published by `apps/api`'s invite service, never through the internal
 * `/notifications/publish` route — so it has NO `publishBodySchema` arm (adding one is a
 * `StraySchemaArm` and fails `tsc`) and NO mirror in `apps/web/src/lib/notifications/types.ts`.
 *
 * ⚠ PUBLISHED ONCE PER GUEST, NEVER FANNED OUT. `joinToken` is per-guest and the dispatcher
 * shares ONE payload across a whole fan-out, so a fan-out recipient kind would put one
 * person's join credential in everyone else's email. A correctness constraint, not a style
 * preference — the same one `ReviewReminderPayload` carries.
 *
 * ⚠⚠ NO BILLING LINE, EVER. A guest never sees the rate, the duration price, the balance or
 * any money figure. The AC is "billing unaffected — per-minute of expert time, never
 * per-seat", and the email is where a stray figure would leak it to an outsider.
 *
 * ⚠ COUNTERPARTY CONCEALMENT APPLIES HERE TOO: names cross the party boundary, EMAIL
 * ADDRESSES NEVER. Hence `inviterName` / `inviterOrgLabel` are NAME/ORG labels and there is
 * deliberately no counterparty email field of any kind.
 *
 * ⚠⚠ `correlationId` IS THE ROW ID AND IS **NOT** AN ANTI-ABUSE KEY — READ THIS BEFORE
 * "HARMONISING" IT WITH `CreditTopupRequestedPayload`'s HOUR BUCKET.
 * That payload buckets on `{companyId}:{userId}:{hourBucket}` because a re-nudge is
 * CONTENT-IDENTICAL: collapsing a burst loses nothing. THIS email is not — every invite
 * carries a DIFFERENT `joinToken`, and the previous one has just been revoked. Bucketing it
 * would make credential delivery non-deterministic (jobs are retained only
 * `removeOnComplete: { count: 100 }` deep, so the collision is a coin flip), and the
 * failure mode is a guest holding a dead link with no resend affordance.
 *
 * The amplification this would have been reaching for — invite → remove → invite emits two
 * emails per cycle to any address the actor names, unbounded because the
 * `(meeting, party, email)` unique is PARTIAL and `revoke` vacates it — is bounded instead
 * at the ROUTE, by the Redis fixed windows in `routes/meetings/guests.ts`. That is a hard
 * bound rather than a best-effort collapse, it refuses LOUDLY with a `429` instead of
 * silently swallowing a credential, and it also covers the removal half transitively (a
 * removal email can fire at most once per guest ROW — `revoke` is idempotent and publishes
 * nothing on the second call — and rows only come from the rate-limited invite route).
 */
export interface MeetingGuestInvitedPayload {
  correlationId: string; // = meeting_guests.id → BullMQ jobId dedup (exactly-once per guest)
  recipientEmail: string; // the invited external address (delivery + dedup identity)
  joinToken: string; // RAW ≥256-bit token → `${APP_URL}/join/{joinToken}`
  guestName?: string; // absent ⇒ the template greets generically, never with the local part
  inviterName: string; // retrospective PERSON ("Dana")
  inviterOrgLabel: string; // "Northwind Industrial" / "CloudPeak" — the org, on first mention
  meetingTitle: string; // what the meeting is ABOUT — ⚠ never a money figure
  scheduledStartIso: string;
  scheduledEndIso: string;
  accessScope: 'meeting' | 'engagement'; // drives the disclosure paragraph
  expiresOn: string; // pre-formatted UTC date — helpful-fact framing, never a countdown
}

/**
 * BAL-408 — FYI to the guest's OWN party that the meeting roster changed. In-app only: it
 * is a low-signal roster change, and an email per added colleague would be noise.
 *
 * ⚠ `recipientUserIds` IS RESOLVED BY THE PUBLISHER, NOT BY THE ENGINE. The invite service
 * already holds the party and its members; making `engine/resolver.ts` work it out would
 * put a `meeting_guests` read inside the notification engine, which is exactly the coupling
 * the engine exists to avoid. The dispatcher's new `meeting_party_participants` fan-out kind
 * reads this array and nothing else.
 *
 * ⚠ `guestDisplayName` IS A NAME ONLY — never the guest's email address. This event goes to
 * the guest's OWN party, but the field is still name-only so that a future cross-party
 * variant cannot be created by changing one rule line.
 */
export interface MeetingGuestAddedPayload {
  correlationId: string; // `${meetingId}:${guestId}` — one FYI per added guest
  recipientUserIds: string[]; // publisher-resolved same-party members → fan-out
  guestDisplayName: string; // NAME only — ⚠ never the guest's email
  meetingTitle: string;
  scheduledStartIso: string;
}

/**
 * BAL-408 — a guest's access was revoked. Email to THAT PERSON ONLY.
 *
 * ⚠ THE CALENDAR HALF IS NO LONGER DEFERRED, AND IT IS NOT ON THIS PAYLOAD. Since BAL-476 the
 * withdrawal rides the SEPARATE `meeting.calendar_invite` event with
 * `transition: 'guest_removed'` (method `CANCEL`), published by `removeGuest` right beside this
 * one. So: this payload stays EMAIL-ONLY and carries no calendar field, and the AC line
 * "Removing a guest … sends `METHOD:CANCEL` to that person only" is satisfied there, not here.
 * Nothing is sent to the remaining party and no sequence is bumped (R2).
 *
 * Revocation itself is immediate and total: every read path re-checks `revoked_at IS NULL`.
 */
export interface MeetingGuestRemovedPayload {
  correlationId: string; // = meeting_guests.id (stable: one removal per guest row)
  recipientEmail: string; // that person, and only that person
  guestName?: string;
  meetingTitle: string;
  scheduledStartIso: string;
}

/**
 * BAL-436 — a host re-sent the join link to an ADMITTED guest who never arrived. Email to
 * THAT PERSON ONLY, and it carries a freshly ROTATED credential.
 *
 * ⚠⚠ NO `inviterName` / `inviterOrgLabel` / `accessScope`, UNLIKE THE INVITE. This row was
 * created by the RECIPIENT themselves (a `link` knock), so there is no inviter to attribute
 * — naming the host who admitted them would be inventing an inviter relationship that does
 * not exist. And `accessScope` on a `link` row is `meeting` by construction, chosen by
 * nobody, so a disclosure paragraph about it would be describing a grant no one negotiated.
 *
 * ⚠ NO BILLING LINE, EVER — the same absolute rule as {@link MeetingGuestInvitedPayload}.
 * The reader is an outsider who is not the payer.
 */
export interface MeetingGuestLinkResentPayload {
  /**
   * ⚠⚠ **NOT `meeting_guests.id`** — READ THIS BEFORE "HARMONISING" IT WITH
   * {@link MeetingGuestInvitedPayload}. That payload's `correlationId` IS the row id and is
   * used as a BullMQ jobId dedup key ("exactly-once per guest"). A RE-SEND happens on the
   * SAME row, so reusing the row id would collide with the original invite's job and be
   * SILENTLY SWALLOWED — producing exactly the failure that docblock warns about, a guest
   * holding a dead link with a re-send affordance that appears to work and sends nothing.
   *
   * It is the first 16 hex characters of the NEWLY MINTED token's SHA-256 hash: unique per
   * rotation, deterministic for a retry of the same rotation, and never the raw token.
   */
  correlationId: string;
  recipientEmail: string; // that person, and only that person
  joinToken: string; // RAW — the freshly rotated credential. ⚠ Never logged, never persisted.
  guestName?: string; // absent ⇒ the template greets generically, never with the local part
  meetingTitle: string;
  scheduledStartIso: string;
  scheduledEndIso: string;
  expiresOn: string; // pre-formatted UTC date — helpful-fact framing, never a countdown
}

/**
 * BAL-442 — a lobby guest asked for their own link back, and a live PENDING row matched the
 * address they gave. Email to THAT ADDRESS ONLY, and it carries a freshly ROTATED credential.
 *
 * ⚠⚠ THE RECIPIENT IS THE ADDRESS ON THE ROW, NEVER THE ADDRESS THE CALLER TYPED. They are
 * equal by construction of the match, and the service reads it back off the stored row anyway
 * so that the property is structural rather than incidental.
 *
 * ⚠⚠ NO `inviterName` / `inviterOrgLabel` / `accessScope` — the same reasoning as
 * {@link MeetingGuestLinkResentPayload}: this row was created by the RECIPIENT themselves, so
 * there is no inviter to attribute, and `accessScope` on a `link` row is `meeting` by
 * construction. ⚠ NO BILLING LINE, EVER — the reader is an outsider who is not the payer.
 *
 * ⚠ AND IT CARRIES NO `matched` FLAG AND NO QUEUE POSITION. This payload exists ONLY on the
 * match branch; a miss publishes nothing at all.
 */
export interface MeetingGuestReentryLinkSentPayload {
  /**
   * ⚠⚠ **NOT `meeting_guests.id`.** The original lobby row has no invite email, but a REPEAT
   * recovery on the SAME row would collide with the previous recovery's retained BullMQ job and
   * be silently dedup-swallowed — the exact failure this affordance exists to fix, and the
   * failure {@link MeetingGuestLinkResentPayload.correlationId} documents for the host arm.
   * It is the first 16 hex characters of the NEWLY MINTED token's SHA-256 hash: unique per
   * rotation, deterministic for a retry of the same rotation, and never the raw token.
   */
  correlationId: string;
  recipientEmail: string;
  joinToken: string; // RAW. ⚠ Never logged, never persisted.
  /**
   * ⚠ REQUIRED, AND THE ONE STRUCTURAL DIFFERENCE FROM THE HOST ARM'S PAYLOAD. The CTA is the
   * RESUME route `/join/m/{meetingId}/resume/{joinToken}` (RULING 3), not `/join/{token}` —
   * `app/join/[token]/page.tsx:498-500` asserts a self-claimed lobby row never reaches that
   * route, and it drags in the roster/inviter path.
   */
  meetingId: string;
  guestName?: string; // absent ⇒ the template greets generically, never with the local part
  meetingTitle: string;
  scheduledStartIso: string;
  scheduledEndIso: string;
  expiresOn: string; // pre-formatted UTC date — helpful fact, never a countdown
}

// ── BAL-424 conversation events ────────────────────────────────────────────────────────
//
// ⚠ DECLARED ONCE, HERE. `apps/api/src/notifications/events.ts` and
// `apps/web/src/lib/notifications/types.ts` both IMPORT these — inlining them into both
// catalogs is what the SonarCloud new-code duplication gate exists to catch.
//
// ⚠ THE ANCHOR IS THE SEAM. `conversationId` + `(contextType, contextId)` is what makes one
// event serve a project relationship AND a case: `projectRequestId` is now OPTIONAL because
// a Case has no request, and `engagementId` carries the other arm.

/**
 * BAL-424 — a message was posted to a conversation. Cross-cutting: the anchor is the seam.
 *
 * Renamed from `project.message_posted` when messaging was re-anchored off
 * `request_expert_relationships` — a `project.` prefix on an event that fires for a Case
 * would make `notification_log.event`, every Axiom query and every future rule condition
 * read `project.*` for a message with no project.
 */
export interface ConversationMessagePostedPayload {
  correlationId: string; // = message id — dedup per message (dispatcher jobId)
  conversationId: string;
  contextType: 'relationship' | 'engagement';
  contextId: string;
  /** Thread title for the body — the request title, or the case title. */
  title: string;
  senderName: string;
  recipientRole: 'client' | 'expert'; // rule condition routes on this
  recipientId?: string; // set when recipientRole==='client' → dispatcher 'client' path
  expertProfileId?: string; // set when recipientRole==='expert' → resolver hydrates data.expert
  preview: string; // plain-text snippet ≤140
  /** Present ONLY on the `relationship` arm, so the in-app actionUrl can deep-link the request. */
  projectRequestId?: string;
  /** Present ONLY on the `engagement` arm — equals `contextId`; kept explicit for the template. */
  engagementId?: string;
  /** True when the message was sent from the in-call panel. Analytics + copy, never routing. */
  sentDuringMeeting: boolean;
  /**
   * Set only when the message was left from an unanswered Call now ring's end card. It swaps the
   * digest for an immediate missed-call email that quotes the message.
   */
  missedCallRingId?: string;
}

/**
 * BAL-707 — an expert became bookable and a client is waiting on a case with them. One payload per
 * case. `recipientId` is the client user (the dispatcher's `client` path). `reason` is why that
 * client is waiting: they rang and nobody answered, or their first message opened the case.
 */
export interface ExpertBookableOnCasePayload {
  correlationId: string;
  engagementId: string;
  recipientId: string;
  expertFirstName: string;
  caseTitle: string;
  reason: 'missed_call' | 'opened_by_message';
}

/**
 * BAL-424 — a file was shared into a conversation. Same anchor fields as
 * {@link ConversationMessagePostedPayload}, with `fileName` in place of `preview`.
 */
export interface ConversationFileSharedPayload {
  correlationId: string; // = file id — dedup per share
  conversationId: string;
  contextType: 'relationship' | 'engagement';
  contextId: string;
  title: string;
  senderName: string;
  recipientRole: 'client' | 'expert';
  recipientId?: string;
  expertProfileId?: string;
  fileName: string;
  projectRequestId?: string;
  engagementId?: string;
}

/**
 * BAL-424 — the 10-minute debounced unread digest is due.
 *
 * ⚠ IT COVERS MESSAGES **AND** FILE SHARES ON ONE PROMISE (owner ruling, 2026-08-11). Both
 * `conversation.message_posted` and `conversation.file_shared` schedule this event on the
 * SAME dedupe key, so a message plus a file inside one window folds into ONE email. It is
 * named `unread_digest_due`, not `unread_messages_due`, for exactly that reason.
 *
 * ⚠ SERVER-ONLY. It is published EXCLUSIVELY by the BAL-420 dispatch tick, never through
 * `/notifications/publish`, so it belongs in `ServerOnlyNotificationEvent` and MUST NOT get a
 * `publishBodySchema` arm — one would be a `StraySchemaArm` and fail `tsc`.
 *
 * ⚠ `recipientUserId` IS RESOLVED AT SCHEDULE TIME AND STORED. The fire-time recheck reads
 * `conversation_read_states` by (conversation, user), and an `expertProfileId` cannot be
 * resolved to a user inside a recheck without a second hydration. The two counts, `preview`,
 * `fileName` and `latestActivityAtIso` are all REBUILT by the recheck from live state; the
 * stored row carries no `preview` and no `fileName`.
 *
 * ⚠ THE TWO COUNTS ARE SEPARATE, NOT SUMMED. The subject line differs materially between
 * "3 new messages", "a new file" and "3 new messages and a file", and a single `unreadCount`
 * cannot express the third. Mirrors `unreadSummaryFor`'s return shape exactly.
 *
 * ⚠ THE PAYLOAD CARRIES NO STORED COUNTERPARTY NAME. New rows are scheduled with
 * `senderName: null` and the fire-time guard resolves the name from the live newest sender, so
 * no third party's name sits in the table. A name can appear on a row only if it was scheduled
 * before that change; the guard still reads it as a fallback. ADR-1044's concealment rule —
 * names cross the party boundary, email addresses never — is why there is no address field of
 * any kind here.
 */
export interface ConversationUnreadDigestDuePayload {
  /**
   * ⚠ AN OCCURRENCE ID, MINTED PER PROMISE (`randomUUID`) — NOT a value derived from
   * (conversation, recipient). `publisher.publish` derives the BullMQ jobId from it and
   * completed jobs are retained `{ count: 100 }` on one shared queue, so a value stable per
   * PAIR would make every digest after the first a silent `queue.add` no-op WHILE the row is
   * marked `published`. Stable across the recheck's REBUILD of one promise (the guard spreads
   * the stored payload); unique across promises. Full argument in
   * `scheduling/conversation-unread.ts`.
   */
  correlationId: string;
  conversationId: string;
  contextType: 'relationship' | 'engagement';
  contextId: string;
  recipientUserId: string;
  recipientRole: 'client' | 'expert';
  title: string;
  /**
   * Author of the newest unread activity — REBUILT by the fire-time guard, never inherited
   * from schedule time (by fire time the window may have coalesced a DIFFERENT author).
   * `null` when the digest spans MORE THAN ONE sender: naming only the newest would
   * misattribute the rest, so the template says "your conversation" instead of a name.
   */
  senderName: string | null;
  unreadMessageCount: number;
  unreadFileCount: number;
  /**
   * Newest unread MESSAGE preview. Absent on a file-only exchange — the guard CLEARS the leg
   * that no longer applies rather than letting a stale schedule-time value survive its
   * rebuild. ⚠ The TEMPLATE branches on the COUNTS, not on this field's presence.
   */
  preview?: string;
  /** Newest unread FILE name. Absent when the newest unread activity is a message. */
  fileName?: string;
  /** max(newest unread message, newest unread file) — the `latestInboundActivityAt` rule. */
  latestActivityAtIso: string;
  projectRequestId?: string;
  engagementId?: string;
}

// ── BAL-134 — the two meeting-absence promises (§6) ────────────────────────────────────
//
// ⚠ THE PAYLOADS LIVE IN THEIR OWN MODULE AND ARE RE-EXPORTED HERE, not restated: a payload
// declared twice trips the SonarCloud duplication gate and lets the two copies drift while both
// compile (memory `reference_notification_event_dup_shared_home`). ⚠ EXTENSIONLESS relative
// specifier — see the corrected note in `../meetings/index.ts`; a `.js` here 404s Turbopack.
export * from './meeting-absence';

// ── `expert.application_submitted` — payload + its one builder (BAL-557) ──────────────
//
// ⚠ EXTENSIONLESS relative specifier, as above.
export * from './expert-application-submitted';

// ── `contact.message_submitted` — payload + its one builder (BAL-717) ──────────────────
//
// ⚠ EXTENSIONLESS relative specifier, as above.
export * from './contact-message-submitted';
export * from './call-toast-events';

// ── BAL-414 — the two searchability-transition promises (D1/D2) ────────────────────────
//
// ⚠ EXTENSIONLESS relative specifier — same rule as every other import in this file.
import type {
  ExpertChecklistItemKey,
  ExpertDeclineReason,
  ExpertApplicationEditSection,
} from '../experts';

/**
 * BAL-414 (D1/D2) — the expert stopped meeting the six-item checklist and has been removed
 * from expert search AND from their public profile URL. Recipient 'expert' via
 * `expertProfileId` (the `calendar.auth_error` resolution). Email + in-app.
 *
 * ⚠ NOT PUBLISHED FOR A CALENDAR CREDENTIAL BREAK. That case rides the strengthened
 * `calendar-reconnect-required` email instead (D2, "one email per underlying cause"); the
 * suppression lives at the `flipToReconnectRequired` call site, not in a rule condition.
 *
 * `correlationId` IS the `audit_events` row id minted by the conditional compare-and-set that
 * performed this transition. One transition ⇒ one uuid ⇒ a deterministic BullMQ jobId; a
 * genuine later regression mints a new row and legitimately re-notifies. Do NOT use
 * `expertProfileId` — that would silence every regression after the first.
 */
export interface ExpertSearchabilityLostPayload {
  correlationId: string; // = audit_events.id → BullMQ jobId dedup
  expertProfileId: string; // → resolver hydrates data.expert → recipient 'expert'
  failingItems: ExpertChecklistItemKey[]; // ordered; the template lists what to fix
}

/**
 * BAL-414 (D2) — the expert completed the checklist again and is back in search. IN-APP ONLY,
 * both directions of cause: a flapping calendar connection must never generate email churn.
 * `correlationId` is the `audit_events` row id, as above.
 */
export interface ExpertSearchabilityRestoredPayload {
  correlationId: string; // = audit_events.id → BullMQ jobId dedup
  expertProfileId: string; // → resolver hydrates data.expert → recipient 'expert'
}

/**
 * BAL-549 — the applicant's expert application was DECLINED by Balo. Recipient `self` via
 * `userId` (`engine/dispatcher.ts:253` reads exactly that field). EMAIL ONLY — there is no
 * in-app rule; a decision this consequential belongs in the applicant's inbox, and they have no
 * reason to return to an in-app bell for it.
 *
 * ⚠ DECLARED HERE, NOT INLINE IN EITHER APP. `expert.approved` predates this shared home and is
 * mirrored in both `apps/api/src/notifications/events.ts` and
 * `apps/web/src/lib/notifications/types.ts` — that mirror is the documented `L3` drift hole in
 * `routes/notifications/schema.ts`'s shape-guard docblock. A payload that lives here is bound on
 * BOTH sides by construction. This file's own header says "migrate opportunistically"; a NEW
 * event starts here.
 *
 * ⚠⚠ `reason` IS THE CATEGORY, AND THERE IS NO `note` FIELD AT ALL. `expert_profiles.decline_note`
 * is staff-only and never leaves the DB — making it structurally unrepresentable here is the
 * point, not an oversight.
 *
 * ⚠ NO ACTOR ID. `payload.userId` drives BOTH the generic `data.user` hydration (`resolver.ts`)
 * AND the `self` recipient path, so an actor id under the wrong key would mail the deciding
 * staffer. The applicant email never names the decider, so it is simply absent.
 *
 * `correlationId` is `expert-application-declined.{expertProfileId}.{auditEventId}` — COLON-FREE
 * by construction (a `.`-joined uuid pair never contains a `:`) and unique per WRITE, so a
 * re-decline is not deduped away against a retained completed job. Do NOT use the bare
 * `expertProfileId`: the dispatcher builds its BullMQ jobId from the RAW correlationId
 * (`engine/dispatcher.ts:83`).
 */
export interface ExpertApplicationDeclinedPayload {
  correlationId: string;
  /** the applicant — `recipient:'self'` resolves the recipient from this. */
  userId: string;
  expertProfileId: string;
  /** ⚠ the CATEGORY. Never the note. */
  reason: ExpertDeclineReason;
  /**
   * The date the applicant may start a new application, pre-formatted (`formatLongUtc`, e.g.
   * "9 Dec 2026"). Computed at PUBLISH time from the live `expert_reapply_cooldown_days`
   * platform setting, so the template never reads config. Optional: a retained BullMQ job from
   * before this field existed carries no value, and the template renders the undated variant.
   */
  reapplyAvailableDate?: string;
}

/**
 * BAL-593 — Balo staff edited an `approved` expert application and changed something (H3's
 * `no_changes` planner result publishes nothing). Recipient `self` via `userId`, same as
 * `ExpertApplicationDeclinedPayload` above — `engine/dispatcher.ts:253` reads exactly that field.
 * EMAIL ONLY, following the `expert.approved` / `expert_application.declined` precedent: a
 * profile change this consequential belongs in the applicant's inbox.
 *
 * ⚠ NO ACTOR ID, for the SAME reason as `ExpertApplicationDeclinedPayload` above:
 * `payload.userId` drives both the generic `data.user` hydration (`resolver.ts`) and the `self`
 * recipient path, so an actor id under the wrong key would mail the EDITING staffer instead of
 * the applicant. The applicant email never names the staffer who made the change.
 *
 * `correlationId` is `expert-application-edited.{expertProfileId}.{auditEventId}` —
 * COLON-FREE by construction (a `.`-joined uuid pair never contains a `:`) and unique per WRITE,
 * exactly as `ExpertApplicationDeclinedPayload.correlationId` is. Do NOT use the bare
 * `expertProfileId`: a second edit must not dedup against a retained completed job.
 */
export interface ExpertApplicationEditedPayload {
  correlationId: string;
  /** the applicant — `recipient:'self'` resolves the recipient from this. */
  userId: string;
  expertProfileId: string;
  /** Which of the four edit sections changed, in `EXPERT_APPLICATION_EDIT_SECTIONS` order. */
  sections: ExpertApplicationEditSection[];
}

/**
 * BAL-400 — a consultation was booked into a case. Published by the web booking Server Action
 * AFTER `POST /meetings` returns 201, so a case with no meeting never notifies anyone.
 *
 * ⚠ COUNTERPARTY CONTACT CONCEALMENT (ADR-1044 §3): names cross the party boundary, addresses
 * never. No field here is or contains an email address.
 * ⚠ FEE CONCEALMENT: no rate, no total, no estimate. There is none to leak (D4c).
 */
export interface BookingConfirmedPayload {
  /** `${meetingId}` — BullMQ jobId dedup (publisher.ts:16). Makes an idempotent retry publish once. */
  correlationId: string;
  meetingId: string;
  engagementId: string;
  /** The booking client's user id → recipient 'client'. Absent ⇒ the client rule skips. */
  recipientId?: string;
  /** → recipient 'expert' (resolver hydrates data.expert). */
  expertProfileId: string;
  /** Prospective copy names the PARTY (CLAUDE.md). */
  clientCompanyName: string;
  expertPartyLabel: string;
  caseTitle: string;
  /** True when this booking opened the case; false when it attached to an existing one. */
  isNewCase: boolean;
  /** Count BEFORE this booking — lets the expert template reference prior consultations on an attach. */
  priorConsultationCount: number;
  scheduledStartIso: string;
  durationMinutes: number;
  /** `/meetings/{meetingId}/call` — the member route (BAL-567; it was `/join/m/{meetingId}`, the
   *  ANONYMOUS lobby, until then). NEVER `meetings.join_url` (raw Daily).  */
  joinPath: string;
  /** False ⇒ the Daily room is not up yet; templates must not promise a live link. */
  provisioned: boolean;
  guestCount: number;
}

/**
 * BAL-409 — a booked consultation was moved by the CLIENT. Published by the case-surface
 * Server Action AFTER the reschedule route returns 200, so nothing notifies on a failed move.
 *
 * ⚠ COUNTERPARTY CONTACT CONCEALMENT (ADR-1044 §3): names cross the party boundary, addresses
 * never. No field here is or contains an email address.
 * ⚠ FEE CONCEALMENT: no rate, no total, no hold. A reschedule moves no money.
 */
export interface BookingRescheduledPayload {
  /** `${meetingId}:${scheduledStartIso}` — the BullMQ jobId dedup key. NOT the bare meetingId:
   *  a SECOND reschedule of the same meeting must notify again, and a bare id would collide with
   *  the first publish and be SILENTLY SWALLOWED. Two moves to the same instant collapse, which
   *  is correct. */
  correlationId: string;
  meetingId: string;
  engagementId: string;
  /** The rescheduling client's user id → recipient 'client'. Absent ⇒ the client rule skips. */
  recipientId?: string;
  /** → recipient 'expert'; the resolver hydrates `data.expert` off this field name. */
  expertProfileId: string;
  /** Prospective copy names the PARTY (CLAUDE.md). */
  clientCompanyName: string;
  expertPartyLabel: string;
  caseTitle: string;
  previousScheduledStartIso: string;
  scheduledStartIso: string;
  durationMinutes: number;
  /**
   * ⚠ NO `joinPath` ON THIS EVENT, DELIBERATELY — and it is not an omission to "fix" later.
   * A reschedule REUSES the same `meetings` row and the same Daily room (ADR-1044 amendment
   * 2026-08-08), so the join link is byte-identical before and after; both templates say
   * "same link" and link the CASE, which is the right destination for a meeting that is still
   * in the future. Carrying a join path that four registration files validate and no template
   * renders is dead weight that reads as intentional to the next person.
   * `booking.confirmed` keeps its `joinPath` — that one IS rendered.
   */
  /** `'client'` today; BAL-411 added `'expert'` (accepting a reschedule proposal). Present from
   *  day one so the template need not change SHAPE — it does change COPY, branching on this
   *  field: see `booking-rescheduled.tsx`'s `initiatedBy` prop. */
  initiatedBy: 'client' | 'expert';
}

/**
 * BAL-478 — a Case booking was refused because the paying company has neither an active payment
 * mandate nor enough available credit to cover the consultation. Published from apps/web's
 * booking Server Action BEFORE any row is written, so nothing exists to reference.
 *
 * Fans out to the company's MANAGE_BILLING holders (recipient 'company_billing_admins' → the
 * resolver hydrates `data.billingUserIds` AND `data.company` from `companyId`).
 *
 * ⚠ `correlationId` IS HOUR-BUCKETED, not a fresh uuid — `booking-funding:{companyId}:{userId}:
 * {hourBucket}`, the `credit.topup.requested` shape verbatim. A booker retrying the same doomed
 * submit five times in a minute must not email-bomb the billing admins; a genuine later attempt
 * still fans out. BullMQ jobId dedup does the collapsing (`buildJobId` escapes the colons).
 *
 * ⚠ NO MONEY FIGURE ANYWHERE — no balance, no shortfall, no rate, no estimate. Booking renders
 * no rate (BAL-400 D4c) and the Balo fee is concealed; the billing admin needs the ACTION, not
 * an amount. ⚠ NO CASE TITLE either: it is client-typed text on the new-case arm and has no
 * business in a Balo-branded email. ⚠ No email address (ADR-1044 §3).
 *
 * ⚠⚠ `requestedByUserId`, NOT A PRE-RENDERED NAME (fix round 2, B2). The resolver hydrates the
 * booker's display name AND label from this id — the SAME shape as `credit.saved_card.detached`
 * / `billing.email_changed`'s `…ByUserId` fields — because the resolver is the only place that
 * can also check whether the booker is themselves a fan-out recipient and drop them from
 * `data.billingUserIds`: the common `no_wallet` case is a solo owner who IS the only billing
 * admin, and mailing them "Sam @ Northwind went to book…" about themselves is not a
 * confirmation the way a billing-email change is — it's self-referential noise. A payload
 * carrying only a pre-rendered name cannot express that filter.
 *
 * Retrospective copy names the PERSON (`data.requestedByLabel`, "@ {company}" on first mention,
 * hydrated by the resolver); prospective copy names the PARTY (`expertPartyLabel`, carried
 * verbatim — it never identifies a fan-out recipient, so it needs no id-based hydration).
 * Defined ONCE here.
 */
export interface BookingFundingBlockedPayload {
  correlationId: string; // booking-funding:{companyId}:{userId}:{blockKind}:{hourBucket} → jobId dedup
  companyId: string; // → data.billingUserIds (fan-out) + data.company (name)
  requestedByUserId: string; // → data.requestedByName / data.requestedByLabel; may be filtered out of billingUserIds
  expertPartyLabel: string; // agency name, or the independent expert's own name
  // BAL-474 (ADR-1040 Amendment 7 §H, D6.1/D6.5, D7.7) — WHY the booking was refused. In the
  // correlationId so a hold notice is never swallowed by an unfunded notice in the same hour.
  blockKind: BookingFundingBlockKind;
  // The top-up that would clear the hold / make room for the reserved bookings, in AUD minor.
  // `account_on_hold` / `reserved_by_upcoming` only. ABSENT ⇒ the failed-heal fallback (a covered
  // hold the booking API could not clear) — NEVER 0, so no notice ever renders "A$0.00".
  topUpNeededMinor?: number;
  // `reserved_by_upcoming` only — a COUNT of planned consultations, never money and never another
  // booking's details.
  reservedBookingCount?: number;
  // Present iff `topUpNeededMinor` is: the instant the figure was read, ISO-8601, formatted in the
  // API template (every figure is dated AND timed).
  asOfIso?: string;
}

/**
 * BAL-474 — why a Case booking was refused funding. `unfunded` is BAL-478's (no mandate and not
 * enough credit); `account_on_hold` is D6.1's brake (an open receivable); `reserved_by_upcoming` is
 * D6.5's check-time soft reservation.
 */
export type BookingFundingBlockKind = 'unfunded' | 'account_on_hold' | 'reserved_by_upcoming';

/**
 * BAL-410 — a booked consultation was CANCELLED. Published by `apps/api`'s cancel ROUTE after
 * the meeting flip commits, so nothing notifies on a failed cancel.
 *
 * ⚠ PUBLISHED FROM `apps/api`, NOT `apps/web` — a deliberate divergence from
 * `booking.rescheduled`/`booking.confirmed`. The ADMIN override arm is an explicit AC and has
 * no web surface at all, so a web publisher would notify NOBODY on an admin cancel. It is
 * therefore in `ServerOnlyNotificationEvent` and must have NO `publishBodySchema` arm (adding
 * one is a `StraySchemaArm` and fails `tsc`). The payload is still declared HERE, once, per
 * orchestrator D9 — beside its ADR-1044 concealment siblings, for the day a web producer
 * appears and so the duplication gate cannot be tripped by a second declaration.
 *
 * ⚠ COUNTERPARTY CONTACT CONCEALMENT (ADR-1044 §3): names cross the party boundary, addresses
 * NEVER. No field here is or contains an email address, and there is deliberately no
 * `recipientEmail` — that field exists only on the `recipient: 'email_address'` kind, which is
 * for NON-USERS (guests, external invitees). The guest arm of a cancellation is BAL-476's,
 * together with the `METHOD:CANCEL` it must accompany.
 * ⚠ FEE CONCEALMENT: no rate, no total, no hold AMOUNT. `holdReleased` is a BOOLEAN, not money.
 */
export interface BookingCancelledPayload {
  /**
   * `${meetingId}:${cancelAuditId}` — the BullMQ jobId dedup key, per WRITE and never per
   * STATE. The `meeting.cancelled` AUDIT ROW id; `audit_events` is append-only, so it is unique
   * per successful cancel. A bare `meetingId` would collide against the retained-completed set,
   * and — unlike a reschedule — there is no destination window to key on, because nothing moved.
   */
  correlationId: string;
  meetingId: string;
  /** The CASE engagement id. v1 publishes for `contextType: 'case'` only. */
  engagementId: string;
  /**
   * The CLIENT-side actor's user id → recipient 'client'. Present ONLY on a client-initiated
   * cancel (it IS the acting user); absent on the expert/admin arms, where the client side is
   * reached through `recipientUserIds` instead. Absent ⇒ the `client` rule skips. Disjoint from
   * `recipientUserIds` by construction, so nobody is told twice.
   */
  recipientId?: string;
  /**
   * → recipient 'meeting_party_participants'. ⚠ RESOLVED BY THE PUBLISHER, never hydrated by
   * `engine/resolver.ts` — that is what keeps a membership read out of the notification engine
   * (the shipped BAL-408 contract). Never contains the acting user. Two shapes, selected by
   * `cancelledBy`:
   *  · expert/admin cancel → the CLIENT company's owner/admins plus the meeting's booker while
   *    they still hold `participate` (`clientPartyRecipientsRepository.resolveClientPartyRecipients`
   *    in `@balo/db`), rendering `booking-cancelled-client` — how "Cancelled by expert → client →
   *    email + in-app" is delivered without inventing a new recipient kind;
   *  · client cancel → the booker alone, when a colleague cancelled and the booker still
   *    participates, rendering `booking-cancelled-client-colleague`.
   * Empty/absent ⇒ the fan-out rules deliver nothing.
   */
  recipientUserIds?: string[];
  /** → recipient 'expert'; `engine/resolver.ts` hydrates `data.expert` off THIS field name. */
  expertProfileId: string;
  /** Prospective copy names the PARTY (CLAUDE.md). */
  clientCompanyName: string;
  expertPartyLabel: string;
  caseTitle: string;
  /** The window that was released. ISO. */
  scheduledStartIso: string;
  durationMinutes: number;
  /** Which axis authorized the cancel — SERVER-DERIVED from the matching arm, never wire input. */
  cancelledBy: 'client' | 'expert' | 'admin';
  /**
   * RETROSPECTIVE attribution (CLAUDE.md's by-tense rule): the PERSON who cancelled, with
   * "@ company/agency" on first mention — e.g. "Dana @ Northwind Industrial". `'Balo support'`
   * on the admin arm: a Balo staff member is never named to the parties. Degrades to the acting
   * side's PARTY label when the person read fails.
   */
  cancelledByLabel: string;
  /**
   * True iff a credit hold actually moved `active → released`. Rendered by the IN-APP client
   * template ONLY — never by the email. The ticket is explicit: no money moved, and an email
   * about it implies something went wrong.
   */
  holdReleased: boolean;
  /**
   * ⚠ A RESERVED VARIANT WITH NO PRODUCER TODAY, and that is legitimate for a UNION MEMBER in a
   * way it would not be for a COLUMN (`packages/db/src/repositories/_shared/meeting-audit.ts`):
   * a column materialises a NULL on every row, a union member materialises nothing. `'requested'`
   * is the only value any shipped caller passes. `'expert_time_off'` is BAL-416's cancel branch,
   * whose affordance is deliberately NOT in this PR (orchestrator D11 — cut); its producer will
   * be API-side, on this same family, as a REASON VARIANT and never a second event.
   */
  reason: 'requested' | 'expert_time_off';
}

/**
 * BAL-411 — the expert proposed up to three alternative times for a booked consultation.
 * Published from `apps/web` after the propose api route returns 200 (mirrors
 * `BookingRescheduledPayload`'s posture).
 *
 * ⚠ NO EMAIL ADDRESS ON ANY FIELD (ADR-1044 §3) — names cross the party boundary, addresses
 * never. ⚠ NO RATE, TOTAL OR HOLD — a proposal moves no money (§D3's "nothing is held").
 */
export interface RescheduleProposalSentPayload {
  /** = proposalId (§D6) — a fresh row per propose, so re-proposing the same three slots mints
   *  a NEW id and therefore a genuinely new notification. */
  correlationId: string;
  proposalId: string;
  meetingId: string;
  engagementId: string;
  /** → recipient 'meeting_party_participants'; resolved by the PUBLISHER, never the engine. */
  recipientUserIds: string[];
  /** Prospective copy names the PARTY (CLAUDE.md). */
  expertPartyLabel: string;
  /** Retrospective — a NAME with "@ company" on first mention, never an address. */
  expertPersonLabel: string;
  clientCompanyName: string;
  caseTitle: string;
  originalScheduledStartIso: string;
  /** 1..3 ISO instants, in display order. */
  optionStartIsos: string[];
  durationMinutes: number;
  /** Drives the SMS urgency condition (`< 2` ⇒ the sms rule fires). */
  hoursToStart: number;
  expiresAtIso: string;
}

/**
 * BAL-411 — the client declined every option; the proposal is terminal. Published from
 * `apps/web` after the decline api route returns 200.
 */
export interface RescheduleProposalDeclinedPayload {
  /** = proposalId — one decline per proposal (the repository CAS is terminal). */
  correlationId: string;
  proposalId: string;
  meetingId: string;
  engagementId: string;
  /** → recipient 'expert' (resolver hydrates `data.expert`). */
  expertProfileId: string;
  clientCompanyName: string;
  caseTitle: string;
  /** A NAME with "@ company" on first mention, never an address. */
  declinedByLabel: string;
  originalScheduledStartIso: string;
  durationMinutes: number;
}

// ── BAL-283 conversation call-CTA events ────────────────────────────────────────────────
//
// ⚠ DEFINED ONCE, HERE — `apps/api/src/notifications/events.ts` and
// `apps/web/src/lib/notifications/types.ts` both IMPORT these (memory
// `reference_notification_event_dup_shared_home`). NEITHER event belongs in
// `ServerOnlyNotificationEvent`: both are published from `apps/web` Server Actions, so listing
// either there satisfies `AssertPublishCoverageComplete` while leaving it with no
// `publishBodySchema` arm — compiling green everywhere and 400ing every publish at runtime
// (plan §2.2).

/**
 * BAL-283 (Ruling 3) — the expert made themselves gettable on a project-request thread
 * ("Propose times" = share availability + nudge the client; no proposal state machine, no
 * held slot).
 *
 * ⚠ ADR-1044: names cross the party boundary, addresses NEVER. No field here is an email.
 * ⚠ NO MONEY FIELD — an intro call is unbilled (Ruling 2); there is none to leak.
 */
export interface ConversationAvailabilitySharedPayload {
  /**
   * ⚠ `${relationshipId}--${sharedAtIso}`, NOT the relationship id alone. `publisher.ts`
   * keys the BullMQ jobId on this, and BullMQ dedups against RETAINED COMPLETED jobs — so a
   * per-relationship key would silently drop every re-share for the life of the queue's
   * retention (memory `reference_bullmq_jobid_must_be_per_write_not_per_state`). Per WRITE.
   */
  correlationId: string;
  requestId: string;
  requestTitle: string;
  relationshipId: string;
  /** The request's creator → recipient 'client'. */
  recipientId: string;
  /** → the resolver hydrates data.expert for free (engine/resolver.ts). */
  expertProfileId: string;
  /** Retrospective copy names the PERSON (CLAUDE.md). */
  expertPersonName: string;
  /** …with "@ party" on first mention. */
  expertPartyLabel: string;
  sharedAtIso: string;
  /** The value BEFORE this share. `null` ⇒ first share. THE ONLY INPUT TO THE 24h WINDOW. */
  previousSharedAtIso: string | null;
}

/**
 * Which copy a conversation call-booked notification renders: `intro` is the intro call on an
 * open thread, `call` is any call with the won expert. THE one tuple every copy derives from.
 */
export const CALL_KINDS = ['intro', 'call'] as const;
export type CallKind = (typeof CALL_KINDS)[number];

/**
 * BAL-283 — a free call was booked on a project-request thread. SIBLING of
 * `booking.confirmed`, never a reuse of it: that payload requires `engagementId`, `caseTitle`,
 * `isNewCase` and `priorConsultationCount`, and BOTH its templates build
 * `caseUrl = ${BASE_URL}/cases/${engagementId}`. This payload carries no engagement and its
 * copy never links to a case.
 *
 * BAL-616 — `conversation.intro_call_booked` covers EVERY call booked from the request page's
 * conversation: the intro call on an open thread, a call with the won expert before kickoff
 * (`request_interaction`), and a project call after kickoff (`project_call`). The event NAME
 * is unchanged; {@link ConversationIntroCallBookedPayload.callKind} picks the copy.
 */
export interface ConversationIntroCallBookedPayload {
  /** `${meetingId}` — an idempotent replay publishes the same jobId and dedups. */
  correlationId: string;
  meetingId: string;
  requestId: string;
  requestTitle: string;
  relationshipId: string;
  /** The booking client's user id → recipient 'client'. */
  recipientId: string;
  expertProfileId: string;
  /**
   * The PERSON who booked. Retrospective copy names the person with "@ company" on first
   * mention (CLAUDE.md), and this event's mirror `conversation.availability_shared` already
   * carries `expertPersonName` + `expertPartyLabel` — carrying only the company here made the
   * pair asymmetric, telling the client exactly who acted while telling the expert only that
   * *someone* from the company did.
   *
   * ⚠ A NAME, NEVER AN ADDRESS — ADR-1044 concealment is about contact details, not identity.
   * There is no email field on this payload and there must never be one.
   */
  clientPersonName: string;
  clientCompanyName: string;
  expertPartyLabel: string;
  scheduledStartIso: string;
  durationMinutes: number;
  /** `/meetings/{meetingId}/call` — the member route (BAL-567). NEVER `meetings.join_url` (raw Daily).  */
  joinPath: string;
  provisioned: boolean;
  guestCount: number;
  /**
   * BAL-616 — which copy the templates render. `'intro'` is the intro call on an open thread
   * ("Intro call with …"). `'call'` is any call with the won expert, before or after kickoff
   * ("Call with …"), and its copy never says "intro".
   *
   * ⚠ OPTIONAL, AND ABSENT MEANS `'intro'`. A web build that predates this field publishes
   * payloads without it, and the api must still accept and render them, so the api's Zod
   * boundary keeps the field optional too.
   */
  callKind?: CallKind;
}

/**
 * BAL-431 / ADR-1048 — a client shared a file with ONE candidate track (one publish per
 * track: a share-to-all fans out N publishes, a `grants` share publishes once per grant).
 *
 * ⚠⚠ IT CARRIES NO AUDIENCE FIELD, AND THAT IS THE WHOLE POINT. ADR-1048 §3's
 * competitor-count concealment binds the NOTIFICATION PAYLOAD exactly as it binds the expert
 * serializer: an email saying "shared with everyone invited" would leak the audience shape the
 * serializer conceals. No audience type, no track count, no grant list, and no sibling's name —
 * ever.
 * ⚠ COUNTERPARTY CONTACT CONCEALMENT (ADR-1044 §3): names cross, addresses never.
 * ⚠ FEE CONCEALMENT: no rate, no total. A file share moves no money.
 */
export interface RequestFileSharedWithExpertPayload {
  /** `${fileId}:${relationshipId}` — one distinct dedup key per (file, track). */
  correlationId: string;
  fileId: string;
  requestId: string;
  relationshipId: string;
  expertProfileId: string;
  requestTitle: string;
  /** Prospective copy names the PARTY (CLAUDE.md). */
  clientCompanyName: string;
  /** Retrospective — a NAME with "@ company" on first mention, never an address. */
  sharedByPersonLabel: string;
  fileName: string;
  /** Plain-text, truncated preview of the sender's note. Message content, never an audience field. */
  noteExcerpt?: string;
}

/**
 * BAL-431 / ADR-1048 — an EXPERT uploaded a file to their own track, notifying the request's
 * client contact. The mirror of {@link RequestFileSharedWithExpertPayload}: same concealment
 * posture (no audience field — an own-track upload has none to leak, but the shape stays
 * symmetric with its sibling), no money, names not addresses.
 */
export interface RequestFileSharedWithClientPayload {
  /** `fileId` — one file, one client-side notification. */
  correlationId: string;
  fileId: string;
  requestId: string;
  relationshipId: string;
  /** Resolved by the PUBLISHER: `project_requests.created_by_user_id`. */
  recipientId: string;
  requestTitle: string;
  /** Prospective — the agency, or an independent expert's own name. */
  expertPartyLabel: string;
  /** Retrospective — the person, "@ agency" on first mention. */
  expertPersonLabel: string;
  fileName: string;
  /** Plain-text, truncated preview of the sender's note. Message content, never an audience field. */
  noteExcerpt?: string;
}

/**
 * BAL-540 — the request was closed. ONE publish fans out to every expert whose track was live at
 * close (publisher-resolved ids, the BAL-408 `meeting_party_participants` precedent) and, when BALO
 * closed it, to the request owner.
 * ⚠ `reason` IS THE CATEGORY, NEVER `close_note`. The note is staff-only and never leaves the DB.
 * `correlationId` = the `project_request.closed` audit row id — a uuid, so COLON-FREE, and unique
 * per WRITE (the dispatcher builds its BullMQ jobId from the RAW correlationId,
 * `engine/dispatcher.ts:73`).
 */
export interface ProjectRequestClosedPayload {
  correlationId: string;
  projectRequestId: string;
  title: string;
  clientCompanyName: string;
  closedBy: 'client' | 'balo';
  reason: ProjectRequestCloseReason;
  /** expert USER ids on the tracks that were live at close. Drives `recipient:'request_track_experts'`. */
  recipientUserIds: string[];
  /** request owner's user id — set ONLY when Balo closed (the client rule is conditioned on it). */
  recipientId?: string;
}

/**
 * BAL-540 — one track was declined (client, or Balo on the client's behalf). Targets the expert via
 * `expertProfileId` → `engine/resolver.ts` hydrates `data.expert`, exactly like
 * `project.proposal_requested`. `correlationId` = the `request_expert_relationship.declined` audit
 * row id.
 */
export interface ProjectTrackDeclinedPayload {
  correlationId: string;
  projectRequestId: string;
  relationshipId: string;
  expertProfileId: string;
  title: string;
  clientCompanyName: string;
  declinedBy: 'client' | 'balo';
  /** the stage the decline ended — picks "invitation withdrawn" vs "not proceeding" copy. */
  stage: DeclinableRelationshipStatus;
  hadOpenProposal: boolean;
}

/**
 * BAL-604 — the delivering expert PASSED on a project (their own track ended). Two recipient
 * arms, neither the expert (the toast covers them): the Balo owner — or every platform admin when
 * no owner is set — over `data.adminUserIds`, and the client via `recipientId` only when
 * `clientSawTrack` (the track was opened to the client, `relationshipIsOpened`).
 * `correlationId` = the `request_expert_relationship.declined` audit row id.
 *
 * Deliberately carries NO `userId` / `expertProfileId`: the resolver would hydrate `data.user` /
 * `data.expert` from them for no reader. The admin set is resolved in the API from
 * `baloOwnerUserId` — the publisher names only the owner.
 */
export interface ProjectTrackPassedPayload {
  correlationId: string;
  projectRequestId: string;
  relationshipId: string;
  title: string;
  clientCompanyName: string;
  expertName: string;
  /** the stage the expert passed from — admin copy and analytics. */
  fromStatus: PassableRelationshipStatus;
  /**
   * the request is `send_to='direct'` and this track is the chosen expert's. The admin copy then
   * names the direct request in place of the stage phrase: that expert's `eoi_submitted` was
   * written automatically, never an expression of interest.
   */
  onDirectLeg: boolean;
  /** the track was opened to the client (`relationshipIsOpened`) — gates the client arm. */
  clientSawTrack: boolean;
  /** the request creator's user id — the client arm's recipient. */
  recipientId: string;
  baloOwnerUserId: string | null;
}

/**
 * BAL-541 — a Balo staffer was assigned (or reassigned) as a request's Balo owner. IN-APP ONLY, to
 * the NEW owner alone — NOTHING to either party (client or expert): this is Balo's own internal
 * staffing and neither side has a reason to learn who owns it. NO EVENT ON CLEAR (owner → null) —
 * the caller (`assign-owner-fanout.ts`) never fires this when `ownerUserId` is null. The self-assign
 * suppression lives in `rules.ts`'s `condition`, not at the call site, so the decision has ONE home.
 * `correlationId` = the `project_request.owner_assigned` audit row id — a uuid, so COLON-FREE.
 */
export interface ProjectRequestOwnerAssignedPayload {
  correlationId: string;
  projectRequestId: string;
  /** the NEW owner — `recipient:'self'` resolves the recipient from this. */
  userId: string;
  /** exists SOLELY for the rule's self-assign `condition`; never rendered. */
  assignedByUserId: string;
  title: string;
  clientCompanyName: string;
}

/**
 * BAL-594 — Balo staff added or removed a domain on a company or agency. Recipient is the
 * party's owners and admins (`party_admins`, resolved from `partyType` + `partyId`).
 *
 * ⚠ NO ACTOR AND NO `userId`: `payload.userId` drives the generic `data.user` hydration and the
 * `self` recipient path, so a staffer id under that key would target the staffer. The copy
 * never names who made the change.
 *
 * `partyName` and `domain` are snapshotted so the copy is stable if either changes later.
 * `correlationId` is the per-write `party_domains` row id (a uuid, COLON-FREE): the NEW row on
 * add, the REMOVED row on remove. A reassign publishes both events, one per party, each keyed on
 * its own row — never on the domain string, which a later re-add would collide with.
 */
export interface PartyDomainChangedPayload {
  correlationId: string;
  partyType: 'company' | 'agency';
  partyId: string;
  partyName: string;
  domain: string;
}
export type PartyDomainAddedPayload = PartyDomainChangedPayload; // correlationId = the new row id
export type PartyDomainRemovedPayload = PartyDomainChangedPayload; // correlationId = the removed row id

/**
 * BAL-684 — a party owner/admin changed a member's role between admin and the base role.
 * Recipient is the member whose role changed (`self`, driven by `userId`), plus the party
 * owner as an FYI when a non-owner made someone an admin (`owner`, driven by `ownerUserId`).
 *
 * `correlationId` is the `audit_events` row id written by the same transaction (a uuid,
 * COLON-FREE, unique per change), so a later change to the same member never collides.
 * `partyName` is snapshotted so the copy is stable if the party is renamed.
 * `ownerUserId` is set ONLY for `made_admin` when the actor does not themself hold the
 * owner-only capability — an owner who makes an admin needs no FYI to themself.
 */
export interface PartyMemberRoleChangedPayload {
  correlationId: string;
  partyType: 'company' | 'agency';
  partyId: string;
  partyName: string;
  userId: string;
  actorUserId: string;
  change: 'made_admin' | 'made_base';
  ownerUserId?: string;
}

/**
 * BAL-690 — a company owner/admin removed a member (the membership ended; the account stays).
 * Recipients: the removed person (`self`, driven by `userId`) and the party's other
 * owner/admins excluding the actor (`party_admins`).
 *
 * `correlationId` is the `party_membership.removed` `audit_events` row id written by the removal
 * transaction (a uuid, COLON-FREE, unique per removal), so a later re-add and re-removal never
 * collide. Names are snapshotted so the copy is stable if anyone is renamed.
 */
export interface PartyMemberRemovedPayload {
  correlationId: string;
  partyType: 'company' | 'agency';
  partyId: string;
  partyName: string;
  userId: string;
  actorUserId: string;
  removedName: string;
  actorName: string;
  /** Agency removals only: work items that moved to "Needs an expert". */
  liveWorkCount?: number;
  /** Agency removals only: the removed person's login on the agency's email was retired. */
  loginRetired?: boolean;
  /** Agency removals only: false for a member who doesn't consult (no expert profile). */
  hadExpertProfile?: boolean;
  /**
   * Agency removals only: the person kept their own login and the profile linked to this agency
   * moved to their own agency-of-one, so they carry on as an independent expert. False when the
   * login retired, when they had no profile, or when their profile links another agency.
   */
  continuesSolo?: boolean;
}

/**
 * BAL-691 — Balo staff moved ownership of a company or agency: the previous owner became an admin
 * and the chosen member became owner. Recipients: the new owner (`self`, driven by `userId`), the
 * previous owner (`previous_owner`, driven by `previousOwnerUserId`) and the party's other
 * owner/admins excluding both (`party_admins`).
 *
 * `correlationId` is the `{company,agency}.ownership_transferred` `audit_events` row id written
 * by the transfer transaction (a uuid, COLON-FREE, unique per transfer), so a later transfer
 * never collides. Names are snapshotted so the copy is stable if anyone is renamed.
 * `newOwnerWasAdmin` is true when the new owner already held `manage_members` before the swap,
 * so the copy says they already manage the scope instead of promising it.
 */
export interface PartyOwnershipTransferredPayload {
  correlationId: string;
  partyType: 'company' | 'agency';
  partyId: string;
  partyName: string;
  /** The new owner → `self`. */
  userId: string;
  /** The previous owner → `previous_owner`. */
  previousOwnerUserId: string;
  newOwnerName: string;
  previousOwnerName: string;
  newOwnerWasAdmin: boolean;
}

/**
 * BAL-703 — Balo staff made a live member the owner of a company that had no live owner.
 * Recipients: the new owner (`self`, driven by `userId`) and the company's other owner/admins
 * excluding the new owner (`party_admins`). There is no previous owner, so no `previous_owner`
 * recipient and no previous-owner fields. Companies only.
 *
 * `correlationId` is the `company.owner_assigned` `audit_events` row id written by the assign
 * transaction (a uuid, COLON-FREE, unique per assignment). Names are snapshotted so the copy is
 * stable if anyone is renamed. `newOwnerWasAdmin` is true when the new owner already held
 * `manage_members` before the promotion, so the copy says they already manage the scope instead
 * of promising it.
 */
export interface PartyOwnerAssignedPayload {
  correlationId: string;
  partyType: 'company';
  partyId: string;
  partyName: string;
  /** The new owner → `self`. */
  userId: string;
  newOwnerName: string;
  newOwnerWasAdmin: boolean;
}

/**
 * BAL-692 — Balo staff carried a dormant expert profile (its approval, expertise, ratings,
 * reviews and public page) to the person's own live account. Recipient: the expert on the new
 * account (`self`, driven by `userId`). The old agency is not notified.
 *
 * `correlationId` is the `expert_profile.reattached` `audit_events` row id written by the
 * carry-over transaction (a uuid, COLON-FREE, unique per carry-over). `userId` is the NEW
 * account that now owns the profile `expertProfileId`.
 */
export interface ExpertProfileReattachedPayload {
  correlationId: string;
  /** The new account → `self`. */
  userId: string;
  expertProfileId: string;
}

/**
 * BAL-692 — Balo staff put a removed expert back on the agency team they left, on the same
 * login. Recipients: the restored expert (`self`, driven by `userId`) and the agency's owners
 * and admins (`party_admins`; the restored person holds role `expert`, so no exclusion is
 * needed).
 *
 * `correlationId` is the `party_membership.restored` `audit_events` row id written by the
 * restore transaction (a uuid, COLON-FREE, unique per restore), so a later removal and a second
 * restore never collide. Names are snapshotted so the copy is stable if anyone is renamed.
 * `approved` says whether the restored person's expert profile is approved: the copy sends an
 * approved expert to finish setting up so clients can book them, and tells anyone else their
 * application continues from where it was.
 */
export interface PartyMemberRestoredPayload {
  correlationId: string;
  partyType: 'agency';
  partyId: string;
  partyName: string;
  /** The restored person → `self`. */
  userId: string;
  memberName: string;
  /** Whether the restored person's expert profile is approved. */
  approved: boolean;
}

/**
 * BAL-685 — an agency member left the agency themselves (the membership ended; the account
 * may stay). Recipients: the agency's owners and admins (`party_admins`); the leaver is already
 * absent from that list because the publish happens after the commit.
 *
 * `correlationId` is the `party_membership.left` `audit_events` row id (a uuid, COLON-FREE).
 * Names are snapshotted so the copy is stable if anyone is renamed.
 */
export interface PartyMemberLeftPayload {
  correlationId: string;
  partyType: 'agency';
  partyId: string;
  partyName: string;
  /** The leaver. */
  userId: string;
  leaverName: string;
  /** Work items that moved to "Needs an expert". */
  liveWorkCount: number;
}

/**
 * BAL-689 — a party owner/admin invited an address on one of the party's own domains. Fires on
 * every send and every resend. The email goes to `recipientEmail` (an `email_address` recipient —
 * a deliberate PII-in-payload, as `expert.referral_invited`); the in-app copy goes to `userId`
 * (`self`) and only when the address already has a live account.
 *
 * `correlationId` is the `audit_events` row id of THIS send or resend (a uuid, COLON-FREE), so each
 * send is its own job. `partyName` and `inviterName` are snapshotted so the copy is stable if either
 * is renamed; `inviterName` is the bare "First Last", or 'A teammate' when no name resolves.
 */
export interface PartyMemberInvitedPayload {
  correlationId: string;
  inviteId: string;
  partyType: 'company' | 'agency';
  partyId: string;
  partyName: string;
  recipientEmail: string;
  inviterName: string;
  expiresAt: string;
  userId?: string;
}

/**
 * BAL-689 — someone joined a company by accepting an invite. Recipient is the company's owners and
 * admins at fire time (`party_admins`). `correlationId` is the `audit_events` id of the
 * `party_membership.invite_joined` row. `userId` is the joiner (it hydrates `data.user`).
 */
export interface PartyInviteAcceptedPayload {
  correlationId: string;
  partyType: 'company';
  partyId: string;
  partyName: string;
  userId: string;
  inviterName: string;
}

export * from './proposal-contact-email';
export * from './reminder-sequences';
export * from './reminder-waits';
