export {
  AUTH_EVENTS,
  AUTH_SERVER_EVENTS,
  type AuthEventMap,
  type AuthServerEventMap,
  type AuthMethod,
  type AuthMethodSignal,
} from './auth';
export { ONBOARDING_EVENTS, type OnboardingEventMap, type OnboardingStepName } from './onboarding';
export {
  EXPERT_EVENTS,
  type ExpertEventMap,
  type ExpertStepName,
  type DraftFlushOutcome,
  EXPERT_SERVER_EVENTS,
  type ExpertServerEventMap,
} from './expert';
export {
  EXPERT_SETUP_EVENTS,
  type ExpertSetupEventMap,
  EXPERT_SETUP_SERVER_EVENTS,
  type ExpertSetupServerEventMap,
} from './expert-setup';
export { EXPERT_RATE_EVENTS, type ExpertRateEventMap } from './expert-rate';
export {
  EXPERT_PAYOUT_EVENTS,
  type ExpertPayoutEventMap,
  EXPERT_PAYOUT_SERVER_EVENTS,
  type ExpertPayoutServerEventMap,
} from './expert-payouts';
export { AVATAR_EVENTS, type AvatarEventMap } from './avatar';
export {
  PHONE_EVENTS,
  CLIENT_SMS_CONSENT_SURFACES,
  CLIENT_SMS_CONSENT_METHODS,
  type PhoneEventMap,
  type ClientSmsConsentEventSurface,
  type ClientSmsOptInSurface,
  type ClientSmsConsentMethod,
} from './phone';
export {
  CALENDAR_EVENTS,
  type CalendarAddOption,
  type CalendarAddSurface,
  type CalendarEventMap,
  CALENDAR_SERVER_EVENTS,
  type CalendarServerEventMap,
  toCalendarEventProvider,
} from './calendar';
export {
  NOTIFICATION_SERVER_EVENTS,
  type NotificationServerEventMap,
  REMINDER_SERVER_EVENTS,
  type ReminderServerEventMap,
  NOTIFICATION_EVENTS,
  type NotificationEventMap,
} from './notifications';
export {
  DASHBOARD_EVENTS,
  type DashboardEventMap,
  DASHBOARD_UP_NEXT_MEETING_TYPES,
  type DashboardUpNextMeetingType,
  DASHBOARD_UP_NEXT_TARGETS,
  type DashboardUpNextTarget,
  DASHBOARD_UP_NEXT_ROW_STATES,
  type DashboardUpNextRowState,
  DASHBOARD_UP_NEXT_SURFACES,
  type DashboardUpNextSurface,
  DASHBOARD_YOUR_MOVE_CARD_KINDS,
  type DashboardYourMoveCardKind,
  DASHBOARD_YOUR_MOVE_CHIPS,
  type DashboardYourMoveChip,
  DASHBOARD_YOUR_MOVE_TARGETS,
  type DashboardYourMoveTarget,
  DASHBOARD_TRACK_STAGES,
  type DashboardTrackStage,
  DASHBOARD_TRACK_TURNS,
  type DashboardTrackTurn,
} from './dashboard';
export {
  SEARCH_EVENTS,
  SEARCH_CLEARABLE_FACETS,
  type SearchClearableFacet,
  SEARCH_RESULT_PROFILE_TARGETS,
  type SearchResultProfileTarget,
  SEARCH_RESULT_SECTIONS,
  type SearchResultSection,
  type SearchEventMap,
  SEARCH_SERVER_EVENTS,
  type SearchServerEventMap,
} from './search';
export {
  EXPERT_PROFILE_EVENTS,
  type ExpertProfileEventMap,
  type ExpertProfileSection,
  type ExpertProfileCta,
  type ExpertProfileLinkSurface,
  type ProfileViewport,
} from './expert-profile';
export {
  PROJECT_EVENTS,
  type ProjectEventMap,
  type ProjectEntryMethod,
  type ProjectStep,
  PROJECT_SERVER_EVENTS,
  type ProjectServerEventMap,
  type ProjectRequestAccessDenialReason,
  PROJECT_TRACK_PASS_SURFACES,
  type ProjectTrackPassSurface,
  type ProjectTermsLens,
  type ProjectTermsOpenSurface,
  type ProjectTermsPdfSurface,
} from './project';
export {
  buildProjectBriefParseCompletedProperties,
  NO_INJECTION_ANALYTICS,
  type AiInjectionAnalytics,
} from './project-brief-parse';
export {
  CONVERSATION_EVENTS,
  type ConversationEventMap,
  type ConversationLens,
  type ConversationThreadSelectMethod,
  type ConversationFilesSurface,
  // BAL-283 (round-1 W10) — the VALUE tuple as well as the type: Server Actions derive their
  // Zod enum from it rather than hand-writing a sixth copy of the surface list.
  CONVERSATION_CALL_SURFACES,
  type ConversationCallSurface,
  // BAL-616 — the client call route tuple, exported as a value for the same reason.
  CONVERSATION_CALL_ROUTES,
  type ConversationCallRoute,
  type ConversationProposalSurface,
  type ConversationProposalCta,
} from './conversation';
export {
  PROJECTS_INBOX_EVENTS,
  type ProjectsInboxEventMap,
  type ProjectsInboxLens,
  type ProjectsInboxFilter,
} from './projects-inbox';
export {
  BILLING_EVENTS,
  type BillingEventMap,
  BILLING_SERVER_EVENTS,
  type BillingServerEventMap,
} from './billing';
export { PARTY_DOMAIN_SERVER_EVENTS, type PartyDomainServerEventMap } from './party-domains';
export { ADMIN_COMPANY_SERVER_EVENTS, type AdminCompanyServerEventMap } from './admin-company';
export {
  ADMIN_HOME_FEATURING_SERVER_EVENTS,
  type AdminHomeFeaturingServerEventMap,
} from './admin-home-featuring';
export {
  INBOUND_EMAIL_SERVER_EVENTS,
  type InboundEmailServerEventMap,
  type InboundReplySenderClass,
  type InboundReplyStatus,
  type InboundReplyDropReason,
} from './inbound-email';
export {
  ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS,
  type AdminPartyOwnershipServerEventMap,
} from './admin-party-ownership';
export {
  ADMIN_EXPERT_IDENTITY_SERVER_EVENTS,
  type AdminExpertIdentityServerEventMap,
  type ExpertReattachAgencyKind,
} from './admin-expert-identity';
// BAL-694 / BAL-695 — the contact's action click is client-side; the send, open, contact sign-in,
// company claim and link refresh are server-only.
export {
  PROPOSAL_SHARING_EVENTS,
  PROPOSAL_SHARING_SERVER_EVENTS,
  type ProposalSharingEventMap,
  type ProposalSharingServerEventMap,
  type ProposalContactSignInMethod,
} from './proposal-sharing';
export { CLIENT_SETUP_SERVER_EVENTS, type ClientSetupServerEventMap } from './client-setup';
export {
  COMPANY_SERVER_EVENTS,
  type CompanyServerEventMap,
  type CompanyCountrySource,
} from './company';
export {
  SIGNUP_DOMAIN_SERVER_EVENTS,
  type SignupDomainServerEventMap,
  type SignupDomainClass,
} from './signup-domain';
export { ORG_INTENT_SERVER_EVENTS, type OrgIntentServerEventMap } from './org-intent';
export { PARTY_JOIN_SERVER_EVENTS, type PartyJoinServerEventMap } from './party-join';
export { DOMAIN_JOIN_EVENTS, type DomainJoinEventMap } from './domain-join';
export {
  PARTY_MEMBERS_EVENTS,
  PARTY_MEMBERS_SERVER_EVENTS,
  type PartyMembersEventMap,
  type PartyMembersServerEventMap,
} from './party-members';
export {
  PARTY_INVITE_EVENTS,
  PARTY_INVITE_SERVER_EVENTS,
  PARTY_INVITE_SURFACES,
  type PartyInviteSurface,
  type PartyInviteEventMap,
  type PartyInviteServerEventMap,
} from './party-invites';
export {
  EXPERT_AGENCY_EVENTS,
  type ExpertAgencyEventMap,
  type ExpertAgencyOutcome,
} from './expert-agency';
export {
  ENGAGEMENT_SERVER_EVENTS,
  type EngagementServerEventMap,
  type EngagementWorkspaceLens,
  type EngagementWorkspaceEntry,
  type EngagementAcceptanceMethod,
  ENGAGEMENT_EVENTS,
  type EngagementEventMap,
} from './engagement';
export {
  ADMIN_ENGAGEMENTS_EVENTS,
  type AdminEngagementsEventMap,
  type AdminEngagementsFilter,
} from './admin-engagements';
// BAL-548 / ADR-1055 — the admin pending-actions queue's CLIENT event family. A NEW file, not
// folded into `./admin-engagements` — see that module's own header for why.
export {
  ADMIN_ALERTS_EVENTS,
  type AdminAlertsEventMap,
  type AdminAlertAgeBucket,
  type AdminAlertQueueFilter,
} from './admin-alerts';
// BAL-550 — the `/admin/health/capture` lens's CLIENT event family. A NEW file, same reason as
// `./admin-alerts`.
export {
  ADMIN_CAPTURE_HEALTH_EVENTS,
  type AdminCaptureHealthEventMap,
  type CaptureHealthQueueFilter,
  type AdminRedriveKind,
  type AdminRedriveOutcome,
} from './admin-capture-health';
export {
  ONBOARDING_REMINDER_SERVER_EVENTS,
  type OnboardingReminderServerEventMap,
  ONBOARDING_REMINDER_EVENTS,
  type OnboardingReminderEventMap,
  type OnboardingReminderDomainClass,
} from './onboarding-reminder';
export {
  CREDIT_EVENTS,
  type CreditEventMap,
  type CreditSurfaceProperty,
  CREDIT_SERVER_EVENTS,
  type CreditServerEventMap,
  type FxDisplayQuoteCode,
} from './credit';
// BAL-714 — SERVER-ONLY: a tax invoice / adjustment note was numbered. Own file because the
// ticket-specified value `tax_document_issued` is not `credit_`-prefixed.
export { TAX_SERVER_EVENTS, type TaxServerEventMap } from './tax';
export {
  PROMO_SERVER_EVENTS,
  type PromoServerEventMap,
  PROMO_EVENTS,
  type PromoEventMap,
} from './promo';
export {
  SESSION_EVENTS,
  type SessionEventMap,
  SESSION_SERVER_EVENTS,
  type SessionServerEventMap,
} from './session';
export {
  CASE_BILLING_EVENTS,
  type CaseBillingEventMap,
  CASE_BILLING_SERVER_EVENTS,
  type CaseBillingServerEventMap,
  type CaseBillingFinalizationPath,
} from './case-billing';
export {
  RECAP_EVENTS,
  type RecapEventMap,
  RECAP_SERVER_EVENTS,
  type RecapServerEventMap,
  type RecapState,
  type RecapLens,
  type RecapContextType,
  type RecapEntrySource,
  type RecapResolvePromptVariant,
  type RecapCta,
  type CaseSurfaceAction,
  type CaseSurfaceState,
  type CaseResolveSource,
  // BAL-440 — the recording posture dimension on `recap_viewed`, and `deriveRecordingState`'s
  // (apps/web) return type.
  type RecapRecordingState,
  // Why the recap rendered its not-held panel — `recap_viewed.not_held_reason`, and the
  // `RecapNotHeldView.reason` type `apps/web` aliases.
  type RecapNotHeldReason,
  // BAL-567 — the `/cases` index dimensions. The two TUPLES are runtime values (the guard test
  // pins their exact ordered membership); the three types are derived from them.
  CASES_INDEX_TARGETS,
  type CasesIndexTarget,
  CASES_INDEX_CARD_STATES,
  type CasesIndexCardState,
  type CasesIndexWorkspaceType,
} from './recap';
export {
  END_OF_CALL_EVENTS,
  type EndOfCallEventMap,
  END_OF_CALL_SERVER_EVENTS,
  type EndOfCallServerEventMap,
  type EndOfCallRecapState,
  type EndOfCallRatingState,
  type EndOfCallAction,
} from './end-of-call';
export {
  ACTION_ITEM_SERVER_EVENTS,
  type ActionItemServerEventMap,
  type ActionItemAssigneeRole,
  type ActionItemActorRole,
} from './action-item';
export {
  WALLET_EVENTS,
  type WalletEventMap,
  type WalletLens,
  type WalletRestingStateName,
} from './wallet';
export { SCHEDULE_EVENTS, type ScheduleEventMap } from './schedule';
// BAL-435 — the in-call surface's CLIENT family. ⚠ Deliberately separate from `./meeting`,
// which is SERVER-ONLY and must stay out of `AllEvents`.
export {
  MEETING_CALL_EVENTS,
  type MeetingCallEventMap,
  type MeetingCallLayout,
  type MeetingCallLayoutSource,
  type MeetingCallLeaveReason,
  type MeetingCallGrantRejectionReason,
  type MeetingCallDeviceKind,
} from './meeting-call';
// BAL-436 — the in-call SIDE PANEL's CLIENT family (People and Files). ⚠ Deliberately
// separate from `./guest`, which is SERVER-ONLY and must stay out of `AllEvents`.
export {
  MEETING_PANEL_EVENTS,
  type MeetingPanelEventMap,
  type MeetingPanelId,
  type MeetingPanelAdmissionDecision,
  type MeetingPanelDecisionOutcome,
  type MeetingPanelInviteOutcome,
  type MeetingPanelOutcome,
  type MeetingPanelRemovalState,
  type MeetingPanelFileOutcome,
  type MeetingPanelSizeBucket,
  type MeetingPanelMessageOutcome,
  type MeetingPanelReactionEmoji,
} from './meeting-panel';
export {
  TRANSCRIPT_SERVER_EVENTS,
  type TranscriptServerEventMap,
  type TranscriptVenue,
  // BAL-483 — the Batch Processor capture family's three closed-set types.
  type TranscriptCaptureSkipReason,
  type TranscriptCaptureFailureStage,
  type TranscriptCaptureFailureReason,
} from './transcript';
// BAL-473 — the meeting-recording pipeline's SERVER-ONLY family (Daily cloud recording → Mux
// ingest → signed playback). See `./recording` for why: no vendor ids, no vendor error text.
export {
  RECORDING_SERVER_EVENTS,
  type RecordingServerEventMap,
  type RecordingTrigger,
  type RecordingFailureStage,
  type RecordingFailureReason,
} from './recording';
export {
  REVIEW_SERVER_EVENTS,
  type ReviewServerEventMap,
  type ReviewEngagementKind,
  type ReviewWriteProperties,
  // BAL-587 — the client namespace in this same (mixed) file.
  REVIEW_EVENTS,
  type ReviewEventMap,
  type ReviewPromptSurface,
} from './review';
export {
  MEETING_SERVER_EVENTS,
  type MeetingServerEventMap,
  type MeetingBookingContextType,
} from './meeting';
// BAL-649 — SERVER-ONLY: the Call now ring's terminal event. Joins `ServerEvents`, never `AllEvents`.
// BAL-650 — `CALL_NOW_EVENTS` is the CLIENT funding-gate family. Joins `AllEvents`, never `ServerEvents`.
export {
  CALL_NOW_SERVER_EVENTS,
  CALL_NOW_EVENTS,
  type CallNowServerEventMap,
  type CallNowEventMap,
  type CallNowRingOutcome,
  type CallNowFundingGateReason,
  type CallNowFundingGateResolution,
  type CallNowPresence,
  type CallNowSurface,
  type CallNowAbandonStep,
  type CallNowRefusedReason,
} from './call-now';
export {
  GUEST_SERVER_EVENTS,
  type GuestServerEventMap,
  type GuestInviteEntryPoint,
  type GuestJoinMethod,
} from './guest';
export {
  AVAILABILITY_EVENTS,
  type AvailabilityEventMap,
  type AvailabilityConflictResolution,
  AVAILABILITY_SERVER_EVENTS,
  type AvailabilityServerEventMap,
} from './availability';
export {
  BOOKING_EVENTS,
  type BookingEventMap,
  type BookingSource,
  type BookingEntryMode,
  type BookingAbandonStep,
  // BAL-411 CONSIDER item — was absent from this allowlist, unlike its sibling
  // `AvailabilityConflictResolution`.
  type RescheduleProposalOutcome,
  type BookingSessionExpiryStage,
  // BAL-478 — the booking flow's first SERVER family. ⚠ `BookingServerEventMap` joins
  // `ServerEvents` in types.ts, NEVER `AllEvents` — it is server-only.
  BOOKING_SERVER_EVENTS,
  type BookingServerEventMap,
  type BookingFundingBlockReason,
  type BookingFundingArmProperty,
  type BookingFundingMethodProperty,
  type BookingFundingFailureReason,
} from './booking';
// BAL-494 / ADR-1053 — `WORKSPACE_SERVER_EVENTS` is SERVER-ONLY: the switch is decided and
// dispatched entirely in `switchWorkspace()` (apps/web); no browser code ever emits it.
// BAL-496 adds `WORKSPACE_EVENTS` — the CLIENT half, emitted by the sidebar switcher on menu open.
export {
  WORKSPACE_SERVER_EVENTS,
  type WorkspaceServerEventMap,
  WORKSPACE_EVENTS,
  type WorkspaceEventMap,
} from './workspace';
// BAL-431 / ADR-1048 — request-stage shared-file events. THE THREE `_SERVER_` EVENTS ARE
// SERVER-ONLY: `uploader_side`/`viewer_side`/`via_all_audience` are gate-resolved facts (the
// `meeting_files.party` discipline), so none may be emitted client-side. BAL-617 adds the
// CLIENT namespace `REQUEST_FILE_EVENTS` (share dialog + in-app preview).
export {
  REQUEST_FILE_SERVER_EVENTS,
  type RequestFileServerEventMap,
  REQUEST_FILE_EVENTS,
  type RequestFileEventMap,
  REQUEST_FILE_SHARE_ENTRY_POINTS,
  type RequestFileShareEntryPointProp,
  REQUEST_FILE_SHARE_AUDIENCE_CHOICES,
  type RequestFileShareAudienceChoiceProp,
  REQUEST_FILE_PREVIEW_KINDS,
  type RequestFilePreviewKindProp,
  REQUEST_FILE_PREVIEW_SURFACES,
  type RequestFilePreviewSurfaceProp,
  REQUEST_FILE_DOWNLOAD_PURPOSES,
  type RequestFileDownloadPurposeProp,
  REQUEST_FILE_AUDIENCE_TYPES,
  type RequestFileAudienceProp,
  REQUEST_FILE_SIDES,
  type RequestFileSideProp,
  REQUEST_FILE_AUDIENCE_ACTIONS,
  type RequestFileAudienceActionProp,
  REQUEST_FILE_VIEWER_SIDES,
  type RequestFileViewerSideProp,
} from './request-files';
// The request brief's attached documents — server-only, `viewer_side` is gate-resolved.
export {
  REQUEST_DOCUMENT_SERVER_EVENTS,
  type RequestDocumentServerEventMap,
} from './request-documents';
// BAL-495 / ADR-1053 — the nav registry's CLIENT event, shared by the sidebar today and by
// BAL-501's bottom tabs / BAL-503's ⌘K palette later. `NAV_ITEM_KEYS` / `NAV_SURFACES` are the
// canonical tuples `apps/web`'s `nav-registry.ts` derives its `NavItemKey` type from.
export {
  NAV_EVENTS,
  type NavEventMap,
  NAV_ITEM_KEYS,
  type NavItemKey,
  NAV_SURFACES,
  type NavSurface,
  // BAL-636 — the top-nav call pill's source vocabulary and shared event properties.
  NAV_CALL_SOURCES,
  type NavCallSource,
  type NavCallEventBase,
} from './nav';
// BAL-502 / ADR-1053 — the public marketing chrome's CLIENT event family. Deliberately
// separate from `./nav`, which is the DASHBOARD nav registry's server-resolved family.
export {
  MARKETING_EVENTS,
  type MarketingEventMap,
  MARKETING_NAV_LINKS,
  type MarketingNavLink,
  MARKETING_SURFACES,
  type MarketingSurface,
} from './marketing';
// BAL-493 — the marketing HOME PAGE's CLIENT event family. Deliberately separate from
// `./marketing`, which is the marketing CHROME's family: widening its pinned `MARKETING_SURFACES`
// tuple with page sections would retroactively change what a historical
// `marketing_nav_clicked{surface}` means.
export {
  MARKETING_HOME_EVENTS,
  type MarketingHomeEventMap,
  MARKETING_HOME_SECTIONS,
  type MarketingHomeSection,
  MARKETING_HOME_CTA_PLACEMENTS,
  type MarketingHomeCtaPlacement,
  MARKETING_HOME_BENCH_ROWS,
  type MarketingHomeBenchRow,
  MARKETING_HOME_PRODUCT_SOURCES,
  type MarketingHomeProductSource,
  MARKETING_HOME_SPOTLIGHT_ACTIONS,
  type MarketingHomeSpotlightAction,
  // BAL-582 — the dual-intent hero's mode/source/seed-target vocabularies. Type-only: no value
  // tuple exists for these (see marketing-home.ts's docblock), so nothing to re-export as a value.
  type MarketingHomeHeroMode,
  type MarketingHomeHeroModeSource,
  type MarketingHomeProjectSeedTarget,
  type MarketingHomeProjectCtaSource,
  type MarketingHomeVersion,
  type MarketingHomeTestimonialControl,
} from './marketing-home';
// BAL-716 — the marketing CONTENT PAGES' CLIENT event family (`/how-it-works`, `/for-experts`,
// `/pricing`). Deliberately separate from `./marketing-home`, whose pinned tuples are typed against
// the home page's own sections.
export {
  MARKETING_PAGE_EVENTS,
  type MarketingPageEventMap,
  MARKETING_PAGES,
  type MarketingPage,
  MARKETING_PAGE_CTA_PLACEMENTS,
  type MarketingPageCtaPlacement,
  // Type-only vocabulary: nothing iterates it, so no value tuple exists to re-export.
  type MarketingPageMode,
  type MarketingPageContactOutcome,
} from './marketing-pages';
// BAL-681 — the legal documents' CLIENT event family.
export { LEGAL_EVENTS, type LegalEventMap, type LegalAnalyticsDocument } from './legal';
// BAL-503 — the client Settings surface's CLIENT event family + canonical section tuple.
// Deliberately separate from `NAV_EVENTS` (see `./settings.ts`'s header comment).
export {
  SETTINGS_EVENTS,
  type SettingsEventMap,
  SETTINGS_SECTIONS,
  type SettingsSection,
} from './settings';
// BAL-500 / ADR-1053 — the ⌘K command palette's CLIENT event family. Navigation is measured by
// the already-shipped `nav_item_clicked` (`surface: 'command_palette'`); see the module docblock.
export {
  COMMAND_PALETTE_EVENTS,
  type CommandPaletteEventMap,
  COMMAND_PALETTE_OPEN_METHODS,
  type CommandPaletteOpenMethod,
  COMMAND_PALETTE_ACTION_TYPES,
  type CommandPaletteActionType,
} from './command-palette';
// BAL-597 — the public help centre's CLIENT event family. `comment` is the first free-text
// PostHog property; see the module docblock.
export {
  HELP_EVENTS,
  type HelpEventMap,
  HELP_AUDIENCES,
  type HelpAudience,
  HELP_ARTICLE_SOURCES,
  type HelpArticleSource,
  HELP_FEEDBACK_COMMENT_MAX,
} from './help';
// BAL-529 §D — the Stripe redirect-return family's CLIENT event + its two canonical vocabulary
// tuples (surface, unbound reason). Deliberately NOT folded into `./settings` — see this
// module's own header for why.
export {
  STRIPE_REDIRECT_EVENTS,
  type StripeRedirectEventMap,
  STRIPE_REDIRECT_SURFACES,
  type StripeRedirectSurface,
  STRIPE_REDIRECT_UNBOUND_REASONS,
  type StripeRedirectUnboundReason,
} from './stripe-redirect';
// BAL-551 — the admin lookup surface's CLIENT event family (one search box across entity types).
export {
  ADMIN_LOOKUP_EVENTS,
  type AdminLookupEventMap,
  type AdminLookupMatchedBy,
} from './admin-lookup';
// BAL-549 — the admin expert-applications surface's CLIENT event family (throughput and wait
// times for the application funnel).
export {
  ADMIN_APPLICATIONS_EVENTS,
  type AdminApplicationsEventMap,
  type AdminApplicationDecision,
} from './admin-applications';
// BAL-589 — the "Convert a case to a project" AI brief's CLIENT event family. Deliberately its
// own `case_brief_*` namespace, not folded into `PROJECT_EVENTS`'s `PROJECT_AI_*` family — see
// this module's own header for why.
export { CASE_BRIEF_EVENTS, type CaseBriefEventMap } from './case-brief';
// BAL-705 — message-first cases. `CASE_MESSAGING_EVENTS` is the CLIENT family and joins
// `AllEvents`; `CASE_MESSAGING_SERVER_EVENTS` is SERVER-ONLY and joins `ServerEvents`, never
// `AllEvents`.
export {
  CASE_MESSAGING_EVENTS,
  CASE_MESSAGING_SERVER_EVENTS,
  type CaseMessagingEventMap,
  type CaseMessagingServerEventMap,
  type ExpertMessageComposerSource,
} from './case-messaging';
