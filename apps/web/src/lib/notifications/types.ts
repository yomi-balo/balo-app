// Must stay in sync with apps/api/src/notifications/events.ts
// Kept separate to avoid cross-app import dependency (web → api)

// BAL-290 payloads live in @balo/shared/notifications (shared with apps/api).
import type {
  ProjectChangesRequestedPayload,
  ProjectProposalResubmittedPayload as SharedProjectProposalResubmittedPayload,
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
  EngagementCaseClosedPayload,
  EngagementExpertReassignedPayload,
  ProposalExpertReassignedPayload,
  CompanyProvisionedPayload,
  AgencyPayoutDetailsNeededPayload,
  PartyDomainAddedPayload,
  PartyDomainRemovedPayload,
  PartyOwnershipTransferredPayload,
  PartyOwnerAssignedPayload,
  PartyMemberRestoredPayload,
  ExpertProfileReattachedPayload,
  PartyMemberRoleChangedPayload,
  PartyMemberRemovedPayload,
  PartyMemberLeftPayload,
  PartyMemberInvitedPayload,
  PartyInviteAcceptedPayload,
  CreditTopupRequestedPayload,
  PromoRedeemedPayload,
  ProposalSharedPayload,
  ProposalSentToContactPayload,
  ProposalAcceptedByColleaguePayload,
  ProposalContactOpenedPayload,
  ActionItemAssignedPayload,
  ConversationMessagePostedPayload,
  ConversationFileSharedPayload,
  ExpertSearchabilityLostPayload,
  ExpertSearchabilityRestoredPayload,
  ExpertBookableOnCasePayload,
  BookingConfirmedPayload,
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
  CaseOpenedByMessagePayload,
  ContactMessageSubmittedPayload,
  // BAL-557 — moved here from a local declaration; defined once in `@balo/shared/notifications`
  // (shared with apps/api). Re-exported below so existing imports of this module keep working.
  ExpertApplicationSubmittedPayload,
} from '@balo/shared/notifications';

export type { ExpertApplicationSubmittedPayload };

export interface UserWelcomePayload {
  correlationId: string;
  userId: string;
  role: 'client' | 'expert';
}

export interface ExpertApprovedPayload {
  correlationId: string;
  userId: string;
  expertProfileId: string;
}

