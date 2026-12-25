// Canonical event type definitions — web-side mirror at apps/web/src/lib/notifications/types.ts
// When adding/changing events here, update the web-side types to match

// BAL-290 payloads live in @balo/shared/notifications (shared with apps/web).
import type {
  ProjectChangesRequestedPayload,
  ProjectProposalResubmittedPayload,
  BillingDetailsConfirmedPayload,
  EngagementMilestoneCompletedPayload,
  EngagementMilestoneEstimateExceededPayload,
  EngagementTimeEntryChangedPayload,
  EngagementMilestoneRevertedPayload,
  EngagementScopeChangedPayload,
  EngagementCompletionRequestedPayload,
  EngagementCompletionWithdrawnPayload,
  EngagementCancelledPayload,
  EngagementAcceptedPayload,
  EngagementChangesRequestedPayload,
  ChangeOrderRequestedPayload,
  ChangeOrderSentPayload,
  ChangeOrderApprovedPayload,
  ChangeOrderDeclinedPayload,
  ChangeOrderAnsweredPayload,
  ChangeOrderWithdrawnPayload,
  EngagementAutoAcceptedPayload,
  EngagementReviewReminderPayload,
  StoredEngagementReviewReminderPayload,
  CompanyProvisionedPayload,
  PartyDomainAddedPayload,
  PartyDomainRemovedPayload,
  PartyMemberRoleChangedPayload,
  PartyMemberRemovedPayload,
  PartyOwnershipTransferredPayload,
  PartyOwnerAssignedPayload,
  PartyMemberRestoredPayload,
  ExpertProfileReattachedPayload,
  PartyMemberLeftPayload,
  PartyMemberInvitedPayload,
  PartyInviteAcceptedPayload,
  OnboardingReminderPayload,
  CreditDormancyReminderPayload,
  CreditBalanceExpiredPayload,
  CreditAutoTopupExecutedPayload,
  CreditAutoTopupFailedPayload,
  CreditReceivableClearedPayload,
  CreditTopupCompletedPayload,
  CreditTopupRequestedPayload,
  PromoRedeemedPayload,
  ProposalSharedPayload,
  ProposalSentToContactPayload,
  ProposalContactOpenedPayload,
  ProposalAcceptedByColleaguePayload,
  ActionItemAssignedPayload,
  SessionLowBalancePayload,
  SessionGraceEnteredPayload,
  SessionNearWrapPayload,
  SessionSettledPayload,
  SessionSettlementFailedPayload,
  SessionTopupNudgePayload,
  PaymentChargedPayload,
  PayoutRecordedPayload,
  AgencyPayoutDetailsNeededPayload,
  SessionMissedCallPayload,
  RecapReadyPayload,
  ReviewReminderPayload,
  EngagementCaseClosedPayload,
  CaseOpenedByMessagePayload,
  EngagementExpertReassignedPayload,
  ProposalExpertReassignedPayload,
  MeetingGuestInvitedPayload,
  MeetingGuestAddedPayload,
  MeetingGuestRemovedPayload,
  MeetingGuestLinkResentPayload,
  MeetingGuestReentryLinkSentPayload,
  ConversationMessagePostedPayload,
  ExpertBookableOnCasePayload,
  ConversationFileSharedPayload,
  ConversationUnreadDigestDuePayload,
  MeetingExpertAbsentPayload,
  MeetingClientAbsentPayload,
  ExpertSearchabilityLostPayload,
  ExpertSearchabilityRestoredPayload,
  BookingConfirmedPayload,
  BookingCancelledPayload,
  BookingRescheduledPayload,
  BookingFundingBlockedPayload,
  RescheduleProposalSentPayload,
  RescheduleProposalDeclinedPayload,
  ConversationAvailabilitySharedPayload,
  ConversationIntroCallBookedPayload,
  RequestFileSharedWithExpertPayload,
  RequestFileSharedWithClientPayload,
  ProjectRequestClosedPayload,
  ProjectTrackDeclinedPayload,
  ProjectTrackPassedPayload,
  ProjectRequestOwnerAssignedPayload,
  ExpertApplicationDeclinedPayload,
  ExpertApplicationEditedPayload,
  ExpertApplicationSubmittedPayload,
  ContactMessageSubmittedPayload,
  ReminderStepFields,
} from '@balo/shared/notifications';
// BAL-475 — the calendar-invite engine contract lives in this app (not `@balo/shared`), since
// it is server-only vocabulary (no publish-route Zod arm ever reads it).
import type { CalendarInviteSpec } from './calendar-invite-spec.js';

export interface UserWelcomePayload {
  correlationId: string; // userId
  userId: string;
  role: 'client' | 'expert';
}

export interface ExpertApprovedPayload {
  correlationId: string; // the expert_application.approved audit row id — per WRITE, not per state (BAL-549)
  userId: string;
  expertProfileId: string;
}

export interface ExpertReferralInvitedPayload {
  correlationId: string; // expert_referral_invites row id — dedup per invite
  // The invited EXTERNAL address — this is BOTH the delivery target and the dedup
  // identity. Carrying an email in the payload is the deliberate PII-in-queue
  // exception (BAL-325 R2): there is no Balo user row to hydrate for a non-user
  // recipient, mirroring the admin/ops-inbox literal-email path.
  recipientEmail: string;
  inviterName: string; // "{First Last}" (or a neutral fallback) — email body
}

export interface CalendarAuthErrorPayload {
  correlationId: string; // connectionId
  expertProfileId: string;
  // Required, not optional: the one publisher (`services/calendar/credential-status.ts`,
  // reached from the calendar health probe) always holds `connection.provider`. Drives the
  // template's `providerLabel` copy.
  provider: string;
  // No "still bookable" field: any RECONNECT_REQUIRED connection makes the busy read fail
  // closed, so bookings with the expert pause even when a second healthy connection keeps the
  // DB `bookable` flag true. Every recipient therefore gets the same message.
}

/**
 * BAL-656 — the calendar-drift check put a call back after the expert moved or deleted its
 * calendar event. SERVER-ONLY and declared INLINE, like `CalendarAuthErrorPayload` above.
 * `correlationId` is `calendar_drift_reverted:${meetingId}:${change}:${firstPingAt}`, keyed per
 * meeting, change and burst of pings (`firstPingAt` is epoch ms).
 * `userId` is the calendar owner's user id (rule recipient `self`); `managePath` is the in-app
 * path of the call. `canProposeNewTime` is true only for a case call, the one surface where the
 * expert can propose a new time.
 */
export interface CalendarDriftRevertedPayload {
  correlationId: string;
  userId: string;
  meetingId: string;
  change: 'moved' | 'deleted';
  scheduledStartIso: string;
  managePath: string;
  canProposeNewTime: boolean;
}

/**
 * BAL-468 §15 — the daily calendar-subscription monitor's non-zero-arm alert. SERVER-ONLY,
 * declared INLINE in this file — deliberately, and the exception TO
 * `reference_notification_event_dup_shared_home`, not a violation of it: the web mirror
 * (`apps/web/src/lib/notifications/types.ts`) omits server-only events by design (exactly as
 * it omits `calendar.auth_error`), so there is no second copy of this shape and no clone.
 * `CalendarAuthErrorPayload` above is the in-repo precedent for an inline server-only payload.
 *
 * `correlationId` is date-keyed (`calendar_subscription_lapse:${YYYY-MM-DD}`), not a uuid —
 * one alert per sweep day; a same-day retry collapses on the publisher's jobId while a
 * genuinely new day re-alerts. Precedent: `wallet-dormancy-sweep`'s
 * `${walletId}:dormancy_reminder:${band}:${expiresAtDate}`.
 */
export interface CalendarSubscriptionLapsePayload {
  correlationId: string;
  expiringCount: number;
  unconfirmedCount: number;
  unsubscribedConnectionCount: number;
}

export interface ProjectRequestSubmittedPayload {
  correlationId: string; // projectRequestId
  projectRequestId: string;
  expertProfileId: string; // target expert (recipient resolution)
  companyId: string; // buyer org (context/audit)
  title: string; // email subject/body
  sendTo: 'direct'; // always direct for this event (match has its own event)
  tagIds: string[]; // selected project-type tag ids (counts in template)
  productIds: string[]; // selected product ids (counts in template)
  documentCount: number; // number of attached documents (counts in template)
  // BAL-589 — set only when the request was converted from a case. The template
  // names the client COMPANY ("{Company} wants to turn {caseTitle} into a project."), not the
  // submitting person — `requesterUserId` is deliberately not on this payload.
  sourceCase?: { id: string; title: string };
}

export interface ProjectMatchRequestedPayload {
  correlationId: string; // projectRequestId
  projectRequestId: string;
  companyId: string; // buyer org (recipient/context resolution)
  title: string; // email subject/body
  tagIds: string[];
  productIds: string[];
  documentCount: number;
  // No expertProfileId — match mode has no target expert; routes to ops/admin.
}

