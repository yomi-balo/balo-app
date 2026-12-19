export { initAnalytics, analytics, syncSessionReplayToRoute, shouldSuppressReplay } from './client';
export { track } from './track';
export type { AllEvents, EventName } from '../types';
// BAL-529 §A — the browser-side analytics error reporter seam. The host app installs a
// Sentry-backed reporter; failures with no reporter installed are silently swallowed.
export { setAnalyticsErrorReporter } from './error-reporter';
export type { AnalyticsErrorReporter } from './error-reporter';

// Re-export all event constants and types for consumer convenience
export {
  AUTH_EVENTS,
  ONBOARDING_EVENTS,
  EXPERT_EVENTS,
  EXPERT_SETUP_EVENTS,
  EXPERT_RATE_EVENTS,
  EXPERT_PAYOUT_EVENTS,
  AVATAR_EVENTS,
  PHONE_EVENTS,
  CALENDAR_EVENTS,
  SEARCH_EVENTS,
  SEARCH_CLEARABLE_FACETS,
  EXPERT_PROFILE_EVENTS,
  PROJECT_EVENTS,
  CONVERSATION_EVENTS,
  // BAL-283 (round-1 W10) — ⚠ THE RE-EXPORT ALLOWLIST. The canonical call-surface tuple, so
  // the two BAL-283 Server Actions derive their Zod enum from it instead of hand-writing a
  // sixth copy of `['header','rail','nudge']`.
  CONVERSATION_CALL_SURFACES,
  // BAL-616 — the client call route tuple. ⚠ THE RE-EXPORT ALLOWLIST.
  CONVERSATION_CALL_ROUTES,
  PROJECTS_INBOX_EVENTS,
  BILLING_EVENTS,
  ADMIN_ENGAGEMENTS_EVENTS,
  ENGAGEMENT_EVENTS,
  DOMAIN_JOIN_EVENTS,
  PARTY_MEMBERS_EVENTS,
  PARTY_INVITE_EVENTS,
  EXPERT_AGENCY_EVENTS,
  ONBOARDING_REMINDER_EVENTS,
  CREDIT_EVENTS,
  PROMO_EVENTS,
  SESSION_EVENTS,
  CASE_BILLING_EVENTS,
  RECAP_EVENTS,
  END_OF_CALL_EVENTS,
  // BAL-587 — the in-app rating card's client event. ⚠ THE RE-EXPORT ALLOWLIST. Omitting a
  // name here fails in a DIFFERENT package (`apps/web` cannot import it), not in this one.
  REVIEW_EVENTS,
  // BAL-617 — the request-file share dialog + preview CLIENT family. ⚠ THE RE-EXPORT
  // ALLOWLIST. ⚠ `REQUEST_FILE_SERVER_EVENTS` must NEVER join this list — it is server-only.
  REQUEST_FILE_EVENTS,
  REQUEST_FILE_SHARE_ENTRY_POINTS,
  REQUEST_FILE_SHARE_AUDIENCE_CHOICES,
  REQUEST_FILE_PREVIEW_KINDS,
  REQUEST_FILE_PREVIEW_SURFACES,
  WALLET_EVENTS,
  SCHEDULE_EVENTS,
  MEETING_CALL_EVENTS,
  // BAL-436 — ⚠ THE RE-EXPORT ALLOWLIST. Omitting a name here fails in a DIFFERENT package
  // (`apps/web` cannot import it), not in this one.
  MEETING_PANEL_EVENTS,
  // Availability CLIENT events — BAL-416's conflict warnings AND BAL-236's slot picker.
  // ⚠ `AVAILABILITY_SERVER_EVENTS` must NEVER join this list — it is server-only
  // (exported from '../server' instead).
  AVAILABILITY_EVENTS,
  // BAL-400 — the case-booking flow. ⚠ THE RE-EXPORT ALLOWLIST. Omitting a name here fails in a
  // DIFFERENT package (`apps/web` cannot import it), not in this one.
  BOOKING_EVENTS,
  // BAL-495 — the nav registry's canonical event + key/surface tuples. ⚠ THE RE-EXPORT
  // ALLOWLIST. Omitting a name here fails in a DIFFERENT package (`apps/web` cannot import it).
  NAV_EVENTS,
  NAV_ITEM_KEYS,
  NAV_SURFACES,
  // BAL-636 — the top-nav call pill's source vocabulary.
  NAV_CALL_SOURCES,
  // BAL-496 — the switcher's CLIENT event. ⚠ THE RE-EXPORT ALLOWLIST: omitting a name here
  // fails in a DIFFERENT package (`apps/web` cannot import it), not in this one.
  // ⚠⚠ `WORKSPACE_SERVER_EVENTS` must NEVER join this list — it is server-only and is exported
  // from '../server' instead (cf. the identical warning on `AVAILABILITY_EVENTS` at :44-46).
  WORKSPACE_EVENTS,
  // BAL-502 — the marketing chrome's canonical event + link/surface tuples. ⚠ THE RE-EXPORT
  // ALLOWLIST. Omitting a name here fails in a DIFFERENT package (`apps/web` cannot import it).
  MARKETING_EVENTS,
  MARKETING_NAV_LINKS,
  MARKETING_SURFACES,
  // BAL-493 — the marketing HOME PAGE's event constant + its five vocabulary tuples. ⚠ THE
  // RE-EXPORT ALLOWLIST. Omitting a name here fails in a DIFFERENT package (`apps/web` cannot
  // import it), not in this one.
  MARKETING_HOME_EVENTS,
  MARKETING_HOME_SECTIONS,
  MARKETING_HOME_CTA_PLACEMENTS,
  MARKETING_HOME_BENCH_ROWS,
  MARKETING_HOME_PRODUCT_SOURCES,
  MARKETING_HOME_SPOTLIGHT_ACTIONS,
  // BAL-716 — the marketing CONTENT PAGES' event constant + its two vocabulary tuples. ⚠ THE
  // RE-EXPORT ALLOWLIST: omitting a name here fails in `apps/web`, not in this package.
  MARKETING_PAGE_EVENTS,
  MARKETING_PAGES,
  MARKETING_PAGE_CTA_PLACEMENTS,
  /** BAL-681 — the legal documents' event constant. */
  LEGAL_EVENTS,
  // BAL-503 — the client Settings surface's canonical event + section tuple. ⚠ THE RE-EXPORT
  // ALLOWLIST. Omitting a name here fails in a DIFFERENT package (`apps/web` cannot import it).
  SETTINGS_EVENTS,
  SETTINGS_SECTIONS,
  // BAL-500 — the ⌘K command palette's canonical event + method/type tuples. ⚠ THE RE-EXPORT
  // ALLOWLIST. Omitting a name here fails in a DIFFERENT package (`apps/web` cannot import it).
  COMMAND_PALETTE_EVENTS,
  COMMAND_PALETTE_OPEN_METHODS,
  COMMAND_PALETTE_ACTION_TYPES,
  // BAL-619 — the notification bell's arrival toast / panel event constants.
  NOTIFICATION_EVENTS,
  // BAL-597 — the public help centre's canonical event + vocabulary tuples + comment cap.
  // ⚠ THE RE-EXPORT ALLOWLIST. Omitting a name here fails in a DIFFERENT package.
  HELP_EVENTS,
  HELP_AUDIENCES,
  HELP_ARTICLE_SOURCES,
  HELP_FEEDBACK_COMMENT_MAX,
  // BAL-529 §D — the Stripe redirect-return family's event constant + its two canonical
  // vocabulary tuples. ⚠ THE RE-EXPORT ALLOWLIST. Omitting a name here fails in a DIFFERENT
  // package (`apps/web` cannot import it), not in this one.
  STRIPE_REDIRECT_EVENTS,
  STRIPE_REDIRECT_SURFACES,
  STRIPE_REDIRECT_UNBOUND_REASONS,
  // BAL-551 — the admin lookup surface's event constant. ⚠ THE RE-EXPORT ALLOWLIST. Omitting a
  // name here fails in a DIFFERENT package (`apps/web` cannot import it), not in this one.
  ADMIN_LOOKUP_EVENTS,
  // BAL-548 / ADR-1055 — the admin pending-actions queue's event constant. ⚠ THE RE-EXPORT
  // ALLOWLIST. Omitting a name here fails in a DIFFERENT package (`apps/web` cannot import it).
  ADMIN_ALERTS_EVENTS,
  // BAL-549 — the admin expert-applications surface's event constant. ⚠ THE RE-EXPORT
  // ALLOWLIST. Omitting a name here fails in a DIFFERENT package (`apps/web` cannot import it).
  ADMIN_APPLICATIONS_EVENTS,
  // BAL-550 — the `/admin/health/capture` lens's event constant. ⚠ THE RE-EXPORT ALLOWLIST.
  // Omitting a name here fails in a DIFFERENT package (`apps/web` cannot import it).
  ADMIN_CAPTURE_HEALTH_EVENTS,
  // BAL-566 — the dashboard "Up next" card's event constant + its three vocabulary tuples.
  // ⚠ THE RE-EXPORT ALLOWLIST. Omitting a name here fails in a DIFFERENT package (`apps/web`
  // cannot import it).
  DASHBOARD_EVENTS,
  DASHBOARD_UP_NEXT_MEETING_TYPES,
  DASHBOARD_UP_NEXT_TARGETS,
  DASHBOARD_UP_NEXT_ROW_STATES,
  // BAL-616 — which surface sent an Up next click (the card or the request thread header).
  DASHBOARD_UP_NEXT_SURFACES,
  DASHBOARD_YOUR_MOVE_CARD_KINDS,
  DASHBOARD_YOUR_MOVE_CHIPS,
  DASHBOARD_YOUR_MOVE_TARGETS,
  // BAL-567 — the `/cases` index's two vocabulary tuples. Its EVENTS ride the already-exported
  // `RECAP_EVENTS` (see the registration note on `CASE_ACTION_CLICKED`), so only the tuples are
  // new here. ⚠ THE RE-EXPORT ALLOWLIST. Omitting a name here fails in a DIFFERENT package
  // (`apps/web` cannot import it), not in this one.
  CASES_INDEX_TARGETS,
  CASES_INDEX_CARD_STATES,
  // BAL-589 — the "Convert a case to a project" AI brief's event constant. ⚠ THE RE-EXPORT
  // ALLOWLIST. Omitting a name here fails in a DIFFERENT package (`apps/web` cannot import it),
  // not in this one.
  CASE_BRIEF_EVENTS,
  // BAL-650 — the Call now funding gate's CLIENT event constant. ⚠ THE RE-EXPORT ALLOWLIST.
  // Omitting a name here fails in a DIFFERENT package (`apps/web` cannot import it), not in this
  // one. ⚠ `CALL_NOW_SERVER_EVENTS` must NEVER join this list — it is server-only.
  CALL_NOW_EVENTS,
  // BAL-705 — the message composer's CLIENT event constant. ⚠ THE RE-EXPORT ALLOWLIST. ⚠
  // `CASE_MESSAGING_SERVER_EVENTS` must NEVER join this list — it is server-only.
  CASE_MESSAGING_EVENTS,
  // BAL-695 — the contact's action click. ⚠ THE RE-EXPORT ALLOWLIST. ⚠
  // `PROPOSAL_SHARING_SERVER_EVENTS` must NEVER join this list — it is server-only.
  PROPOSAL_SHARING_EVENTS,
} from '../events';

