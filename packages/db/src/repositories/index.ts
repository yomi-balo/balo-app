export { usersRepository } from './users';
// BAL-561 — the Staff access save's input and discriminated outcome.
export type {
  SaveStaffAccessInput,
  SaveStaffAccessResult,
  CreateWithClaimedOwnerInviteResult,
} from './users';
export { companiesRepository } from './companies';
export type {
  CompanySummary,
  SetJoinModeResult,
  PromoteToOrganizationInput,
  PromoteToOrganizationResult,
  CompanyBillingIdentity,
  SeedBillingEmailInput,
  SeedBillingEmailResult,
  SetBillingEmailInput,
  SetBillingEmailResult,
  CompanyAdminDetails,
  SetCompanyIndustryInput,
  SetCompanyIndustryResult,
  SetCompanyReviewNameHiddenInput,
  SetCompanyReviewNameHiddenResult,
  // BAL-691 — the staff ownership transfer's company input.
  CompanyTransferOwnershipInput,
  // BAL-712 — the company country writers (onboarding rename, settings, backfill).
  UpdateNameAndCountryInput,
  SetCompanyCountryInput,
  SetCompanyCountryResult,
  CountryBackfillCandidate,
} from './companies';
export { agenciesRepository, AgencyDomainCaptureConflictError } from './agencies';
export type {
  AgencySummary,
  AgencyExpertStanding,
  JoinExistingInput,
  JoinExistingResult,
  ProvisionInput,
  ProvisionSoloInput,
  ProvisionResult,
  TransferOwnershipInput,
} from './agencies';
export { expertsRepository, isUniqueViolation, ExpertAgencyAlreadyLinkedError } from './experts';
// BAL-549 — the application-decision value exports. `PENDING_APPLICATION_STATUSES` is the ONE
// definition of "pending" both Server Actions and the list read share (orchestrator D4);
// `APPLICATION_REVIEW_FILTERS` is the `/admin/applications` chip vocabulary.
export { PENDING_APPLICATION_STATUSES, APPLICATION_REVIEW_FILTERS } from './experts';
export type {
  ApplicationWithRelations,
  // BAL-549 FIX ROUND (F1) — the allow-listed applicant projection and the staff-only read that
  // is the sole carrier of `decline_note`.
  ApplicationProfile,
  StaffApplicationWithRelations,
  ApplicationCompetencyWithRelations,
  ApplicationCertWithRelations,
  ApplicationLanguageWithRelations,
  ApplicationIndustryWithRelations,
  ProfileSettingsData,
  PublicExpertProfile,
  ProfileStepWrite,
  // BAL-548 — the `expert.application_pending` finder's projected row.
  PendingApplicationAlertRow,
  // BAL-549 — the applicant + agency projections `findApplicationWithRelations` was widened by.
  ApplicationApplicant,
  ApplicationAgency,
  // BAL-549 — `decideApplication`'s server-derived input and its discriminated outcome.
  PendingApplicationStatus,
  DecideApplicationInput,
  DecideApplicationResult,
  // BAL-549 — the `/admin/applications` list read.
  ApplicationReviewFilter,
  ApplicationReviewRow,
  ApplicationReviewList,
  // BAL-591 — the one "eligible for new work" read, the pause switch's input, and the pause
  // dialog's in-flight counts.
  NewWorkEligibility,
  NewWorkIneligibleReason,
  SetAvailableForWorkInput,
  WorkInFlightCounts,
  // BAL-593 — the staff edit, the applicant draft gate and the locked settings cert save, with
  // the step write inputs the gate's caller builds.
  StaffSelfRating,
  EditApplicationAsStaffInput,
  EditApplicationAsStaffResult,
  ApplicantDraftStepWrite,
  SaveApplicantDraftStepInput,
  SaveApplicantDraftStepResult,
  SaveSettingsCertificationsInput,
  SaveSettingsCertificationsResult,
  // BAL-557 — the applicant's own submit / reopen transitions and the locked settings saves.
  ApplicantTransitionInput,
  SubmitApplicationResult,
  ReopenApplicationResult,
  SaveSettingsProfileInput,
  SaveSettingsResult,
  SyncLanguageInput,
  CreateDraftInput,
  CompetencyRatingInput,
  SyncCertInput,
  SyncWorkHistoryInput,
} from './experts';
// BAL-593 — the `expert_application.edited` audit metadata contract.
export type {
  ExpertApplicationEditedAuditMetadata,
  ExpertApplicationEditChanges,
} from './_shared/expert-application-edit';
// BAL-549 — the schema-derived unions the decision surfaces name. `ExpertDeclineReason` is
// pinned at compile time to `@balo/shared/experts`' client-safe restatement; `ApplicationStatus`
// is what `DecideApplicationResult`'s `not_pending` arm reports.
export type { ApplicationStatus, ExpertDeclineReason } from '../schema';
// BAL-557 — the archive of past application decisions (staff review page) and the runtime
// settings read (reapply cooldown).
export {
  expertApplicationDecisionsRepository,
  type ArchivedApplicationDecision,
} from './expert-application-decisions';
export {
  homeFeaturedExpertsRepository,
  type HomeFeaturedPoolEntry,
  type HomeFeaturedExpert,
  type HomeFeaturingSearchResult,
  type SetFeaturedOnHomeResult,
} from './home-featured-experts';
export {
  platformSettingsRepository,
  type PlatformSettingRead,
  type PlatformSettingSource,
} from './platform-settings';
/**
 * BAL-414 — the ONLY reader of the six checklist inputs and the ONLY writer of
 * `expert_profiles.searchable` outside seeds. Both apps go through it: `apps/api`'s
 * credential break/repair triggers and `apps/web`'s dashboard read path. The RULE it feeds
 * lives in `@balo/shared/experts`, never here.
 */