export interface ProjectExploratoryRequestedPayload {
  correlationId: string; // projectRequestId — dedup
  recipientId: string; // = createdByUserId → resolves recipient:'client'
  projectRequestId: string;
  title: string; // email/in-app body
}

export interface ProjectExpertInvitedPayload {
  correlationId: string; // relationshipId — dedup per (expert, request)
  projectRequestId: string;
  expertProfileId: string; // → resolver hydrates data.expert; recipient:'expert'
  title: string;
}

export interface ProjectEoiSubmittedPayload {
  correlationId: string; // EOI id — dedup per submission
  recipientId: string; // = createdByUserId → resolves recipient:'client'
  projectRequestId: string;
  title: string; // request title — email/in-app body
  expertName: string; // invited expert's display name — email/in-app body
}

export interface ProjectProposalRequestedPayload {
  correlationId: string; // relationshipId — the transition is one-way ⇒ natural one-shot dedup
  projectRequestId: string;
  relationshipId: string;
  expertProfileId: string; // → resolver hydrates data.expert; recipient:'expert'
  title: string; // request title — email/in-app body
  initiatedBy: 'client' | 'admin'; // BAL-315 — gates the client heads-up rule (admin-on-behalf only)
  recipientId?: string; // BAL-315 — client (request owner) user id; set on the admin path only
  invitedToPropose?: true; // BAL-720 — Balo invited the expert straight to a proposal; suppresses the client heads-up
}

export interface ProjectProposalSubmittedPayload {
  correlationId: string; // proposalId — dedup per submitted proposal
  projectRequestId: string;
  relationshipId: string;
  recipientId?: string; // = client user id → resolves recipient:'client'; absent while nobody has joined (BAL-720)
  expertName: string; // submitting expert's display name — email/in-app body
  title: string; // request title — email/in-app body
  // The four BAL-720 fields are optional so a publisher built before BAL-720 still validates.
  companyId?: string; // BAL-720 — the resolver reads the company's membership to decide the Balo alert
  baloOwnerUserId?: string | null; // BAL-720 — the request's Balo owner; null ⇒ every admin is alerted
  clientCompanyName?: string; // BAL-720 — "Review it and send it to {clientCompanyName}"; 'the client' fallback
  submitterLabel?: string; // BAL-720 — "{first} @ {agency}", or the first name alone when independent
}

/**
 * BAL-663 — the proposal-review follow-up. Armed by the reminder-sequence sweep; the
 * `reminder_sequence` recheck refreshes `awaitingCount` and `title` at fire time. Names no
 * price, budget or email address.
 */
export interface ProposalReviewReminderPayload extends ReminderStepFields {
  // `correlationId` is a fresh uuid per promise; `step` is the step key, e.g. 'day_2'; `entityId`
  // is the project request id; `anchorIso` is the oldest awaiting proposal's submit time the
  // sequence is keyed to; `recipientUserId` → resolves recipient:'self'.
  projectRequestId: string; // → the email CTA
  title: string; // request title — email body
  awaitingCount: number; // proposals awaiting the client's review
}

/**
 * BAL-664 — the invitation follow-up. Armed by the reminder-sequence sweep; the
 * `reminder_sequence` recheck refreshes `title`, `projectRequestId` and `companyName` at fire
 * time. Names no price, budget, fee or email address.
 */
export interface InvitationReminderPayload extends ReminderStepFields {
  // `entityId` is the relationship id; `anchorIso` is the relationship's `invited_at`.
  relationshipId: string; // the invited expert's relationship; equals `entityId`
  projectRequestId: string; // → the email CTA
  title: string; // request title — email body
  companyName: string; // the client party the email names
}

/**
 * What the invitation sequence stores on a scheduled row: no `companyName`, which is the client's
 * company name (a personal workspace is named after its owner). The recheck merges it in from live
 * state at fire time.
 */
export type StoredInvitationReminderPayload = Omit<InvitationReminderPayload, 'companyName'>;

/**
 * BAL-694 — the staff follow-up while a contact has not opened their proposal link. Armed by the
 * reminder-sequence sweep; the `reminder_sequence` recheck refreshes `contactFirstName`,
 * `proposalTitle` and `pdfAttached` at fire time. Names no price or email address.
 */
export interface ProposalContactUnopenedReminderPayload extends ReminderStepFields {
  // `entityId` is the relationship id; `anchorIso` is the contact link's `created_at`;
  // `recipientUserId` = the Balo owner → resolves recipient:'self'.
  relationshipId: string; // equals `entityId`
  projectRequestId: string; // → the in-app action URL
  contactFirstName: string; // the contact the proposal went to — in-app body
  proposalTitle: string; // request title — in-app body
  pdfAttached: boolean; // the contact may have read the attached PDF — in-app body
}

/**
 * What the contact-unopened sequence stores on a scheduled row: no `contactFirstName`,
 * `proposalTitle` or `pdfAttached`, which the recheck merges in from live state at fire time.
 */
export type StoredProposalContactUnopenedReminderPayload = Omit<
  ProposalContactUnopenedReminderPayload,
  'contactFirstName' | 'proposalTitle' | 'pdfAttached'
>;

/**
 * The payload each reminder sequence stores on its scheduled row, which is narrower than the
 * published `EventPayloadMap` entry where a field names a party: the recheck merges those in at
 * fire time.
 */
export interface StoredReminderPayloadMap {
  'project.proposal_review_reminder': ProposalReviewReminderPayload;
  'project.invitation_reminder': StoredInvitationReminderPayload;
  'proposal.contact_unopened_reminder': StoredProposalContactUnopenedReminderPayload;
  'engagement.review_reminder': StoredEngagementReviewReminderPayload;
}

export interface ProjectProposalAcceptedPayload {
  correlationId: string; // proposalId — dedup per accepted proposal
  projectRequestId: string;
  relationshipId: string; // the ACCEPTED relationship
  expertProfileId: string; // winning expert's profile id → resolver hydrates data.expert
  clientName: string; // accepting client's display name — email/in-app body
  clientCompanyName: string; // client's company name — email/in-app body
  title: string; // request title — email/in-app body
  priceCents: number; // proposal price — admin ops notification body
  currency: string; // e.g. 'aud' — admin ops notification body
}

export interface ProjectKickoffApprovedPayload {
  correlationId: string; // engagement/kickoff correlation — dedup per kickoff approval
  projectRequestId: string;
  relationshipId: string; // the kicked-off relationship
  expertProfileId: string; // delivering expert's profile id → resolver hydrates data.expert
  recipientId: string; // = client user id → resolves recipient:'client'
  title: string; // request title — email/in-app body
  expertName: string; // delivering expert's display name — email/in-app body
  clientName: string; // approving client's display name — email/in-app body
  clientCompanyName: string; // client's company name — email/in-app body
  // The engagement the kickoff created. The resolver reads it to reroute the expert rules to the
  // delivering agency's owners and admins once the expert's membership of the pinned agency has
  // ended. OPTIONAL so a publisher built before the field existed still validates.
  engagementId?: string;
}

// BAL-424: `ProjectMessagePostedPayload` / `ProjectFileSharedPayload` were declared here.
// They are now `ConversationMessagePostedPayload` / `ConversationFileSharedPayload` in
// `@balo/shared/notifications` (imported above) — re-anchored off
// `request_expert_relationships` onto the ADR-1045 §2 context seam, so one event serves a
// project relationship AND a case. Declaring them in both catalogs would trip the SonarCloud
// new-code duplication gate.

// BAL-324 admin-initiated billing reminder (kickoff board → outstanding
// client-billing gate). `correlationId` is minted PER CLICK (crypto.randomUUID)
// — NOT a stable id — so a deliberate re-remind is a genuinely new dispatch, not
// a BullMQ jobId no-op. One publish fans out to the OWNER (recipient:'client' via
// `recipientId`, email + in-app, CTA) and — only when set — the request CREATOR
// (recipient:'billing_creator' via `creatorUserId`, email + in-app FYI, no CTA).
export interface ProjectBillingReminderPayload {
  correlationId: string; // minted per click (uuid) — dedup a retry, not a re-click
  projectRequestId: string;
  title: string; // request title — email/in-app body
  companyName: string; // buyer org name — email/in-app body
  recipientId: string; // ownerUserId → recipient:'client' (owner, CTA)
  creatorUserId?: string; // → recipient:'billing_creator' (creator, no CTA); set only when != owner & member
}

