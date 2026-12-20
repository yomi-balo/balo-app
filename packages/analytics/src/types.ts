import type { AuthEventMap, AuthServerEventMap } from './events/auth';
import type { OnboardingEventMap } from './events/onboarding';
import type { ExpertEventMap, ExpertServerEventMap } from './events/expert';
import type { ExpertSetupEventMap, ExpertSetupServerEventMap } from './events/expert-setup';
import type { ExpertRateEventMap } from './events/expert-rate';
import type { ExpertPayoutEventMap, ExpertPayoutServerEventMap } from './events/expert-payouts';
import type { AvatarEventMap } from './events/avatar';
import type { PhoneEventMap } from './events/phone';
import type { CalendarEventMap, CalendarServerEventMap } from './events/calendar';
import type {
  NotificationServerEventMap,
  NotificationEventMap,
  ReminderServerEventMap,
} from './events/notifications';
import type { SearchEventMap, SearchServerEventMap } from './events/search';
import type { ExpertProfileEventMap } from './events/expert-profile';
import type { ProjectEventMap, ProjectServerEventMap } from './events/project';
import type { ConversationEventMap } from './events/conversation';
import type { ProjectsInboxEventMap } from './events/projects-inbox';
import type { BillingEventMap, BillingServerEventMap } from './events/billing';
import type { PartyDomainServerEventMap } from './events/party-domains';
import type { AdminCompanyServerEventMap } from './events/admin-company';
import type { AdminHomeFeaturingServerEventMap } from './events/admin-home-featuring';
import type { InboundEmailServerEventMap } from './events/inbound-email';
import type { AdminPartyOwnershipServerEventMap } from './events/admin-party-ownership';
import type { AdminExpertIdentityServerEventMap } from './events/admin-expert-identity';
import type {
  ProposalSharingEventMap,
  ProposalSharingServerEventMap,
} from './events/proposal-sharing';
import type { ClientSetupServerEventMap } from './events/client-setup';
import type { CompanyServerEventMap } from './events/company';
import type { SignupDomainServerEventMap } from './events/signup-domain';
import type { OrgIntentServerEventMap } from './events/org-intent';
import type { PartyJoinServerEventMap } from './events/party-join';
import type { EngagementServerEventMap, EngagementEventMap } from './events/engagement';
import type { AdminEngagementsEventMap } from './events/admin-engagements';
import type { AdminAlertsEventMap } from './events/admin-alerts';
import type { AdminCaptureHealthEventMap } from './events/admin-capture-health';
import type { DomainJoinEventMap } from './events/domain-join';
import type { PartyMembersEventMap, PartyMembersServerEventMap } from './events/party-members';
import type { PartyInviteEventMap, PartyInviteServerEventMap } from './events/party-invites';
import type { ExpertAgencyEventMap } from './events/expert-agency';
import type {
  OnboardingReminderEventMap,
  OnboardingReminderServerEventMap,
} from './events/onboarding-reminder';
import type { CreditEventMap, CreditServerEventMap } from './events/credit';
import type { PromoServerEventMap, PromoEventMap } from './events/promo';
import type { TaxServerEventMap } from './events/tax';
import type { SessionEventMap, SessionServerEventMap } from './events/session';
import type { CaseBillingEventMap, CaseBillingServerEventMap } from './events/case-billing';
import type { RecapEventMap, RecapServerEventMap } from './events/recap';
import type { EndOfCallEventMap, EndOfCallServerEventMap } from './events/end-of-call';
import type { ActionItemServerEventMap } from './events/action-item';
import type { WalletEventMap } from './events/wallet';
import type { ScheduleEventMap } from './events/schedule';
import type { MeetingCallEventMap } from './events/meeting-call';
import type { MeetingPanelEventMap } from './events/meeting-panel';
import type { TranscriptServerEventMap } from './events/transcript';
import type { RecordingServerEventMap } from './events/recording';
import type { ReviewServerEventMap, ReviewEventMap } from './events/review';
import type { MeetingServerEventMap } from './events/meeting';
import type { GuestServerEventMap } from './events/guest';
import type { CallNowEventMap, CallNowServerEventMap } from './events/call-now';
import type { CaseMessagingEventMap, CaseMessagingServerEventMap } from './events/case-messaging';
import type { AvailabilityEventMap, AvailabilityServerEventMap } from './events/availability';
import type { BookingEventMap, BookingServerEventMap } from './events/booking';
import type { WorkspaceEventMap, WorkspaceServerEventMap } from './events/workspace';
import type { RequestFileServerEventMap, RequestFileEventMap } from './events/request-files';
import type { RequestDocumentServerEventMap } from './events/request-documents';
import type { NavEventMap } from './events/nav';
import type { MarketingEventMap } from './events/marketing';
import type { MarketingHomeEventMap } from './events/marketing-home';
import type { MarketingPageEventMap } from './events/marketing-pages';
import type { LegalEventMap } from './events/legal';
import type { SettingsEventMap } from './events/settings';
import type { CommandPaletteEventMap } from './events/command-palette';
import type { HelpEventMap } from './events/help';
import type { StripeRedirectEventMap } from './events/stripe-redirect';
import type { AdminLookupEventMap } from './events/admin-lookup';
import type { AdminApplicationsEventMap } from './events/admin-applications';
import type { DashboardEventMap } from './events/dashboard';
import type { CaseBriefEventMap } from './events/case-brief';