export {
  expertSearchabilityRepository,
  EXPERT_SEARCHABILITY_AUDIT_ENTITY_TYPE,
  EXPERT_SEARCHABILITY_GRANTED_ACTION,
  EXPERT_SEARCHABILITY_REVOKED_ACTION,
  type ExpertSearchabilityConnectionState,
  type ExpertSearchabilityChecklistInputs,
  type ExpertSearchabilitySnapshot,
  type ExpertSearchabilitySource,
  type ExpertSearchabilityWriteResult,
  type ApplySearchableInput,
} from './expert-searchability';
export { referenceDataRepository } from './reference-data';
export {
  payoutsRepository,
  pickPayoutDetailsWinner,
  type AdoptLegacyPayoutDetailsOutcome,
  type PayoutDetailsTieCandidate,
  type PayoutDetailsWinner,
} from './payouts';
export { companyBillingRepository, ensureClientBillingGateConfirmed } from './company-billing';
export type { UpsertCompanyBillingResult } from './company-billing';
// BAL-713 — what one tax-lock attempt did. The WRITER stays a `_shared/` internal of the gate
// confirm and "Try again"; only the types cross, for the web layer's log + analytics.
export type {
  KickoffTaxLockOutcome,
  KickoffTaxNoRuleReason,
  KickoffTaxLockSource,
} from './_shared/lock-request-tax-tx';
export type { CompanyBillingDetails, NewCompanyBillingDetails } from '../schema';
export type {
  ProductsByCategory,
  BriefMappingProduct,
  ProductsForBriefMapping,
  CertificationsByCategory,
  ProjectTagsByGroup,
} from './reference-data';
export { notificationLogRepository } from './notification-log';
export {
  scheduledNotificationsRepository,
  ERASURE_SCRUBBED_PAYLOAD_KEYS,
  ScheduledNotificationNotFoundError,
  type ScheduleOutcome,
  type ScheduleNotificationInput,
  type ScheduleNotificationResult,
  type ListDueInput,
  type ClaimInput,
} from './scheduled-notifications';
export {
  reminderWaitsRepository,
  REQUEST_RELATIONSHIP_IDS_LIMIT,
  DELIVERY_OUTCOMES_LIMIT,
  type DeliveryOutcome,
  type ReminderWaitRow,
  type ListReminderWaitRowsInput,
} from './reminder-waits';
export { userNotificationsRepository } from './user-notifications';
export { calendarRepository } from './calendar';
export type {
  UpsertApirocConnectionInput,
  UpsertApirocConnectionResult,
  BusyReadTarget,
  // BAL-548 — the batch identity hydration behind the `calendar.subscription_lapse` alert.
  ConnectionAlertLabel,
} from './calendar';
export type { CalendarConnection, CalendarCredentialStatus, CalendarSubCalendar } from '../schema';
export { CALENDAR_CREDENTIAL_STATUSES } from '../schema';
// ── Apiroc webhook subscriptions (BAL-468) — the ONLY access path to that table ──────────
export { calendarSubscriptionsRepository } from './calendar-subscriptions';
export type {
  InsertSubscriptionInput,
  ActiveConnectionWithoutSubscription,
} from './calendar-subscriptions';
export type { CalendarSubscription, NewCalendarSubscription } from '../schema';
// ── Consultation calendar events (BAL-396 §5, per-party since BAL-433) ───────────────────
// The vendor event id's only home, and — since BAL-433 — the ICS-fallback condition's too.
export { meetingCalendarEventsRepository } from './meeting-calendar-events';
export type {
  RecordProviderEventInput,
  RecordIcsDeliveryInput,
  MeetingCalendarEventParty,
  MeetingCalendarProviderEvent,
} from './meeting-calendar-events';
export type {
  MeetingCalendarEvent,
  NewMeetingCalendarEvent,
  MeetingCalendarDeliveryMode,
} from '../schema';
// BAL-475 — the reschedule SEQUENCE bump's row shape (`RescheduleMutationResult.calendarEvents`).
// The WRITER stays a `_shared/` internal of `meetingsRepository.updateSchedule`; only the type crosses.
export type { MeetingCalendarSequenceBump } from './_shared/calendar-sequence';
export { ExpertNoLongerAvailableError } from './_shared/expert-owner-live';
// ── Calendar-invite send ledger (BAL-475, decision O4) ───────────────────────────────────
export {
  meetingCalendarDeliveriesRepository,
  CALENDAR_SEND_CLAIM_LEASE_MINUTES,
} from './meeting-calendar-deliveries';
export type {
  CalendarSendRecipient,
  ClaimCalendarSendInput,
  ClaimCalendarSendResult,
  MarkCalendarSendSentInput,
  MarkCalendarSendFailedInput,
} from './meeting-calendar-deliveries';
export type {
  MeetingCalendarDelivery,
  NewMeetingCalendarDelivery,
  MeetingCalendarDeliveryOutcome,
  MeetingCalendarDeliveryChannel,
  MeetingCalendarDeliveryMethod,
} from '../schema';
export { availabilityRulesRepository, type WeeklyRuleInput } from './availability-rules';
export { availabilityOverridesRepository } from './availability-overrides';
export type { CreateAvailabilityOverrideInput } from './availability-overrides';
export type { AvailabilityOverride, NewAvailabilityOverride } from '../schema';
export { consultationsRepository } from './consultations';
export { projectRequestsRepository } from './project-requests';
export {
  STATUS_TRANSITIONS,
  isAllowedTransition,
  InvalidStatusTransitionError,
  InvalidKickoffStateError,
  UpfrontInvoiceBeforeBillingError,
  // BAL-713 — the tax lock's typed refusals, mapped to copy by the `apps/web` actions.
  TaxLockBeforeBillingError,
  TaxAlreadyLockedError,
  UpfrontInvoiceBeforeTaxLockError,
  type KickoffTaxLockResult,
  type TaxLockBlockedAlertRow,
  type ProjectRequestStatus,
  type ProjectRequestWithRelations,
  type KickoffGate,
  // BAL-540 — the close cascade's input/output shapes. Needed by the `apps/web` Server Actions
  // that call `projectRequestsRepository.close(...)` and by the post-commit fan-out helper.
  type CloseRequestInput,
  type CloseRequestResult,
  // BAL-541 — the owner-assignment outcome union. The `apps/web` Server Action maps each of
  // its four arms onto its own copy, so the union has to cross the package boundary.
  type AssignRequestOwnerResult,
} from './project-requests';
export type { ProjectRequest, NewProjectRequest } from '../schema';

// BAL-541 — staff-internal notes. Reachable ONLY behind the platform tokens
// `manage_internal_notes` / `delete_any_internal_note` (ADR-1035); no client- or expert-facing
// path touches this repository.
export { internalNotesRepository } from './internal-notes';
export type { InternalNoteWithAuthor, SoftDeleteInternalNoteResult } from './internal-notes';
export type { InternalNote, NewInternalNote, InternalNoteEntityType } from '../schema';

// BAL-697 / ADR-1064 — client email replies filed on a request. The route repository serves the
// contact-send path (mint) and the inbound webhook (resolve). The reply repository is staff-only:
// its readers sit behind the platform token `view_request_email_replies`, its writers in the
// inbound webhook and its attachment job.
export { emailReplyRoutesRepository } from './email-reply-routes';
export type { CreateEmailReplyRouteInput, ResolvedReplyRoute } from './email-reply-routes';
export { inboundEmailRepliesRepository } from './inbound-email-replies';
export type {
  NewInboundEmailReplyInput,
  NewInboundAttachmentInput,
  FileInboundReplyResult,
  InboundEmailReplyWithAttachments,
  InboundEmailReplyAttachmentSummary,
  PendingInboundAttachment,
} from './inbound-email-replies';
export type {
  EmailReplyRoute,
  NewEmailReplyRoute,
  InboundEmailReply,
  NewInboundEmailReply,
  InboundEmailAttachment,
  NewInboundEmailAttachment,
  InboundEmailSenderClass,
  InboundEmailReplyStatus,
  InboundEmailAttachmentStatus,
} from '../schema';