// BAL-345 domain auto-join. All four share one shape: `userId` is the SUBJECT
// (the joiner, or the requester) so the resolver's existing `payload.userId →
// data.user` hydration names the actor in every template with no new resolver
// code. `correlationId` is the stable membership id (member_joined) or join
// request id (the three request events) → the BullMQ jobId dedup key. Mirrors
// apps/web/src/lib/notifications/types.ts.
interface PartyJoinEventBase {
  correlationId: string;
  partyType: 'company' | 'agency';
  partyId: string;
  userId: string;
}
export type PartyMemberJoinedViaDomainPayload = PartyJoinEventBase; // correlationId = membershipId
export type PartyJoinRequestCreatedPayload = PartyJoinEventBase; // correlationId = joinRequestId
export type PartyJoinRequestApprovedPayload = PartyJoinEventBase; // correlationId = joinRequestId
export type PartyJoinRequestDeclinedPayload = PartyJoinEventBase; // correlationId = joinRequestId

// BAL-348 / BAL-356 — a corporate expert PROVISIONED a new agency (signer became
// owner). Published post-commit by the web write action ONLY on the fresh-create
// (corporate) branch — never on SOLO / JOIN / already_linked (corporate-only gating
// lives at the emit site; the engine adds none). `ownerUserId` is the new owner
// (subject + recipient — the payload deliberately uses `ownerUserId`, NOT `userId`,
// so neither the `self` recipient nor the auto `payload.userId → data.user`
// hydration fires; a dedicated `owner` recipient + agency hydration branch handle
// it). `correlationId` is the stable `agencyId` → BullMQ jobId dedup key, so a retry
// after a partial failure never double-notifies. Mirror of
// apps/web/src/lib/notifications/types.ts — keep the two in lockstep.
export interface AgencyProvisionedPayload {
  correlationId: string; // = agencyId → BullMQ jobId dedup
  agencyId: string;
  ownerUserId: string; // the new owner (subject + recipient)
}

/**
 * BAL-409 — a booked consultation was moved, and this guest's join link's expiry moved with
 * it. Declared INLINE (the `:103-109` `CalendarAuthErrorPayload` exception): SERVER-ONLY,
 * published from `apps/api`'s `meeting-availability.ts` post-commit block (one publish per
 * live guest, from `meetingGuestsRepository.listLiveByMeeting`), never through the internal
 * `/notifications/publish` route — so it has NO web mirror and NO `publishBodySchema` arm
 * (adding one would be a `StraySchemaArm` and fail `tsc`).
 *
 * ⚠ NO `joinToken`. Balo stores only a hash of the guest token; the raw token is
 * unrecoverable, and re-minting one would be a `rotateToken` — a revocation nobody asked for.
 * The copy says their EXISTING link still works, which is true because the reschedule
 * transaction extended its expiry (`extendGuestExpiryForMeetingTx`).
 *
 * ⚠ COUNTERPARTY CONCEALMENT applies here too: `guestName` is a NAME field, never an address,
 * and must be run through `sanitizeSelfDeclaredName` before it reaches this payload (ADR-1044
 * amendment 2026-08-14) — an address typed into `name` must not defeat field-scoped
 * concealment.
 */
export interface MeetingGuestRescheduledPayload {
  /** `${guestId}:${scheduledStartIso}` — unique per guest per move. ⚠ NOT the bare row id:
   *  that is `MeetingGuestInvitedPayload`'s dedup key, and reusing it would collide with the
   *  original invite's job and be silently swallowed. */
  correlationId: string;
  recipientEmail: string;
  /** Absent ⇒ greet generically. Pre-sanitized by the caller — see the docblock above. */
  guestName?: string;
  /** From `resolveMeetingContextLabel` — what the meeting is ABOUT, never a money figure. */
  meetingTitle: string;
  previousScheduledStartIso: string;
  scheduledStartIso: string;
  scheduledEndIso: string;
  /** Pre-formatted UTC date. Helpful-fact framing, never a countdown. */
  expiresOn: string;
}

/**
 * BAL-475 — ONE Balo-organised calendar invite to ONE recipient. SERVER-ONLY (see
 * `ServerOnlyNotificationEvent` below) — published exclusively from apps/api post-commit
 * blocks (booking, guest-add, reschedule).
 *
 * ⚠ NO ADDRESS (U1): `calendarInvite.recipient` is an id; the email channel resolves the
 * address at delivery time and never before.
 * ⚠ NO `userId` / `expertProfileId` / `companyId` TOP-LEVEL KEYS — `engine/resolver.ts`
 * hydrates on those names, and nothing here needs hydration: the dispatcher resolves the
 * single recipient directly off `calendarInvite.recipient`.
 */
export interface MeetingCalendarInvitePayload {
  /** `calendarInviteCorrelationId(...)` — per write AND per recipient (O2). */
  correlationId: string;
  calendarInvite: CalendarInviteSpec;
}

/**
 * BAL-411 — the BAL-420 reminder: a pending reschedule proposal is still unanswered as the
 * original start closes in. Declared INLINE (the `:104-110` `CalendarAuthErrorPayload`
 * exception) — SERVER-ONLY, published EXCLUSIVELY by the dispatch tick, so it has no web
 * mirror and this is its one home.
 *
 * ⚠ NO EMAIL ADDRESS ANYWHERE (ADR-1044 §3). ⚠ NO RATE, TOTAL OR HOLD — a proposal moves no
 * money.
 */
export interface RescheduleProposalUnansweredPayload {
  /** A fresh uuid per `scheduleNotification` call — NEVER the proposal id (§ scheduling
   *  module docblock: dedup is scoped to the pending window only). */
  correlationId: string;
  proposalId: string;
  meetingId: string;
  engagementId: string;
  /** So the recheck can rebuild recipients without re-answering "who owns this meeting". */
  companyId: string;
  /** Seeded empty, REBUILT by the recheck at fire time. */
  recipientUserIds: string[];
  expertPartyLabel: string;
  caseTitle: string;
  originalScheduledStartIso: string;
  optionCount: number;
}

/**
 * BAL-521 §3 — a company's SAVED CARD left the wallet, by either door. Fans out to the
 * company's MANAGE_BILLING holders (recipient `company_billing_admins` → the resolver hydrates
 * `data.billingUserIds` from `companyId`). Email + in-app; NO SMS.
 *
 * Declared INLINE (the `CalendarAuthErrorPayload` / `RescheduleProposalUnansweredPayload`
 * precedent above), NOT in `@balo/shared/notifications`: that shared home exists to avoid the
 * api↔web lockstep DUPLICATION that trips SonarCloud's new-code duplication gate. This event is
 * SERVER-ONLY and has no web mirror (D10 / M6 — the user door's publish lives in `apps/api`'s
 * `services/stripe/mandate.ts`, not a web Server Action), so there is no second copy to
 * duplicate into.
 *
 * ⚠ NO MONEY FIGURE, NO `mandateRef`, NO `stripePaymentMethodId`, NO Stripe event id in the
 * body. `cardBrand`/`cardLast4` are DISPLAY facts (what a checkout prints back at the
 * cardholder) captured BEFORE the clear — the primitive nulls those columns in the same
 * transaction, so its returned row cannot supply them.
 *
 * ⚠ THE ACTOR KEY IS `detachedByUserId`, NOT `userId` — deliberately (D12 / M7).
 * `payload.userId` triggers BOTH the generic `data.user` hydration (`resolver.ts`) AND the
 * `self` recipient path (`engine/dispatcher.ts`), which would mail the acting member SEPARATELY
 * on top of the billing fan-out. The webhook door has no actor at all, so the field is OPTIONAL
 * and the templates branch on `source` regardless.
 */
export interface CreditSavedCardDetachedPayload {
  /** `saved-card-detached.{walletId}.{doorKey}` — COLON-FREE by construction (DEC-7). Since
   *  BAL-531, `engine/dispatcher.ts`'s delivery enqueue escapes a colon in the correlationId
   *  via `buildJobId` anyway; the `.`-join stays for readability, not because a colon would be
   *  fatal. (Named by symbol, not line number — this pointer has rotted twice.) */
  correlationId: string;
  /** → resolver hydrates `data.billingUserIds` (the fan-out) AND `data.company` (context). */
  companyId: string;
  walletId: string;
  source: 'user_initiated' | 'stripe_webhook';
  /** True ⇒ a card-backed mode was disarmed to `notify_only` by this detach. */
  modeReconciled: boolean;
  /** The mode armed BEFORE the reconcile — what the copy names as "now off". */
  previousLowBalanceMode: 'auto_topup' | 'keep_going' | 'notify_only';
  /** Display-only label captured pre-clear. BOTH absent when unknown (a non-card payment
   *  method, or a wallet whose display columns were already null) — the copy has a card-less
   *  arm. */
  cardBrand?: string;
  cardLast4?: string;
  /** The acting member — USER door only. ⚠ NOT `userId`, see the docblock above. */
  detachedByUserId?: string;
}

/**
 * BAL-697 — a client's emailed reply was filed on a request, to the request's Balo owner. SERVER-ONLY:
 * published from the inbound-email webhook post-commit, never from apps/web. Carries no body,
 * subject or sender: the owner reads the reply on the request, so the queue never holds client mail.
 *
 * `correlationId` is the filed reply's id. `recipientUserId` is the Balo owner (the `self`
 * recipient). There is deliberately no `userId` / `companyId` key: either would trigger resolver
 * hydration this event has no use for.
 */