export type {
  AuthEventMap,
  AuthMethod,
  OnboardingEventMap,
  OnboardingStepName,
  ExpertEventMap,
  ExpertStepName,
  DraftFlushOutcome,
  ExpertSetupEventMap,
  ExpertRateEventMap,
  ExpertPayoutEventMap,
  AvatarEventMap,
  PhoneEventMap,
  CalendarEventMap,
  SearchEventMap,
  SearchClearableFacet,
  ExpertProfileEventMap,
  ExpertProfileSection,
  ExpertProfileCta,
  ExpertProfileLinkSurface,
  ProfileViewport,
  ProjectEventMap,
  ProjectEntryMethod,
  ProjectStep,
  ConversationEventMap,
  ConversationLens,
  ConversationThreadSelectMethod,
  ConversationFilesSurface,
  ConversationCallSurface,
  ConversationCallRoute,
  ConversationProposalSurface,
  ConversationProposalCta,
  ProjectsInboxEventMap,
  ProjectsInboxLens,
  ProjectsInboxFilter,
  BillingEventMap,
  AdminEngagementsEventMap,
  AdminEngagementsFilter,
  EngagementEventMap,
  DomainJoinEventMap,
  PartyMembersEventMap,
  PartyInviteEventMap,
  ExpertAgencyEventMap,
  ExpertAgencyOutcome,
  OnboardingReminderEventMap,
  OnboardingReminderDomainClass,
  CreditEventMap,
  CreditSurfaceProperty,
  PromoEventMap,
  SessionEventMap,
  CaseBillingEventMap,
  WalletEventMap,
  WalletLens,
  WalletRestingStateName,
  ScheduleEventMap,
  MeetingCallEventMap,
  MeetingCallLayout,
  MeetingCallLayoutSource,
  MeetingCallLeaveReason,
  MeetingCallGrantRejectionReason,
  MeetingCallDeviceKind,
  // BAL-436 — the side panel's client family.
  MeetingPanelEventMap,
  MeetingPanelId,
  MeetingPanelAdmissionDecision,
  MeetingPanelDecisionOutcome,
  MeetingPanelInviteOutcome,
  MeetingPanelOutcome,
  MeetingPanelRemovalState,
  MeetingPanelFileOutcome,
  MeetingPanelSizeBucket,
  MeetingPanelMessageOutcome,
  MeetingPanelReactionEmoji,
  // BAL-421 — the case surface's client islands annotate their action props with this.
  // ⚠ THE FIRST `Recap*`-FAMILY TYPE IN THIS LIST: `RECAP_EVENTS` was already exported as a
  // VALUE above, but no recap TYPE was, so a client component could not name one. Neither
  // this package nor `apps/web`'s barrel has a check that would have flagged the omission —
  // it surfaces only as an unresolved import in whichever app tries to use it.
  CaseSurfaceAction,
  // BAL-567 — the `/cases` index's client vocabularies. The index shell and its card islands
  // annotate their props with these.
  CasesIndexTarget,
  CasesIndexCardState,
  CasesIndexWorkspaceType,
  // Availability CLIENT family — BAL-416's conflict warnings AND BAL-236's slot picker.
  AvailabilityEventMap,
  AvailabilityConflictResolution,
  // BAL-400 — the case-booking flow's client vocabulary.
  BookingEventMap,
  BookingSource,
  BookingEntryMode,
  BookingAbandonStep,
  // BAL-411 CONSIDER item — the reschedule-proposal answer vocabulary.
  RescheduleProposalOutcome,
  // Where a dead credential was caught — before any write, or after the case row existed.
  BookingSessionExpiryStage,
  BookingFundingArmProperty,
  // BAL-495 — the nav registry's event payload and key/surface vocabularies.
  NavEventMap,
  NavItemKey,
  NavSurface,
  // BAL-636 — the top-nav call pill's source vocabulary and shared event properties.
  NavCallSource,
  NavCallEventBase,
  // BAL-496 — the workspace switcher's client event payload.
  WorkspaceEventMap,
  // BAL-502 — the marketing chrome's event payload and link/surface vocabularies.
  MarketingEventMap,
  MarketingNavLink,
  MarketingSurface,
  // BAL-493 — the marketing home page's event payload and its five vocabularies.
  MarketingHomeEventMap,
  MarketingHomeSection,
  MarketingHomeCtaPlacement,
  MarketingHomeBenchRow,
  MarketingHomeProductSource,
  MarketingHomeSpotlightAction,
  // BAL-582 — the dual-intent hero's mode/source/seed-target vocabularies.
  MarketingHomeHeroMode,
  MarketingHomeHeroModeSource,
  MarketingHomeProjectSeedTarget,
  MarketingHomeProjectCtaSource,
  MarketingHomeVersion,
  MarketingHomeTestimonialControl,
  // BAL-716 — the marketing content pages' event payload and its three vocabularies.
  MarketingPageEventMap,
  MarketingPage,
  MarketingPageCtaPlacement,
  MarketingPageMode,
  MarketingPageContactOutcome,
  // BAL-681 — the legal documents' event payload and document vocabulary.
  LegalEventMap,
  LegalAnalyticsDocument,
  // BAL-503 — the client Settings surface's event payload and section vocabulary.
  SettingsEventMap,
  SettingsSection,
  // BAL-500 — the ⌘K command palette's event payload and method/type vocabularies.
  CommandPaletteEventMap,
  CommandPaletteOpenMethod,
  CommandPaletteActionType,
  // BAL-619 — the notification bell's client event payload map.
  NotificationEventMap,
  // BAL-597 — the public help centre's event payload and vocabularies.
  HelpEventMap,
  HelpAudience,
  HelpArticleSource,
  // BAL-529 §D — the Stripe redirect-return family's event payload and its two vocabularies.
  StripeRedirectEventMap,
  StripeRedirectSurface,
  StripeRedirectUnboundReason,
  // BAL-551 — the admin lookup surface's event payload and its matched-by vocabulary.
  AdminLookupEventMap,
  AdminLookupMatchedBy,
  // BAL-548 / ADR-1055 — the admin pending-actions queue's event payload and its two
  // vocabularies.
  AdminAlertsEventMap,
  AdminAlertAgeBucket,
  AdminAlertQueueFilter,
  // BAL-549 — the admin expert-applications surface's event payload and its decision vocabulary.
  AdminApplicationsEventMap,
  AdminApplicationDecision,
  // BAL-550 — the `/admin/health/capture` lens's event payload and its vocabularies.
  AdminCaptureHealthEventMap,
  CaptureHealthQueueFilter,
  AdminRedriveKind,
  AdminRedriveOutcome,
  // BAL-566 — the dashboard "Up next" card's event payload and its three vocabularies.
  DashboardEventMap,
  DashboardUpNextMeetingType,
  DashboardUpNextTarget,
  DashboardUpNextRowState,
  DashboardUpNextSurface,
  // BAL-589 — the "Convert a case to a project" AI brief's event payload.
  CaseBriefEventMap,
  // BAL-650 — the Call now funding gate's event payload and its two vocabularies.
  CallNowEventMap,
  CallNowFundingGateReason,
  CallNowFundingGateResolution,
  // BAL-705 — the message composer's event payload and its `source` vocabulary.
  CaseMessagingEventMap,
  ExpertMessageComposerSource,
  // BAL-695 — the contact's action click payload.
  ProposalSharingEventMap,
} from '../events';