export { requestExpertRelationshipsRepository } from './request-expert-relationships';
export { expertReferralInvitesRepository } from './expert-referral-invites';
// BAL-717 — the public contact form's store. Write-only; nothing reads it back yet.
export { contactMessagesRepository, type CreateContactMessageInput } from './contact-messages';
export type { ContactMessage, NewContactMessage, ContactMessageTopic } from '../schema';
// BAL-711 / ADR-1066 — the ONLY access path to `billing_entities`, `billing_entity_routing` and
// `tax_rules`. Every write records its `billing_config.*` audit row in the same transaction.
export {
  billingConfigRepository,
  type BillingEntityRow,
  type RoutingRow,
  type TaxRuleRow,
  type BillingConfigSnapshot,
  type BillingConfigChangeRow,
  type UpdateTaxRuleInput,
  type UpdateTaxRuleResult,
  type SetTaxRuleEnabledInput,
  type SetTaxRuleEnabledResult,
  type SetBillingRoutingInput,
  type SetBillingRoutingResult,
  type UpdateBillingEntityDetailsInput,
  type UpdateBillingEntityDetailsResult,
  type ActivateBillingEntityInput,
  type ActivateBillingEntityResult,
} from './billing-config';
// BAL-726 — the ONLY access path to `request_starters` and `request_starter_matches`. Every
// write serialises on the vertical; staff writes record a `request_starter.*` audit row.
export {
  requestStartersRepository,
  type RequestStarterRow,
  type RequestStarterMatchCounts,
  type RequestStarterMatchedRequest,
  type RequestStarterMatchDecision,
  type RecordRequestStarterMatchInput,
  type RecordRequestStarterMatchResult,
  type CreateRequestStarterInput,
  type CreateRequestStarterResult,
  type UpdateRequestStarterInput,
  type UpdateRequestStarterResult,
  type RequestStarterStatusAction,
  type SetRequestStarterStatusInput,
  type SetRequestStarterStatusResult,
  type MergeRequestStarterInput,
  type MergeRequestStarterResult,
  type MoveRequestStarterInput,
  type MoveRequestStarterResult,
} from './request-starters';
export type {
  RequestStarter,
  NewRequestStarter,
  RequestStarterMatch,
  NewRequestStarterMatch,
} from '../schema';
export {
  RELATIONSHIP_STATUS_TRANSITIONS,
  isAllowedRelationshipTransition,
  InvalidRelationshipTransitionError,
  type RelationshipStatus,
  // BAL-431 (Ruling 2) — award closure. Exported for `materializeFromKickoff`'s transaction
  // and for tests; there is deliberately no second write site.
  markNotSelectedByAward,
  // BAL-540 — `declineTrack`'s output shape and its closed-request guard, needed by the
  // `apps/web` decline-track Server Actions.
  type DeclineTrackResult,
  RequestClosedError,
  // BAL-604 — `passTrack`'s output shape.
  type PassTrackResult,
  // BAL-664 — the invitation reminder sequence's candidate row.
  type InvitationReminderCandidateRow,
} from './request-expert-relationships';
export {
  deriveRequestStatus,
  RELATIONSHIP_TO_REQUEST_STATUS,
} from './_shared/derive-request-status';
export { expressionsOfInterestRepository } from './expressions-of-interest';
export { proposalsRepository } from './proposals';
export {
  PROPOSAL_STATUS_TRANSITIONS,
  isAllowedProposalTransition,
  InvalidProposalTransitionError,
  ProposalNotDraftError,
  // BAL-540 fix round — `createDraft`'s track-still-open guard, branched on by
  // `apps/web`'s `save-proposal-draft` autosave action.
  ProposalTrackNotOpenError,
  // BAL-432 / ADR-1030 — `transitionStatus`'s attributed-transition guard.
  ProposalAcceptanceRequiresActorError,
  type ProposalStatus,
  type ProposalReviewCandidateRow,
} from './proposals';
export {
  assertProposalCoherent,
  assertEngagementTermsCoherent,
  ProposalCoherenceError,
  EngagementTermsCoherenceError,
} from './proposal-coherence';
export type {
  ProposalCoherenceRule,
  EngagementTermsCoherenceRule,
  ProposalCoherenceSnapshot,
  EngagementTermsSnapshot,
} from './proposal-coherence';
export { proposalMilestonesRepository } from './proposal-milestones';
export type { ProposalMilestoneInput } from './proposal-milestones';
// BAL-661 — the proposal's assumptions, exclusions and additional terms, and their kickoff copy.
export { proposalClausesRepository } from './proposal-clauses';
export type { ProposalClauseInput } from './proposal-clauses';
export { engagementClausesRepository } from './engagement-clauses';
export type { AgreedTermsSource } from './engagement-clauses';
export {
  proposalPaymentInstallmentsRepository,
  installmentsSumTo100,
} from './proposal-payment-installments';
export type { ProposalPaymentInstallmentInput } from './proposal-payment-installments';
export { proposalDocumentsRepository } from './proposal-documents';
export { proposalChangeRequestsRepository } from './proposal-change-requests';
// ── Engagement supertype (BAL-417 / ADR-1045 §1) ───────────────────────────
// `EngagementStatus` is deliberately NOT re-exported here — it keeps its existing
// export path from `./proposal-types` (same `Engagement['status']` alias, narrowed
// automatically by the enum shrink). Exporting it from both modules would be a
// duplicate symbol.
export { engagementsRepository } from './engagements';
export {
  insertEngagementRowTx,
  lockEngagementRowTx,
  softDeleteEngagementTx,
  projectDeliveryToEngagementStatus,
  EngagementTypeMismatchError,
  type EngagementType,
  type ProjectDeliveryStatus,
} from './_shared/engagement-supertype';
export {
  projectEngagementsRepository,
  KickoffGatesIncompleteError,
  TaxNotLockedError,
  PROJECT_DELIVERY_TRANSITIONS,
  isAllowedProjectDeliveryTransition,
  InvalidEngagementTransitionError,
  MilestonesIncompleteError,
  ChangeRequestMilestoneMismatchError,
  advanceProjectDelivery,
  AUTO_ACCEPT_DAYS,
  type ProjectEngagementRow,
  type ProjectEngagementWithMilestones,
  type ChangeRequestRound,
  type ChangeRequestRoundResult,
  type PortfolioProjectEngagementView,
  type AdminProjectEngagementListItem,
} from './project-engagements';
export {
  caseEngagementsRepository,
  CaseCloserNotMemberError,
  CaseAlreadyClosedError,
  type CaseEngagementRow,
  type CaseCloseReason,
} from './case-engagements';
export { caseMissedCallsRepository } from './case-missed-calls';
export type {
  OpenMissedCallRow,
  OpenMissedCallAlertRow,
  BookableNoticeReason,
  BookableNoticeCandidate,
  BookableNoticeCandidates,
  ExpertReachFacts,
} from './case-missed-calls';
export {
  engagementMilestonesRepository,
  snapshotFromProposalTx,
  ENGAGEMENT_MILESTONE_STATUS_TRANSITIONS,
  isAllowedMilestoneTransition,
  InvalidMilestoneTransitionError,
  EngagementNotActiveError,
  MilestoneReorderMismatchError,
  MilestoneHasLoggedTimeError,
  type EngagementMilestoneStatus,
  type MilestoneEditBefore,
  type MilestoneContentEditRow,
} from './engagement-milestones';
// ── Change orders on a live project (BAL-622) ──────────────────────────────
export {
  engagementChangeOrdersRepository,
  CHANGE_ORDER_TRANSITIONS,
  isAllowedChangeOrderTransition,
  InvalidChangeOrderTransitionError,
  ChangeOrderAlreadyOpenError,
  ChangeOrderNotFoundError,
  type ChangeOrderStatus,
  type ChangeOrderLineOp,
  type ChangeOrderLineInput,
  type ChangeOrderRecord,
  type ChangeOrderActor,
  type ChangeOrderWithLines,
  type ChangeOrderApproval,
  type ChangeOrderSettlementTerms,
  type StaleChangeOrderAlertRow,
} from './engagement-change-orders';
export { ChangeOrderCoherenceError, type ChangeOrderCoherenceRule } from './change-order-coherence';
export {
  blocksMarkReady,
  ChangeOrderPendingError,
  MilestoneChangePendingError,
  ScopeChangeRequiresChangeOrderError,
} from './_shared/change-order-guards';
export type { EngagementChangeOrder, EngagementChangeOrderLine } from '../schema';
// ── Time logged on a time-and-materials project ────────────────────────────
export {
  engagementTimeEntriesRepository,
  loggedMinutesTx,
  milestoneIdsWithLoggedTimeTx,
  TimeEntryWriteRefusedError,
  type TimeEntryRefusal,
  type TimeEntryWriteResult,
  type TimeEntryListRow,
  type TimeEntryAuthorScope,
  type TimeEntrySums,
  type OverEstimateAlertRow,
  type EstimateExceededMilestone,
} from './engagement-time-entries';
export type { EngagementTimeEntry, NewEngagementTimeEntry } from '../schema';
export {
  actionItemsRepository,
  ACTION_ITEM_STATUS_TRANSITIONS,
  isAllowedActionItemTransition,
  InvalidActionItemTransitionError,
  type ActionItemStatus,
  type ActionItemAssigneeParty,
  type ExpertOpenActionItemRow,
  type ClientOpenActionItemRow,
} from './action-items';
export type { ActionItem, NewActionItem } from '../schema';
// ── Transcript pipeline (BAL-387 / ADR-1013 + ADR-1043) ────────────────────
export {
  transcriptsRepository,
  type InsertRawTranscriptInput,
  // BAL-548 — the `transcript.failed` finder's projected row. `TranscriptStatusRef` /
  // `TranscriptMeetingStatusRef` are deliberately NOT re-exported; this one must be.
  type FailedTranscriptAlertRow,
} from './transcripts';
export {
  transcriptArtifactsRepository,
  type UpsertTranscriptArtifactInput,
} from './transcript-artifacts';
export type {
  Transcript,
  NewTranscript,
  TranscriptArtifact,
  NewTranscriptArtifact,
  TranscriptVendor,
  TranscriptStatus,
  TranscriptArtifactKind,
  CanonicalTranscript,
  CanonicalSpeaker,
  CanonicalSegment,
  ExtractedActionItem,
} from '../schema';
export type {
  PricingMethod,
  ProposalCadence,
  ProposalChangeSection,
  ProposalDocumentKind,
  EngagementStatus,
} from './proposal-types';
export {
  conversationsRepository,
  conversationContextKey,
  ConversationContextTakenError,
} from './conversations';
export type {
  ConversationContextRef,
  ConversationThreadSummary,
  ConversationUnreadSummary,
  ConversationUnreadCount,
} from './conversations';
export { projectsInboxRepository } from './projects-inbox';
export type {
  PortfolioRequestRow,
  PortfolioInvitationRow,
  ExpertMoveDetail,
  ClientMoveDetail,
} from './projects-inbox';
export type {
  RequestExpertRelationship,
  NewRequestExpertRelationship,
  ExpressionOfInterest,
  NewExpressionOfInterest,
  Proposal,
  NewProposal,
  ProposalMilestone,
  NewProposalMilestone,
  ProposalPaymentInstallment,
  NewProposalPaymentInstallment,
  ProposalDocument,
  NewProposalDocument,
  ProposalChangeRequest,
  NewProposalChangeRequest,
  Engagement,
  NewEngagement,
  ProjectEngagement,
  NewProjectEngagement,
  CaseEngagement,
  NewCaseEngagement,
  EngagementMilestone,
  NewEngagementMilestone,
  ProjectChangeRequest,
  NewProjectChangeRequest,
  ProjectChangeRequestMilestone,
  NewProjectChangeRequestMilestone,
  Conversation,
  NewConversation,
  ConversationContext,
  NewConversationContext,
  ConversationContextType,
  ConversationMessage,
  NewConversationMessage,
  ConversationFile,
  NewConversationFile,
  // BAL-424: the read-state types were previously NOT re-exported (`portfolio-view.ts`
  // inferred them). The API-side unread recheck needs to name them.
  ConversationReadState,
  NewConversationReadState,
  ExpertReferralInvite,
  NewExpertReferralInvite,
} from '../schema';
export { expertSearchRepository } from './expert-search';
export type {
  ExpertSearchParams,
  ExpertSearchRow,
  ExpertSearchCompetencyRow,
  FacetCount,
} from './expert-search';
export { partyDomainsRepository } from './party-domains';
export type {
  DomainCaptureResult,
  CaptureDomainInput,
  PartyDomainAttribution,
  PartyDomainForSettings,
} from './party-domains';
export { partyDomainsStaffRepository, PARTY_DOMAIN_STAFF_AUDIT } from './party-domains-staff';
export type {
  PartyRef,
  StaffAddDomainInput,
  StaffAddDomainResult,
  StaffRemoveDomainInput,
  StaffRemoveDomainResult,
  StaffReassignDomainInput,
  StaffReassignDomainResult,
  StaffPartySummary,
  StaffPartyDomainRow,
  StaffDomainAddedVia,
  StaffDomainOwner,
} from './party-domains-staff';
export { auditEventsRepository } from './audit-events';
export type {
  RecordAuditInput,
  AuditTrailCursor,
  AuditTrailRow,
  AuditTrailPage,
  ListTrailForEntityInput,
} from './audit-events';
export { recordScheduleAudit, type ScheduleAuditAction } from './_shared/schedule-audit';
export { partyMembershipsRepository } from './party-memberships';
export type {
  DomainMembershipInput,
  FindOrCreateMembershipResult,
  SoftRemoveMembershipResult,
  PartyJoinSettings,
  EligibleAgency,
  PartyMemberForSettings,
  ChangeRoleInput,
  ChangeRoleResult,
  EndCompanyMembershipInput,
  EndCompanyMembershipResult,
  // BAL-691 — the staff ownership transfer's shared input and discriminated result. Its
  // transaction body (`transferPartyOwnershipInTx`) is reached through the company and agency
  // `transferOwnership` wrappers, not re-exported.
  TransferPartyOwnershipInput,
  TransferOwnershipRefusal,
  TransferOwnershipResult,
  // BAL-703 — the staff owner assignment's input and discriminated result. Its transaction body
  // (`assignCompanyOwnerInTx`) is reached through `companiesRepository.assignOwner`, not
  // re-exported.
  AssignCompanyOwnerInput,
  AssignOwnerRefusal,
  AssignOwnerResult,
} from './party-memberships';
export { agencyDeparturesRepository, PARTY_MEMBERSHIP_RESTORED_ACTION } from './agency-departures';
export type {
  AgencyDepartureReason,
  AgencyJoinMethod,
  EndAgencyMembershipInput,
  EndAgencyMembershipResult,
  RestoreAgencyMembershipInput,
  RestoreAgencyMembershipRefusal,
  RestoreAgencyMembershipResult,
} from './agency-departures';
export type { ProfileDeparture, ProfileDepartureHow } from './_shared/expert-departure';
export { agencyWorkRepository } from './agency-work';
export type { AgencyWorkKind, AgencyWorkRow } from './agency-work';
export { proposalHandoversRepository } from './proposal-handovers';
export type {
  CancelledHandoverMeeting,
  HandOverOpenProposalInput,
  HandOverOpenProposalResult,
  ProposalHandoverRefusal,
  RevokedHandoverContactLink,
} from './proposal-handovers';
export { engagementHandoversRepository } from './engagement-handovers';
export type {
  HandoverRefusal,
  ReassignDeliveringExpertInput,
  ReassignDeliveringExpertResult,
} from './engagement-handovers';
export {
  clientPartyRecipientsRepository,
  type ClientPartyRecipients,
} from './client-party-recipients';
export {
  partyJoinRequestsRepository,
  PARTY_JOIN_REQUEST_STATUS_TRANSITIONS,
  isAllowedJoinRequestTransition,
  InvalidJoinRequestTransitionError,
  advanceJoinRequestStatus,
} from './party-join-requests';
export type {
  FindOrCreatePendingResult,
  CreatePendingInput,
  ResolveRequestInput,
  PendingJoinRequestRow,
  ResolvedJoinRequestRow,
} from './party-join-requests';
// BAL-693 — staff client setup: company, domain, unsent invite, request and owner in one tx.
export { clientProvisioningRepository, CLIENT_PROVISIONING_AUDIT } from './client-provisioning';
export type {
  ProvisionTarget,
  ProvisionClientRequestInput,
  ProvisionClientRequestRefusal,
  ProvisionClientRequestResult,
} from './client-provisioning';
// BAL-689 — own-domain invites (send, resend, cancel, accept).
export { partyInvitesRepository } from './party-invites';
export type {
  UnsentCompanyInviteInput,
  UnsentCompanyInviteResult,
  PendingOwnerInvite,
  CreatePartyInvitesInput,
  CreatedPartyInvite,
  CreatePartyInvitesResult,
  WaitingPartyInviteRow,
  PartyInviteMemberEmail,
  PartyInviteAccount,
  PartyInviteWithInviter,
  PartyInviteActionInput,
  ResendPartyInviteResult,
  CancelPartyInviteResult,
  PartyInviteCancelReason,
  CancelInviteInTxInput,
  IssueInviteResult,
  OwnerInviteContact,
  RetargetOwnerInviteResult,
  AcceptPartyInviteInput,
  AcceptPartyInviteRefusal,
  AcceptPartyInviteResult,
} from './party-invites';
export { partyJoinOptoutsRepository } from './party-join-optouts';
export type { OptOutInput, OptOutResult } from './party-join-optouts';
export { partyJoinRepository } from './party-join';
export type { LeaveDomainPartyInput, LeaveDomainPartyResult } from './party-join';
export { expertAgencyLinkRepository } from './expert-agency-link';
export type {
  ExpertAgencyResolvedSummary,
  ExpertAgencyResolution,
  ExpertAgencySoloReason,
  AgencySetUpInput,
  AgencySetUpResult,
  ExpertAgencyLinkOutcome,
  ExpertAgencyLinkInput,
  ExpertAgencyLinkResult,
  ProfileMissingAgency,
  LinkedProfileWithUnadoptedPayouts,
  ExpertAgencyLinkPreview,
  ExpertAgencyLinkPreviewInput,
} from './expert-agency-link';
export { expertIdentityRepository, EXPERT_PROFILE_REATTACHED_ACTION } from './expert-identity';
export type {
  AgencyLanding,
  AgencyLandingKind,
  AgencyLinkOwnerEmail,
  AgencyLinkResultFacts,
  LinkedAgencyLanding,
  CarryProfileRefusal,
  CarryTarget,
  CarryTargetRefusal,
  ExpertIdentityOwnerStatus,
  ExpertIdentitySnapshot,
  ExpertProfileReattachRecord,
  FindCarryTargetResult,
  ReattachProfileInput,
  ReattachProfileResult,
  ReattachRefusal,
} from './expert-identity';
export type {
  PartyDomain,
  NewPartyDomain,
  PartyType,
  PartyDomainSource,
  AuditEvent,
  NewAuditEvent,
  PartyJoinRequest,
  NewPartyJoinRequest,
  PartyJoinRequestStatus,
  PartyJoinOptout,
  NewPartyJoinOptout,
  PartyInvite,
  NewPartyInvite,
} from '../schema';