export interface RequestEmailReplyReceivedPayload {
  correlationId: string;
  recipientUserId: string;
  projectRequestId: string;
  requestTitle: string;
  /** True when the sender is an outside address, so the reply is held rather than filed. */
  held: boolean;
}

/**
 * BAL-522 — an EXPLICIT change to the company's billing email from `/settings/billing`
 * (`companiesRepository.setBillingEmail`'s `'changed'` outcome). The SEED (the first-purchaser
 * capture inside `ensureCustomer`) gets NO notification — decision 2: the value is visible in
 * settings with provenance, and a notice on every first purchase would be pure noise.
 *
 * Declared INLINE (the `CalendarAuthErrorPayload` / `CreditSavedCardDetachedPayload` precedent
 * above), NOT in `@balo/shared/notifications`: that shared home exists to avoid the api↔web
 * lockstep DUPLICATION that trips SonarCloud's new-code duplication gate. This event is
 * SERVER-ONLY with no web mirror (D1: the mutation and its publish both live in `apps/api`'s
 * `services/billing/set-billing-email.ts`), so there is no second copy to duplicate into.
 *
 * ⚠ THE ACTOR KEY IS `changedByUserId`, NOT `userId` — deliberately, the same reason as
 * `CreditSavedCardDetachedPayload`'s `detachedByUserId`. `payload.userId` triggers BOTH the
 * generic `data.user` hydration (`resolver.ts`) AND the `self` recipient path
 * (`engine/dispatcher.ts`), which would mail the actor SEPARATELY on top of the
 * `company_billing_admins` fan-out (they are already included in it).
 *
 * ⚠ `recipientEmail` carries the PREVIOUS address and is named that way only because
 * `engine/dispatcher.ts`'s `dispatchExternalEmail` hard-reads exactly that field off the payload
 * for the `email_address` recipient. `previousEmail` carries the SAME value for template copy, so
 * no template has to read a field called "recipient" and mean "previous". BOTH are set together,
 * or neither (absent on a first-ever set — there is no previous address to notify).
 *
 * `correlationId` is `billing-email-changed.{companyId}.{auditEventId}` — COLON-FREE by
 * construction (a `.`-joined UUID pair never contains a `:`).
 */
export interface BillingEmailChangedPayload {
  correlationId: string;
  /** → resolver hydrates `data.billingUserIds` (the fan-out) AND `data.company` (context). */
  companyId: string;
  newEmail: string;
  /** Absent on a first-ever set. */
  previousEmail?: string;
  /** The dispatcher's literal external-email target — same value as `previousEmail`. */
  recipientEmail?: string;
  /** ⚠ NOT `userId` — see the docblock above. */
  changedByUserId: string;
}

/**
 * BAL-649 / ADR-1058 — what every Call now ring event carries. SERVER-ONLY: published from the
 * API's ring services post-commit, never from apps/web. `call.ringing` (SMS, and the live bell
 * row the call toast reads), `call.no_answer` (bell + the delayed missed-call email) and
 * `call.missed_email_due` have rules; `call.declined`, `call.stopped` and `call.connected` have
 * none, so the engine logs and drops them. All four ring-ending events (those three and
 * `call.no_answer`) also retract the ringing bell row before the rules lookup.
 *
 * ⚠ NO NAMES, NO ADDRESSES — ids and closed enums only. `correlationId` is the ring id: it is
 * colon-free by construction and unique per ring, and `buildJobId` further scopes it by event.
 */
export interface CallRingEventPayload {
  correlationId: string;
  ringId: string;
  meetingId: string;
  engagementId: string;
  callerUserId: string;
  calleeUserId: string;
  callerSide: 'client' | 'expert';
  placement: 'new_meeting' | 'in_place';
  reachedBy: 'app' | 'sms';
  /** ISO instant at which the ring window closes. */
  expiresAt: string;
  /** ISO instant at which the ring started (`ring.createdAt`). */
  startedAt: string;
}

/**
 * BAL-652 — the delayed missed-call email. SERVER-ONLY: scheduled by the `call.no_answer`
 * follow-up and published by the dispatch tick once `callMissedEmailRecheck` passes.
 *
 * ⚠ NO NAMES, NO ADDRESSES — ids, instants and closed enums only; the resolver hydrates the
 * display strings at fire time.
 */
export interface CallMissedEmailDuePayload {
  /** An occurrence uuid minted per schedule (`conversation-unread.ts` precedent). */
  correlationId: string;
  callerUserId: string;
  calleeUserId: string;
  callerSide: 'client' | 'expert';
  /** Rebuilt at fire time to the latest missed ring's case. */
  engagementId: string;
  /** Anchor: the scheduling ring's `startedAt`. */
  firstMissedAtIso: string;
  lastMissedAtIso: string;
  missedCount: number;
  /** Set on the message path: the client's message to quote in the email. */
  leftMessageId?: string;
  /**
   * Set on the ring-scoped guard row that makes the message path first-wins per ring. The recheck
   * always skips it; it is never published.
   */
  ringMessageGuard?: boolean;
}

/**
 * BAL-654 — the payload of BOTH waiting-party SMS events. SERVER-ONLY: scheduled by the
 * lifecycle sweep and published by the dispatch tick once `meetingWaitingSmsRecheck` passes.
 *
 * The arm site writes only the first five fields; the three nullable ones are seeded `null` and
 * REBUILT by the recheck from live state, so a stale name, zone or recipient is never sent.
 * ⚠ NO PHONE NUMBERS — the SMS adapter resolves the number at send time.
 */
export interface MeetingWaitingSmsPayload {
  /** A fresh uuid per promise — never the meeting id (a meeting id would collide across promises). */
  correlationId: string;
  meetingId: string;
  scheduledStartIso: string;
  /** Owning company, resolved at the arm site. */
  companyId: string;
  /** The delivering expert's profile, or `null` for a meeting that names none. */
  expertProfileId: string | null;
  /** The single recipient — `null` when armed, set by the recheck. Read by the `self` recipient. */
  recipientUserId: string | null;
  /** The recipient's IANA zone for `{time}` — `null` when armed, and when none is usable (the body then omits the time). */
  recipientTimeZone: string | null;
  /** The waiting party's display name for `{name}` — `null` when armed, set by the recheck. */
  waitingPartyName: string | null;
}

/**
 * The two waiting-party SMS events — one per audience. The single home of the names, read by the
 * scheduling guard, the SMS adapter's analytics and both unions below.
 */
export const WAITING_SMS_EVENTS = [
  'meeting.waiting_for_client',
  'meeting.waiting_for_expert',
] as const;
export type WaitingSmsEvent = (typeof WAITING_SMS_EVENTS)[number];