export interface ExpertReferralInvitedPayload {
  correlationId: string; // expert_referral_invites row id — dedup per invite
  recipientEmail: string; // the invited EXTERNAL address — delivery + dedup identity
  inviterName: string; // "{First Last}" (or a neutral fallback) — email body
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
  // BAL-589 — set only when the request was converted from a case. The template names
  // the client COMPANY, not the submitting person — `requesterUserId` is deliberately absent.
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

/**
 * The shared resubmit payload keeps the BAL-720 fields optional for the api's older callers; every
 * web publisher sets them, so the web type requires them like the submit payload does.
 */
export type ProjectProposalResubmittedPayload = SharedProjectProposalResubmittedPayload &
  Required<
    Pick<
      SharedProjectProposalResubmittedPayload,
      'companyId' | 'baloOwnerUserId' | 'clientCompanyName' | 'submitterLabel'
    >
  >;

export interface ProjectProposalSubmittedPayload {
  correlationId: string; // proposalId — dedup per submitted proposal
  projectRequestId: string;
  relationshipId: string;
  recipientId?: string; // = client user id → resolves recipient:'client'; absent while nobody has joined (BAL-720)
  expertName: string; // submitting expert's display name — email/in-app body
  title: string; // request title — email/in-app body
  companyId: string; // BAL-720 — the resolver reads the company's membership to decide the Balo alert
  baloOwnerUserId: string | null; // BAL-720 — the request's Balo owner; null ⇒ every admin is alerted
  clientCompanyName: string; // BAL-720 — "Review it and send it to {clientCompanyName}"; 'the client' fallback
  submitterLabel: string; // BAL-720 — "{first} @ {agency}", or the first name alone when independent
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
  // The engagement the kickoff created; lets the resolver reroute a departed expert's notices.
  engagementId?: string;
}

// BAL-424: `ProjectMessagePostedPayload` / `ProjectFileSharedPayload` were declared here.
// They are now `ConversationMessagePostedPayload` / `ConversationFileSharedPayload` in
// `@balo/shared/notifications` (imported above) — one declaration for both apps.
//
// ⚠ `conversation.unread_digest_due` is deliberately ABSENT from this file. It is SERVER-ONLY
// (scheduled and published entirely inside `apps/api`), and this web union omits server-only
// events by design — exactly as it omits `calendar.auth_error`.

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
// request id (the three request events) → the BullMQ jobId dedup key.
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

// BAL-356 / ADR-1034 — an expert PROVISIONED a new agency (signer became owner) at
// the apply wizard's agency step. Published post-commit by the web write action ONLY
// on the fresh-create branch (never on the idempotent `already_linked` resume, never
// on SOLO). `correlationId` is the stable `agencyId` → BullMQ jobId dedup key, so a
// retry after a partial failure never double-notifies. `ownerUserId` is the owner
// (subject/recipient). The engine rule + template are deferred to BAL-348 — publishing
// this event with no rule yet is a correct no-op (feature publishes, engine decides).
export interface AgencyProvisionedPayload {
  correlationId: string; // = agencyId
  agencyId: string;
  ownerUserId: string;
}

export type NotificationEvent =
  | 'user.welcome'
  | 'expert.application_submitted'
  | 'expert.approved'
  | 'expert.application_declined'
  // BAL-593 — a Balo-staff edit changed something on an `approved` application. Published by
  // the admin edit Server Action AFTER the edit transaction commits; a `no_changes` planner
  // result publishes nothing. Mirror of apps/api/src/notifications/events.ts — keep in lockstep.
  | 'expert.application_edited'
  | 'expert.referral_invited'
  | 'project.request_submitted'
  | 'project.match_requested'
  | 'project.exploratory_requested'
  | 'project.expert_invited'
  | 'project.eoi_submitted'
  | 'project.proposal_requested'
  | 'project.proposal_submitted'
  | 'project.proposal_accepted'
  | 'project.kickoff_approved'
  | 'project.changes_requested'
  | 'project.proposal_resubmitted'
  | 'conversation.message_posted'
  | 'conversation.file_shared'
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
  // BAL-694 — staff sent the proposal to the client's contact; the contact's first open alerts the
  // Balo owner in-app. (`proposal.contact_unopened_reminder` is server-only: the API sequence
  // publishes it.)
  | 'proposal.sent_to_contact'
  | 'proposal.contact_opened'
  // BAL-696 — someone other than the contact accepted; the contact and the Balo owner are told.
  | 'proposal.accepted_by_colleague'
  // BAL-717 — a public contact-form message; one internal email to the contact inbox.
  | 'contact.message_submitted'
  | 'billing.details_confirmed'
  | 'engagement.milestone_completed'
  | 'engagement.milestone_estimate_exceeded'
  | 'engagement.time_entry_changed'
  | 'engagement.milestone_reverted'
  | 'engagement.scope_changed'
  | 'engagement.completion_requested'
  | 'engagement.completion_withdrawn'
  | 'engagement.cancelled'
  // BAL-338 (D7) — web-published client review decisions. The auto-accept +
  // review-reminder events are API-sweep-published only, so they are deliberately
  // ABSENT from this web union (they have no `/notifications/publish` route arm).
  | 'engagement.accepted'
  | 'engagement.changes_requested'
  | 'change_order.requested'
  | 'change_order.sent'
  | 'change_order.approved'
  | 'change_order.declined'
  | 'change_order.answered'
  | 'change_order.withdrawn'
  // BAL-390 (D4) — a case was closed (the fused close + rating email). PUBLISHED FROM
  // apps/web as of BAL-388: `resolveCaseAction` on the recap is the platform's first
  // publisher of this key, with the `resolved` reason. BAL-572's hourly inactivity sweep
  // (`apps/api`) is the second, publishing `auto_inactive` IN-PROCESS — it calls
  // `notificationEvents.publish` directly and never goes through this HTTP route, which
  // in fact accepts `resolved` only. Both are live.
  | 'engagement.case_closed'
  // An agency owner/admin handed an engagement to a teammate after its expert left.
  | 'engagement.expert_reassigned'
  // An agency owner/admin handed a departed expert's open proposal to a teammate.
  | 'proposal.expert_reassigned'
  | 'party.member_joined_via_domain'
  | 'party.join_request_created'
  | 'party.join_request_approved'
  | 'party.join_request_declined'
  | 'party.domain_added'
  | 'party.domain_removed'
  | 'party.member_role_changed'
  | 'party.member_removed'
  | 'party.ownership_transferred'
  | 'party.owner_assigned'
  | 'party.member_restored'
  | 'expert.profile_reattached'
  | 'party.member_left'
  | 'party.member_invited'
  | 'party.invite_accepted'
  | 'agency.provisioned'
  | 'agency.payout_details_needed'
  | 'company.provisioned'
  // BAL-377 / BAL-381 — a member without MANAGE_BILLING nudged the billing holder(s).
  // Published from nudgeBillingAdminAction (the top-up receipt is API-webhook-published
  // only, so credit.topup.completed is deliberately ABSENT from this web union).
  | 'credit.topup.requested'
  | 'promo.redeemed'
  // BAL-391 (ADR-1043) — an action item was assigned to a side of the engagement.
  // Published from the delivery-workspace create/assign Server Actions.
  | 'action_item.assigned'
  // BAL-414 (D1/D2) — searchability derives from the checklist symmetrically. Published from
  // `apps/web/src/lib/expert/searchability.ts`'s post-commit emit, itself called from
  // `getChecklistStatus()`'s read-path reconciliation. `expert.searchability_lost` is NEVER
  // published for a calendar-caused de-list (that rides `calendar.auth_error`, an API-only
  // event absent from this union) — only for the read-path backstop covering the other five
  // items. `expert.searchability_restored` fires for both directions of cause, in-app only.
  | 'expert.searchability_lost'
  | 'expert.searchability_restored'
  // BAL-707 — an expert turned bookable while a client waits on a case with them. One event per
  // case, published from the false->true bookable flip in `lib/expert/bookable-notice.ts`.
  | 'expert.bookable_on_case'
  // BAL-400 (D4) — a consultation was booked into a case. Published by the booking
  // Server Action AFTER `POST /meetings` returns 201 — so a case with no meeting never
  // notifies anyone. Mirror of apps/api/src/notifications/events.ts — keep in lockstep.
  | 'booking.confirmed'
  // BAL-409 — a booked consultation was moved by the CLIENT. Published by the case-surface
  // Server Action AFTER the reschedule route returns 200. Mirror of
  // apps/api/src/notifications/events.ts — keep in lockstep. ⚠ `meeting.guest_rescheduled` is
  // deliberately NOT mirrored here — it is SERVER-ONLY (see that event's docblock).
  | 'booking.rescheduled'
  // BAL-478 — a Case booking was refused before any write because the paying company has
  // neither an active mandate nor enough available credit. Published from
  // `enforceBookingFunding` (apps/web). Mirror of apps/api/src/notifications/events.ts — keep in
  // lockstep.
  | 'booking.funding_blocked'
  // BAL-411 — the expert proposed alternative times / the client declined every option. Both
  // published from apps/web Server Actions after their api route returns 200. Mirror of
  // apps/api/src/notifications/events.ts — keep in lockstep. ⚠ `reschedule_proposal.unanswered`
  // is deliberately NOT mirrored here — it is SERVER-ONLY (published exclusively by the BAL-420
  // dispatch tick).
  | 'reschedule_proposal.sent'
  | 'reschedule_proposal.declined'
  // BAL-283 (Ruling 3) — the expert shared availability on a project-request thread, published
  // from `shareAvailabilityAction`. Mirror of apps/api/src/notifications/events.ts — keep in
  // lockstep. ⚠ NEITHER of the two BAL-283 events may be server-only — see that file's §2.2
  // note on the surviving publish hole this mirror has no compile-time guard against.
  | 'conversation.availability_shared'
  // BAL-283 — a free intro call was booked on a project-request thread, published from
  // `bookIntroCallAction` AFTER `POST /meetings` returns 201.
  | 'conversation.intro_call_booked'
  // BAL-431 / ADR-1048 — published from `confirm-request-file-upload.ts` after the share
  // transaction commits (once per resolved track). Mirror of
  // apps/api/src/notifications/events.ts — keep in lockstep.
  | 'request_file.shared_with_expert'
  | 'request_file.shared_with_client'
  // BAL-705 — a client opened a case by messaging an expert. Published by `openCaseByMessageAction`
  // after the case and its first message commit. Mirror of apps/api/src/notifications/events.ts —
  // keep in lockstep.
  | 'case.opened_by_message';

export interface EventPayloadMap {
  'user.welcome': UserWelcomePayload;
  'expert.application_submitted': ExpertApplicationSubmittedPayload;
  'expert.approved': ExpertApprovedPayload;
  'expert.application_declined': ExpertApplicationDeclinedPayload;
  'expert.application_edited': ExpertApplicationEditedPayload;
  'case.opened_by_message': CaseOpenedByMessagePayload;
  'expert.referral_invited': ExpertReferralInvitedPayload;
  'project.request_submitted': ProjectRequestSubmittedPayload;
  'project.match_requested': ProjectMatchRequestedPayload;
  'project.exploratory_requested': ProjectExploratoryRequestedPayload;
  'project.expert_invited': ProjectExpertInvitedPayload;
  'project.eoi_submitted': ProjectEoiSubmittedPayload;
  'project.proposal_requested': ProjectProposalRequestedPayload;
  'project.proposal_submitted': ProjectProposalSubmittedPayload;
  'project.proposal_accepted': ProjectProposalAcceptedPayload;
  'project.kickoff_approved': ProjectKickoffApprovedPayload;
  'project.changes_requested': ProjectChangesRequestedPayload;
  'project.proposal_resubmitted': ProjectProposalResubmittedPayload;
  'project.request_closed': ProjectRequestClosedPayload;
  'project.track_declined': ProjectTrackDeclinedPayload;
  'project.track_passed': ProjectTrackPassedPayload;
  'project.request_owner_assigned': ProjectRequestOwnerAssignedPayload;
  'conversation.message_posted': ConversationMessagePostedPayload;
  'conversation.file_shared': ConversationFileSharedPayload;
  'project.billing_reminder': ProjectBillingReminderPayload;
  'proposal.shared': ProposalSharedPayload;
  'proposal.sent_to_contact': ProposalSentToContactPayload;
  'proposal.contact_opened': ProposalContactOpenedPayload;
  'proposal.accepted_by_colleague': ProposalAcceptedByColleaguePayload;
  'contact.message_submitted': ContactMessageSubmittedPayload;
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
  'engagement.case_closed': EngagementCaseClosedPayload;
  'engagement.expert_reassigned': EngagementExpertReassignedPayload;
  'proposal.expert_reassigned': ProposalExpertReassignedPayload;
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
  'credit.topup.requested': CreditTopupRequestedPayload;
  'promo.redeemed': PromoRedeemedPayload;
  'action_item.assigned': ActionItemAssignedPayload;
  'expert.searchability_lost': ExpertSearchabilityLostPayload;
  'expert.searchability_restored': ExpertSearchabilityRestoredPayload;
  'expert.bookable_on_case': ExpertBookableOnCasePayload;
  'booking.confirmed': BookingConfirmedPayload;
  'booking.rescheduled': BookingRescheduledPayload;
  'booking.funding_blocked': BookingFundingBlockedPayload;
  'reschedule_proposal.sent': RescheduleProposalSentPayload;
  'reschedule_proposal.declined': RescheduleProposalDeclinedPayload;
  'conversation.availability_shared': ConversationAvailabilitySharedPayload;
  'conversation.intro_call_booked': ConversationIntroCallBookedPayload;
  'request_file.shared_with_expert': RequestFileSharedWithExpertPayload;
  'request_file.shared_with_client': RequestFileSharedWithClientPayload;
}