// ── Client Credit System (BAL-376 / ADR-1040) ────────────────────────────
export {
  creditWalletsRepository,
  type CardDisplayInput,
  // BAL-521 — which door detached the saved card; `apps/api` passes it to the shared primitive.
  type SavedCardDetachSource,
  // BAL-524 — the discriminated result of `updateConfig`; callers must be able to name it to
  // narrow on `outcome`.
  type UpdateWalletConfigResult,
} from './credit-wallets';
export {
  creditLedgerRepository,
  applyLedgerEntry,
  WalletNotFoundError,
  LedgerIdempotencyConflictError,
  type ApplyLedgerEntryInput,
  type ApplyLedgerEntryResult,
  // BAL-714 — the refund debit, and the billing history's charge rows.
  type ApplyTopupRefundInput,
  type ApplyTopupRefundResult,
  type CashInReason,
  type TopupHistoryRow,
} from './credit-ledger';
// BAL-714 — the tax pinned to each cash-in charge (the ONLY access path to `topup_tax_pins`).
export {
  topupTaxPinsRepository,
  TopupTaxPinWalletMismatchError,
  type StoredTopupTaxPin,
  type PinTopupTaxOnceInput,
  type PinTopupTaxOnceResult,
} from './topup-tax-pins';
export type { TopupTaxPinRecord, NewTopupTaxPinRecord } from '../schema';
// BAL-714 — tax invoices and adjustment notes (the ONLY access path to `tax_documents` and
// `tax_document_sequences`).
export {
  taxDocumentsRepository,
  type CreatePendingInvoiceInput,
  type CreatePendingAdjustmentNoteInput,
  type AdjustableTaxInvoice,
  type IssueTaxDocumentInput,
  type TaxDocumentSummary,
  type IssuedTaxDocumentReportRow,
} from './tax-documents';
export type {
  TaxDocument,
  NewTaxDocument,
  TaxDocumentKindLabel,
  TaxDocumentSequence,
} from '../schema';
export { creditHoldsRepository, InvalidHoldTransitionError } from './credit-holds';
export {
  creditSessionsRepository,
  SessionNotFoundError,
  InvalidSessionTransitionError,
  ExternalDurationConflictError,
  ExpertProfileNotFoundError,
  /** BAL-412 (F2) — the presence-settlement TOCTOU refusal; the backstop retries on it. */
  SettlementDrawDivergedError,
  /** A PERMANENT settlement refusal (a figure/invariant guard); the backstop marks it exhausted. */
  SettlementRefusedError,
  PRESENCE_SETTLEMENT_EXHAUSTED_ACTION,
  type SettlementRefusalGuard,
  SESSION_EXPERT_ACCRUED_ACTION,
  SESSION_AUDIT_ENTITY_TYPE,
  CLIENT_SESSION_VIEW_COLUMNS,
  // BAL-474 (ADR-1040 Amendment 7 §C/§D) — the on-behalf provenance row and the sessionless
  // Case meeting's terminal marker (both `audit_events` actions).
  SESSION_OPENED_ON_BEHALF_ACTION,
  SESSIONLESS_CASE_MEETING_MARKED_ACTION,
  type OpenSessionInput,
  type OpenSessionResult,
  // BAL-474 — the two funding policies and the gates the tolerant one passes through.
  type OpenFundingPolicy,
  type OpenToleratedGate,
  // BAL-474 (AD-3) — the sessionless meeting's one-transaction open-and-settle.
  type OpenAndSettleFromPresenceInput,
  type OpenAndSettleFromPresenceResult,
  type SettleFromPresenceRepoInput,
  type SettleFromPresenceRepoResult,
  // BAL-474 (§D) — the durability backstop's finder row and the terminal marker's IO.
  type SessionlessCaseMeetingCandidate,
  type SessionlessCaseMeetingMark,
  type MarkSessionlessCaseMeetingInput,
  type MarkSessionlessCaseMeetingResult,
  type MeterTransitions,
  type MeterSessionResult,
  type EndSessionResult,
  type MarkSettlementResultInput,
  type ClientSessionView,
  type CaseExpertEarningsAggregate,
  type SessionStatementContextRow,
  // BAL-586 — the `session.presence_stuck` finder's reads.
  type PresenceOverrunningSession,
  type PresenceAlertLabel,
} from './credit-sessions';
export {
  creditReceivablesRepository,
  type OpenReceivableInput,
  type OpenReceivableResult,
  // BAL-548 — the `receivable.open` finder's projected row (NOT the dunning read).
  type OpenReceivableAlertRow,
  // BAL-474 (§G.2) — one wallet due its daily (wallet-grain) dunning reminder.
  type DailyDunningDueWallet,
} from './credit-receivables';
// BAL-474 (ADR-1040 Amendment 7 §H) — the ONE booking funding snapshot both Case booking checks
// read. Its transaction body (`readSnapshotInTx`) is deliberately NOT re-exported: called on a bare
// pool it would read a torn snapshot. Only `bookingFundingRepository.readSnapshot` opens the
// transaction; the two-connection proof imports the body from './booking-funding' directly.
export { bookingFundingRepository, type BookingFundingSnapshotInput } from './booking-funding';
export { fxDisplayRatesRepository } from './fx-display-rates';
export { deriveIdempotencyKey, type IdempotencyKeyInput } from './_shared/credit-idempotency';
export { acquireWalletLock } from './_shared/wallet-lock';
export {
  recordCreditAudit,
  type CreditAuditAction,
  type CreditAuditEntityType,
  type CreditAuditContext,
  type RecordCreditAuditInput,
} from './_shared/credit-audit';
export {
  CLIENT_WALLET_VIEW_COLUMNS,
  toClientWalletView,
  balanceContribution,
  toLedgerActivityView,
  CLIENT_SESSION_MONEY_COLUMNS,
  EXPERT_SESSION_MONEY_COLUMNS,
  toClientMoneyBlock,
  toExpertMoneyBlock,
  toAdminMoneyBlock,
  type ClientWalletView,
  type LedgerActivityView,
  type ClientSessionMoneyView,
  type ExpertSessionMoneyView,
} from './_shared/credit-views';
export type {
  CreditWallet,
  NewCreditWallet,
  MandateStatus,
  CreditLedgerEntry,
  NewCreditLedgerEntry,
  CreditEntryType,
  CreditLedgerReason,
  CreditHold,
  NewCreditHold,
  CreditHoldStatus,
  CreditSession,
  NewCreditSession,
  CreditSessionStatus,
  CreditSettlementStatus,
  CreditDurationSource,
  CreditFinalizationPath,
  CreditReceivable,
  NewCreditReceivable,
  CreditReceivableStatus,
  CreditReceivableReason,
  FxDisplayRate,
  NewFxDisplayRate,
  FxDisplayQuote,
} from '../schema';