export type NotificationEvent =
  | 'user.welcome'
  | 'expert.application_submitted'
  | 'expert.approved'
  | 'expert.application_declined'
  // BAL-593 — a Balo-staff edit changed something on an `approved` application. Published by the
  // web Server Action after the edit commits; a `no_changes` planner result publishes nothing.
  | 'expert.application_edited'
  | 'expert.referral_invited'
  | 'calendar.auth_error'
  // BAL-656 — the calendar-drift check restored a call the expert moved or deleted. SERVER-ONLY.
  | 'calendar.drift_reverted'
  // BAL-468 — the daily calendar-subscription monitor's non-zero-arm alert. SERVER-ONLY.
  | 'calendar.subscription_lapse'
  | 'project.request_submitted'
  | 'project.match_requested'
  | 'project.exploratory_requested'
  | 'project.expert_invited'
  | 'project.eoi_submitted'
  | 'project.proposal_requested'
  | 'project.proposal_submitted'
  // BAL-663: the 2 / 5 / 9 day follow-up while proposals still await the client. SERVER-ONLY
  // (see `ServerOnlyNotificationEvent` below).
  | 'project.proposal_review_reminder'
  // BAL-664: the day 1 / day 3 follow-up while the expert still owes an answer. SERVER-ONLY
  // (see `ServerOnlyNotificationEvent` below).
  | 'project.invitation_reminder'
  | 'project.proposal_accepted'
  | 'project.kickoff_approved'
  | 'project.changes_requested'
  | 'project.proposal_resubmitted'
  | 'project.billing_reminder'
  // BAL-540 — the request lifecycle ends: closed (client withdrawal or Balo-closed) or one
  // track declined.
  | 'project.request_closed'
  | 'project.track_declined'
  // BAL-604 — the delivering expert passed on a project.
  | 'project.track_passed'
  // BAL-541 — a Balo staffer was assigned as a request's Balo owner. IN-APP ONLY, to the new
  // owner alone; no event on clear.
  | 'project.request_owner_assigned'
  | 'proposal.shared'
  // BAL-694: staff sent (or resent) a submitted proposal to the pending owner contact of a company
  // nobody has joined (email + PDF, external recipient), and the contact's first open of that link
  // (in-app alert to the Balo owner). Both are published by web Server Actions / pages.
  | 'proposal.sent_to_contact'
  | 'proposal.contact_opened'
  // BAL-717: a public contact-form message, published by the web submit action (internal inbox email).
  | 'contact.message_submitted'
  // BAL-696: someone other than the contact accepted the proposal; the contact and the Balo owner are told.
  | 'proposal.accepted_by_colleague'
  // BAL-694: the day-3 staff follow-up while the contact link is still unopened. SERVER-ONLY (see
  // `ServerOnlyNotificationEvent` below).
  | 'proposal.contact_unopened_reminder'
  // BAL-697: a client's emailed reply was filed on a request (in-app alert to the Balo owner).
  // SERVER-ONLY (see `ServerOnlyNotificationEvent` below).
  | 'request.email_reply_received'
  | 'billing.details_confirmed'
  | 'engagement.milestone_completed'
  | 'engagement.milestone_estimate_exceeded'
  | 'engagement.time_entry_changed'
  | 'engagement.milestone_reverted'
  | 'engagement.scope_changed'
  | 'engagement.completion_requested'
  | 'engagement.completion_withdrawn'
  | 'engagement.cancelled'
  | 'engagement.accepted'
  | 'engagement.changes_requested'
  | 'change_order.requested'
  | 'change_order.sent'
  | 'change_order.approved'
  | 'change_order.declined'
  | 'change_order.answered'
  | 'change_order.withdrawn'
  | 'engagement.auto_accepted'
  | 'engagement.review_reminder'
  // BAL-390 — a case was closed (fused close + rating ask). LIVE as of BAL-388: the recap's
  // `resolveCaseAction` publishes it from apps/web with the `resolved` reason. BAL-572's hourly
  // inactivity sweep (`jobs/case-inactivity-sweep.ts`) is the second publisher, publishing
  // `auto_inactive` IN-PROCESS — it calls `notificationEvents.publish` directly and never goes
  // through the `/notifications/publish` HTTP route web publishes over, whose schema accepts
  // `resolved` only (`routes/notifications/schema.ts`). Both are live.
  | 'engagement.case_closed'
  // BAL-705 — a client opened a case by messaging an expert from their profile. Published by the
  // web Server Action AFTER the case and its first message commit, so a failed open never
  // notifies anyone. Publishable from apps/web — deliberately NOT in
  // `ServerOnlyNotificationEvent` below — so it needs a `publishBodySchema` arm.
  | 'case.opened_by_message'
  // An agency owner/admin handed an engagement to a teammate after its expert left.
  | 'engagement.expert_reassigned'
  // An agency owner/admin handed a departed expert's open proposal to a teammate.
  | 'proposal.expert_reassigned'
  // BAL-390 — the star-rating nudge (+24h / +7d). SERVER-ONLY. NOT the same thing as
  // `engagement.review_reminder` above, which is BAL-338's pre-auto-accept nudge.
  | 'review.reminder'
  | 'party.member_joined_via_domain'
  | 'party.join_request_created'
  | 'party.join_request_approved'
  | 'party.join_request_declined'
  | 'party.domain_added'
  | 'party.domain_removed'
  | 'party.member_role_changed'
  | 'party.member_removed'
  | 'party.ownership_transferred'
  // BAL-703 — staff made a live member the owner of a company with no owner.
  | 'party.owner_assigned'
  // BAL-692 — staff put a removed expert back on the agency team (same login).
  | 'party.member_restored'
  // BAL-692 — staff carried a dormant expert profile to the person's own live account.
  | 'expert.profile_reattached'
  | 'party.member_left'
  | 'party.member_invited'
  | 'party.invite_accepted'
  | 'agency.provisioned'
  // BAL-688 — an approved expert's agency has no payout details yet. Published by the web admin
  // approval action, so it HAS a `publishBodySchema` arm.
  | 'agency.payout_details_needed'
  | 'company.provisioned'
  | 'onboarding.reminder'
  | 'credit.dormancy_reminder'
  | 'credit.balance_expired'
  | 'credit.auto_topup.executed'
  | 'credit.auto_topup.failed'
  // BAL-535 (ADR-1040 Amendment 6 §F) — a covering cash credit cleared an open receivable,
  // releasing the company's soft account hold. SERVER-ONLY.
  | 'credit.receivable.cleared'
  | 'session.low_balance'
  | 'session.grace_entered'
  | 'session.near_wrap'
  | 'session.settled'
  | 'session.settlement_failed'
  | 'session.topup_nudge'
  | 'credit.topup.completed'
  | 'credit.topup.requested'
  | 'promo.redeemed'
  | 'payment.charged'
  | 'payout.recorded'
  // BAL-412 (ADR-1044 §7) — the expert never joined; nothing was charged. SERVER-ONLY (see
  // ServerOnlyNotificationEvent below).
  | 'session.missed_call'
  | 'action_item.assigned'
  | 'recap.ready'
  // BAL-408 — the guest participation model. All three are SERVER-ONLY (see below): the
  // invite/remove mutations are `apps/api` routes, because admit/deny needs the engagement
  // axis (which is api-only) and because the invite email carries the guest's ONLY join
  // credential — `apps/web`'s publisher is fire-and-forget and swallows a non-2xx.
  | 'meeting.guest_invited'
  | 'meeting.guest_added'
  | 'meeting.guest_removed'
  // BAL-436 — a host re-sent an admitted-but-never-arrived guest's join link, ROTATING their
  // credential. SERVER-ONLY for the same second reason as `meeting.guest_invited`: it carries
  // the guest's ONLY join credential, and minting in `apps/api` keeps that secret inside one
  // process from creation to enqueue.
  | 'meeting.guest_link_resent'
  // BAL-442 — a lobby guest recovered their OWN link back into the queue. SERVER-ONLY for the
  // same second reason as `meeting.guest_invited` / `meeting.guest_link_resent`: it carries
  // the guest's ONLY join credential, and minting in `apps/api` keeps that secret inside one
  // process from creation to enqueue.
  | 'meeting.guest_reentry_link_sent'
  // BAL-134 / ADR-1049 — the two ABSENCE promises. Both SERVER-ONLY (see below): both are
  // published EXCLUSIVELY by BAL-420's dispatch tick, and `scheduleNotification` is an
  // in-process `apps/api` function that ADR-1047 Decision 11 keeps off HTTP entirely.
  | 'meeting.expert_absent'
  | 'meeting.client_absent'
  // BAL-424 — the conversation primitive, re-anchored off `request_expert_relationships`
  // onto the ADR-1045 §2 context seam. RENAMED from `project.message_posted` /
  // `project.file_shared`: the payload had to change anyway (the anchor became the seam),
  // and a `project.` prefix on an event that fires for a Case would make
  // `notification_log.event`, every Axiom query and every future rule condition read
  // `project.*` for a message with no project.
  | 'conversation.message_posted'
  | 'conversation.file_shared'
  | 'conversation.unread_digest_due'
  // BAL-707 — an expert became bookable and a client is waiting on a case with them. Published
  // from `apps/api` (the searchability flip) and `apps/web` (the mobile-verify flip), so it is
  // NOT server-only and needs a `publishBodySchema` arm.
  | 'expert.bookable_on_case'
  // BAL-414 (D1/D2) — searchability derives from the six-item checklist symmetrically.
  // `expert.searchability_lost` (non-calendar de-list only — the calendar-caused de-list
  // rides the strengthened `calendar.auth_error` email instead) is published from BOTH
  // `apps/api` (the disconnect route, the OAuth callback never publishes this direction) and
  // `apps/web`'s dashboard read path, so it needs a `publishBodySchema` arm.
  // `expert.searchability_restored` is published from all four re-list triggers, on both
  // sides, in-app only.
  | 'expert.searchability_lost'
  | 'expert.searchability_restored'
  // BAL-400 (D4) — a consultation was booked into a case. Published by the web booking
  // Server Action AFTER `POST /meetings` returns 201, so a case with no meeting never
  // notifies anyone. Publishable from apps/web — deliberately NOT in
  // `ServerOnlyNotificationEvent` below — so it needs a `publishBodySchema` arm.
  | 'booking.confirmed'
  // BAL-409 — a booked consultation was moved by the CLIENT. Published by the case-surface
  // web Server Action AFTER the reschedule route returns 200 — same posture as
  // `booking.confirmed`. Publishable from apps/web — deliberately NOT in
  // `ServerOnlyNotificationEvent` below — so it needs a `publishBodySchema` arm.
  | 'booking.rescheduled'
  // BAL-478 — a Case booking was refused before any write because the paying company has
  // neither an active mandate nor enough available credit to cover the consultation. Published
  // from `enforceBookingFunding` (apps/web) at the moment the zero-arm is determined.
  // Publishable from apps/web — deliberately NOT in `ServerOnlyNotificationEvent` below — so it
  // needs a `publishBodySchema` arm.
  | 'booking.funding_blocked'
  // BAL-410 — a booked consultation was CANCELLED, by the client, the delivering expert, or a
  // platform admin. SERVER-ONLY (see below), unlike its two `booking.*` siblings: the ADMIN
  // override arm is an explicit AC and has no web surface at all, so a web publisher would
  // notify NOBODY on an admin cancel. Published from `apps/api`'s cancel ROUTE (never from
  // `cancelMeeting`, which the dev seeder calls).
  | 'booking.cancelled'
  // BAL-409 — the guest-facing half of the same move. SERVER-ONLY (see below): it carries no
  // secret, but it is published exclusively from `apps/api`'s post-commit block, which
  // already holds the meeting and its live guests.
  | 'meeting.guest_rescheduled'
  // BAL-411 — the expert proposed up to three alternative times. Published from `apps/web`
  // after the propose api route returns 200 — same posture as `booking.rescheduled`.
  // Publishable from apps/web — deliberately NOT in `ServerOnlyNotificationEvent` below — so
  // it needs a `publishBodySchema` arm.
  | 'reschedule_proposal.sent'
  // BAL-411 — the client declined every option. Published from `apps/web` after the decline
  // api route returns 200. Same posture as `reschedule_proposal.sent`.
  | 'reschedule_proposal.declined'
  // BAL-411 — the BAL-420 reminder: still unanswered as the original start closes in.
  // SERVER-ONLY (see below): published EXCLUSIVELY by the dispatch tick.
  | 'reschedule_proposal.unanswered'
  // BAL-283 (Ruling 3) — the expert shared availability on a project-request thread.
  // Published from `apps/web`'s `shareAvailabilityAction` — deliberately NOT in
  // `ServerOnlyNotificationEvent` below — so it needs a `publishBodySchema` arm.
  | 'conversation.availability_shared'
  // BAL-283 — a free intro call was booked on a project-request thread. Published from
  // `apps/web`'s `bookIntroCallAction` AFTER `POST /meetings` returns 201 — same posture as
  // `booking.confirmed`. Publishable from apps/web — deliberately NOT in
  // `ServerOnlyNotificationEvent` below — so it needs a `publishBodySchema` arm.
  | 'conversation.intro_call_booked'
  // BAL-431 / ADR-1048 — a CLIENT shared a file with one candidate track. Published from
  // `apps/web`'s `confirm-request-file-upload.ts` AFTER the share transaction commits, once
  // per resolved track — deliberately NOT in `ServerOnlyNotificationEvent` below, so it needs
  // a `publishBodySchema` arm. Revoke and delete publish NOTHING (silent by decision,
  // ADR-1048 §4).
  | 'request_file.shared_with_expert'
  // BAL-431 — the mirror: an EXPERT uploaded to their own track, notifying the request's
  // client contact. Same publisher, same posture — publishable from apps/web.
  | 'request_file.shared_with_client'
  // BAL-521 §3 — a company's saved card left the wallet, by the client pressing Remove or by
  // Stripe's inbound `payment_method.detached` (the bank, the card provider, or a Dashboard
  // action). SERVER-ONLY (see ServerOnlyNotificationEvent below): BOTH doors publish from
  // apps/api (`services/stripe/dispatch.ts` post-commit, `services/stripe/mandate.ts`
  // post-commit) — never from apps/web.
  | 'credit.saved_card.detached'
  // BAL-522 — an explicit billing-email change from /settings/billing. Published from
  // `apps/api`'s `services/billing/set-billing-email.ts` — never from apps/web.
  | 'billing.email_changed'
  // BAL-475 — a Balo-organised ICS invite. SERVER-ONLY (see `ServerOnlyNotificationEvent`
  // below): published exclusively from apps/api post-commit blocks (booking, guest-add,
  // reschedule) — never from apps/web, so it has no `publishBodySchema` arm; adding one would
  // be a `StraySchemaArm` and fail `tsc`.
  | 'meeting.calendar_invite'
  // BAL-649: the five Call now ring events — published from `services/call-now/**` post-commit.
  | 'call.ringing'
  | 'call.no_answer'
  | 'call.declined'
  | 'call.stopped'
  | 'call.connected'
  // BAL-652: the delayed missed-call email, published by the scheduled-notification tick.
  | 'call.missed_email_due'
  // BAL-654: the SMS to the ABSENT party of a scheduled consultation. `waiting_for_client` = the
  // expert is waiting (texts the client); `waiting_for_expert` = the client side is waiting.
  | WaitingSmsEvent;

