export {
  getServerAnalytics,
  shutdownServerAnalytics,
  flushServerAnalytics,
} from './posthog-server';
export { trackServer } from './track-server';
export type { ServerEvents, ServerEventName } from '../types';
export { EXPERT_SERVER_EVENTS } from '../events/expert';
export { EXPERT_PAYOUT_SERVER_EVENTS } from '../events/expert-payouts';
export { NOTIFICATION_SERVER_EVENTS, REMINDER_SERVER_EVENTS } from '../events/notifications';
export { CALENDAR_SERVER_EVENTS, toCalendarEventProvider } from '../events/calendar';
// BAL-414 — server-only by construction (§F): `apps/api`'s credential-break/repair triggers
// AND `apps/web`'s `import 'server-only'` dashboard read path both need this from here.
export { EXPERT_SETUP_SERVER_EVENTS } from '../events/expert-setup';
export { SEARCH_SERVER_EVENTS } from '../events/search';
export { PROJECT_SERVER_EVENTS } from '../events/project';
export { BILLING_SERVER_EVENTS } from '../events/billing';
export { PARTY_DOMAIN_SERVER_EVENTS } from '../events/party-domains';
export { PARTY_MEMBERS_SERVER_EVENTS } from '../events/party-members';
export { PARTY_INVITE_SERVER_EVENTS } from '../events/party-invites';
export { ADMIN_COMPANY_SERVER_EVENTS } from '../events/admin-company';
export { ADMIN_HOME_FEATURING_SERVER_EVENTS } from '../events/admin-home-featuring';
export { INBOUND_EMAIL_SERVER_EVENTS } from '../events/inbound-email';
export { ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS } from '../events/admin-party-ownership';
export { ADMIN_EXPERT_IDENTITY_SERVER_EVENTS } from '../events/admin-expert-identity';
export { PROPOSAL_SHARING_SERVER_EVENTS } from '../events/proposal-sharing';
export { CLIENT_SETUP_SERVER_EVENTS } from '../events/client-setup';
export { COMPANY_SERVER_EVENTS } from '../events/company';
export type { CompanyCountrySource } from '../events/company';
export { SIGNUP_DOMAIN_SERVER_EVENTS } from '../events/signup-domain';
export { ORG_INTENT_SERVER_EVENTS } from '../events/org-intent';
export { PARTY_JOIN_SERVER_EVENTS } from '../events/party-join';
export { ENGAGEMENT_SERVER_EVENTS } from '../events/engagement';
export { AUTH_SERVER_EVENTS } from '../events/auth';
export { ONBOARDING_REMINDER_SERVER_EVENTS } from '../events/onboarding-reminder';
export { CREDIT_SERVER_EVENTS } from '../events/credit';
export { PROMO_SERVER_EVENTS } from '../events/promo';
export { TAX_SERVER_EVENTS } from '../events/tax';
export { SESSION_SERVER_EVENTS } from '../events/session';
export { CASE_BILLING_SERVER_EVENTS } from '../events/case-billing';
// BAL-478 — the booking flow's first SERVER family. `apps/web`'s `enforceBookingFunding`
// imports from `@balo/analytics/server` ONLY.
export { BOOKING_SERVER_EVENTS } from '../events/booking';
export type { BookingFundingBlockReason } from '../events/booking';
// BAL-441 — the session receipt/payout pages' lens/source/state dimensions.
export type {
  SessionStatementLens,
  SessionStatementSource,
  SessionStatementState,
} from '../events/case-billing';
// BAL-388 — the recap is a MIXED feature: its client half is exported from '../client'
// and its server half here. Both allowlists are load-bearing; neither package has a
// typecheck or test script that would notice a missing line.
export { RECAP_SERVER_EVENTS } from '../events/recap';
export type {
  RecapState,
  RecapLens,
  RecapContextType,
  RecapEntrySource,
  RecapResolvePromptVariant,
  RecapCta,
  // BAL-421 — `case_surface_viewed` is a SERVER event, so the case surface's RSC needs this
  // type to build its payload. `CaseSurfaceAction` is CLIENT-side and lives in '../client'.
  CaseSurfaceState,
  CaseResolveSource,
} from '../events/recap';
// BAL-389 — the end-of-call screen is MIXED the same way the recap is: `END_OF_CALL_EVENTS`
// is exported from '../client' and the server half here. Neither allowlist is optional, and
// neither this package's typecheck nor its tests would notice a missing line.
export { END_OF_CALL_SERVER_EVENTS } from '../events/end-of-call';
export type {
  EndOfCallRecapState,
  EndOfCallRatingState,
  EndOfCallAction,
} from '../events/end-of-call';
export { ACTION_ITEM_SERVER_EVENTS } from '../events/action-item';
export type { ActionItemAssigneeRole, ActionItemActorRole } from '../events/action-item';
export { TRANSCRIPT_SERVER_EVENTS } from '../events/transcript';
export type { TranscriptVenue } from '../events/transcript';
// BAL-483 — without this line `apps/api` cannot import these three closed-set types at all (it
// imports `@balo/analytics/server` ONLY).
export type {
  TranscriptCaptureSkipReason,
  TranscriptCaptureFailureStage,
  TranscriptCaptureFailureReason,
} from '../events/transcript';
// BAL-473 — without this line `apps/api` cannot import `RECORDING_SERVER_EVENTS` at all
// (it imports `@balo/analytics/server` ONLY). See the BAL-129 note above — the omission
// lands in `apps/api`'s typecheck, not this package's own.
export { RECORDING_SERVER_EVENTS } from '../events/recording';
export type {
  RecordingTrigger,
  RecordingFailureStage,
  RecordingFailureReason,
} from '../events/recording';
// BAL-390 — SERVER-ONLY by design: `review_*` here always means the STAR RATING, and
// none of these three may be added to the client `@/lib/analytics` mock export list.
export { REVIEW_SERVER_EVENTS } from '../events/review';
// BAL-129 — THE STEP CLAUDE.md's analytics checklist OMITS: these are emitted from
// `apps/api`, which imports from `@balo/analytics/server` ONLY, so skipping this line makes
// them unimportable there. ⚠ THE ABSENCE STILL LANDS IN `apps/api`'s TYPECHECK, NOT THIS
// PACKAGE'S — the `typecheck` script added in BAL-132 compiles this package's own sources,
// which cannot notice a re-export that was never written.
export { MEETING_SERVER_EVENTS } from '../events/meeting';
export type { MeetingBookingContextType } from '../events/meeting';
// BAL-408 — THE SAME FOURTH STEP. `apps/api`'s guest routes and the `apps/web` join landing
// both import from `@balo/analytics/server`; omitting this line makes the constants
// unimportable and fails `apps/api`'s typecheck, not this package's.
export { GUEST_SERVER_EVENTS } from '../events/guest';
// BAL-649 — THE SAME FOURTH STEP: `apps/api`'s call-now ring service imports from
// `@balo/analytics/server` ONLY.
export { CALL_NOW_SERVER_EVENTS } from '../events/call-now';
export type { CallNowRingOutcome } from '../events/call-now';
// BAL-705 — THE SAME FOURTH STEP: `apps/web`'s open-case and post-message actions emit from
// `@balo/analytics/server`.
export { CASE_MESSAGING_SERVER_EVENTS } from '../events/case-messaging';
export type { GuestInviteEntryPoint, GuestJoinMethod } from '../events/guest';
export type { EngagementWorkspaceLens, EngagementWorkspaceEntry } from '../events/engagement';
// BAL-416 — the MOVED BAL-235 date-override events. `apps/api`'s routes import from
// `@balo/analytics/server` ONLY, so skipping this line makes them unimportable there —
// same fourth-step trap as MEETING_SERVER_EVENTS / GUEST_SERVER_EVENTS above.
export { AVAILABILITY_SERVER_EVENTS } from '../events/availability';
// BAL-494 — `switchWorkspace()` (apps/web) imports from `@balo/analytics/server` ONLY;
// omitting this line makes `WORKSPACE_SERVER_EVENTS` unimportable there, which fails
// `apps/web`'s typecheck, not this package's own (same fourth-step trap noted above).
export { WORKSPACE_SERVER_EVENTS } from '../events/workspace';
// BAL-431 — `confirm-request-file-upload.ts` / `get-request-file-download.ts` /
// `revoke-request-file-grant.ts` (apps/web) import from `@balo/analytics/server` ONLY;
// omitting this line makes `REQUEST_FILE_SERVER_EVENTS` unimportable there, which fails
// `apps/web`'s typecheck, not this package's own (same fourth-step trap noted above).
export { REQUEST_FILE_SERVER_EVENTS } from '../events/request-files';
// `get-request-document-download.ts` (apps/web) imports from `@balo/analytics/server` ONLY
// (same fourth-step trap noted above).
export { REQUEST_DOCUMENT_SERVER_EVENTS } from '../events/request-documents';
