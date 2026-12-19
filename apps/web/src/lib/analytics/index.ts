// Re-export from shared analytics package.
// Keeps existing @/lib/analytics imports working across the web app.
export {
  initAnalytics,
  analytics,
  track,
  // BAL-529 §A — the browser-side analytics error reporter seam. Installed by
  // `PostHogProvider` with a Sentry-backed reporter before `initAnalytics()` runs.
  setAnalyticsErrorReporter,
  // BAL-556 — keeps Session Replay off staff surfaces across client-side navigation. Driven by
  // `SessionReplayRouteGuard`.
  syncSessionReplayToRoute,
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
  /** BAL-283 — the canonical `['header','rail','nudge']` tuple the Zod enums derive from. */
  CONVERSATION_CALL_SURFACES,
  /** BAL-616 — the client call route tuple (`in_place` | `profile`). */
  CONVERSATION_CALL_ROUTES,
  PROJECTS_INBOX_EVENTS,
  BILLING_EVENTS,
  ADMIN_ENGAGEMENTS_EVENTS,
  ENGAGEMENT_EVENTS,
  DOMAIN_JOIN_EVENTS,
  /** BAL-684 — the Members card's CLIENT list-viewed event. `PARTY_MEMBERS_SERVER_EVENTS` is server-only. */
  PARTY_MEMBERS_EVENTS,
  /** BAL-689 — the invite composer's CLIENT inline-refusal event. `PARTY_INVITE_SERVER_EVENTS` is server-only. */
  PARTY_INVITE_EVENTS,
  EXPERT_AGENCY_EVENTS,
  ONBOARDING_REMINDER_EVENTS,
  CREDIT_EVENTS,
  PROMO_EVENTS,
  SESSION_EVENTS,
  CASE_BILLING_EVENTS,
  RECAP_EVENTS,
  END_OF_CALL_EVENTS,
  /** BAL-587 — the in-app rating card's client event. */
  REVIEW_EVENTS,
  /** BAL-617 — the request-file share dialog + preview CLIENT family. */
  REQUEST_FILE_EVENTS,
  REQUEST_FILE_SHARE_ENTRY_POINTS,
  REQUEST_FILE_SHARE_AUDIENCE_CHOICES,
  REQUEST_FILE_PREVIEW_KINDS,
  REQUEST_FILE_PREVIEW_SURFACES,
  WALLET_EVENTS,
  SCHEDULE_EVENTS,
  MEETING_CALL_EVENTS,
  /** BAL-436 — the in-call side panel (People and Files). */
  MEETING_PANEL_EVENTS,
  /** Availability CLIENT family — BAL-416's conflict warning + BAL-236's slot picker. */
  AVAILABILITY_EVENTS,
  /** BAL-400 — the case-booking flow. All eight are client events. */
  BOOKING_EVENTS,
  /** BAL-495 — the nav registry's event constant + canonical key/surface tuples. */
  NAV_EVENTS,
  NAV_ITEM_KEYS,
  NAV_SURFACES,
  /** BAL-496 — the switcher's CLIENT event. ⚠ `WORKSPACE_SERVER_EVENTS` must NEVER join this
   *  list — it is server-only. */
  WORKSPACE_EVENTS,
  /** BAL-502 — the marketing chrome's event constant + canonical link/surface tuples. */
  MARKETING_EVENTS,
  MARKETING_NAV_LINKS,
  MARKETING_SURFACES,
  /** BAL-493 — the marketing HOME PAGE's event constant + its five vocabulary tuples. */
  MARKETING_HOME_EVENTS,
  MARKETING_HOME_SECTIONS,
  MARKETING_HOME_CTA_PLACEMENTS,
  MARKETING_HOME_BENCH_ROWS,
  MARKETING_HOME_PRODUCT_SOURCES,
  MARKETING_HOME_SPOTLIGHT_ACTIONS,
  /** BAL-716 — the marketing CONTENT PAGES' event constant + its two vocabulary tuples. */
  MARKETING_PAGE_EVENTS,
  MARKETING_PAGES,
  MARKETING_PAGE_CTA_PLACEMENTS,
  /** BAL-681 — the legal documents' event constant. */
  LEGAL_EVENTS,
  /** BAL-503 — the client Settings surface's event constant + canonical section tuple. */
  SETTINGS_EVENTS,
  SETTINGS_SECTIONS,
  /** BAL-500 — the ⌘K command palette's event constant + canonical method/type tuples. */
  COMMAND_PALETTE_EVENTS,
  COMMAND_PALETTE_OPEN_METHODS,
  COMMAND_PALETTE_ACTION_TYPES,
  /** BAL-619 — the notification bell's arrival toast / panel event constants. */
  NOTIFICATION_EVENTS,
  /** BAL-597 — the public help centre's event constant, vocabulary tuples and comment cap. */
  HELP_EVENTS,
  HELP_AUDIENCES,
  HELP_ARTICLE_SOURCES,
  HELP_FEEDBACK_COMMENT_MAX,
  /** BAL-529 §D — the Stripe redirect-return family's event constant + its two vocabularies. */
  STRIPE_REDIRECT_EVENTS,
  STRIPE_REDIRECT_SURFACES,
  STRIPE_REDIRECT_UNBOUND_REASONS,
  /** BAL-551 — the admin lookup surface's event constant (one search box across entity types). */
  ADMIN_LOOKUP_EVENTS,
  /** BAL-548 / ADR-1055 — the admin pending-actions queue's event constant. */
  ADMIN_ALERTS_EVENTS,
  /** BAL-549 — the admin expert-applications surface's event constant. */
  ADMIN_APPLICATIONS_EVENTS,
  /** BAL-550 — the `/admin/health/capture` lens's event constant. */
  ADMIN_CAPTURE_HEALTH_EVENTS,
  /**
   * BAL-566 — the dashboard "Up next" card's event constant. Fix round 1 (F12) removed the three
   * vocabulary-tuple re-exports (`DASHBOARD_UP_NEXT_MEETING_TYPES`/`_TARGETS`/`_ROW_STATES`):
   * nothing imports them from `@/lib/analytics` — every real call site (`select-up-next-rows.ts`,
   * `up-next-card.tsx`) imports `DASHBOARD_UP_NEXT_MEETING_TYPES` directly from
   * `@balo/analytics/events`, and `apps/web/src/test/setup.ts`'s analytics mock only re-exports
   * `DASHBOARD_EVENTS` from this module too.
   */
  DASHBOARD_EVENTS,
  /**
   * BAL-616 — the Up next click's `surface` tuple (`dashboard` | `request_thread`), re-exported
   * because the request page header's Join reports through this event too.
   */
  DASHBOARD_UP_NEXT_SURFACES,
  /** BAL-589 — the "Convert a case to a project" AI brief's event constant. */
  CASE_BRIEF_EVENTS,
  /** BAL-650 — the Call now funding gate's CLIENT event constant. */
  CALL_NOW_EVENTS,
  /** BAL-705 — the message composer's CLIENT event constant. `CASE_MESSAGING_SERVER_EVENTS` is server-only. */
  CASE_MESSAGING_EVENTS,
  /** BAL-695 — the contact's action click. `PROPOSAL_SHARING_SERVER_EVENTS` is server-only. */
  PROPOSAL_SHARING_EVENTS,
} from '@balo/analytics/client';