/**
 * Events published only from WITHIN the API (the calendar health probe, the D7 auto-accept
 * sweep, the BAL-374 onboarding-reminder sweep, the BAL-380 dormancy/expiry sweep, and the
 * reminder-sequence dispatch tick, which publishes `engagement.review_reminder`) — never through
 * the internal `/notifications/publish` route, so they have no arm in `publishBodySchema` by
 * design. Keep this list tight: everything NOT listed here
 * is treated as publishable from apps/web and MUST have a schema arm — enforced at compile time
 * in apps/api/src/routes/notifications/schema.ts.
 */
export type ServerOnlyNotificationEvent =
  | 'calendar.auth_error'
  // BAL-656: published exclusively by the API's `calendar-drift-check` job.
  | 'calendar.drift_reverted'
  // BAL-468: published exclusively by the API's daily `calendar-subscription-monitor` sweep —
  // never from apps/web, so it has no `publishBodySchema` arm; adding one would be a
  // `StraySchemaArm` and fail `tsc`.
  | 'calendar.subscription_lapse'
  | 'engagement.auto_accepted'
  | 'engagement.review_reminder'
  | 'onboarding.reminder'
  | 'credit.dormancy_reminder'
  | 'credit.balance_expired'
  // BAL-379: both fire from the API Stripe webhook / settlement path post-commit — never from
  // apps/web, so neither has a publishBodySchema arm.
  | 'credit.auto_topup.executed'
  | 'credit.auto_topup.failed'
  // BAL-535: fires from the API Stripe webhook post-commit (`clearReceivablesCoveredByCredit`)
  // — never from apps/web, so no `publishBodySchema` arm.
  | 'credit.receivable.cleared'
  | 'session.low_balance'
  | 'session.grace_entered'
  | 'session.near_wrap'
  | 'session.settled'
  | 'session.settlement_failed'
  | 'session.topup_nudge'
  // BAL-377: the top-up receipt is published from the API Stripe webhook post-commit —
  // never through the internal /notifications/publish route (no publishBodySchema arm).
  | 'credit.topup.completed'
  // BAL-399: both fire from `finalizeBilling` (the endSession / external-finalizer path) —
  // never from apps/web, so neither has a publishBodySchema arm.
  | 'payment.charged'
  | 'payout.recorded'
  // BAL-412: fires from the SAME `finalizeBilling` call, on the `missed_call` settlement shape
  // only — never from apps/web, so no `publishBodySchema` arm (adding one would be a
  // `StraySchemaArm` and fail `tsc`).
  | 'session.missed_call'
  // BAL-387: published from the transcript pipeline worker post-`markRecapPublished` —
  // never from apps/web, so it has no publishBodySchema arm.
  | 'recap.ready'
  // BAL-390: the star-rating nudge is published by the API's hourly review-nudge sweep —
  // never from apps/web, so it has no publishBodySchema arm (adding one would be a
  // `StraySchemaArm` and fail `tsc`). ⚠ `engagement.case_closed` is deliberately NOT
  // listed: BAL-421's publisher is a web Server Action and needs its arm.
  | 'review.reminder'
  // BAL-408: all three are published by `apps/api`'s guest-participation service
  // (`services/meetings/guest-participation.ts`) — never from apps/web, so none has a
  // `publishBodySchema` arm. Adding one would be a `StraySchemaArm` and fail `tsc`.
  // ⚠ `meeting.guest_invited` MUST stay server-only for a second, independent reason: it
  // carries the RAW join token, and minting in `apps/api` keeps that secret inside ONE
  // process from creation to enqueue rather than crossing a service boundary.
  | 'meeting.guest_invited'
  | 'meeting.guest_added'
  | 'meeting.guest_removed'
  // BAL-436: published by the SAME service (`resendGuestJoinLink`) and carrying the same
  // class of secret as `meeting.guest_invited` — a RAW join token. No `publishBodySchema`
  // arm; adding one would be a `StraySchemaArm` and fail `tsc`.
  | 'meeting.guest_link_resent'
  // BAL-442: published by `request-lobby-reentry-link.ts`'s `requestLobbyReentryLink`, and
  // carrying the same class of secret as `meeting.guest_invited` / `meeting.guest_link_resent`
  // — a RAW join token. No `publishBodySchema` arm; adding one would be a `StraySchemaArm`
  // and fail `tsc`.
  | 'meeting.guest_reentry_link_sent'
  // BAL-134: both absence promises are published EXCLUSIVELY by the BAL-420 dispatch tick, so
  // neither has a `publishBodySchema` arm; adding one would be a `StraySchemaArm` and fail
  // `tsc`. ⚠ `meeting.expert_absent` MUST stay server-only for a SECOND, INDEPENDENT reason:
  // it resolves `recipient: 'admin'`, i.e. it is a BALO-FACING ALERT — and
  // `WebSchedulableNotificationEvent`'s own docblock makes that API-only BY CONSTRUCTION,
  // because `replace_pending` is itself a suppression primitive and this alert exists precisely
  // because somebody might prefer Balo not to know. `web-schedulable-policy.test.ts` asserts it.
  | 'meeting.expert_absent'
  | 'meeting.client_absent'
  // BAL-424: the debounced unread digest is published EXCLUSIVELY by the BAL-420 dispatch
  // tick (`jobs/scheduled-notification-dispatch.ts`) — `scheduleNotification` is an
  // in-process `apps/api` function and ADR-1047 Decision 11 keeps the schedule/cancel seam
  // off HTTP entirely. So it has no `publishBodySchema` arm; adding one would be a
  // `StraySchemaArm` and fail `tsc`. ⚠ `conversation.message_posted` /
  // `conversation.file_shared` are deliberately NOT listed: both are published by web
  // Server Actions and need their arms.
  | 'conversation.unread_digest_due'
  // BAL-409: published by `apps/api`'s reschedule post-commit block — never from apps/web, so
  // it has no `publishBodySchema` arm; adding one would be a `StraySchemaArm` and fail `tsc`.
  // ⚠ `booking.rescheduled` is deliberately NOT listed here: its publisher is a web Server
  // Action and needs its arm — same asymmetry as `booking.confirmed`.
  | 'meeting.guest_rescheduled'
  // BAL-410: published by `apps/api`'s cancel ROUTE. ⚠ THE ASYMMETRY WITH `booking.confirmed` /
  // `booking.rescheduled` IS DELIBERATE AND IS THE REASON THE EVENT EXISTS IN THIS SHAPE: the
  // ADMIN override arm has no web surface, so a web publisher would notify nobody on an admin
  // cancel. Being here means it must have NO `publishBodySchema` arm — adding one would be a
  // `StraySchemaArm` and fail `tsc` with the name printed.
  | 'booking.cancelled'
  // BAL-411: published EXCLUSIVELY by the BAL-420 dispatch tick — `scheduleNotification` is an
  // in-process `apps/api` function and ADR-1047 Decision 11 keeps the schedule/cancel seam off
  // HTTP entirely. So it has no `publishBodySchema` arm; adding one would be a `StraySchemaArm`
  // and fail `tsc`. ⚠ `reschedule_proposal.sent` / `reschedule_proposal.declined` are
  // deliberately NOT listed: both are published by web Server Actions and need their arms.
  | 'reschedule_proposal.unanswered'
  // BAL-663: scheduled by the reminder-sequence sweep and published by the dispatch tick only —
  // no `publishBodySchema` arm; adding one would be a `StraySchemaArm` and fail `tsc`.
  | 'project.proposal_review_reminder'
  // BAL-664: scheduled by the reminder-sequence sweep and published by the dispatch tick only —
  // no `publishBodySchema` arm; adding one would be a `StraySchemaArm` and fail `tsc`.
  | 'project.invitation_reminder'
  // BAL-694: scheduled by the reminder-sequence sweep and published by the dispatch tick only —
  // no `publishBodySchema` arm; adding one would be a `StraySchemaArm` and fail `tsc`.
  | 'proposal.contact_unopened_reminder'
  // BAL-697: published from the inbound-email webhook post-commit — never from apps/web, so it
  // has no `publishBodySchema` arm; adding one would be a `StraySchemaArm` and fail `tsc`.
  | 'request.email_reply_received'
  // BAL-521 §3: published from BOTH doors in apps/api — the Stripe webhook applier
  // (`services/stripe/dispatch.ts`) and `detachSavedCard` (`services/stripe/mandate.ts`) —
  // never from apps/web, so it has NO `publishBodySchema` arm; adding one would be a
  // `StraySchemaArm` and fail `tsc`.
  | 'credit.saved_card.detached'
  // BAL-522: published from `apps/api`'s `services/billing/set-billing-email.ts` — never from
  // apps/web, so it has NO `publishBodySchema` arm; adding one would be a `StraySchemaArm` and
  // fail `tsc`.
  | 'billing.email_changed'
  // BAL-475: published exclusively from apps/api post-commit blocks (booking, guest-add,
  // reschedule) — never from apps/web, so it has NO `publishBodySchema` arm; adding one would
  // be a `StraySchemaArm` and fail `tsc`.
  | 'meeting.calendar_invite'
  // BAL-649: the Call now ring events, published from `apps/api` only — no `publishBodySchema` arm.
  | 'call.ringing'
  | 'call.no_answer'
  | 'call.declined'
  | 'call.stopped'
  | 'call.connected'
  // BAL-652: scheduled and published from `apps/api` only — no `publishBodySchema` arm.
  | 'call.missed_email_due'
  // BAL-654: scheduled and published from `apps/api` only — no `publishBodySchema` arm.
  | WaitingSmsEvent;