/** Union of all client-side (browser) event maps. */
export type AllEvents = AuthEventMap &
  OnboardingEventMap &
  ExpertEventMap &
  ExpertSetupEventMap &
  ExpertRateEventMap &
  ExpertPayoutEventMap &
  AvatarEventMap &
  PhoneEventMap &
  CalendarEventMap &
  SearchEventMap &
  ExpertProfileEventMap &
  ProjectEventMap &
  ConversationEventMap &
  ProjectsInboxEventMap &
  BillingEventMap &
  AdminEngagementsEventMap &
  EngagementEventMap &
  DomainJoinEventMap &
  PartyMembersEventMap &
  PartyInviteEventMap &
  ExpertAgencyEventMap &
  OnboardingReminderEventMap &
  CreditEventMap &
  PromoEventMap &
  SessionEventMap &
  CaseBillingEventMap &
  RecapEventMap &
  EndOfCallEventMap &
  WalletEventMap &
  ScheduleEventMap &
  // BAL-435 — the in-call surface. ⚠ CLIENT family; `MeetingServerEventMap` stays server-only.
  MeetingCallEventMap &
  // BAL-436 — the in-call side panel. ⚠ CLIENT family; `GuestServerEventMap` stays server-only.
  MeetingPanelEventMap &
  // Availability CLIENT family — BAL-416's time-off conflict warnings PLUS BAL-236's
  // slot-picker events. One map, two tickets; see `./events/availability.ts`.
  AvailabilityEventMap &
  // BAL-400 — the case-booking flow CLIENT family. ⚠ `BookingServerEventMap` (BAL-478) stays in
  // `ServerEvents` below; the two must never cross.
  BookingEventMap &
  // BAL-496 — the workspace switcher's CLIENT family. ⚠ `WorkspaceServerEventMap` stays in
  // `ServerEvents` below; the two must never cross.
  WorkspaceEventMap &
  // BAL-495 — the nav registry's CLIENT family. `useNavItemTracking` (apps/web) is the ONE
  // dispatch point.
  NavEventMap &
  // BAL-502 — the public marketing chrome's CLIENT family. `useMarketingTracking` (apps/web)
  // is the ONE dispatch point.
  MarketingEventMap &
  // BAL-493 — the marketing HOME PAGE's CLIENT family. `useMarketingHomeTracking` (apps/web) is
  // the ONE dispatch point; no island calls `track()` directly.
  MarketingHomeEventMap &
  // BAL-716 — the marketing CONTENT PAGES' CLIENT family. `useMarketingPageTracking` (apps/web) is
  // the ONE dispatch point; no island calls `track()` directly.
  MarketingPageEventMap &
  // BAL-681 — the legal documents' CLIENT family: PDF downloads and the sign-in consent line.
  LegalEventMap &
  // BAL-503 — the client Settings surface's CLIENT family. `SettingsSectionNav` (apps/web)
  // is the ONE dispatch point. Deliberately separate from `NavEventMap`.
  SettingsEventMap &
  // BAL-500 — the ⌘K command palette's CLIENT family. `'navigate'` is deliberately absent; see
  // `./events/command-palette.ts`.
  CommandPaletteEventMap &
  // BAL-619 — the notification bell's arrival toast / panel CLIENT family; see
  // `./events/notifications.ts`.
  NotificationEventMap &
  // BAL-597 — the public help centre's CLIENT family. `comment` is the first free-text property;
  // see `./events/help.ts`.
  HelpEventMap &
  // BAL-529 §D — the Stripe redirect-return family. `useSetupIntentRedirectReturn` (apps/web)
  // is the ONE dispatch point; no other module calls `track()` with this event.
  StripeRedirectEventMap &
  // BAL-551 — the admin lookup surface's CLIENT family. Both events are browser-emitted; there
  // is no server family, so nothing here joins `ServerEvents` below.
  AdminLookupEventMap &
  // BAL-548 / ADR-1055 — the admin pending-actions queue's CLIENT family. `AdminQueueAnalytics`
  // and `AlertRow` (apps/web) are the dispatch points; no server events (see the family's own
  // header).
  AdminAlertsEventMap &
  // BAL-549 — the admin expert-applications surface's CLIENT family. Both events are
  // browser-emitted; there is no server family.
  AdminApplicationsEventMap &
  // BAL-550 — the `/admin/health/capture` lens's CLIENT family. `CaptureHealthAnalytics` and
  // `RedriveSheet` (apps/web) are the dispatch points; no server events (see the family's own
  // header).
  AdminCaptureHealthEventMap &
  // BAL-566 — the dashboard "Up next" card's CLIENT family. `UpNextCard` (apps/web) is the ONE
  // dispatch point; no server events (read-only surface).
  DashboardEventMap &
  // BAL-587 — the in-app rating card's CLIENT family. `EngagementRatingCard` (apps/web) is the
  // ONE dispatch point. `ReviewServerEventMap` (the write/nudge events) stays in `ServerEvents`
  // below; the two must never cross.
  ReviewEventMap &
  // BAL-589 — the "Convert a case to a project" AI brief's CLIENT family. `useCaseBriefFlow`
  // (apps/web) is the ONE dispatch point; no server events (see the family's own header).
  CaseBriefEventMap &
  // BAL-617 — the request-file share dialog + in-app preview CLIENT family.
  // `RequestFileServerEventMap` stays in `ServerEvents` below; the two must never cross.
  RequestFileEventMap &
  // BAL-650 — the Call now funding gate's CLIENT family. `CallNowServerEventMap` stays in
  // `ServerEvents` below; the two must never cross.
  CallNowEventMap &
  // BAL-705 — the message composer's CLIENT family. `CaseMessagingServerEventMap` stays in
  // `ServerEvents` below; the two must never cross.
  CaseMessagingEventMap &
  // BAL-695 — the contact's action click. ⚠ CLIENT family; `ProposalSharingServerEventMap`
  // stays in `ServerEvents` below.
  ProposalSharingEventMap;

