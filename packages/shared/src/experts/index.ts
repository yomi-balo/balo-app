// ⚠ EXTENSIONLESS relative specifier — packages/shared ships raw TS consumed directly by
// Turbopack (no transpilePackages). A `.js` suffix here 404s at build time. Opposite rule to
// apps/api. See packages/shared/src/calendar/index.ts for the established precedent.
export {
  EXPERT_CHECKLIST_ITEM_KEYS,
  SEARCHABLE_ITEM_KEYS,
  BOOKABLE_ITEM_KEYS,
  type ExpertChecklistItemKey,
  type ExpertCalendarConnectionState,
  type ExpertChecklistInputs,
  type ExpertChecklistItems,
  type ExpertChecklistDerivation,
  deriveExpertChecklist,
  hasLiveCalendarConnection,
  // BAL-566 R2 — the calendar-disconnected banner predicate, built ON the ANY-ACTIVE rule above.
  RECONNECT_NEEDED_CREDENTIAL_STATUSES,
  calendarConnectionNeedsReconnect,
  withCredentialStatusOverride,
  type ExpertSearchabilityTrigger,
  searchabilityTriggerFor,
  type ExpertSearchabilitySource,
  buildSearchabilityAnalyticsProperties,
  buildBookabilityAnalyticsProperties,
} from './checklist';

// BAL-549 — the expert-application DECISION vocabulary (the client-safe restatement of the
// `expert_decline_reason` pgEnum, pinned to it by an `Exact<>` in `@balo/db`'s schema) plus the
// ONE days-waiting derivation the applications surfaces and the analytics property share.
export {
  EXPERT_DECLINE_REASONS,
  type ExpertDeclineReason,
  narrowToExpertDeclineReason,
  applicationWaitingDays,
} from './application-decision';

// BAL-549 FIX ROUND (F13) — the ONE project-count range vocabulary, shared by the applicant's
// picker, the applicant's review page and the staff review page (three drifting copies before).
export { PROJECT_COUNT_RANGES, type ProjectCountRange, projectRangeLabel } from './project-ranges';

// BAL-643 — the 0–10 self-assessment scale: one title and description per number.
export {
  PROFICIENCY_SCALE,
  SEARCH_MIN_PROFICIENCY,
  type ProficiencyScaleLevel,
  proficiencyScaleLevel,
} from './proficiency-scale';

// BAL-593 — a Balo-staff edit of an expert application: the editable-status vocabulary, the
// four edit sections and the delta the Server Action sends.
export {
  STAFF_EDITABLE_APPLICATION_STATUSES,
  type StaffEditableApplicationStatus,
  EXPERT_APPLICATION_EDIT_SECTIONS,
  type ExpertApplicationEditSection,
  type StaffApplicationEdit,
  type StaffApplicationEditCounts,
} from './application-edit';

// BAL-593 H1 — the one predicate gating an applicant-authored draft write against a row a staff
// edit may now also act on.
export {
  APPLICANT_POST_SUBMIT_GRACE_MS,
  type ApplicantDraftWriteDecision,
  classifyApplicantDraftWrite,
} from './applicant-write-window';

// The ONE language/industry cap definition, shared by the expert-settings profile save, the
// staff edit Zod schema and the wizard's strict and draft profile-step schemas.
export {
  EXPERT_LANGUAGES_MAX,
  EXPERT_INDUSTRIES_MAX,
  EXPERT_HEADLINE_MAX,
  EXPERT_BIO_MAX,
} from './expert-profile-limits';

// BAL-557 — when a declined applicant may start a new application. The cooldown length is the
// `expert_reapply_cooldown_days` platform setting; these derive the date from it.
export { reapplyAvailableAt, isReapplyCooldownActive } from './reapply-cooldown';

// BAL-603 — the pure marketplace live-status derivation behind the sidebar pill.
export {
  EXPERT_LIVE_STATES,
  LIVE_STATUS_ACTIONS,
  type LiveStatusAction,
  type ExpertLiveState,
  type ExpertLiveStatus,
  isExpertLiveStatusVisible,
  deriveExpertLiveStatus,
} from './live-status';

// BAL-692 — the one definition of "dormant" / "carried, not finished" shared by Lookup and the
// staff expert-identity page.
export {
  expertIdentityState,
  type ExpertIdentityState,
  type ExpertIdentityStateInput,
} from './identity-state';

// BAL-706 — the three in-place steps (phone, calendar, availability) that make an expert
// bookable, reduced from the live checklist derivation.
export {
  BOOKABLE_STEP_KEYS,
  BOOKABLE_STEPS_SURFACES,
  type BookableStepKey,
  type BookableStepsSurface,
  type BookableStepsStatus,
  type BookableCalendarState,
  deriveBookableSteps,
  deriveBookableCalendarState,
} from './bookable-steps';

// BAL-705 — the one reply promise every message-an-expert surface reads, and the one definition
// of "the expert has signed in to the new Balo" the open-case action, the admin-alert finder and
// the first-reply analytics share.
export { REPLY_PROMISE_COPY, expertReplyLine } from './reply-promise';
export {
  planBookableNotices,
  type BookableNoticeCandidate,
  type BookableNoticeAnalytics,
  type BookableNoticePlan,
} from './bookable-notice';
export { expertHasSignedInToNewBalo, type ExpertSignInFacts } from './signed-in-to-new-balo';