/** Events accepted by the internal `/notifications/publish` route (published from apps/web). */
export type PublishableNotificationEvent = Exclude<NotificationEvent, ServerOnlyNotificationEvent>;

/**
 * BAL-420 / ADR-1047 Decision 10 — the ONLY events `apps/web` may SCHEDULE through the
 * (not-yet-built) HTTP seam. Must be a subset of `PublishableNotificationEvent`.
 *
 * Answering this HERE is what makes that route mechanical whenever it is eventually added;
 * shipping an inert route instead would defer the question while adding surface. There is no
 * schedule route in this PR, and there will NEVER be a cancel route (Decision 11).
 *
 * ⚠ THE TEST FOR ADDING ONE: could a caller holding `INTERNAL_API_SECRET` — a build-time env
 * var present in every Vercel preview deployment — use a schedule on this event to stop Balo
 * learning something, or to make Balo learn something false? If yes, it is API-only,
 * PERMANENTLY.
 *
 *  · PARTY-FACING NUDGES pass. The worst a hostile caller achieves is nudging, or failing to
 *    nudge, a party about their own business.
 *  · BALO-FACING ALERTS fail, and not hypothetically: `replace_pending` IS ITSELF A
 *    SUPPRESSION PRIMITIVE. A caller who can schedule the same event with the same key can
 *    supersede a pending alert's `scheduled_for` and payload — pushing it arbitrarily far
 *    out, or replacing its contents. Such an alert exists precisely because someone might
 *    prefer Balo not to know.
 *
 * MECHANICAL COROLLARY, checkable rather than judged: any event whose `notificationRules`
 * entry resolves a `recipient: 'admin'` delivery is API-only BY CONSTRUCTION. That is
 * asserted by `web-schedulable-policy.test.ts`, not left to review.
 *
 * EMPTY until a web-side consumer ships. BAL-411 was the only candidate and it landed API-side
 * (§D2), so this stays empty.
 */
export type WebSchedulableNotificationEvent = never;

/**
 * The RUNTIME mirror of `WebSchedulableNotificationEvent`, kept in lockstep with it by the
 * guards below. A `never` type cannot be iterated, and the corollary above has to be
 * ASSERTED against something — so the list exists, and adding to the type without adding
 * here (or vice versa) fails `tsc` rather than quietly disarming the test.
 */
export const WEB_SCHEDULABLE_EVENTS =
  [] as const satisfies readonly WebSchedulableNotificationEvent[];

/**
 * Compile-time guards for the policy above, mirroring `AssertPublishCoverageComplete`'s
 * shape in `routes/notifications/schema.ts`. Split per direction so neither branch forms a
 * `never | never` union (S6571).
 *
 *  1. every web-schedulable event must also be web-PUBLISHABLE — scheduling an event
 *     `apps/web` may not publish at all would be a strictly wider grant;
 *  2. the type and its runtime mirror must name exactly the same events.
 */
type StrayWebSchedulable = Exclude<WebSchedulableNotificationEvent, PublishableNotificationEvent>;
type MissingWebSchedulableConst = Exclude<
  WebSchedulableNotificationEvent,
  (typeof WEB_SCHEDULABLE_EVENTS)[number]
>;
type StrayWebSchedulableConst = Exclude<
  (typeof WEB_SCHEDULABLE_EVENTS)[number],
  WebSchedulableNotificationEvent
>;

type AssertNever<T extends never> = T;

export type AssertWebSchedulableIsPublishable = AssertNever<StrayWebSchedulable>;
export type AssertWebSchedulableConstComplete = [
  AssertNever<MissingWebSchedulableConst>,
  AssertNever<StrayWebSchedulableConst>,
];