export type EventName = keyof AllEvents;

/** Union of all server-side event maps. */
export type ServerEvents = ExpertServerEventMap &
  ExpertPayoutServerEventMap &
  NotificationServerEventMap &
  ReminderServerEventMap &
  CalendarServerEventMap &
  SearchServerEventMap &
  ProjectServerEventMap &
  BillingServerEventMap &
  PartyDomainServerEventMap &
  PartyMembersServerEventMap &
  PartyInviteServerEventMap &
  AdminCompanyServerEventMap &
  AdminHomeFeaturingServerEventMap &
  // BAL-697 — SERVER-ONLY: apps/api's inbound reply webhook; absent from `AllEvents`.
  InboundEmailServerEventMap &
  AdminPartyOwnershipServerEventMap &
  AdminExpertIdentityServerEventMap &
  // BAL-694 / BAL-695 — SERVER-ONLY: deliberately absent from `AllEvents` (its client
  // counterpart is `ProposalSharingEventMap`).
  ProposalSharingServerEventMap &
  ClientSetupServerEventMap &
  // BAL-712 — SERVER-ONLY: every country write is a Server Action or repository-backed flow.
  CompanyServerEventMap &
  PartyJoinServerEventMap &
  SignupDomainServerEventMap &
  OrgIntentServerEventMap &
  EngagementServerEventMap &
  AuthServerEventMap &
  OnboardingReminderServerEventMap &
  CreditServerEventMap &
  // BAL-714 — SERVER-ONLY: tax document numbering happens in the API issuer job.
  TaxServerEventMap &
  PromoServerEventMap &
  SessionServerEventMap &
  CaseBillingServerEventMap &
  RecapServerEventMap &
  ActionItemServerEventMap &
  TranscriptServerEventMap &
  ReviewServerEventMap &
  // BAL-129 — SERVER-ONLY: deliberately absent from `AllEvents` above.
  MeetingServerEventMap &
  // BAL-408 — SERVER-ONLY for the same reason: every producer is an `apps/api` route or the
  // `apps/web` `/join/[token]` RSC. Deliberately absent from `AllEvents`.
  GuestServerEventMap &
  EndOfCallServerEventMap &
  // BAL-416 — the MOVED BAL-235 date-override events (server-side, home changed only).
  AvailabilityServerEventMap &
  // BAL-414 (D7) — SERVER-ONLY: both origins (the API credential-break/repair triggers and
  // the web dashboard read path, an `import 'server-only'` RSC) are server contexts.
  // Deliberately absent from `AllEvents`.
  ExpertSetupServerEventMap &
  // BAL-473 — SERVER-ONLY: deliberately absent from `AllEvents` above. Every producer is an
  // `apps/api` webhook arm or BullMQ job; there is no acting human on any of these paths.
  RecordingServerEventMap &
  // BAL-494 — SERVER-ONLY: deliberately absent from `AllEvents` above. `switchWorkspace()`
  // (apps/web, `import 'server-only'`) is the ONE dispatch point; no browser code emits it.
  WorkspaceServerEventMap &
  // BAL-431 / ADR-1048 — SERVER-ONLY: deliberately absent from `AllEvents` above.
  // `uploader_side` / `viewer_side` / `via_all_audience` are gate-resolved facts; a client
  // emission would let the browser assert its own side.
  RequestFileServerEventMap &
  // SERVER-ONLY: deliberately absent from `AllEvents` above — `viewer_side` is gate-resolved,
  // the same discipline as `RequestFileServerEventMap`.
  RequestDocumentServerEventMap &
  // BAL-478 — SERVER-ONLY: deliberately absent from `AllEvents` above. The refusal is decided
  // entirely inside `enforceBookingFunding` (apps/web, `import 'server-only'`); no browser code
  // emits it.
  BookingServerEventMap &
  // BAL-649 — SERVER-ONLY: deliberately absent from `AllEvents` above. The ring's terminal
  // compare-and-set in `apps/api` is the ONE dispatch point.
  CallNowServerEventMap &
  // BAL-705 — SERVER-ONLY: deliberately absent from `AllEvents` above. The open-case action and
  // the expert's first reply are the ONLY dispatch points; no browser code emits them.
  CaseMessagingServerEventMap;

export type ServerEventName = keyof ServerEvents;