// ── Proposal Share Links (BAL-386) ────────────────────────────────────────
export { proposalShareLinksRepository } from './proposal-share-links';
export type {
  CreateShareLinkInput,
  CreateShareLinkResult,
  RevokeShareLinkInput,
  ListActiveShareLinksOptions,
  ContactUnopenedCandidateRow,
  RefreshableContactLink,
} from './proposal-share-links';
export type { ProposalShareLink, NewProposalShareLink } from '../schema';
// BAL-694 — staff send a proposal to a company's pending owner contact.
export { proposalContactSendsRepository } from './proposal-contact-sends';
export type {
  SendProposalToContactInput,
  SendProposalToContactResult,
  RefreshContactLinkInput,
  RefreshContactLinkResult,
} from './proposal-contact-sends';
// ── Promo codes (BAL-384) ─────────────────────────────────────────────────
export {
  promoCodesRepository,
  normalizePromoCode,
  DuplicatePromoCodeError,
  PromoCodeNotFoundError,
  CapBelowRedeemedCountError,
  type CreatePromoCodeInput,
  type UpdatePromoCapInput,
  type PromoRedemptionRecord,
  type RedeemPromoInput,
  type RedeemPromoResult,
} from './promo-codes';
export type {
  PromoCode,
  NewPromoCode,
  PromoRedemption,
  NewPromoRedemption,
  PromoCodeStatus,
} from '../schema';
// ── Promo redeem engine (BAL-377) ──────────────────────────────────────────
export {
  promoRedemptionsRepository,
  PromoInvalidError,
  PromoScheduledError,
  PromoExpiredError,
  PromoExhaustedError,
  PromoAlreadyRedeemedError,
  type PromoValidation,
  type PromoValidationReason,
  type RedeemResult,
  type ValidatePromoInput,
  type RedeemPromoGrantInput,
} from './promo-redemptions';
// ── Stripe provider (BAL-382) ─────────────────────────────────────────────
export { stripeWebhookEventsRepository } from './stripe-webhook-events';
export type { StripeWebhookEvent, NewStripeWebhookEvent } from '../schema';
// ── Daily webhook idempotency (BAL-134, D2) — the SECOND webhook marker log ─
export {
  dailyWebhookEventsRepository,
  type InsertReceivedDailyEventInput,
} from './daily-webhook-events';
export type { DailyWebhookEvent, NewDailyWebhookEvent } from '../schema';
// ── Mux webhook idempotency (BAL-473) — the event-id log for `POST /webhooks/mux` ────────
export { muxWebhookEventsRepository, type InsertReceivedMuxEventInput } from './mux-webhook-events';
export type { MuxWebhookEvent, NewMuxWebhookEvent } from '../schema';
// ── Apiroc webhook idempotency (BAL-468) — the THIRD webhook marker log ─────
export {
  apirocWebhookEventsRepository,
  type InsertReceivedApirocEventInput,
} from './apiroc-webhook-events';
export type { ApirocWebhookEvent, NewApirocWebhookEvent } from '../schema';
// ── Case consultation billing / expert payout obligation (BAL-399) ──────────
export {
  expertPayoutRecordsRepository,
  type RecordPayoutInput,
  type RecordPayoutResult,
} from './expert-payout-records';
export type {
  ExpertPayoutRecord,
  NewExpertPayoutRecord,
  ExpertPayoutRecordStatus,
} from '../schema';
// ── Meetings primitive (BAL-418 / ADR-1045 §2/§3/§6) ───────────────────────
export {
  meetingsRepository,
  MeetingContextRequiredError,
  MeetingNotCancellableError,
  MeetingNotReschedulableError,
  type CancelMutationResult,
  type MeetingCancelResult,
  type CreateMeetingInput,
  type CreatedMeeting,
  type MeetingContextInput,
  type MeetingMutationResult,
  type RescheduleMutationResult,
  type MeetingWithContexts,
  // BAL-283 — the batched "is a call booked on this context?" read's row shape.
  type ContextMeetingSummary,
  // BAL-134 / ADR-1049 — the lifecycle transitions (§4.3).
  type ListLifecycleCandidatesInput,
  // BAL-581 — the venue repair producer's / `meeting.unprovisioned` finder's read.
  type ListUnprovisionedScheduledInput,
  type UnprovisionedScheduledMeeting,
  // BAL-518 — the Daily domain cutover's venue read / clear.
  type LiveMeetingStatus,
  type ListScheduledVenueTargetsInput,
  type ScheduledVenueTarget,
  type ListNonTargetLiveVenuesInput,
  type NonTargetLiveVenue,
  type ClearScheduledVenuesInput,
  // BAL-586 — the `meeting.stranded` finder's read.
  type ListStrandedLiveInput,
  type StrandedLiveMeeting,
  type EndMeetingInput,
  type EndMeetingResult,
  // BAL-498 — the expert calendar's read row shape.
  type ExpertCalendarMeeting,
  // BAL-649 — the statuses a meeting may START from; the Call now connect shares the edge.
  IN_PROGRESS_FROM,
} from './meetings';
// ── Call now rings (BAL-649) ──
// ⚠ Every mutator hands its caller a POST-COMMIT obligation (availability rebuild, calendar amend,
// Daily teardown, domain events) — see `meetingRingsRepository`'s docblock.
export {
  meetingRingsRepository,
  MeetingRingAlreadyLiveError,
  type StartRingInput,
  type StartedRing,
  type ConnectedRing,
  type EndedRing,
  type EndRingStatus,
} from './meeting-rings';
export type {
  MeetingRing,
  NewMeetingRing,
  MeetingRingStatus,
  MeetingRingPlacement,
  MeetingRingReach,
  MeetingRingSide,
} from '../schema';
// ── Dashboard Up next read model (BAL-566) ──
// ⚠ READ-ONLY. `listForCompany` runs AFTER the caller's company-level `PARTICIPATE` check and
// never trusts a `meeting_contexts.context_id` it did not reach through a company-owned parent.
// `findTitles` / `findExpertPartyNames` add NO scope predicate: pass only ids already verified as
// the viewer's own. `VisibleCompanyContext` and the pure step helpers stay module-private.
export {
  upcomingMeetingsRepository,
  UpcomingMeetingsRangeTooWideError,
  UpcomingMeetingsTooManyRowsError,
  MAX_UPCOMING_RANGE_DAYS,
  type CompanyUpcomingMeeting,
  type UpcomingMeetingTitles,
  type ExpertPartyNames,
} from './upcoming-meetings';
// ── Cases index read model (BAL-567) — the read behind `/cases` ──
// ⚠ EVERY EXPORT HERE READS, AND NONE OF THEM AUTHORIZES. The caller resolves the viewer's
// company-level `PARTICIPATE` (`resolveCompanyParticipation`, `@balo/shared/authz`) FIRST and
// passes the SESSION's own party id as the scope. The four batched helpers add NO scope
// predicate at all: pass only engagement ids that came out of `listOpenCases` /
// `listResolvedCases`.
export {
  casesIndexRepository,
  assertCasesIndexMeetingCap,
  CasesIndexMeetingCapExceededError,
  CasesIndexPageSizeError,
  CASES_INDEX_OPEN_PAGE_SIZE,
  CASES_INDEX_RESOLVED_PAGE_SIZE,
  MAX_CASES_INDEX_PAGE_SIZE,
  MAX_CASES_INDEX_MEETING_ROWS,
  type CasesIndexScope,
  type CasesIndexCursor,
  type ResolvedCasesCursor,
  type CasesIndexPage,
  type CasesIndexCounterparty,
  type CasesIndexCaseRow,
  type CasesIndexResolvedRow,
  type CasesIndexTrailMeeting,
  type CasesIndexProductTag,
  type CasesIndexActionItemCounts,
  type CasesIndexCounts,
} from './cases-index';
// ── Consultation projection (BAL-428) — `consultations` as a read model of `meetings` ──
// The WRITERS are deliberately NOT exported: they are transaction-scoped internals of
// `meetingsRepository` / `meetingContextsRepository`. Only the typed errors (so callers can
// branch), the status mapping and the reconciliation read cross the package boundary.
export {
  MatchModeDiscoveryNotBookableError,
  MeetingContextNotProjectableError,
  MeetingContextUnresolvableError,
  MeetingExpertAmbiguousError,
  consultationStatusForMeeting,
  findProjectionDrift,
  findProjectionForMeeting,
  // The UNSCOPED full-table scan, deliberately under its own name — `findProjectionDrift`
  // now REQUIRES `meetingIds`, so an unbounded read cannot be reached by omitting an
  // argument from a web action. See both docblocks.
  scanAllProjectionDrift,
  type ProjectionDrift,
  type ProjectionDriftKind,
} from './_shared/consultation-projection';
export {
  meetingContextsRepository,
  MeetingAdminContextExistsError,
  MeetingPrimaryContextRepointedError,
  type ConsultationTimestamps,
} from './meeting-contexts';
export {
  meetingPresenceRepository,
  InvalidPresenceIdentityError,
  InvalidPresenceTimestampError,
  type OpenPresenceInput,
  type ClosePresenceInput,
  type InsertClosedPresenceInput,
  type PresenceIdentity,
  type PresenceWindow,
} from './meeting-presence';
// ── Meeting files (BAL-423) — the FOURTH file scope, anchored on `meetings.id` ──────────
export {
  meetingFilesRepository,
  isTwoSidedParty,
  MEETING_FILE_LIST_LIMIT,
  type MeetingFileParty,
  type AddMeetingFileInput,
  type SoftDeleteMeetingFileInput,
  type FindMeetingFileInput,
} from './meeting-files';
// ── Request shared files (BAL-431 / ADR-1048) — the FIFTH file scope, anchored on
//    `project_requests.id`, carrying an AUDIENCE OF TRACKS. ────────────────────────────────
//
// ⚠ `listForEngagement` SHIPS INERT: `/engagements/[id]` has no files surface today, so §5
// promotion lineage lands as a read-side join with its integration tests and no UI consumer
// (the BAL-403 / BAL-420 / BAL-313 / BAL-391 shape). Named as a follow-up in the PR body.
export {
  requestSharedFilesRepository,
  REQUEST_SHARED_FILE_LIST_LIMIT,
  RequestFileNotFoundError,
  RequestFileTrackNotLiveError,
  RequestFileGrantNotFoundError,
  RequestFileAlreadyDeletedError,
  type RequestFileWithGrants,
  type ShareRequestFileInput,
  type ShareRequestFileResult,
  type RevokeRequestFileGrantInput,
  type SoftDeleteRequestFileInput,
  type SoftDeleteRequestFileResult,
} from './request-shared-files';
export type {
  RequestSharedFile,
  NewRequestSharedFile,
  RequestFileGrant,
  NewRequestFileGrant,
  RequestFileSide,
  RequestFileAudience,
} from '../schema';
// The audit vocabulary + its payload contract (Ruling 4 — APPEND-ONLY, no backfill).
export {
  recordRequestFileAudit,
  type RequestFileAuditAction,
  type RequestFileAuditEntityType,
  type RequestFileAuditCommon,
  type RequestFileAuditPayload,
  type RequestFileAuditTrackRef,
  type RequestFileAuditAudienceEntry,
} from './_shared/request-file-audit';
// ── Meeting recordings (BAL-473) — 1:n recording SEGMENTS anchored on `meetings.id` ──────
export {
  meetingRecordingsRepository,
  MEETING_RECORDING_LIST_LIMIT,
  FAILURE_REASON_MAX_LENGTH,
  type InsertCapturingRecordingInput,
  type MarkRecordingStartedInput,
  type MarkRecordingSourceReadyInput,
  type MarkRecordingIngestingInput,
  type MarkRecordingReadyInput,
  type MarkRecordingFailedInput,
  type MarkRecordingSourceDeletedInput,
  type FindMeetingRecordingInput,
  // BAL-548 — the two capture-side finder rows. `transcript_capture.withheld_source` lives
  // HERE, not on `transcriptsRepository`: the condition is a `meeting_recordings` predicate.
  type FailedRecordingAlertRow,
  type WithheldSourceAlertRow,
  // BAL-550 (D6) — the admin re-drive's net-new CAS input.
  type ReopenRecordingForIngestRedriveInput,
} from './meeting-recordings';
/**
 * The judgement-free "who owns this meeting context" READ (BAL-423). Exported because BOTH
 * apps must resolve tenancy from ONE definition — it is NOT a gate, and every caller still
 * runs its own capability check against what it returns. See the module docblock.
 */