export type {
  AllEvents,
  EventName,
  // BAL-529 §A — the reporter callback signature `PostHogProvider` implements.
  AnalyticsErrorReporter,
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
  SearchClearableFacet,
  ConversationCallRoute,
  ConversationProposalSurface,
  ConversationProposalCta,
  ProjectsInboxEventMap,
  ProjectsInboxLens,
  ProjectsInboxFilter,
  AdminEngagementsFilter,
  MeetingCallLayout,
  MeetingCallLayoutSource,
  MeetingCallLeaveReason,
  MeetingCallGrantRejectionReason,
  MeetingCallDeviceKind,
  /** BAL-436 — the side panel's outcome vocabularies, named by the panel and its actions. */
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
  /** BAL-421 — annotates the case surface's client action handlers. */
  CaseSurfaceAction,
  /**
   * BAL-567 — annotate the `/cases` index's client islands. Types only, following BAL-566's F12
   * ruling: the two runtime tuples (`CASES_INDEX_TARGETS`, `CASES_INDEX_CARD_STATES`) are NOT
   * re-exported here — a call site that needs the values imports them straight from
   * `@balo/analytics/events`.
   */
  CasesIndexTarget,
  CasesIndexCardState,
  CasesIndexWorkspaceType,
  /** BAL-416 — the time-off conflict warning's client outcome vocabulary. */
  AvailabilityConflictResolution,
  /** BAL-400 — the case-booking flow's client vocabulary. */
  BookingEventMap,
  BookingSource,
  BookingEntryMode,
  BookingAbandonStep,
  /** BAL-411 CONSIDER item — the reschedule-proposal answer vocabulary. */
  RescheduleProposalOutcome,
  /** Where a dead credential was caught — before any write, or after the case row existed. */
  BookingSessionExpiryStage,
  BookingFundingArmProperty,
  CreditSurfaceProperty,
  /** BAL-495 — the nav registry's event payload and key/surface vocabularies. */
  NavEventMap,
  NavItemKey,
  NavSurface,
  /** BAL-496 — the workspace switcher's client event payload. */
  WorkspaceEventMap,
  /** BAL-502 — the marketing chrome's event payload and link/surface vocabularies. */
  MarketingEventMap,
  MarketingNavLink,
  MarketingSurface,
  /** BAL-493 — the marketing home page's event payload and its five vocabularies. */
  MarketingHomeEventMap,
  MarketingHomeSection,
  MarketingHomeCtaPlacement,
  MarketingHomeBenchRow,
  MarketingHomeProductSource,
  MarketingHomeSpotlightAction,
  /** BAL-582 — the dual-intent hero's mode/source/seed-target vocabularies. */
  MarketingHomeHeroMode,
  MarketingHomeHeroModeSource,
  MarketingHomeProjectSeedTarget,
  MarketingHomeProjectCtaSource,
  MarketingHomeVersion,
  MarketingHomeTestimonialControl,
  /** BAL-716 — the marketing content pages' event payload and its three vocabularies. */
  MarketingPageEventMap,
  MarketingPage,
  MarketingPageCtaPlacement,
  MarketingPageMode,
  MarketingPageContactOutcome,
  /** BAL-681 — the legal documents' event payload and document vocabulary. */
  LegalEventMap,
  LegalAnalyticsDocument,
  /** BAL-503 — the client Settings surface's event payload and section vocabulary. */
  SettingsEventMap,
  SettingsSection,
  /** BAL-500 — the ⌘K command palette's event payload and method/type vocabularies. */
  CommandPaletteEventMap,
  CommandPaletteOpenMethod,
  CommandPaletteActionType,
  /** BAL-619 — the notification bell's client event payload map. */
  NotificationEventMap,
  /** BAL-597 — the public help centre's event payload and vocabularies. */
  HelpEventMap,
  HelpAudience,
  HelpArticleSource,
  /** BAL-529 §D — the Stripe redirect-return family's event payload and its two vocabularies. */
  StripeRedirectEventMap,
  StripeRedirectSurface,
  StripeRedirectUnboundReason,
  /** BAL-551 — the admin lookup surface's event payload and its matched-by vocabulary. */
  AdminLookupEventMap,
  AdminLookupMatchedBy,
  /** BAL-548 / ADR-1055 — the admin pending-actions queue's event payload and its two
   *  vocabularies. */
  AdminAlertsEventMap,
  AdminAlertAgeBucket,
  AdminAlertQueueFilter,
  /** BAL-549 — the admin expert-applications surface's event payload and its decision vocabulary. */
  AdminApplicationsEventMap,
  AdminApplicationDecision,
  /** BAL-550 — the `/admin/health/capture` lens's event payload and its vocabularies. */
  AdminCaptureHealthEventMap,
  CaptureHealthQueueFilter,
  AdminRedriveKind,
  AdminRedriveOutcome,
  /** BAL-566 — the dashboard "Up next" card's event payload and its three vocabularies. */
  DashboardEventMap,
  DashboardUpNextMeetingType,
  DashboardUpNextTarget,
  DashboardUpNextRowState,
  DashboardUpNextSurface,
  /** BAL-589 — the "Convert a case to a project" AI brief's event payload. */
  CaseBriefEventMap,
  /** BAL-650 — the Call now funding gate's event payload and its two vocabularies. */
  CallNowEventMap,
  CallNowFundingGateReason,
  CallNowFundingGateResolution,
  /** BAL-705 — the message composer's event payload and its `source` vocabulary. */
  CaseMessagingEventMap,
  ExpertMessageComposerSource,
} from '@balo/analytics/client';