export interface EventPayloadMap {
  'user.welcome': UserWelcomePayload;
  'expert.application_submitted': ExpertApplicationSubmittedPayload;
  'expert.approved': ExpertApprovedPayload;
  'expert.application_declined': ExpertApplicationDeclinedPayload;
  'expert.application_edited': ExpertApplicationEditedPayload;
  'expert.referral_invited': ExpertReferralInvitedPayload;
  'calendar.auth_error': CalendarAuthErrorPayload;
  'calendar.drift_reverted': CalendarDriftRevertedPayload;
  'calendar.subscription_lapse': CalendarSubscriptionLapsePayload;
  'project.request_submitted': ProjectRequestSubmittedPayload;
  'project.match_requested': ProjectMatchRequestedPayload;
  'project.exploratory_requested': ProjectExploratoryRequestedPayload;
  'project.expert_invited': ProjectExpertInvitedPayload;
  'project.eoi_submitted': ProjectEoiSubmittedPayload;
  'project.proposal_requested': ProjectProposalRequestedPayload;
  'project.proposal_submitted': ProjectProposalSubmittedPayload;
  'project.proposal_review_reminder': ProposalReviewReminderPayload;
  'project.invitation_reminder': InvitationReminderPayload;
  'project.proposal_accepted': ProjectProposalAcceptedPayload;
  'project.kickoff_approved': ProjectKickoffApprovedPayload;
  'project.changes_requested': ProjectChangesRequestedPayload;
  'project.proposal_resubmitted': ProjectProposalResubmittedPayload;
  'project.billing_reminder': ProjectBillingReminderPayload;
  'project.request_closed': ProjectRequestClosedPayload;
  'project.track_declined': ProjectTrackDeclinedPayload;
  'project.track_passed': ProjectTrackPassedPayload;
  'project.request_owner_assigned': ProjectRequestOwnerAssignedPayload;
  'proposal.shared': ProposalSharedPayload;
  'proposal.sent_to_contact': ProposalSentToContactPayload;
  'contact.message_submitted': ContactMessageSubmittedPayload;
  'proposal.contact_opened': ProposalContactOpenedPayload;
  'proposal.accepted_by_colleague': ProposalAcceptedByColleaguePayload;
  'proposal.contact_unopened_reminder': ProposalContactUnopenedReminderPayload;
  'request.email_reply_received': RequestEmailReplyReceivedPayload;
  'billing.details_confirmed': BillingDetailsConfirmedPayload;
  'engagement.milestone_completed': EngagementMilestoneCompletedPayload;
  'engagement.milestone_estimate_exceeded': EngagementMilestoneEstimateExceededPayload;
  'engagement.time_entry_changed': EngagementTimeEntryChangedPayload;
  'engagement.milestone_reverted': EngagementMilestoneRevertedPayload;
  'engagement.scope_changed': EngagementScopeChangedPayload;
  'engagement.completion_requested': EngagementCompletionRequestedPayload;
  'engagement.completion_withdrawn': EngagementCompletionWithdrawnPayload;
  'engagement.cancelled': EngagementCancelledPayload;
  'engagement.accepted': EngagementAcceptedPayload;
  'engagement.changes_requested': EngagementChangesRequestedPayload;
  'change_order.requested': ChangeOrderRequestedPayload;
  'change_order.sent': ChangeOrderSentPayload;
  'change_order.approved': ChangeOrderApprovedPayload;
  'change_order.declined': ChangeOrderDeclinedPayload;
  'change_order.answered': ChangeOrderAnsweredPayload;
  'change_order.withdrawn': ChangeOrderWithdrawnPayload;
  'engagement.auto_accepted': EngagementAutoAcceptedPayload;
  'engagement.review_reminder': EngagementReviewReminderPayload;
  'engagement.case_closed': EngagementCaseClosedPayload;
  'case.opened_by_message': CaseOpenedByMessagePayload;
  'engagement.expert_reassigned': EngagementExpertReassignedPayload;
  'proposal.expert_reassigned': ProposalExpertReassignedPayload;
  'review.reminder': ReviewReminderPayload;
  'party.member_joined_via_domain': PartyMemberJoinedViaDomainPayload;
  'party.join_request_created': PartyJoinRequestCreatedPayload;
  'party.join_request_approved': PartyJoinRequestApprovedPayload;
  'party.join_request_declined': PartyJoinRequestDeclinedPayload;
  'party.domain_added': PartyDomainAddedPayload;
  'party.domain_removed': PartyDomainRemovedPayload;
  'party.member_role_changed': PartyMemberRoleChangedPayload;
  'party.member_removed': PartyMemberRemovedPayload;
  'party.ownership_transferred': PartyOwnershipTransferredPayload;
  'party.owner_assigned': PartyOwnerAssignedPayload;
  'party.member_restored': PartyMemberRestoredPayload;
  'expert.profile_reattached': ExpertProfileReattachedPayload;
  'party.member_left': PartyMemberLeftPayload;
  'party.member_invited': PartyMemberInvitedPayload;
  'party.invite_accepted': PartyInviteAcceptedPayload;
  'agency.provisioned': AgencyProvisionedPayload;
  'agency.payout_details_needed': AgencyPayoutDetailsNeededPayload;
  'company.provisioned': CompanyProvisionedPayload;
  'onboarding.reminder': OnboardingReminderPayload;
  'credit.dormancy_reminder': CreditDormancyReminderPayload;
  'credit.balance_expired': CreditBalanceExpiredPayload;
  'credit.auto_topup.executed': CreditAutoTopupExecutedPayload;
  'credit.auto_topup.failed': CreditAutoTopupFailedPayload;
  'credit.receivable.cleared': CreditReceivableClearedPayload;
  'session.low_balance': SessionLowBalancePayload;
  'session.grace_entered': SessionGraceEnteredPayload;
  'session.near_wrap': SessionNearWrapPayload;
  'session.settled': SessionSettledPayload;
  'session.settlement_failed': SessionSettlementFailedPayload;
  'session.topup_nudge': SessionTopupNudgePayload;
  'credit.topup.completed': CreditTopupCompletedPayload;
  'credit.topup.requested': CreditTopupRequestedPayload;
  'promo.redeemed': PromoRedeemedPayload;
  'payment.charged': PaymentChargedPayload;
  'payout.recorded': PayoutRecordedPayload;
  'session.missed_call': SessionMissedCallPayload;
  'action_item.assigned': ActionItemAssignedPayload;
  'recap.ready': RecapReadyPayload;
  'meeting.guest_invited': MeetingGuestInvitedPayload;
  'meeting.guest_added': MeetingGuestAddedPayload;
  'meeting.guest_removed': MeetingGuestRemovedPayload;
  'meeting.guest_link_resent': MeetingGuestLinkResentPayload;
  'meeting.guest_reentry_link_sent': MeetingGuestReentryLinkSentPayload;
  'meeting.expert_absent': MeetingExpertAbsentPayload;
  'meeting.client_absent': MeetingClientAbsentPayload;
  'conversation.message_posted': ConversationMessagePostedPayload;
  'conversation.file_shared': ConversationFileSharedPayload;
  'conversation.unread_digest_due': ConversationUnreadDigestDuePayload;
  'expert.bookable_on_case': ExpertBookableOnCasePayload;
  'expert.searchability_lost': ExpertSearchabilityLostPayload;
  'expert.searchability_restored': ExpertSearchabilityRestoredPayload;
  'booking.confirmed': BookingConfirmedPayload;
  'booking.rescheduled': BookingRescheduledPayload;
  'booking.funding_blocked': BookingFundingBlockedPayload;
  'booking.cancelled': BookingCancelledPayload;
  'meeting.guest_rescheduled': MeetingGuestRescheduledPayload;
  'reschedule_proposal.sent': RescheduleProposalSentPayload;
  'reschedule_proposal.declined': RescheduleProposalDeclinedPayload;
  'reschedule_proposal.unanswered': RescheduleProposalUnansweredPayload;
  'conversation.availability_shared': ConversationAvailabilitySharedPayload;
  'conversation.intro_call_booked': ConversationIntroCallBookedPayload;
  'request_file.shared_with_expert': RequestFileSharedWithExpertPayload;
  'request_file.shared_with_client': RequestFileSharedWithClientPayload;
  'credit.saved_card.detached': CreditSavedCardDetachedPayload;
  'billing.email_changed': BillingEmailChangedPayload;
  'meeting.calendar_invite': MeetingCalendarInvitePayload;
  'call.ringing': CallRingEventPayload;
  'call.no_answer': CallRingEventPayload;
  'call.declined': CallRingEventPayload;
  'call.stopped': CallRingEventPayload;
  'call.connected': CallRingEventPayload;
  'call.missed_email_due': CallMissedEmailDuePayload;
  'meeting.waiting_for_client': MeetingWaitingSmsPayload;
  'meeting.waiting_for_expert': MeetingWaitingSmsPayload;
}