export {
  resolveMeetingContextOwner,
  resolveClientCompaniesForMeetings,
  type MeetingContextOwner,
  type MeetingClientCompany,
} from './_shared/meeting-context-owner';
export type {
  Meeting,
  NewMeeting,
  MeetingStatus,
  MeetingOutcome,
  MeetingEndedBy,
  MeetingContext,
  NewMeetingContext,
  MeetingContextType,
  MeetingPresence,
  NewMeetingPresence,
  MeetingParticipantParty,
  MeetingFile,
  NewMeetingFile,
  MeetingFileSource,
  MeetingRecording,
  NewMeetingRecording,
  MeetingRecordingStatus,
} from '../schema';
// ── Guest participation model (BAL-408 / ADR-1044) ─────────────────────────
export {
  meetingGuestsRepository,
  type MeetingGuestParty,
  type MeetingGuestAdmissionDecision,
  type CreateMeetingGuestInput,
  type CreateMeetingGuestsInput,
  type RevokeMeetingGuestInput,
  type DecideMeetingGuestAdmissionInput,
  type MeetingGuestWithMeeting,
  type MeetingGuestPublic,
  type GuestRosterNameRow,
  type LinkConvertedUserInput,
  type ConvertedGuestLink,
  // BAL-442 — the self-service lobby re-entry arm's read projection and write input.
  type PendingLobbyGuestMatch,
  type RotatePendingLobbyTokenInput,
} from './meeting-guests';
export type {
  MeetingGuest,
  NewMeetingGuest,
  MeetingParticipationRole,
  GuestAccessScope,
  MeetingGuestInviteChannel,
  MeetingGuestAdmission,
} from '../schema';
// ── Review & rating primitive (BAL-390) ────────────────────────────────────
export {
  reviewsRepository,
  UNTITLED_ENGAGEMENT_LABEL,
  type UpsertReviewInput,
  type UpsertReviewResult,
  type RatingNudgeCandidate,
} from './reviews';
export {
  reviewInviteTokensRepository,
  type CreateReviewInviteTokenInput,
} from './review-invite-tokens';
export type { Review, NewReview, ReviewInviteToken, NewReviewInviteToken } from '../schema';
// ── Reschedule proposals (BAL-411 / ADR-1044) ──────────────────────────────
export {
  rescheduleProposalsRepository,
  RescheduleProposalAlreadyPendingError,
  type ProposeRescheduleInput,
  type RescheduleProposalOptionInput,
  type RescheduleProposalWithOptions,
  type LiveRescheduleProposalSummary,
  type AnswerRescheduleProposalInput,
  type AcceptRescheduleProposalInput,
  type AcceptedRescheduleProposal,
} from './reschedule-proposals';
export type {
  RescheduleProposal,
  NewRescheduleProposal,
  RescheduleProposalOption,
  NewRescheduleProposalOption,
  RescheduleProposalStatus,
} from '../schema';
// ── Representations (BAL-313 / ADR-1028 Phase 1) ───────────────────────────
// ⚠ SHIPS INERT — no UI, no Server Action, no API route, no notification and no analytics
// consume any of this yet. BAL-314 is the first consumer, and it owns the grant surface, the
// "who may grant" gate and the `hasCapability` role ∪ representation wiring.
export {
  representationsRepository,
  RepresentationCapabilityError,
  RepresentationScopeError,
  RepresentationExpiryError,
  RepresentationConflictError,
  type RepresentationSubject,
  type GrantRepresentationInput,
  type GrantRepresentationResult,
  type RevokeRepresentationInput,
} from './representations';
export type {
  Representation,
  NewRepresentation,
  RepresentationScope,
  RepresentationStatus,
} from '../schema';
// ── Platform lookup (BAL-551) ──────────────────────────────────────────────
// The platform-staff support search across six entity types. READ-ONLY: there is no write
// member and never will be. `@balo/db` never reads a platform role — the caller passes an
// already-resolved `authorizedPlatformStaff: true` (ADR-1029 / ADR-1035).
export {
  platformLookupRepository,
  LOOKUP_RESULT_CAP,
  LOOKUP_ARM_LIMIT,
  LOOKUP_MIN_QUERY_LENGTH,
  type PlatformLookupSearchInput,
} from './platform-lookup';
// ── Pending-actions queue (BAL-548 / ADR-1055) — the ONLY access path to `admin_alerts` ────
// ⚠ READS NEVER WRITE. Nothing outside `reconcileKind` (the sweep) and `close` (a person with
// a note) may resolve a row; no approve / pay / repair path may clear one as a side effect.
export {
  adminAlertsRepository,
  adminSweepTicksRepository,
  type AdminAlertFinding,
  type RaiseAdminAlertInput,
  type ReconcileKindInput,
  type ReconcileKindResult,
  type CloseAdminAlertInput,
  type CloseAdminAlertOutcome,
  type AdminAlertKindCount,
} from './admin-alerts';
export type { AdminAlert, NewAdminAlert, AdminSweepTick, NewAdminSweepTick } from '../schema';
// ── Capture health (BAL-550) — the three-ladder admin lens over `/admin/health/capture` ──
// ⚠ EVERY EXPORT HERE READS. The lens's two MUTATIONS are
// `meetingRecordingsRepository.reopenForIngestRedrive` and
// `transcriptsRepository.claimRecapResume`, exported with their own repositories above.
export {
  captureHealthRepository,
  type CaptureHealthWindow,
  type CaptureHealthCursor,
  type CaptureHealthMeetingRow,
  type CaptureHealthRecordingDetail,
  type CaptureHealthRecapDetail,
  type CaptureHealthExpertDetail,
  type CaptureHealthPartyDetail,
  type CaptureHealthDetails,
} from './capture-health';
// ── AI-assisted brief parse (BAL-254) — the ONLY access path to `project_brief_parses` ────
// ⚠ `create` IS THE ONLY WRITER OF `source_documents`, AND ITS CALLER MUST HAVE VALIDATED
// EVERY `r2Key` AGAINST THE SESSION FIRST (Ruling A / §12 Gate 1). `findForOwner` carries BOTH
// ownership columns (Gate 4); `findById` carries NEITHER and is the worker's read alone.
export {
  projectBriefParsesRepository,
  toProjectBriefParseState,
  type ProjectBriefParseAudit,
  type ProjectBriefParseUsage,
  type ProjectBriefParseState,
  type CreateProjectBriefParseInput,
  type FindProjectBriefParseForOwnerInput,
  type FindProjectBriefParseForRequesterInput,
  type MarkProjectBriefParseSucceededInput,
  type MarkProjectBriefParseFailedInput,
  type CountProjectBriefParsesInput,
} from './project-brief-parses';
export type { ProjectBriefParse, NewProjectBriefParse } from '../schema';
// ── AI proposal draft (BAL-611) — the ONLY access path to `proposal_draft_generations` ───
// `findForRequester` (web poll) and `findForRelationshipExpert` (api re-check) are scoped;
// `findById` carries no scope and is the worker's read alone.
export {
  proposalDraftGenerationsRepository,
  type CreateOrGetProposalDraftGenerationInput,
  type CreateOrGetProposalDraftGenerationResult,
  type FindProposalDraftGenerationForRequesterInput,
  type FindProposalDraftGenerationForRelationshipExpertInput,
  type MarkProposalDraftGenerationSucceededInput,
  type MarkProposalDraftGenerationFailedInput,
  type CountProposalDraftGenerationsInput,
} from './proposal-draft-generations';
export type { ProposalDraftGeneration, NewProposalDraftGeneration } from '../schema';
// ── Bubble account loader (BAL-682) — the write path of `@balo/bubble-migration`'s
// `load-accounts`, and the only reader/writer of `users.legacy_bubble_id` and
// `bubble_migration.id_map`.
export {
  bubbleMigrationAccountsRepository,
  type MigrationWriteOutcome,
  type MigratedUserInput,
  type MigratedUserRow,
  type LiveUserEmailRow,
  type MigratedMemberInput,
  type MigratedCompanyInput,
  type MigratedCompanyResult,
} from './bubble-migration-accounts';
