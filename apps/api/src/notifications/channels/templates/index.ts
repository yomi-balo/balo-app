import React from 'react';
import { EXPERT_CALENDAR_SETTINGS_PATH } from '@balo/shared/calendar';
import { personWithOrgLabel, possessive } from '@balo/shared/parties';
import { CONTACT_TOPIC_LABELS, CONTACT_TOPICS, type ContactTopic } from '@balo/shared/contact';
import {
  proposalContactEmailPreviewLine,
  proposalContactEmailSubject,
  type EmailAttachmentSpec,
  type ProposalContactEmailSummary,
} from '@balo/shared/notifications';
import { renderReroutedEmail } from './rerouted-agency-notice.js';
import { WelcomeEmail } from './welcome.js';
import { ApplicationSubmittedEmail } from './application-submitted.js';
import { ExpertApprovedEmail } from './expert-approved.js';
import { ExpertApplicationDeclinedEmail } from './expert-application-declined.js';
import { readExpertDeclineReason } from './expert-decline-reason-label.js';
import { ExpertApplicationEditedEmail } from './expert-application-edited.js';
import {
  EXPERT_APPLICATION_EDIT_SECTIONS,
  type ExpertApplicationEditSection,
  type ExpertChecklistItemKey,
} from '@balo/shared/experts';
import { ExpertReferralInvitedEmail } from './expert-referral-invited.js';
import { ProjectRequestSubmittedEmail } from './project-request-submitted.js';
import { ProjectMatchRequestedEmail } from './project-match-requested.js';
import { ProjectRequestSubmittedAdminEmail } from './project-request-submitted-admin.js';
import { ProjectExploratoryRequestedEmail } from './project-exploratory-requested.js';
import { ProjectExpertInvitedEmail } from './project-expert-invited.js';
import { ProjectEoiSubmittedEmail } from './project-eoi-submitted.js';
import { ProjectProposalRequestedEmail } from './project-proposal-requested.js';
import { ProjectProposalSubmittedEmail } from './project-proposal-submitted.js';
import {
  ProjectProposalReviewReminderEmail,
  proposalsReadyPhrase,
} from './project-proposal-review-reminder.js';
import { ProjectInvitationReminderEmail } from './project-invitation-reminder.js';
import { ProposalSentToContactEmail } from './proposal-sent-to-contact.js';
import { ContactMessageSubmittedEmail } from './contact-message-submitted.js';
import { ProposalAcceptedByColleagueEmail } from './proposal-accepted-by-colleague.js';
import { ProjectProposalAcceptedEmail } from './project-proposal-accepted.js';
import {
  ProjectKickoffApprovedExpertEmail,
  ProjectKickoffApprovedClientEmail,
} from './project-kickoff-approved.js';
import { ProjectProposalNotSelectedEmail } from './project-proposal-not-selected.js';
import { ProjectChangesRequestedEmail } from './project-changes-requested.js';
import { ProjectProposalResubmittedEmail } from './project-proposal-resubmitted.js';
import { ProjectProposalReadyForReviewAdminEmail } from './project-proposal-ready-for-review-admin.js';
import { ProjectBillingReminderOwnerEmail } from './project-billing-reminder-owner.js';
import { ProjectBillingReminderCreatorEmail } from './project-billing-reminder-creator.js';
import {
  ProjectRequestClosedExpertEmail,
  ProjectRequestClosedClientEmail,
} from './project-request-closed.js';
import { ProjectTrackDeclinedEmail } from './project-track-declined.js';
import { ProjectTrackPassedAdminEmail } from './project-track-passed-admin.js';
import { ProjectTrackPassedClientEmail } from './project-track-passed-client.js';
import { EngagementMilestoneCompletedClientEmail } from './engagement-milestone-completed.js';
import { EngagementMilestoneEstimateExceededClientEmail } from './engagement-milestone-estimate-exceeded.js';
import { EngagementTimeEntryChangedEmail } from './engagement-time-entry-changed.js';
import { EngagementScopeChangedClientEmail } from './engagement-scope-changed.js';
import { CompletionRequestEmail } from './engagement-completion-requested.js';
import { EngagementCancelledEmail } from './engagement-cancelled.js';
import { EngagementCancelledAgencyEmail } from './engagement-cancelled-agency.js';
import { ReviewReminderEmail } from './engagement-review-reminder.js';
import { AutoAcceptedEmail } from './engagement-auto-accepted.js';
import { AcceptedClientEmail } from './engagement-accepted-emails.js';
import { CaseClosedEmail } from './engagement-case-closed.js';
import { CaseClosedExpertEmail } from './engagement-case-closed-expert.js';
import {
  CaseOpenedByMessageExpertEmail,
  caseOpenedByMessageExpertHeading,
} from './case-opened-by-message-expert.js';
import {
  CaseOpenedByMessageAdminEmail,
  caseOpenedByMessageAdminHeading,
} from './case-opened-by-message-admin.js';
import { CallNoAnswerAdminEmail, callNoAnswerAdminHeading } from './call-no-answer-admin.js';
import {
  ExpertBookableOnCaseEmail,
  expertBookableOnCaseCopy,
  expertBookableOnCasePath,
} from './expert-bookable-on-case.js';
import { ReviewNudgeEmail } from './review-nudge.js';
import {
  EngagementAcceptedExpertEmail,
  EngagementAutoAcceptedExpertEmail,
  EngagementChangesRequestedExpertEmail,
  EngagementReadyToInvoiceEmail,
  readMilestoneTitles,
} from './engagement-review-decision-emails.js';
import {
  ChangeOrderRequestedExpertEmail,
  ChangeOrderSentClientEmail,
  ChangeOrderApprovedExpertEmail,
  ChangeOrderApprovedAdminEmail,
  ChangeOrderDeclinedExpertEmail,
  ChangeOrderAnsweredClientEmail,
} from './change-order-emails.js';
import {
  PartyMemberJoinedViaDomainEmail,
  PartyJoinRequestCreatedEmail,
  PartyJoinRequestApprovedEmail,
  PartyJoinRequestDeclinedEmail,
} from './party-domain-join.js';
import { PartyDomainAddedEmail, PartyDomainRemovedEmail } from './party-domain-ownership.js';
import { PartyMemberMadeAdminEmail } from './party-member-role.js';
import { PartyMemberRemovedEmail } from './party-member-removed.js';
import {
  PartyOwnerAssignedEmail,
  PartyOwnershipNewOwnerEmail,
  PartyOwnershipPreviousOwnerEmail,
} from './party-ownership-transferred.js';
import {
  ExpertProfileReattachedEmail,
  EXPERT_PROFILE_REATTACHED_TITLE,
} from './expert-profile-reattached.js';
import { PartyMemberRestoredEmail } from './party-member-restored.js';
import { PartyAgencyMemberRemovedEmail, PartyMemberLeftEmail } from './party-agency-departure.js';
import {
  EngagementExpertReassignedClientEmail,
  EngagementExpertReassignedExpertEmail,
} from './engagement-expert-reassigned.js';
import {
  reassignedClientHeadline,
  reassignedExpertHeadline,
  reassignedFields,
  reassignedPath,
} from './engagement-expert-reassigned-copy.js';
import {
  ProposalExpertReassignedClientEmail,
  ProposalExpertReassignedExpertEmail,
  ProposalExpertReassignedOwnerEmail,
} from './proposal-expert-reassigned.js';
import {
  proposalReassignedClientHeadline,
  proposalReassignedExpertHeadline,
  proposalReassignedFields,
  proposalReassignedOwnerHeadline,
  proposalReassignedOwnerPath,
  proposalReassignedPath,
} from './proposal-expert-reassigned-copy.js';
import { teamSettingsPath } from './team-settings-path.js';
import { PartyMemberInvitedEmail } from './party-member-invited.js';
import { AgencyProvisionedEmail } from './agency-provisioned.js';
import { AgencyPayoutDetailsNeededEmail } from './agency-payout-details-needed.js';
import { agencyPayeeNames } from './in-app-templates.js';
import { OnboardingReminderEmail } from './onboarding-reminder.js';
import { CalendarReconnectRequiredEmail } from './calendar-reconnect-required.js';
import {
  CalendarDriftRevertedEmail,
  buildDriftRevertedSubject,
} from './calendar-drift-reverted.js';
import { CreditDormancyReminderEmail } from './credit-dormancy-reminder.js';
import { CreditBalanceExpiredEmail } from './credit-balance-expired.js';
import { CreditAutoTopupExecutedEmail } from './credit-auto-topup-executed.js';
import { CreditAutoTopupFailedEmail } from './credit-auto-topup-failed.js';
import { CreditReceivableClearedEmail } from './credit-receivable-cleared.js';
import { SessionSettledEmail } from './session-settled.js';
import { SessionSettlementFailedEmail } from './session-settlement-failed.js';
import { CreditTopupCompletedEmail } from './credit-topup-completed.js';
import { CreditTopupRequestedEmail } from './credit-topup-requested.js';
import { CreditSavedCardDetachedEmail } from './credit-saved-card-detached.js';
import {
  BookingFundingBlockedEmail,
  bookingFundingBlockedSubject,
} from './booking-funding-blocked.js';
import {
  buildTopUpFigure,
  companyLabelAtStart,
  companyLabelFor,
  readCompanyName,
  resolveFundingBlockNotice,
} from './top-up-figure.js';
import {
  BillingEmailChangedEmail,
  BillingEmailChangedPreviousEmail,
  buildBillingEmailChangedCopy,
} from './billing-email-changed.js';
import {
  formatAudMinor,
  formatExpiryDateLong,
  formatPresentmentMinor,
  buildSavedCardDetachedCopy,
} from './credit-format.js';
import { PromoRedeemedEmail } from './promo-redeemed.js';
import { ProposalSharedEmail } from './proposal-shared.js';
import { optionalText } from './shared.js';
import {
  MeetingGuestInvitedEmail,
  MeetingGuestLinkResentEmail,
  MeetingGuestReentryLinkEmail,
  MeetingGuestRemovedEmail,
  MeetingGuestRescheduledEmail,
} from './meeting-guest-emails.js';
import {
  MeetingCalendarInviteEmail,
  TRANSITION_CHROME,
  type CalendarInviteEmailAudience,
  type CalendarInviteEmailTransition,
  type MeetingCalendarInviteEmailProps,
} from './meeting-calendar-invite.js';
import {
  MeetingClientAbsentEmail,
  MeetingExpertAbsentAdminEmail,
} from './meeting-absence-emails.js';
import { CaseBillingReceiptEmail } from './case-billing-emails.js';
import { ActionItemAssignedEmail } from './action-item-assigned.js';
import { RecapReadyEmail } from './recap-ready.js';
import {
  ConversationUnreadDigestEmail,
  unreadDigestSummary,
} from './conversation-unread-digest.js';
import { calendarProviderLabel } from '../../../lib/apiroc/provider-labels.js';
import { ExpertSearchabilityLostEmail } from './expert-searchability-lost.js';
import { CallMissedEmail, buildCallMissedCopy, formatCallTimeForRecipient } from './call-missed.js';
import {
  BookingConfirmedClientEmail,
  BookingConfirmedExpertEmail,
  bookingConfirmedSubject,
} from './booking-confirmed.js';
import {
  BookingRescheduledClientEmail,
  BookingRescheduledExpertEmail,
  bookingRescheduledSubject,
  type BookingRescheduledInitiator,
} from './booking-rescheduled.js';
import {
  BookingCancelledClientEmail,
  BookingCancelledExpertEmail,
  bookingCancelledSubject,
  type BookingCancelledInitiator,
  type BookingCancelledReason,
} from './booking-cancelled.js';
import {
  RescheduleProposalSentEmail,
  RescheduleProposalDeclinedEmail,
  rescheduleProposalSentSubject,
  rescheduleProposalDeclinedSubject,
} from './reschedule-proposal.js';
import {
  AvailabilitySharedClientEmail,
  IntroCallBookedClientEmail,
  IntroCallBookedExpertEmail,
  availabilitySharedSubject,
  introCallBookedKind,
  introCallBookedSubject,
} from './intro-call-emails.js';
import {
  RequestFileSharedExpertEmail,
  RequestFileSharedClientEmail,
  requestFileSharedExpertSubject,
  requestFileSharedClientSubject,
} from './request-file-emails.js';

interface TemplateOutput {
  component: React.ReactElement;
  subject: string;
}

const BASE_URL = process.env.APP_URL ?? 'https://balo.expert';

/** BAL-689 — the invite email's button target: the expert application, or the accept screen. */
function partyInviteCtaUrl(party: 'company' | 'agency', inviteId: unknown): string {
  if (party === 'agency') return `${BASE_URL}/expert/apply`;
  return typeof inviteId === 'string'
    ? `${BASE_URL}/onboarding/invite/${inviteId}`
    : `${BASE_URL}/onboarding`;
}

/** Length of an array-valued payload field; 0 when absent or not an array. */
function arrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/** Coerce a payload field to a non-negative integer count; 0 when absent. */
function numberCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * BAL-714: the tax lines of a cash-charge email (top-up receipts and the session-settled receipt). Every field is optional on the payload (queue skew:
 * a job enqueued by the previous build carries none), so absent or zero tax renders no tax line
 * and no invoice link. The invoice link points at the web download route, which answers a
 * not-yet-issued invoice with a redirect to the billing history.
 */
function topupTaxEmailProps(
  data: Record<string, unknown>,
  chargedBaseMinor: number
): {
  taxLabel: string | null;
  tax: string | null;
  totalCharged: string | null;
  invoiceUrl: string | null;
} {
  const taxMinor = numberCount(data.taxMinor);
  const taxDocumentId = typeof data.taxDocumentId === 'string' ? data.taxDocumentId : '';
  return {
    taxLabel: typeof data.taxLabel === 'string' && data.taxLabel ? data.taxLabel : null,
    tax: taxMinor > 0 ? formatAudMinor(taxMinor) : null,
    totalCharged: taxMinor > 0 ? formatAudMinor(chargedBaseMinor + taxMinor) : null,
    invoiceUrl: taxDocumentId ? `${BASE_URL}/billing/tax-documents/${taxDocumentId}/pdf` : null,
  };
}

/** The recipient's zone as injected by the email adapter; null when absent or not a string. */
function readRecipientTimezone(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** BAL-622 — the present pre-formatted change labels joined on one line; undefined when none. */
function joinLabels(...labels: unknown[]): string | undefined {
  const present = labels.filter((l): l is string => typeof l === 'string' && l.length > 0);
  return present.length > 0 ? present.join(' · ') : undefined;
}

/**
 * BAL-410 — narrow the merged payload's `cancelledBy` to its union.
 *
 * ⚠ THE FALLBACK IS `'client'`, WHICH IS THE SAFE DIRECTION AND NOT AN ARBITRARY DEFAULT. It is
 * the only value that never attributes the act to a party who did not perform it: a wrong
 * `'admin'` would tell both parties Balo cancelled their call, and a wrong `'expert'` would
 * blame the expert. `'client'` on a client-lens render degrades to "You cancelled …", which a
 * deploy-skew payload cannot make worse than merely odd.
 */
function readCancelledBy(value: unknown): BookingCancelledInitiator {
  if (value === 'expert' || value === 'admin') return value;
  return 'client';
}

/** BAL-410 — narrow the merged payload's `reason`; anything unknown degrades to `'requested'`. */
function readCancelReason(value: unknown): BookingCancelledReason {
  return value === 'expert_time_off' ? 'expert_time_off' : 'requested';
}

/**
 * The CLIENT-side `booking.cancelled` email, shared by `booking-cancelled-client` (the acting
 * client and the expert/admin fan-out) and `booking-cancelled-client-colleague` (the booker told
 * about another member's cancel, who must not read "You cancelled"). `recipientIsActor` is
 * passed only by the colleague key.
 */
function bookingCancelledClientTemplate(
  data: Record<string, unknown>,
  recipientIsActor?: boolean
): TemplateOutput {
  const expertParty = (data.expertPartyLabel as string) ?? 'Your expert';
  const engagementId = (data.engagementId as string) ?? '';
  const cancelledBy = readCancelledBy(data.cancelledBy);
  const reason = readCancelReason(data.reason);
  return {
    component: React.createElement(BookingCancelledClientEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      counterpartyLabel: expertParty,
      cancelledByLabel: (data.cancelledByLabel as string) ?? expertParty,
      caseTitle: (data.caseTitle as string) ?? 'your case',
      scheduledStartIso: (data.scheduledStartIso as string) ?? '',
      durationMinutes: numberCount(data.durationMinutes),
      recipientTimezone: readRecipientTimezone(data.recipientTimezone),
      cancelledBy,
      reason,
      caseUrl: `${BASE_URL}/cases/${engagementId}`,
      baseUrl: BASE_URL,
      ...(recipientIsActor === undefined ? {} : { recipientIsActor }),
    }),
    subject: bookingCancelledSubject('client', expertParty, cancelledBy, reason, recipientIsActor),
  };
}

/**
 * BAL-412 (F16, ADR-1044 §7) — THE ONE EXTRA SENTENCE A `no_show_client` RECEIPT CARRIES.
 *
 * ⚠ WITHOUT IT THE NO-SHOW RECEIPT IS THE ORDINARY RECEIPT. `missed_call` (the expert never
 * joined) has its own bespoke apologetic event; `no_show_client` settles through the SAME
 * `payment.charged` / `payout.recorded` events every completed consultation uses, so the client
 * who never joined would read "Your 15-minute session with {expert} came to A$X" — a claim about
 * a call they were not on, with no explanation of the minimum — and the expert would read an
 * ordinary earnings notice. The ticket's AC requires both sides be told, factually.
 *
 * REGISTER (pending-MJ): FACTUAL, NEVER PUNITIVE, NEVER SCOLDING, GENDER-NEUTRAL. It states what
 * the presence data recorded and which rule applied; it does not assign blame, does not speculate
 * about why, and names no individual on either side — a no-show is a scheduling fact, not a
 * character judgement, and there is no penalty in v1 (D2/D8).
 *
 * FEE-SAFE: it renders a shape LABEL and DURATIONS only. `floorMinutes` is the snapshotted floor
 * in force at settlement (`billing_floor_minutes`), never today's config, and never a money
 * figure — so ONE helper can safely serve both the client lens and the expert lens.
 *
 * Returns `null` — i.e. NO extra line at all — for every other shape and for every
 * `live_capture` / `external` / pre-0071 row, which is why the shipped receipt is untouched.
 */
function noShowClientSentence(
  data: Record<string, unknown>,
  lens: 'client' | 'expert',
  expertName?: string
): string | null {
  if (data.settlementShape !== 'no_show_client') {
    return null;
  }
  const floorMinutes = numberCount(data.billingFloorMinutes);
  if (lens === 'expert') {
    // ⚠ SAYS "nobody arrived", NOT "the client didn't join". The expert-lens fee boundary is
    // pinned by `case-billing-templates.test.ts`, which asserts the word "client" appears
    // NOWHERE in a payout notice — and the register rule says the same thing for a different
    // reason: naming the absent party is a hair's breadth from blaming them.
    return (
      `This one settled as a no-show — nobody arrived to join you. Your time still counts: it is ` +
      `recorded at the ${floorMinutes}-minute minimum.`
    );
  }
  const who = expertName ?? 'your consultant';
  const actualMinutes = numberCount(data.actualMinutes);
  // Not a nested ternary (SonarCloud) and not a lie when the payload predates the column: an
  // absent/zero `actualMinutes` drops the "waited N minutes" clause rather than rendering "0".
  const waited = actualMinutes > 0 ? `waited ${actualMinutes} minutes` : 'was there and waiting';
  return (
    `No one from your side joined this one — ${who} ${waited}, so it settles at the ` +
    `${floorMinutes}-minute minimum.`
  );
}

/**
 * BAL-688 (ADR-1034) — `payout-recorded` for a payee agency with more than one member: the notice
 * goes to its billing holders, so it names the agency and the delivering person. Own-side earnings
 * only (`amountAudMinor`), no rate. A solo payee (and the `'expert'` fallback, where
 * `payeeAgencyIsSolo` is absent) keeps today's copy unchanged.
 */
function agencyPayoutRecordedEmail(data: Record<string, unknown>): TemplateOutput {
  const amount = formatAudMinor(numberCount(data.amountAudMinor));
  const durationMinutes = numberCount(data.durationMinutes);
  const recordedOn = (data.recordedOn as string) ?? '';
  const noShowLine = noShowClientSentence(data, 'expert');
  const { agency, person } = agencyPayeeNames(data);
  return {
    component: React.createElement(CaseBillingReceiptEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      previewText: `${amount} from a ${durationMinutes}-minute session is recorded for ${agency}.`,
      heading: `Earnings recorded for ${agency}`,
      subtext: "Nice work — this one's in the books.",
      bodyLines: [
        `A ${durationMinutes}-minute session by ${person} on ${recordedOn} wrapped up, and ${amount} in earnings is recorded for ${agency}.`,
        ...(noShowLine === null ? [] : [noShowLine]),
        `Balo pays ${agency} for all work its experts deliver. It will be included in ${possessive(agency)} next payout.`,
      ],
      ctaLabel: 'View earnings',
      ctaUrl: `${BASE_URL}/settings/earnings`,
      footerPrefix: 'Questions about your earnings?',
      baseUrl: BASE_URL,
    }),
    subject: `Earnings recorded for ${sanitizeSubjectTitle(agency)}`,
  };
}

/** The lines of `session-missed-call-client` that depend on who turned up. */
interface MissedCallClientCopy {
  subject: string;
  previewText: string;
  heading: string;
  firstLine: string;
}

/**
 * `session-missed-call-client`'s variable lines. `missed_call` only records that the expert never
 * joined; the client side may not have either, since a session opens when the call page mints a
 * join grant, before anyone connects. When the payload's `clientSideEverPresent` is a KNOWN
 * `false`, the notice says the session didn't go ahead and names NOBODY as absent — not the
 * expert, and not the recipient, who did open the call page. `true`, `null` (presence read
 * failed) and an absent field keep the apology that names the expert.
 */
function missedCallClientCopy(
  data: Record<string, unknown>,
  expertName: string,
  scheduledOn: string
): MissedCallClientCopy {
  if (data.clientSideEverPresent === false) {
    return {
      subject: `Your session with ${sanitizeSubjectTitle(expertName)} didn't go ahead`,
      previewText: 'Nobody joined — nothing was charged.',
      heading: "Your session didn't go ahead",
      firstLine: `Your session with ${expertName} scheduled for ${scheduledOn} didn't go ahead — neither side joined the call.`,
    };
  }
  return {
    subject: `We're sorry — your session with ${sanitizeSubjectTitle(expertName)} didn't connect`,
    previewText: `${expertName} wasn't able to join — nothing was charged.`,
    heading: "We're sorry — your session didn't connect",
    firstLine: `Your session with ${expertName} scheduled for ${scheduledOn} didn't connect — ${expertName} wasn't able to join.`,
  };
}

/**
 * BAL-414 — the human label for each checklist item key. Deliberately owned by the TEMPLATE
 * REGISTRY, not the payload: `expert.searchability_lost`'s `failingItems` stays a plain key
 * array (D6/D7's vocabulary), and copy is this file's job. Typed
 * `Record<ExpertChecklistItemKey, string>` so a missing key is a COMPILE ERROR, not a silently
 * dropped label.
 */
const CHECKLIST_ITEM_LABELS: Record<ExpertChecklistItemKey, string> = {
  profile: 'complete your profile',
  phone: 'verify your phone',
  rate: 'set your rate',
  calendar: 'connect a calendar',
  availability: 'set your availability',
  payouts: 'set up payouts',
};

/** Unknown payload members degrade to their raw string rather than vanishing silently. */
function checklistItemLabels(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) =>
    typeof item === 'string' && item in CHECKLIST_ITEM_LABELS
      ? CHECKLIST_ITEM_LABELS[item as ExpertChecklistItemKey]
      : String(item)
  );
}

/**
 * BAL-374 — coerce a payload `cadenceStep` to a valid 1|2|3 for the reminder CTA's
 * `?step=N` param; defaults to 1 for an absent / out-of-range value.
 */
function clampCadenceStep(value: unknown): 1 | 2 | 3 {
  if (value === 2) return 2;
  if (value === 3) return 3;
  return 1;
}

/**
 * BAL-390 — the review nudge has exactly TWO cadence steps and there cannot be a
 * third (the sweep's band math makes an anchor older than 7d+1h unmatchable), so this
 * is deliberately narrower than `clampCadenceStep` above. Anything else reads as step 1.
 */
function clampNudgeStep(value: unknown): 1 | 2 {
  return value === 2 ? 2 : 1;
}

/** BAL-390 — the engagement supertype's two children, defaulting to `project`. */
function engagementKindOf(value: unknown): 'project' | 'case' {
  return value === 'case' ? 'case' : 'project';
}

/**
 * BAL-390 — `case_engagements.close_reason`, or `undefined` when it is absent or is not
 * one of the two enum values.
 *
 * ⚠ DELIBERATELY THREE-VALUED, unlike `engagement-case-closed-client`'s inline
 * `autoClosed ? 'auto_inactive' : 'resolved'`. That template REQUIRES a reason (its whole
 * body branches on one), so collapsing the unknown case to `resolved` is right there.
 * The nudge does not: `undefined` selects reason-blind wording that is true whichever
 * way the case closed, and silently defaulting to a reason would put a specific claim in
 * the email on no evidence.
 */
function closeReasonOf(value: unknown): 'resolved' | 'auto_inactive' | undefined {
  if (value === 'resolved' || value === 'auto_inactive') {
    return value;
  }
  return undefined;
}

/**
 * BAL-134 — a `meeting_context_type` label as a human noun for the OPS alert's triage line.
 *
 * ⚠ A LOOKUP, NOT A `replace(/_/g, ' ')`. The labels are a closed set and ops reads them at a
 * glance; a mechanical de-underscoring would render `project_discovery` as "project discovery",
 * which is not what the product calls it. An UNKNOWN label degrades to the neutral
 * "consultation" rather than leaking a raw enum string into an email.
 */
const CONTEXT_TYPE_LABELS: Readonly<Record<string, string>> = {
  case: 'Case consultation',
  project_kickoff: 'Project kickoff',
  project_call: 'Project call',
  project_discovery: 'Project discovery call',
  package_session: 'Package session',
  retainer_checkin: 'Retainer check-in',
  request_interaction: 'Request conversation',
  admin: 'Balo admin call',
};

function humaniseContextType(value: unknown): string {
  if (typeof value !== 'string') {
    return 'Consultation';
  }
  return CONTEXT_TYPE_LABELS[value] ?? 'Consultation';
}

/**
 * BAL-345 — the joiner/requester display name from the resolver-hydrated
 * `data.user` (the SUBJECT, `payload.userId`). Degrades to "A teammate" when the
 * user has no name yet (email signups collect the name in onboarding).
 */
function partyActorName(data: Record<string, unknown>): string {
  const user = data.user as { firstName?: string | null; lastName?: string | null } | undefined;
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  return name.length > 0 ? name : 'A teammate';
}

/** BAL-594 — the snapshotted party name and domain from the payload, with neutral fallbacks. */
function partyDomainCopyInputs(data: Record<string, unknown>): {
  partyName: string;
  domain: string;
  domainsUrl: string;
} {
  const rawName = typeof data.partyName === 'string' ? data.partyName : '';
  const rawDomain = typeof data.domain === 'string' ? data.domain : '';
  return {
    partyName: sanitizeSubjectTitle(rawName) || 'your organization',
    domain: sanitizeSubjectTitle(rawDomain) || 'A domain',
    domainsUrl: `${BASE_URL}${teamSettingsPath(data.partyType)}`,
  };
}

/** BAL-345 — human noun for the party type carried in `data.partyType`. */
function partyNoun(data: Record<string, unknown>): string {
  if (data.partyType === 'company') return 'company';
  if (data.partyType === 'agency') return 'agency';
  return 'organization';
}

const SUBJECT_TITLE_MAX_LENGTH = 160;

/**
 * Sanitise user-authored text for an email SUBJECT: strip control characters
 * (CR/LF could otherwise smuggle extra headers into the MIME envelope) and cap
 * the length so a hostile or runaway title can't bloat the subject line.
 */
export function sanitizeSubjectTitle(title: string): string {
  return (
    title
      // eslint-disable-next-line no-control-regex -- stripping control chars is the point
      .replaceAll(/[\u0000-\u001f]/g, ' ')
      .trim()
      .slice(0, SUBJECT_TITLE_MAX_LENGTH)
  );
}

/** BAL-691 — the payload's party name, subject-safe, with a neutral fallback. */
function ownershipPartyName(data: Record<string, unknown>): string {
  return (
    sanitizeSubjectTitle(typeof data.partyName === 'string' ? data.partyName : '') ||
    'your organization'
  );
}

/** BAL-691 — a payload name snapshot, subject-safe, degrading to "A teammate". */
function ownershipPersonName(name: unknown): string {
  return sanitizeSubjectTitle(typeof name === 'string' ? name : '') || 'A teammate';
}

/**
 * BAL-424 — the in-app path for a conversation notice, CHOSEN BY THE ANCHOR. Mirrors
 * `conversationActionUrl` in `in-app-templates.ts`; kept a separate two-line helper rather
 * than a shared import because the email variant returns a REQUIRED path (the CTA button
 * always renders) while the in-app one returns `string | undefined`.
 *
 * ⚠ TODO(BAL-421) — `/engagements/[id]` CURRENTLY FILTERS `engagement_type = 'project'`, so
 * this path 404s for a case / package / retainer thread. UNREACHABLE TODAY: all producers
 * (`post-conversation-message.ts`, `confirm-case-file-upload.ts`, and the digest that
 * rides them) hard-code `contextType: 'relationship'`, so only the `/projects/{id}` branch is
 * ever taken. BAL-421 ships the case surface and owns widening that route — the link is
 * written to the shape the plan specified rather than redesigned here.
 */
function conversationPath(data: Record<string, unknown>): string {
  if (data.contextType === 'engagement') {
    const engagementId = (data.engagementId ?? data.contextId) as string | undefined;
    return engagementId ? `/engagements/${engagementId}` : '/dashboard';
  }
  const projectRequestId = data.projectRequestId as string | undefined;
  return projectRequestId ? `/projects/${projectRequestId}` : '/dashboard';
}

/**
 * BAL-593 — narrows the merged payload's `sections` to known `ExpertApplicationEditSection`
 * values, in `EXPERT_APPLICATION_EDIT_SECTIONS` canonical (display) order, dropping anything
 * unrecognised rather than rendering it. Falls back to `[]` for a non-array value so the
 * template never renders `undefined`.
 */
function readExpertApplicationEditSections(value: unknown): ExpertApplicationEditSection[] {
  if (!Array.isArray(value)) return [];
  const known = new Set(value);
  return EXPERT_APPLICATION_EDIT_SECTIONS.filter((section) => known.has(section));
}

/**
 * BAL-652 — the missed-call email for either callee side. `lastMissedAtIso` is the LATEST missed
 * ring's start, so a collapsed burst reads with the most recent attempt's time.
 */
function callMissedEmail(
  calleeSide: 'client' | 'expert',
  data: Record<string, unknown>
): TemplateOutput {
  const text = (key: string, fallback: string): string =>
    typeof data[key] === 'string' && data[key].length > 0 ? data[key] : fallback;
  const copy = buildCallMissedCopy({
    calleeSide,
    callerFirstName: text('callerFirstName', calleeSide === 'client' ? 'Your expert' : 'A client'),
    callerCompanyName: text('callerCompanyName', 'Your client'),
    callerPersonLabel: text('callerPersonLabel', 'Your client'),
    caseTitle: text('callCaseTitle', 'your case'),
    time: formatCallTimeForRecipient(text('lastMissedAtIso', ''), text('calleeTimeZone', 'UTC')),
    expertBookable: data.expertBookable === true,
  });
  const leftMessage = optionalText(data.leftMessage);
  const isExpert = calleeSide === 'expert';
  return {
    component: React.createElement(CallMissedEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      heading: copy.subject,
      body: copy.body,
      caseUrl: `${BASE_URL}/cases/${text('engagementId', '')}`,
      baseUrl: BASE_URL,
      buttonLabel: isExpert ? 'Open the case' : 'Open case',
      nextStep: copy.nextStep,
      leftMessage,
      leftMessageHeading: `${text('callerFirstName', 'Your client')} left a message`,
      showMovedNote: isExpert && data.expertSignedIn === false,
    }),
    subject: sanitizeSubjectTitle(copy.subject),
  };
}

const templates: Record<string, (data: Record<string, unknown>) => TemplateOutput> = {
  welcome: (data) => ({
    component: React.createElement(WelcomeEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      role: (data.role as 'client' | 'expert') ?? 'client',
      baseUrl: BASE_URL,
    }),
    subject: `Welcome to Balo, ${(data.recipientName as string) ?? 'there'}!`,
  }),

  'application-submitted': (data) => ({
    component: React.createElement(ApplicationSubmittedEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      baseUrl: BASE_URL,
    }),
    subject: `Application received, ${(data.recipientName as string) ?? 'there'}.`,
  }),

  'expert-approved': (data) => ({
    component: React.createElement(ExpertApprovedEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      baseUrl: BASE_URL,
    }),
    subject: `You're approved, ${(data.recipientName as string) ?? 'there'}!`,
  }),

  // BAL-549 / BAL-557 — the applicant's application was declined. Renders the reason CATEGORY
  // only; the staff-only `decline_note` is not in the payload and can never reach here.
  // `reapplyAvailableDate` is `null` only for a job enqueued before BAL-557, or missing/invalid on
  // the payload — the template falls back to the undated re-application copy.
  'expert-application-declined': (data) => ({
    component: React.createElement(ExpertApplicationDeclinedEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      reason: readExpertDeclineReason(data.reason),
      baseUrl: BASE_URL,
      reapplyAvailableDate:
        typeof data.reapplyAvailableDate === 'string' ? data.reapplyAvailableDate : null,
    }),
    // ⚠ NO user-authored string in the subject ⇒ no `sanitizeSubjectTitle` needed, and the
    // template is therefore NOT added to `components.test.ts`'s header-injection sweep list.
    subject: 'An update on your Balo expert application', // pending-MJ
  }),

  // BAL-593 — a Balo-staff edit changed something on an `approved` application. `data.sections`
  // is the raw merged payload field; `readExpertApplicationEditSections` keeps only known values,
  // in canonical order, and drops the rest rather than rendering them.
  'expert-application-edited': (data) => ({
    component: React.createElement(ExpertApplicationEditedEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      sections: readExpertApplicationEditSections(data.sections),
      baseUrl: BASE_URL,
    }),
    // ⚠ NO user-authored string in the subject ⇒ no `sanitizeSubjectTitle` needed, and the
    // template is therefore NOT added to `components.test.ts`'s header-injection sweep list.
    subject: 'Balo updated your expert profile', // pending-MJ
  }),

  // BAL-325: the resolver hydrates nothing for this event (no userId/expertProfileId/
  // companyId in the payload), so `data` carries only the payload fields. Greet
  // generically — this is an EXTERNAL non-user address, so there is no recipientName.
  'expert-referral-invited': (data) => {
    const inviterName = (data.inviterName as string) ?? 'A colleague';
    return {
      component: React.createElement(ExpertReferralInvitedEmail, {
        inviterName,
        applyUrl: `${BASE_URL}/expert/apply`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(inviterName)} invited you to join Balo as an expert`,
    };
  },

  // BAL-689: an own-domain invite to an address that may have no Balo account. The recipient
  // is the payload address (`email_address`), so the names are payload snapshots; the greeting
  // name comes from `data.user`, which the resolver hydrates only when the address has an
  // account (`payload.userId`). Subject carries two user-authored strings, so both are sanitized.
  'party-member-invited': (data) => {
    const party = data.partyType === 'agency' ? 'agency' : 'company';
    const partyName = typeof data.partyName === 'string' ? data.partyName : 'your team';
    const inviterName = typeof data.inviterName === 'string' ? data.inviterName : 'A teammate';
    const user = data.user as { firstName?: string | null } | undefined;
    const firstName = user?.firstName?.trim() || 'there';
    return {
      component: React.createElement(PartyMemberInvitedEmail, {
        party,
        partyName,
        inviterName,
        email: typeof data.recipientEmail === 'string' ? data.recipientEmail : '',
        firstName,
        openUntil: formatExpiryDateLong(typeof data.expiresAt === 'string' ? data.expiresAt : ''),
        hasAccount: user !== undefined,
        ctaUrl: partyInviteCtaUrl(party, data.inviteId),
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(inviterName)} invited you to join ${sanitizeSubjectTitle(partyName)} on Balo`,
    };
  },

  // BAL-589 — the `sourceCase` branch names the client COMPANY, matching the
  // `project-request-submitted-admin` precedent just below: the submitting person is not on the
  // payload, so the party is the correct attribution for this prospective-feel copy.
  'project-request-submitted': (data) => {
    const title = (data.title as string) ?? 'a new project';
    const sourceCase = data.sourceCase as { title?: string } | undefined;
    const firstName = (data.recipientName as string) ?? 'there';
    const emailProps = {
      firstName,
      projectTitle: title,
      baseUrl: BASE_URL,
      tagCount: arrayLength(data.tagIds),
      productCount: arrayLength(data.productIds),
      documentCount: numberCount(data.documentCount),
    };

    if (sourceCase?.title) {
      const company = data.company as { name?: string } | undefined;
      const clientName = company?.name ?? 'A client';
      return {
        component: React.createElement(ProjectRequestSubmittedEmail, {
          ...emailProps,
          sourceCaseTitle: sourceCase.title,
          clientName,
        }),
        subject: `${sanitizeSubjectTitle(clientName)} wants to turn "${sanitizeSubjectTitle(sourceCase.title)}" into a project`,
      };
    }

    return {
      component: React.createElement(ProjectRequestSubmittedEmail, emailProps),
      subject: `New project request: ${sanitizeSubjectTitle(title)}`,
    };
  },

  // The BALO STAFF counterpart to `project-request-submitted` (the expert's copy). Same event,
  // different audience: the expert is asked to respond, staff are asked to TRIAGE. Deliberately
  // NOT a reuse of `project-match-requested`, whose "unrouted brief" framing is false for a
  // request that already names its expert.
  'project-request-submitted-admin': (data) => {
    const company = data.company as { name?: string } | undefined;
    const companyName = company?.name ?? 'A client';
    return {
      component: React.createElement(ProjectRequestSubmittedAdminEmail, {
        projectTitle: (data.title as string) ?? 'a new project',
        companyName,
        baseUrl: BASE_URL,
        tagCount: arrayLength(data.tagIds),
        productCount: arrayLength(data.productIds),
        documentCount: numberCount(data.documentCount),
      }),
      subject: `New direct request: ${sanitizeSubjectTitle((data.title as string) ?? 'a new project')}`,
    };
  },

  'project-match-requested': (data) => {
    const company = data.company as { name?: string } | undefined;
    const companyName = company?.name ?? 'A client';
    return {
      component: React.createElement(ProjectMatchRequestedEmail, {
        projectTitle: (data.title as string) ?? 'a new project',
        companyName,
        baseUrl: BASE_URL,
        tagCount: arrayLength(data.tagIds),
        productCount: arrayLength(data.productIds),
        documentCount: numberCount(data.documentCount),
      }),
      subject: `New unrouted brief: ${sanitizeSubjectTitle((data.title as string) ?? 'a new project')}`,
    };
  },

  'project-exploratory-requested': (data) => {
    const title = (data.title as string) ?? 'your project';
    return {
      component: React.createElement(ProjectExploratoryRequestedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `Let's scope your project: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-expert-invited': (data) => {
    const title = (data.title as string) ?? 'a new project';
    return {
      component: React.createElement(ProjectExpertInvitedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `You're invited: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-proposal-requested': (data) => {
    const title = (data.title as string) ?? 'a project';
    const invitedByBalo = data.invitedToPropose === true; // BAL-720 (pending-MJ)
    return {
      component: React.createElement(ProjectProposalRequestedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
        invitedByBalo,
      }),
      subject: invitedByBalo
        ? `Balo invited you to send a proposal: ${sanitizeSubjectTitle(title)}`
        : `Proposal requested: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-proposal-review-reminder': (data) => {
    const title = (data.title as string) ?? 'a project';
    const awaitingCount = typeof data.awaitingCount === 'number' ? data.awaitingCount : 1;
    return {
      component: React.createElement(ProjectProposalReviewReminderEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        awaitingCount,
        baseUrl: BASE_URL,
      }),
      subject: `${proposalsReadyPhrase(awaitingCount)} for review: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-invitation-reminder': (data) => {
    const title = (data.title as string) ?? 'a project';
    return {
      component: React.createElement(ProjectInvitationReminderEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        companyName: typeof data.companyName === 'string' ? data.companyName : '',
        baseUrl: BASE_URL,
      }),
      // pending-MJ
      subject: `A project is waiting on your answer: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-proposal-submitted': (data) => {
    const title = (data.title as string) ?? 'a project';
    const expertName = (data.expertName as string) ?? 'Your expert';
    return {
      component: React.createElement(ProjectProposalSubmittedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        expertName,
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(expertName)} sent your proposal: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-proposal-accepted': (data) => {
    const title = (data.title as string) ?? 'a project';
    const clientName = (data.clientName as string) ?? 'The client';
    return {
      component: React.createElement(ProjectProposalAcceptedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientName,
        clientCompany: (data.clientCompanyName as string) ?? '',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `Your proposal was accepted: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-kickoff-approved-expert': (data) => {
    const title = (data.title as string) ?? 'a project';
    // Counterpart on the EXPERT email is the approving client (carries a company).
    const clientName = (data.clientName as string) ?? 'The client';
    return {
      component: React.createElement(ProjectKickoffApprovedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        counterpartName: clientName,
        counterpartCompany: (data.clientCompanyName as string) ?? '',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `Kickoff approved — time to deliver: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-kickoff-approved-client': (data) => {
    const title = (data.title as string) ?? 'a project';
    // Counterpart on the CLIENT email is the delivering expert (no company).
    const expertName = (data.expertName as string) ?? 'Your expert';
    return {
      component: React.createElement(ProjectKickoffApprovedClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        counterpartName: expertName,
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `Kickoff approved — ${sanitizeSubjectTitle(expertName)} is ready: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-changes-requested': (data) => {
    const title = (data.projectTitle as string) ?? 'a project';
    const clientName = (data.clientName as string) ?? 'The client';
    const requestedByBalo = data.requestedBy === 'balo'; // BAL-720 (pending-MJ)
    return {
      component: React.createElement(ProjectChangesRequestedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientName,
        section: (data.section as string) ?? 'general',
        note: (data.note as string) ?? '',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
        requestedByBalo,
      }),
      subject: requestedByBalo
        ? `${sanitizeSubjectTitle(clientName)} asked for changes: ${sanitizeSubjectTitle(title)}`
        : `${sanitizeSubjectTitle(clientName)} requested changes: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-proposal-resubmitted': (data) => {
    const title = (data.projectTitle as string) ?? 'a project';
    const expertName = (data.expertName as string) ?? 'Your expert';
    const version = numberCount(data.version) || 2;
    return {
      component: React.createElement(ProjectProposalResubmittedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        expertName,
        version,
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(expertName)} sent an updated proposal (v${version}): ${sanitizeSubjectTitle(title)}`,
    };
  },

  // BAL-720 — Balo's alert that a proposal landed on a company nobody has joined (pending-MJ).
  'project-proposal-submitted-admin': (data) => {
    const title = (data.title as string) ?? 'a project';
    return {
      component: React.createElement(ProjectProposalReadyForReviewAdminEmail, {
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        relationshipId: (data.relationshipId as string) ?? '',
        companyName: (data.clientCompanyName as string) ?? 'the client',
        submitterLabel: (data.submitterLabel as string) ?? 'An expert',
        baseUrl: BASE_URL,
      }),
      subject: `Proposal ready to review: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-proposal-resubmitted-admin': (data) => {
    const title = (data.projectTitle as string) ?? 'a project';
    const version = numberCount(data.version) || 2;
    return {
      component: React.createElement(ProjectProposalReadyForReviewAdminEmail, {
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        relationshipId: (data.relationshipId as string) ?? '',
        companyName: (data.clientCompanyName as string) ?? 'the client',
        submitterLabel: (data.submitterLabel as string) ?? 'An expert',
        version,
        baseUrl: BASE_URL,
      }),
      subject: `Updated proposal (v${version}) ready to review: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-proposal-not-selected': (data) => {
    const title = (data.title as string) ?? 'a project';
    return {
      component: React.createElement(ProjectProposalNotSelectedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `An update on your proposal: ${sanitizeSubjectTitle(title)}`,
    };
  },

  'project-eoi-submitted': (data) => {
    const title = (data.title as string) ?? 'your project';
    const expertName = (data.expertName as string) ?? 'An expert';
    return {
      component: React.createElement(ProjectEoiSubmittedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        expertName,
        baseUrl: BASE_URL,
      }),
      subject: `An expert is interested in ${sanitizeSubjectTitle(title)}`,
    };
  },

  // BAL-324 admin billing reminder — OWNER (has the CTA). `companyName` +
  // `projectTitle` carry the copy; the recipient's own name arrives as
  // `recipientName` (greeted "Hi {firstName},").
  'project-billing-reminder-owner': (data) => {
    const title = (data.title as string) ?? 'a project';
    const companyName = (data.companyName as string) ?? 'your company';
    return {
      component: React.createElement(ProjectBillingReminderOwnerEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        companyName,
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `Complete your billing details to start ${sanitizeSubjectTitle(title)}`,
    };
  },

  // BAL-324 admin billing reminder — CREATOR (FYI, no CTA).
  'project-billing-reminder-creator': (data) => {
    const title = (data.title as string) ?? 'a project';
    const companyName = (data.companyName as string) ?? 'your company';
    return {
      component: React.createElement(ProjectBillingReminderCreatorEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        companyName,
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `Billing details are still needed to start ${sanitizeSubjectTitle(title)}`,
    };
  },

  // BAL-540 — expert-facing: the request closed while this track was live. Subject names the
  // PARTY (prospective copy, CLAUDE.md).
  'project-request-closed-expert': (data) => {
    const title = (data.title as string) ?? 'a project';
    const companyName = (data.clientCompanyName as string) ?? 'The client';
    return {
      component: React.createElement(ProjectRequestClosedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
        clientCompanyName: companyName,
      }),
      subject: `${sanitizeSubjectTitle(companyName)} isn't proceeding: ${sanitizeSubjectTitle(title)}`,
    };
  },

  // BAL-540 — client-facing, Balo-closed only (the client-closed arm never emails itself — a
  // toast is enough). Never renders `close_note` (D11) — only the reason CATEGORY.
  'project-request-closed-client': (data) => {
    const title = (data.title as string) ?? 'your project';
    return {
      component: React.createElement(ProjectRequestClosedClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
        reason: data.reason,
      }),
      subject: `We've closed your request: ${sanitizeSubjectTitle(title)}`,
    };
  },

  // BAL-540 — one track declined (client, or Balo on the client's behalf).
  'project-track-declined': (data) => {
    const title = (data.title as string) ?? 'a project';
    const companyName = (data.clientCompanyName as string) ?? 'The client';
    return {
      component: React.createElement(ProjectTrackDeclinedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
        clientCompanyName: companyName,
        stage: data.stage,
      }),
      subject:
        data.stage === 'invited'
          ? `${sanitizeSubjectTitle(companyName)} withdrew an invitation: ${sanitizeSubjectTitle(title)}`
          : `${sanitizeSubjectTitle(companyName)} isn't proceeding with you: ${sanitizeSubjectTitle(title)}`,
    };
  },

  // BAL-604 — the delivering expert passed. Balo staff copy (invite someone else) …
  'project-track-passed-admin': (data) => {
    const title = (data.title as string) ?? 'a project';
    const expertName = (data.expertName as string) ?? 'An expert';
    return {
      component: React.createElement(ProjectTrackPassedAdminEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
        clientCompanyName: (data.clientCompanyName as string) ?? 'The client',
        expertName,
        fromStatus: data.fromStatus,
        onDirectLeg: data.onDirectLeg,
      }),
      subject: `${sanitizeSubjectTitle(expertName)} passed on: ${sanitizeSubjectTitle(title)}`,
    };
  },

  // … and the client copy (only sent once the client had seen the track).
  'project-track-passed-client': (data) => {
    const title = (data.title as string) ?? 'your project';
    const expertName = (data.expertName as string) ?? 'An expert';
    return {
      component: React.createElement(ProjectTrackPassedClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle: title,
        projectRequestId: (data.projectRequestId as string) ?? '',
        baseUrl: BASE_URL,
        expertName,
      }),
      subject: `${sanitizeSubjectTitle(expertName)} is no longer available: ${sanitizeSubjectTitle(title)}`,
    };
  },

  // BAL-332 (D2) milestone completed — CLIENT owner email. Subject names the expert
  // PARTY (prospective, BAL-329); the greeting uses the recipient's own first name.
  // The delivery note (when present) renders verbatim in the component's Callout.
  'engagement-milestone-completed-client': (data) => {
    const expertParty = (data.expertPartyLabel as string) ?? 'Your expert';
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    return {
      component: React.createElement(EngagementMilestoneCompletedClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorExpertLabel: (data.actorExpertLabel as string) ?? 'Your expert',
        milestoneTitle: (data.milestoneTitle as string) ?? 'a milestone',
        completedOn: (data.completedOn as string) ?? '',
        completionNote: data.completionNote as string | undefined,
        completedCount: numberCount(data.completedCount),
        totalCount: numberCount(data.totalCount),
        engagementId: (data.engagementId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(expertParty)} completed a milestone on ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  // BAL-624 milestone over estimate — CLIENT owner email. Hours only, never money.
  'engagement-milestone-estimate-exceeded-client': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const milestoneTitle = (data.milestoneTitle as string) ?? 'a milestone';
    return {
      component: React.createElement(EngagementMilestoneEstimateExceededClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorExpertLabel: (data.actorExpertLabel as string) ?? 'Your expert',
        milestoneTitle,
        loggedHoursLabel: (data.loggedHoursLabel as string) ?? '',
        estimatedHoursLabel: (data.estimatedHoursLabel as string) ?? '',
        engagementId: (data.engagementId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(milestoneTitle)} has gone over its estimate on ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  // BAL-626 time entry changed by someone else — the entry's AUTHOR email.
  'engagement-time-entry-changed': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const removed = data.change === 'removed';
    const actor = (data.actorExpertLabel as string) ?? 'Someone on your team';
    return {
      component: React.createElement(EngagementTimeEntryChangedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorExpertLabel: actor,
        change: removed ? 'removed' : 'edited',
        projectTitle,
        workedOnLabel: (data.workedOnLabel as string) ?? '',
        hoursLabel: (data.hoursLabel as string) ?? '',
        engagementId: (data.engagementId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actor)} ${removed ? 'removed' : 'changed'} your time entry on ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  // BAL-333 (D3) delivery-plan scope changed — CLIENT owner email. Subject names the
  // project; the body (exact ticket copy) states the price is unchanged. `projectTitle`
  // feeds both the subject and the hero project-context line in the component.
  'engagement-scope-changed-client': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    return {
      component: React.createElement(EngagementScopeChangedClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorExpertLabel: (data.actorExpertLabel as string) ?? 'Your expert',
        changeSummary: (data.changeSummary as string) ?? 'updated the delivery plan',
        changeDetail: data.changeDetail as string | undefined,
        projectTitle,
        engagementId: (data.engagementId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `The delivery plan for ${sanitizeSubjectTitle(projectTitle)} was updated`,
    };
  },

  // BAL-334 (D4) completion requested — CLIENT owner email (VARIANT 1
  // CompletionRequestEmail). Subject celebrates first (BAL-329 warm tone); the body's
  // window block keeps the auto-accept date unmissable. `recipientName` is the client
  // owner's first name (hydrated per-recipient in the delivery worker). A resubmission
  // (`isResubmission`) swaps in the "ready for your review again" subject and copy.
  'engagement-completion-requested-client': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const isResubmission = data.isResubmission === true;
    return {
      component: React.createElement(CompletionRequestEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientCompany: (data.clientCompanyName as string) ?? 'your team',
        expertParty: (data.expertPartyLabel as string) ?? 'Your expert',
        actorExpert: (data.actorExpertLabel as string) ?? 'Your expert',
        projectTitle,
        milestonesTotal: numberCount(data.milestonesTotal),
        requestedDate: (data.requestedDate as string) ?? '',
        autoDate: (data.autoDate as string) ?? '',
        reviewDays: numberCount(data.reviewDays),
        isResubmission,
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: isResubmission
        ? `${sanitizeSubjectTitle(projectTitle)} is ready for your review again`
        : `Great news — ${sanitizeSubjectTitle(projectTitle)} is complete 🎉`,
    };
  },

  // BAL-334 (D4) engagement cancelled — one component serves BOTH the client and
  // expert rules (the greeting differs via the per-recipient `recipientName`). Subject
  // names the project; the body states the cancellation date + the recorded reason.
  'engagement-cancelled': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    return {
      component: React.createElement(EngagementCancelledEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle,
        cancelledOn: (data.cancelledOn as string) ?? '',
        reason: (data.reason as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(projectTitle)} has been cancelled`,
    };
  },

  // BAL-631 engagement cancelled — the delivering agency's owners/admins. Subject names the
  // project and, when the publisher supplied it, the client company.
  'engagement-cancelled-agency': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const clientName = optionalText(data.clientCompanyName);
    const subjectTitle = sanitizeSubjectTitle(projectTitle);
    return {
      component: React.createElement(EngagementCancelledAgencyEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle,
        cancelledOn: (data.cancelledOn as string) ?? '',
        engagementId: (data.engagementId as string) ?? '',
        baseUrl: BASE_URL,
        deliveringExpertName: optionalText(data.deliveringExpertName),
        deliveringAgencyName: optionalText(data.deliveringAgencyName),
        clientCompanyName: clientName,
        actorLabel: optionalText(data.actorLabel),
        reason: optionalText(data.reason),
      }),
      subject: clientName
        ? `${subjectTitle} for ${sanitizeSubjectTitle(clientName)} has been cancelled`
        : `${subjectTitle} has been cancelled`,
    };
  },

  // BAL-338 (D7) client accepted — EXPERT congrats email. Subject names the accepting
  // PERSON (retrospective) + the project; the body congratulates and states Balo owns
  // the invoice.
  'engagement-accepted-expert': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const actorClientLabel = (data.actorClientLabel as string) ?? 'The client';
    return {
      component: React.createElement(EngagementAcceptedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorClientLabel,
        projectTitle,
        acceptedOn: (data.acceptedOn as string) ?? '',
        milestonesTotal: numberCount(data.milestonesTotal),
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actorClientLabel)} accepted ${sanitizeSubjectTitle(projectTitle)} 🎉`,
    };
  },

  // BAL-338 (D7) client accepted — ADMIN "Ready to invoice" money email. THE SUBJECT
  // FORMAT IS STABLE across the client-accept and auto-accept paths (it is the money
  // trigger). The detail line names the accepting person (client-accept path).
  'engagement-accepted-admin': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'the project';
    const actorClientLabel = (data.actorClientLabel as string) ?? 'The client';
    return {
      component: React.createElement(EngagementReadyToInvoiceEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle,
        detailLine: `${actorClientLabel} accepted the project. Final installment is ready to invoice.`,
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `Ready to invoice: final installment — ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  // BAL-338 (D7) client requested changes — EXPERT email. Subject names the person +
  // project; the body carries the client's note verbatim (Callout) + the "window
  // restarts when you re-request" line and a "view what needs to change" CTA.
  'engagement-changes-requested-expert': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const actorClientLabel = (data.actorClientLabel as string) ?? 'The client';
    return {
      component: React.createElement(EngagementChangesRequestedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorClientLabel,
        projectTitle,
        note: (data.note as string) ?? '',
        taggedMilestoneTitles: readMilestoneTitles(data.taggedMilestoneTitles),
        reviewDays: numberCount(data.reviewDays) || 7,
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actorClientLabel)} requested changes on ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  // BAL-622 change orders. The subject names the person (retrospective) or the party
  // (prospective); verbatim note/reason/answer ride in the body callout. Fee concealment: the
  // client email reads only the CLIENT price label, the expert email only the EXPERT label, and
  // the admin email reads neither.
  'change-order-requested-expert': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const actorClientLabel = (data.actorClientLabel as string) ?? 'The client';
    return {
      component: React.createElement(ChangeOrderRequestedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorClientLabel,
        projectTitle,
        note: (data.note as string) ?? '',
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actorClientLabel)} asked for a change to ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  'change-order-sent-client': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const actorExpertLabel = (data.actorExpertLabel as string) ?? 'Your expert';
    return {
      component: React.createElement(ChangeOrderSentClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorExpertLabel,
        projectTitle,
        clientCompanyName: (data.clientCompanyName as string) ?? 'the client',
        summary: (data.summary as string) ?? '',
        linesAdded: numberCount(data.linesAdded),
        linesEdited: numberCount(data.linesEdited),
        linesRemoved: numberCount(data.linesRemoved),
        changeLabel: joinLabels(data.clientPriceChangeLabel, data.estimateChangeLabel),
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actorExpertLabel)} proposed a change to ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  'change-order-approved-expert': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const clientCompanyName = (data.clientCompanyName as string) ?? 'The client';
    const actorClientLabel = (data.actorClientLabel as string) ?? clientCompanyName;
    return {
      component: React.createElement(ChangeOrderApprovedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorClientLabel,
        projectTitle,
        approvedOn: (data.approvedOn as string) ?? '',
        pricingMethod: data.pricingMethod === 'tm' ? 'tm' : 'fixed',
        capMoved: typeof data.expertPriceChangeLabel === 'string',
        changeLabel: joinLabels(data.expertPriceChangeLabel, data.estimateChangeLabel),
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actorClientLabel)} approved your change to ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  'change-order-approved-admin': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'the project';
    return {
      component: React.createElement(ChangeOrderApprovedAdminEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorClientLabel: (data.actorClientLabel as string) ?? 'The client',
        expertParty: (data.expertPartyLabel as string) ?? 'the expert',
        projectTitle,
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `Change approved on ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  'change-order-declined-expert': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const actorClientLabel = (data.actorClientLabel as string) ?? 'The client';
    return {
      component: React.createElement(ChangeOrderDeclinedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorClientLabel,
        projectTitle,
        reason: (data.reason as string) ?? '',
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actorClientLabel)} declined the change to ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  'change-order-answered-client': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    const actorExpertLabel = (data.actorExpertLabel as string) ?? 'Your expert';
    return {
      component: React.createElement(ChangeOrderAnsweredClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorExpertLabel,
        projectTitle,
        answer: (data.answer as string) ?? '',
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actorExpertLabel)} answered your change request`,
    };
  },

  // BAL-338 (D7) auto-accepted — CLIENT email (VARIANT 3 AutoAcceptedEmail, verbatim).
  // Congratulatory; the green window block confirms it closed out as delivered.
  // BAL-390 threads the RAW `reviewToken` straight through: present ⇒ the star row
  // renders inside THIS email (D7 — one email, never two); absent ⇒ the block is gone
  // and this renders exactly as it did before BAL-390.
  'engagement-auto-accepted-client': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    return {
      component: React.createElement(AutoAcceptedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientCompany: (data.clientCompanyName as string) ?? 'your team',
        expertParty: (data.expertPartyLabel as string) ?? 'Your expert',
        projectTitle,
        milestonesTotal: numberCount(data.milestonesTotal),
        requestedDate: (data.requestedDate as string) ?? '',
        autoDate: (data.autoDate as string) ?? '',
        reviewDays: numberCount(data.reviewDays),
        reviewToken: data.reviewToken as string | undefined,
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(projectTitle)} is complete 🎉`,
    };
  },

  // BAL-390 — the client EXPLICITLY accepted: their own record of having done so, with
  // the star-rating ask fused in. Recipient 'self' via payload.userId (the
  // payment.charged actor-gets-a-receipt shape), EMAIL ONLY. Shares one body with
  // `engagement-auto-accepted-client` above (see engagement-accepted-emails.tsx) — the
  // two differ by a sentence and two templates would trip the duplication gate. Same
  // stable "is complete 🎉" subject as the auto path; only one of the two ever fires.
  'engagement-accepted-client': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    return {
      component: React.createElement(AcceptedClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientCompany: (data.clientCompanyName as string) ?? 'your team',
        expertParty: (data.expertPartyLabel as string) ?? 'Your expert',
        projectTitle,
        milestonesTotal: numberCount(data.milestonesTotal),
        acceptedOn: (data.acceptedOn as string) ?? '',
        reviewToken: data.reviewToken as string | undefined,
        // STATED by the publisher, never inferred from the missing token — the token is
        // equally missing when the mint failed, and only the publisher knows which.
        alreadyRated: data.alreadyRated === true,
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(projectTitle)} is complete 🎉`,
    };
  },

  // BAL-390 (D4) case closed — CLIENT email. ONE fused email: close confirmation → the
  // green record block → the star ask when `reviewToken` is present (absent ⇒ the block
  // is gone, replaced by a short thank-you). `closeReason` switches a deliberate resolve
  // from an automatic close, whose copy states the rule as a plain fact so the notice never
  // reads as a reprimand.
  // ⚠ THE CTA IS THE RECAP, NOT THE ENGAGEMENT (BAL-388). The engagements route 404s for
  // a CASE by construction (its loader filters engagement_type = project). BAL-388's
  // resolve action is this event's first publisher and BAL-572's inactivity sweep its
  // second — so the one navigation this email carries has to be live. `?from=notification`
  // is what makes `recap_viewed.source` readable for the recap's primary entry point. No
  // `meetingId` ⇒ NO button, never a dead one.
  'engagement-case-closed-client': (data) => {
    const caseTitle = (data.caseTitle as string) ?? 'your case';
    const autoClosed = data.closeReason === 'auto_inactive';
    const meetingId = data.meetingId as string | undefined;
    return {
      component: React.createElement(CaseClosedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientCompany: (data.clientCompanyName as string) ?? 'your team',
        expertParty: (data.expertPartyLabel as string) ?? 'your expert',
        caseTitle,
        closedDate: (data.closedDate as string) ?? '',
        closeReason: autoClosed ? 'auto_inactive' : 'resolved',
        consultationCount: data.consultationCount as number | undefined,
        reviewToken: data.reviewToken as string | undefined,
        recapUrl: meetingId ? `${BASE_URL}/meetings/${meetingId}?from=notification` : undefined,
        baseUrl: BASE_URL,
      }),
      subject: autoClosed
        ? `We've closed ${sanitizeSubjectTitle(caseTitle)}`
        : `${sanitizeSubjectTitle(caseTitle)} is wrapped up`,
    };
  },

  // BAL-572 case closed — EXPERT. `auto_inactive` ONLY (the rule gates delivery to that
  // arm) — a client's deliberate `resolved` close never reaches an expert here. No review
  // block: the expert is not the one asked to rate. The CTA is the CASE, not the recap —
  // `/cases/{id}` always resolves, unlike the client half's recap deep link.
  'engagement-case-closed-expert': (data) => {
    const caseTitle = (data.caseTitle as string) ?? 'your case';
    const engagementId = (data.engagementId as string) ?? '';
    return {
      component: React.createElement(CaseClosedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientCompany: (data.clientCompanyName as string) ?? 'the client',
        caseTitle,
        closedDate: (data.closedDate as string) ?? '',
        consultationCount: data.consultationCount as number | undefined,
        caseUrl: `${BASE_URL}/cases/${engagementId}`,
        baseUrl: BASE_URL,
      }),
      subject: `We've closed ${sanitizeSubjectTitle(caseTitle)}`,
    };
  },

  // BAL-705 — a client opened a case by messaging the expert. The CTA is the case URL, so a first
  // sign-in lands in the case. `expertSignedIn: false` adds the "Balo has moved" note. No fee or
  // rate anywhere in the copy.
  'case-opened-by-message-expert': (data) => {
    const clientName = (data.clientName as string) ?? 'A client';
    const clientCompanyName = optionalText(data.clientCompanyName) ?? null;
    const engagementId = (data.engagementId as string) ?? '';
    return {
      component: React.createElement(CaseOpenedByMessageExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientName,
        clientCompanyName,
        caseTitle: (data.caseTitle as string) ?? 'a new case',
        messagePreview: (data.messagePreview as string) ?? '',
        expertSignedIn: data.expertSignedIn !== false,
        caseUrl: `${BASE_URL}/cases/${engagementId}`,
        baseUrl: BASE_URL,
      }),
      subject: sanitizeSubjectTitle(
        caseOpenedByMessageExpertHeading(clientName, clientCompanyName)
      ),
    };
  },

  // BAL-705 — the Balo-staff copy of the same event. The link is `/cases/{id}` as specified, even
  // though only a party (or impersonating staff) can open it today.
  'case-opened-by-message-admin': (data) => {
    const clientName = (data.clientName as string) ?? 'A client';
    const clientCompanyName = optionalText(data.clientCompanyName) ?? null;
    const expertName = (data.expertName as string) ?? 'an expert';
    const expertAgencyName =
      typeof data.expertAgencyName === 'string' ? data.expertAgencyName : null;
    const engagementId = (data.engagementId as string) ?? '';
    return {
      component: React.createElement(CaseOpenedByMessageAdminEmail, {
        clientName,
        clientCompanyName,
        expertName,
        expertAgencyName,
        caseTitle: (data.caseTitle as string) ?? 'a new case',
        messagePreview: (data.messagePreview as string) ?? '',
        expertSignedIn: data.expertSignedIn !== false,
        expertHasCalendar: data.expertHasCalendar !== false,
        caseUrl: `${BASE_URL}/cases/${engagementId}`,
        baseUrl: BASE_URL,
      }),
      subject: sanitizeSubjectTitle(
        caseOpenedByMessageAdminHeading({
          clientName,
          clientCompanyName,
          expertName,
          expertAgencyName,
        })
      ),
    };
  },

  // BAL-707 — Balo staff hear of every unanswered client ring. `callerPersonLabel` and
  // `calleeExpertLabel` are hydrated by the resolver; the link is the case, as in the sibling
  // staff email above.
  'call-no-answer-admin': (data) => {
    const callerPersonLabel = (data.callerPersonLabel as string) ?? 'A client';
    const calleeExpertLabel = (data.calleeExpertLabel as string) ?? 'an expert';
    return {
      component: React.createElement(CallNoAnswerAdminEmail, {
        callerPersonLabel,
        calleeExpertLabel,
        caseTitle: (data.callCaseTitle as string) ?? 'a case',
        startedAtIso: (data.startedAt as string) ?? '',
        expertSignedIn: data.expertSignedIn !== false,
        expertHasCalendar: data.expertHasCalendar !== false,
        expertHasVerifiedMobile: data.expertPhoneVerified !== false,
        caseUrl: `${BASE_URL}/cases/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: sanitizeSubjectTitle(
        callNoAnswerAdminHeading({ callerPersonLabel, calleeExpertLabel })
      ),
    };
  },

  // BAL-707 — a waiting client is told the expert can now be booked. One email per case.
  'expert-bookable-on-case-client': (data) => {
    const expertFirstName = (data.expertFirstName as string) ?? 'your expert';
    const caseTitle = (data.caseTitle as string) ?? 'your case';
    return {
      component: React.createElement(ExpertBookableOnCaseEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        expertFirstName,
        caseTitle,
        bookUrl: `${BASE_URL}${expertBookableOnCasePath((data.engagementId as string) ?? '')}`,
        baseUrl: BASE_URL,
      }),
      subject: sanitizeSubjectTitle(
        expertBookableOnCaseCopy({ expertFirstName, caseTitle }).subject
      ),
    };
  },

  // BAL-390 — the star-rating nudge (+24h / +7d), server-published by the hourly
  // review-nudge sweep, EMAIL ONLY to the reviewer. `cadenceStep` drives the copy: step
  // 1 is a light touch, step 2 LEADS with the regrounding and is the last ask (the band
  // math forbids a third). ⚠ NOT `engagement-review-reminder-client`, which is BAL-338's
  // pre-auto-accept "review the delivered work" nudge — different event and meaning.
  'review-nudge': (data) => {
    const engagementTitle = (data.engagementTitle as string) ?? 'your engagement';
    const step = clampNudgeStep(data.cadenceStep);
    const expertParty = (data.expertPartyLabel as string) ?? 'your expert';
    const engagementKind = engagementKindOf(data.engagementKind);
    const engagementId = (data.engagementId as string) ?? '';
    // BAL-572 — `/engagements/{id}` 404s for a CASE by construction (the route's loader
    // filters engagement_type = project); the case surface is `/cases/{id}`. A project nudge
    // keeps its unchanged `/engagements/{id}` footer link.
    const engagementUrl =
      engagementKind === 'case'
        ? `${BASE_URL}/cases/${engagementId}`
        : `${BASE_URL}/engagements/${engagementId}`;
    return {
      component: React.createElement(ReviewNudgeEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        cadenceStep: step,
        engagementKind,
        engagementTitle,
        expertParty,
        clientCompany: (data.clientCompanyName as string) ?? 'your team',
        anchorDate: (data.anchorDate as string) ?? '',
        consultationCount: data.consultationCount as number | undefined,
        // CASE ONLY — step 2 states WHY the case closed, so a deliberate `resolved`
        // close must never be described as an automatic one. Absent ⇒ neutral wording.
        closeReason: closeReasonOf(data.closeReason),
        reviewToken: (data.reviewToken as string) ?? '',
        engagementUrl,
        baseUrl: BASE_URL,
      }),
      subject:
        step === 2
          ? `One last look back at ${sanitizeSubjectTitle(engagementTitle)}`
          : `How did it go with ${sanitizeSubjectTitle(expertParty)}?`,
    };
  },

  // BAL-338 (D7) auto-accepted — EXPERT congrats email.
  'engagement-auto-accepted-expert': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    return {
      component: React.createElement(EngagementAutoAcceptedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientCompany: (data.clientCompanyName as string) ?? 'The client',
        projectTitle,
        autoDate: (data.autoDate as string) ?? '',
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(projectTitle)} is complete 🎉`,
    };
  },

  // BAL-338 (D7) auto-accepted — ADMIN "Ready to invoice" money email (SAME stable
  // subject as the client-accept path). The detail line notes the auto path + window.
  'engagement-auto-accepted-admin': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'the project';
    const reviewDays = numberCount(data.reviewDays) || 7;
    return {
      component: React.createElement(EngagementReadyToInvoiceEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle,
        detailLine: `The project was accepted automatically (${reviewDays}-day review window). Final installment is ready to invoice.`,
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `Ready to invoice: final installment — ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  // BAL-338 (D7) T-2 review reminder — CLIENT email (VARIANT 2 ReviewReminderEmail,
  // verbatim). One friendly nudge; the amber window block keeps the auto-accept date
  // unmissable. `daysLeft` is recomputed at fire time by the `delivery_review` sequence.
  'engagement-review-reminder-client': (data) => {
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    return {
      component: React.createElement(ReviewReminderEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientCompany: (data.clientCompanyName as string) ?? 'your team',
        expertParty: (data.expertPartyLabel as string) ?? 'Your expert',
        projectTitle,
        milestonesTotal: numberCount(data.milestonesTotal),
        requestedDate: (data.requestedDate as string) ?? '',
        autoDate: (data.autoDate as string) ?? '',
        daysLeft: numberCount(data.daysLeft),
        engagementUrl: `${BASE_URL}/engagements/${(data.engagementId as string) ?? ''}`,
        baseUrl: BASE_URL,
      }),
      subject: `Your completed project is waiting — ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  // BAL-345 domain auto-join — admin FYI (in-app is the live channel; the email
  // template is registered for completeness/coverage).
  'party-member-joined-via-domain': (data) => {
    const actorName = partyActorName(data);
    const noun = partyNoun(data);
    return {
      component: React.createElement(PartyMemberJoinedViaDomainEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorName,
        partyNoun: noun,
        teamUrl: `${BASE_URL}${teamSettingsPath(data.partyType)}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actorName)} joined your ${noun}`,
    };
  },

  // BAL-345 domain auto-join — admins must approve/decline.
  'party-join-request-created': (data) => {
    const actorName = partyActorName(data);
    const noun = partyNoun(data);
    return {
      component: React.createElement(PartyJoinRequestCreatedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorName,
        partyNoun: noun,
        teamUrl: `${BASE_URL}${teamSettingsPath(data.partyType)}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actorName)} requested to join your ${noun}`,
    };
  },

  // BAL-345 domain auto-join — requester's request approved. BAL-348: the CTA
  // converges with the in-app deep-link — it lands the requester on the approved
  // terminal screen (`/onboarding/join-result`), which re-validates membership
  // server-side, rather than straight to /dashboard. The landing surface is
  // COMPANY-ONLY, so an agency party (or a payload with no partyId) falls back to
  // /dashboard — the company-only landing link is never emitted for an agency.
  'party-join-request-approved': (data) => {
    const noun = partyNoun(data);
    const partyId = typeof data.partyId === 'string' ? data.partyId : undefined;
    const teamUrl =
      data.partyType === 'company' && partyId
        ? `${BASE_URL}/onboarding/join-result?status=approved&party=${partyId}`
        : `${BASE_URL}/dashboard`;
    return {
      component: React.createElement(PartyJoinRequestApprovedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        partyNoun: noun,
        teamUrl,
        baseUrl: BASE_URL,
      }),
      subject: `You're in — your request to join the ${noun} was approved`,
    };
  },

  // BAL-345 domain auto-join — requester's request declined.
  'party-join-request-declined': (data) => {
    const noun = partyNoun(data);
    return {
      component: React.createElement(PartyJoinRequestDeclinedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        partyNoun: noun,
        baseUrl: BASE_URL,
      }),
      subject: `An update on your request to join the ${noun}`,
    };
  },

  // BAL-594 — Balo staff changed a party's domains; owners and admins are told, never the staffer.
  'party-domain-added': (data) => {
    const { partyName, domain, domainsUrl } = partyDomainCopyInputs(data);
    return {
      component: React.createElement(PartyDomainAddedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        partyName,
        domain,
        domainsUrl,
        baseUrl: BASE_URL,
        partyType: data.partyType,
      }),
      subject: `We've added ${domain} to ${partyName}`,
    };
  },

  'party-domain-removed': (data) => {
    const { partyName, domain, domainsUrl } = partyDomainCopyInputs(data);
    return {
      component: React.createElement(PartyDomainRemovedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        partyName,
        domain,
        domainsUrl,
        baseUrl: BASE_URL,
      }),
      subject: `${domain} is no longer linked to ${partyName}`,
    };
  },

  // BAL-684 — a member was made an admin. `data.actorLabel` is the resolver-hydrated
  // "Name @ Party"; the party name is the payload's snapshot.
  'party-member-made-admin': (data) => {
    const partyName =
      sanitizeSubjectTitle(typeof data.partyName === 'string' ? data.partyName : '') ||
      'your organization';
    return {
      component: React.createElement(PartyMemberMadeAdminEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorLabel: typeof data.actorLabel === 'string' ? data.actorLabel : 'A teammate',
        partyName,
        partyType: data.partyType,
        teamUrl: `${BASE_URL}${teamSettingsPath(data.partyType)}`,
        baseUrl: BASE_URL,
      }),
      subject: `You're now an admin of ${partyName}`,
    };
  },

  // BAL-690 — the removed person's email. `actorName` is the payload's snapshot; `partyName` too.
  'party-member-removed': (data) => {
    const partyName =
      sanitizeSubjectTitle(typeof data.partyName === 'string' ? data.partyName : '') ||
      'your organization';
    return {
      component: React.createElement(PartyMemberRemovedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorName: typeof data.actorName === 'string' ? data.actorName : 'A teammate',
        partyName,
        baseUrl: BASE_URL,
      }),
      subject: `You've been removed from ${partyName} on Balo`,
    };
  },

  // BAL-691 — staff moved ownership. The recipient is the new owner; the names and the
  // `newOwnerWasAdmin` flag are the payload's snapshots.
  'party-ownership-transferred-new-owner': (data) => {
    const partyName = ownershipPartyName(data);
    return {
      component: React.createElement(PartyOwnershipNewOwnerEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        partyName,
        partyType: data.partyType,
        previousOwnerName: ownershipPersonName(data.previousOwnerName),
        newOwnerWasAdmin: data.newOwnerWasAdmin === true,
        teamUrl: `${BASE_URL}${teamSettingsPath(data.partyType)}`,
        baseUrl: BASE_URL,
      }),
      subject: `You’re now the owner of ${partyName}`,
    };
  },

  // BAL-691 — the recipient is the owner Balo just moved to admin.
  'party-ownership-transferred-previous-owner': (data) => {
    const partyName = ownershipPartyName(data);
    const newOwnerName = ownershipPersonName(data.newOwnerName);
    return {
      component: React.createElement(PartyOwnershipPreviousOwnerEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        partyName,
        partyType: data.partyType,
        newOwnerName,
        baseUrl: BASE_URL,
      }),
      subject: `${newOwnerName} is now the owner of ${partyName}`,
    };
  },

  // BAL-703 — staff made the recipient the owner of a company that had none.
  'party-owner-assigned-new-owner': (data) => {
    const partyName = ownershipPartyName(data);
    return {
      component: React.createElement(PartyOwnerAssignedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        partyName,
        partyType: data.partyType,
        newOwnerWasAdmin: data.newOwnerWasAdmin === true,
        teamUrl: `${BASE_URL}${teamSettingsPath(data.partyType)}`,
        baseUrl: BASE_URL,
      }),
      subject: `You’re now the owner of ${partyName}`,
    };
  },

  // BAL-692 — staff carried a dormant expert profile to the recipient's own account.
  'expert-profile-reattached': (data) => ({
    component: React.createElement(ExpertProfileReattachedEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      settingsUrl: `${BASE_URL}/expert/settings`,
      baseUrl: BASE_URL,
    }),
    subject: EXPERT_PROFILE_REATTACHED_TITLE,
  }),

  // BAL-692 — staff put a removed expert back on the agency team; the recipient is that expert.
  // A payload without `approved` is worded as not approved, so it never promises bookings.
  'party-member-restored': (data) => {
    const partyName =
      sanitizeSubjectTitle(typeof data.partyName === 'string' ? data.partyName : '') ||
      'your agency';
    const approved = data.approved === true;
    return {
      component: React.createElement(PartyMemberRestoredEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        partyName,
        approved,
        actionUrl: approved ? `${BASE_URL}/expert/settings` : `${BASE_URL}/expert/apply`,
        baseUrl: BASE_URL,
      }),
      subject: `You’re back on ${partyName}’s team`,
    };
  },

  // BAL-685 — an agency removal's email to the removed person. The two flags come from the
  // publisher's payload and pick the second paragraph.
  'party-agency-member-removed': (data) => {
    const partyName =
      sanitizeSubjectTitle(typeof data.partyName === 'string' ? data.partyName : '') ||
      'your agency';
    return {
      component: React.createElement(PartyAgencyMemberRemovedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        actorName: typeof data.actorName === 'string' ? data.actorName : 'A teammate',
        partyName,
        loginRetired: data.loginRetired === true,
        hadExpertProfile: data.hadExpertProfile === true,
        continuesSolo: data.continuesSolo === true,
        baseUrl: BASE_URL,
      }),
      subject: `You've been removed from ${partyName} on Balo`,
    };
  },

  // BAL-685 — an agency member left; the agency's admins are told what needs handing over.
  'party-member-left': (data) => {
    const partyName =
      sanitizeSubjectTitle(typeof data.partyName === 'string' ? data.partyName : '') ||
      'your agency';
    const leaverName =
      sanitizeSubjectTitle(typeof data.leaverName === 'string' ? data.leaverName : '') ||
      'A teammate';
    return {
      component: React.createElement(PartyMemberLeftEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        leaverName,
        partyName,
        liveWorkCount: typeof data.liveWorkCount === 'number' ? data.liveWorkCount : 0,
        teamUrl: `${BASE_URL}${teamSettingsPath('agency')}`,
        baseUrl: BASE_URL,
      }),
      subject: `${leaverName} left ${partyName}`,
    };
  },

  // An agency handed an engagement to a different expert. The client side learns who now carries
  // the work; the new expert learns what they have taken on. Subjects sanitise the user-authored
  // names and title.
  'engagement-expert-reassigned-client': (data) => {
    const fields = reassignedFields(data);
    return {
      component: React.createElement(EngagementExpertReassignedClientEmail, {
        ...fields,
        firstName: (data.recipientName as string) ?? 'there',
        workUrl: `${BASE_URL}${reassignedPath(data)}`,
        baseUrl: BASE_URL,
      }),
      subject: sanitizeSubjectTitle(reassignedClientHeadline(fields)),
    };
  },

  'engagement-expert-reassigned-expert': (data) => {
    const fields = reassignedFields(data);
    return {
      component: React.createElement(EngagementExpertReassignedExpertEmail, {
        ...fields,
        firstName: (data.recipientName as string) ?? 'there',
        workUrl: `${BASE_URL}${reassignedPath(data)}`,
        baseUrl: BASE_URL,
      }),
      subject: sanitizeSubjectTitle(reassignedExpertHeadline(fields)),
    };
  },

  // An agency handed a departed expert's open proposal to a teammate. The client side learns who
  // now carries the proposal; the new expert learns they have one waiting. Subjects sanitise the
  // user-authored names and title.
  'proposal-expert-reassigned-client': (data) => {
    const fields = proposalReassignedFields(data);
    return {
      component: React.createElement(ProposalExpertReassignedClientEmail, {
        ...fields,
        firstName: (data.recipientName as string) ?? 'there',
        requestUrl: `${BASE_URL}${proposalReassignedPath(data)}`,
        baseUrl: BASE_URL,
      }),
      subject: sanitizeSubjectTitle(proposalReassignedClientHeadline(fields)),
    };
  },

  'proposal-expert-reassigned-expert': (data) => {
    const fields = proposalReassignedFields(data);
    return {
      component: React.createElement(ProposalExpertReassignedExpertEmail, {
        ...fields,
        firstName: (data.recipientName as string) ?? 'there',
        requestUrl: `${BASE_URL}${proposalReassignedPath(data)}`,
        baseUrl: BASE_URL,
      }),
      subject: sanitizeSubjectTitle(proposalReassignedExpertHeadline(fields)),
    };
  },

  // A link the Balo team sent was revoked, or nobody has joined the company: the Balo owner sends.
  'proposal-expert-reassigned-owner': (data) => {
    const fields = proposalReassignedFields(data);
    return {
      component: React.createElement(ProposalExpertReassignedOwnerEmail, {
        ...fields,
        firstName: (data.recipientName as string) ?? 'there',
        requestUrl: `${BASE_URL}${proposalReassignedOwnerPath(data)}`,
        baseUrl: BASE_URL,
      }),
      subject: sanitizeSubjectTitle(proposalReassignedOwnerHeadline(fields)),
    };
  },

  // BAL-348 agency provisioned — owner milestone email. `data.agency` is the
  // resolver-hydrated agency summary (name only used); the greeting comes from
  // `recipientName` (= the owner). CTA points at the team/members settings surface.
  'agency-provisioned': (data) => {
    const agency = data.agency as { name?: string } | undefined;
    // Capitalized to match the in-app title fallback ('Your team is set up') and to
    // read correctly at the start of the subject line. Defensive only — agency.provisioned
    // always hydrates data.agency.name, so this fallback is effectively unreachable.
    const teamName = agency?.name ?? 'Your team';
    return {
      component: React.createElement(AgencyProvisionedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        teamName,
        teamUrl: `${BASE_URL}${teamSettingsPath('agency')}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(teamName)} is set up on Balo`,
    };
  },

  // BAL-688 (ADR-1034) agency payout details needed — an expert was approved while their agency
  // has no payout details. Sent to the agency's billing holders (`data.memberName` is the
  // resolver-hydrated approved expert; the greeting is the recipient admin's `recipientName`).
  'agency-payout-details-needed': (data) => {
    const memberName = (data.memberName as string) ?? 'A new expert';
    const agencyName =
      typeof data.payeeAgencyName === 'string' && data.payeeAgencyName.trim().length > 0
        ? data.payeeAgencyName
        : 'your agency';
    return {
      component: React.createElement(AgencyPayoutDetailsNeededEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        memberName,
        memberLabel: personWithOrgLabel(memberName, agencyName),
        agencyName,
        payoutsUrl: `${BASE_URL}/expert/settings?tab=payouts`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(memberName)} is approved — add ${possessive(sanitizeSubjectTitle(agencyName))} payout details`,
    };
  },

  // BAL-374 onboarding-completion reminder — server-only, EMAIL ONLY to the
  // un-onboarded user. The greeting uses `recipientName` (adapter = user.firstName,
  // 'there' fallback for a name-less bouncer); `cadenceStep` only parameterises the
  // CTA's `?step=N` (clamped to 1..3) + analytics — the copy never varies by step.
  // Names nothing else (the user may have no org). Stable subject across steps.
  'onboarding-reminder': (data) => {
    const step = clampCadenceStep(data.cadenceStep);
    return {
      component: React.createElement(OnboardingReminderEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        ctaUrl: `${BASE_URL}/onboarding?src=onboarding_reminder&step=${step}`,
        baseUrl: BASE_URL,
      }),
      subject: 'Finish setting up your Balo account',
    };
  },

  // BAL-396 §7 (Objection 5) — `calendar.auth_error` already existed and already published;
  // this is its first template (no rule existed either — see `engine/rules.ts`). Recipient is
  // the DELIVERING EXPERT (`recipient: 'expert'` via `payload.expertProfileId`). `providerLabel`
  // derives from the payload's `provider` field — never branch on it beyond this label lookup.
  //
  // There is deliberately no booking-state split: any RECONNECT_REQUIRED connection makes the
  // busy read fail closed, so bookings with the expert are paused for every recipient — even
  // one whose second connection keeps the DB `bookable` flag true. One subject, one message.
  'calendar-reconnect-required': (data) => ({
    component: React.createElement(CalendarReconnectRequiredEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      providerLabel: calendarProviderLabel(data.provider),
      ctaUrl: `${BASE_URL}${EXPERT_CALENDAR_SETTINGS_PATH}`,
      baseUrl: BASE_URL,
    }),
    subject: 'Reconnect your calendar so clients can book you again',
  }),

  // BAL-656 — the drift check put a call back after the expert moved or deleted its calendar
  // event. Recipient is the calendar owner (`recipient: 'self'` via `payload.userId`). The call
  // time renders in the recipient's own zone; `change` picks the body wording.
  'calendar-drift-reverted': (data) => ({
    component: React.createElement(CalendarDriftRevertedEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      change: data.change === 'deleted' ? 'deleted' : 'moved',
      canProposeNewTime: data.canProposeNewTime === true,
      scheduledStartIso: (data.scheduledStartIso as string) ?? '',
      recipientTimezone: readRecipientTimezone(data.recipientTimezone),
      ctaUrl: `${BASE_URL}${(data.managePath as string) ?? ''}`,
      baseUrl: BASE_URL,
    }),
    subject: buildDriftRevertedSubject(
      (data.scheduledStartIso as string) ?? '',
      readRecipientTimezone(data.recipientTimezone)
    ),
  }),

  // BAL-414 (D1/D2) — the de-list after the profile or rate item regresses (ADR-1065: the only
  // two causes of a `searchable` flip; every other item gates `bookable`). Recipient is the
  // DELIVERING EXPERT (`recipient: 'expert'` via `payload.expertProfileId`). `failingItems`
  // (plain keys) is mapped to human labels HERE, not in the payload — see
  // `CHECKLIST_ITEM_LABELS` above.
  'expert-searchability-lost': (data) => ({
    component: React.createElement(ExpertSearchabilityLostEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      failingItemLabels: checklistItemLabels(data.failingItems),
      ctaUrl: `${BASE_URL}/expert/settings`,
      baseUrl: BASE_URL,
    }),
    subject: "You've stopped appearing in Balo search",
  }),

  // BAL-380 (ADR-1040 Lane 3) dormancy reminder — server-only, EMAIL to the company's
  // billing admins. `window` (60|30 in the merged payload) selects the copy + subject;
  // `balanceMinor`/`expiresAt` are formatted here for display. Warm, non-countdown. CTA
  // points at expert search (find-an-expert / start-a-consultation both land on /experts).
  'credit-dormancy-reminder': (data) => {
    const window = data.window === 30 ? 30 : 60;
    const balance = formatAudMinor(numberCount(data.balanceMinor));
    const expiryDate = formatExpiryDateLong((data.expiresAt as string) ?? '');
    const subject =
      window === 30
        ? 'A good time to put your Balo balance to use'
        : 'Your Balo balance is here whenever you need it';
    return {
      component: React.createElement(CreditDormancyReminderEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        window,
        balance,
        expiryDate,
        ctaUrl: `${BASE_URL}/experts`,
        baseUrl: BASE_URL,
      }),
      subject,
    };
  },

  // BAL-380 (ADR-1040 Lane 3) balance expired — server-only, EMAIL to the billing
  // admins. Soft-toned, provisional (no balance figure — 0 post-expiry). Stable subject.
  // "Add credit" points at the wallet/billing panel (delivered by a later credit-system
  // lane; the canonical /settings/billing route per the billing-settings design ref).
  'credit-balance-expired': (data) => {
    const expiryDate = formatExpiryDateLong((data.expiresAt as string) ?? '');
    return {
      component: React.createElement(CreditBalanceExpiredEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        expiryDate,
        ctaUrl: `${BASE_URL}/settings/billing`,
        baseUrl: BASE_URL,
      }),
      subject: 'About your Balo balance',
    };
  },

  // BAL-379 (ADR-1040) auto-top-up executed — server-only, EMAIL to the billing admins. Warm
  // confirmation; `reloadedMinor` / `balanceAfterMinor` / `expiresAt` are AUD face-value display
  // facts formatted here (NO fee/margin/overdraft figure). CTA lands on the billing panel.
  'credit-auto-topup-executed': (data) => {
    const expiresAtIso = (data.expiresAt as string) ?? '';
    return {
      component: React.createElement(CreditAutoTopupExecutedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        reloaded: formatAudMinor(numberCount(data.reloadedMinor)),
        balanceAfter: formatAudMinor(numberCount(data.balanceAfterMinor)),
        expiryDate: expiresAtIso ? formatExpiryDateLong(expiresAtIso) : '',
        ctaUrl: `${BASE_URL}/settings/billing`,
        baseUrl: BASE_URL,
        ...topupTaxEmailProps(data, numberCount(data.reloadedMinor)),
      }),
      subject: "Auto-top-up complete — your team's balance is topped up",
    };
  },

  // BAL-379 (ADR-1040) auto-top-up failed — server-only, EMAIL to the billing admins. Calm,
  // non-dunning (NO receivable, nothing owed). `reason` switches SCA vs hard-decline copy;
  // `attemptedMinor` is the AUD reload face value. CTA lands on the billing panel.
  'credit-auto-topup-failed': (data) => {
    const reason = data.reason === 'requires_action' ? 'requires_action' : 'declined';
    return {
      component: React.createElement(CreditAutoTopupFailedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        attempted: formatAudMinor(numberCount(data.attemptedMinor)),
        reason,
        ctaUrl: `${BASE_URL}/settings/billing`,
        baseUrl: BASE_URL,
        taxLabel: typeof data.taxLabel === 'string' && data.taxLabel ? data.taxLabel : null,
        attemptedTax:
          numberCount(data.attemptedTaxMinor) > 0
            ? formatAudMinor(numberCount(data.attemptedTaxMinor))
            : null,
        attemptedTotal:
          numberCount(data.attemptedTaxMinor) > 0
            ? formatAudMinor(numberCount(data.attemptedMinor) + numberCount(data.attemptedTaxMinor))
            : null,
      }),
      subject:
        reason === 'requires_action'
          ? 'Confirm your card to keep auto-top-up on'
          : 'A quick card update keeps auto-top-up on',
    };
  },

  // BAL-535 (ADR-1040 Amendment 6 §F) receivable cleared — server-only, EMAIL to the billing
  // admins. Warm, congratulatory: the balance now covers what the consultations came to, so the
  // account's soft hold is released. The only figure is the true final balance (`balanceAfter`,
  // AUD face value): the payload's `clearedMinor` is a Σ of stale receivable snapshots, kept for
  // analytics and never quoted. Sent once per write on every path that clears the hold, so no
  // line may depend on which path it was.
  'credit-receivable-cleared': (data) => {
    return {
      component: React.createElement(CreditReceivableClearedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        balanceAfter: formatAudMinor(numberCount(data.balanceAfterMinor)),
        ctaUrl: `${BASE_URL}/settings/billing`,
        baseUrl: BASE_URL,
      }),
      subject: "You're all set — your account is clear",
    };
  },

  // BAL-378 (ADR-1040 Lane 2) session settled — billing-admin receipt. `overdraftSettledMinor`
  // switches the "extra time settled" receipt vs the "wrapped up within your balance" note;
  // `expertName` + `settledOn` come from the payload. No "overdraft" anywhere.
  'session-settled': (data) => {
    const overdraft = numberCount(data.overdraftSettledMinor);
    const expertName = (data.expertName as string) ?? 'your expert';
    const hadOverdraft = overdraft > 0;
    return {
      component: React.createElement(SessionSettledEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        expertName,
        amount: formatAudMinor(overdraft),
        settledOn: (data.settledOn as string) ?? '',
        hadOverdraft,
        ctaUrl: `${BASE_URL}/settings/billing`,
        baseUrl: BASE_URL,
        ...topupTaxEmailProps(data, overdraft),
      }),
      subject: hadOverdraft
        ? `Settled: your session with ${sanitizeSubjectTitle(expertName)}`
        : `Your session with ${sanitizeSubjectTitle(expertName)} wrapped up`,
    };
  },

  // BAL-474 (ADR-1040 Amendment 7 §G, owner ruling D6.2) balance dunning — billing admins. ONE
  // wallet-grain notice stating the TOTAL top-up that clears the account hold, neutral about how
  // many consultations ran over. `topUpNeededMinor` is `amountNeededToClearHold`, read under the
  // wallet lock at `asOfIso`. The claim never publishes without one (a covered hold is healed,
  // not warned about), so a missing figure here is a contract break: it throws rather than
  // render `A$0.00`. The CTA is always "Top up" — a covering cash credit is the only thing that
  // clears the hold (dunning never re-charges, and nothing completes a card confirmation on a
  // settlement charge). Warm, no "overdraft", no "extra time".
  'session-settlement-failed': (data) => {
    const figure = buildTopUpFigure(numberCount(data.topUpNeededMinor), data.asOfIso);
    if (figure === null) {
      throw new Error(
        'session-settlement-failed needs a positive topUpNeededMinor and an asOfIso — the dunning claim never publishes without a figure'
      );
    }
    const companyName = readCompanyName(data.company);
    return {
      component: React.createElement(SessionSettlementFailedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        companyLabel: companyLabelFor(companyName),
        amount: figure.amount,
        asOf: figure.asOf,
        exceedsSingleTopUp: figure.exceedsSingleTopUp,
        maxTopUp: figure.maxTopUp,
        promoWasGranted: numberCount(data.promoGrantedSinceDebtMinor) > 0,
        confirmationWasRequested: data.confirmationWasRequested === true,
        ctaUrl: `${BASE_URL}/billing/top-up`,
        cardSettingsUrl: `${BASE_URL}/settings/billing`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(companyLabelAtStart(companyName))}'s balance needs a top-up`,
    };
  },

  // BAL-377 (ADR-1040 Lane 1) top-up receipt — server-only, EMAIL to the PURCHASER
  // (recipient 'self'). All figures are display facts captured at webhook time
  // (creditedMinor / chargedCurrency / chargedAmountMinor / promoGrantedMinor /
  // balanceAfterMinor / expiresAt in the merged payload), formatted here. The presentment
  // "charged as" line shows ONLY on a non-AUD card (chargedCurrency !== 'aud'); an AUD buyer
  // isn't shown "A$X → A$X". NO fee figure (BAL-357). Warm, congratulatory; rolling expiry
  // framed as reassurance.
  'credit-topup-completed': (data) => {
    const chargedCurrency = ((data.chargedCurrency as string) ?? 'aud').toLowerCase();
    const promoGrantedMinor = numberCount(data.promoGrantedMinor);
    return {
      component: React.createElement(CreditTopupCompletedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        credited: formatAudMinor(numberCount(data.creditedMinor)),
        charged: formatPresentmentMinor(numberCount(data.chargedAmountMinor), chargedCurrency),
        showCharged: chargedCurrency !== 'aud',
        promoBonus: promoGrantedMinor > 0 ? formatAudMinor(promoGrantedMinor) : null,
        balanceAfter: formatAudMinor(numberCount(data.balanceAfterMinor)),
        expiryDate: formatExpiryDateLong((data.expiresAt as string) ?? ''),
        ctaUrl: `${BASE_URL}/experts`,
        baseUrl: BASE_URL,
        ...topupTaxEmailProps(data, numberCount(data.creditedMinor)),
      }),
      subject: "You're topped up — your balance is ready",
    };
  },

  // BAL-377 / BAL-381 top-up nudge — EMAIL to each fanned-out MANAGE_BILLING holder. The
  // nudging member's name arrives as `data.requesterName` (resolver hydrates it from
  // payload.requestedByUserId); the recipient's own first name is `recipientName`. CTA lands
  // on the top-up composer.
  'credit-topup-requested': (data) => {
    const memberName = (data.requesterName as string) ?? 'A teammate';
    return {
      component: React.createElement(CreditTopupRequestedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        memberName,
        ctaUrl: `${BASE_URL}/billing/top-up`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(memberName)} asked you to top up your team's balance`,
    };
  },

  // BAL-478 / BAL-474 funding-blocked — EMAIL to each fanned-out MANAGE_BILLING holder (minus the
  // booker themselves, if they hold — fix round 2 B2). `requestedByLabel` arrives PRE-COMPOSED
  // from the resolver's `hydrateBookingFundingBlockedActor` (the SAME F4/F5 precedent
  // `credit-saved-card-detached` establishes) — SUBJECT reuses it verbatim rather than
  // recomputing `personWithOrgLabel` a second time. `expertPartyLabel` is prospective, carried
  // verbatim. The payload's `blockKind` picks the arm (`resolveFundingBlockNotice`): `unfunded`
  // carries NO money figure (D4c) and lands on billing settings; the two balance arms quote the
  // dated top-up figure — or, for a hold the booking API could not clear, none — and land on the
  // top-up page. The company is the resolver's `data.company` name, else "your team".
  'booking-funding-blocked': (data) => {
    const requestedByLabel = (data.requestedByLabel as string) ?? 'A teammate';
    const expertPartyLabel = (data.expertPartyLabel as string) ?? 'an expert';
    const companyLabel = companyLabelFor(readCompanyName(data.company));
    const notice = resolveFundingBlockNotice(
      data.blockKind,
      numberCount(data.topUpNeededMinor),
      data.asOfIso,
      numberCount(data.reservedBookingCount)
    );
    const ctaPath = notice.variant === 'unfunded' ? '/settings/billing' : '/billing/top-up';
    return {
      component: React.createElement(BookingFundingBlockedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        requestedByLabel,
        expertPartyLabel,
        companyLabel,
        notice,
        ctaUrl: `${BASE_URL}${ctaPath}`,
        baseUrl: BASE_URL,
      }),
      subject: bookingFundingBlockedSubject(
        notice,
        sanitizeSubjectTitle(requestedByLabel),
        sanitizeSubjectTitle(companyLabel)
      ),
    };
  },

  // BAL-521 §3 top-up card removed — EMAIL to each fanned-out MANAGE_BILLING holder, from
  // EITHER door (a teammate pressed Remove, or the bank/card provider detached it at Stripe).
  // Copy comes from the ONE shared derivation (`buildSavedCardDetachedCopy`, F3) the in-app
  // factory also calls, so the two channels cannot drift. NO money figure anywhere (DEC-8). CTA
  // lands on billing settings.
  'credit-saved-card-detached': (data) => {
    const copy = buildSavedCardDetachedCopy(data);

    // ⚠ BAL-521 (F4) — SUBJECT uses the LABELLED "@ company" form, same as the BODY's first
    // mention. `credit-topup-requested`'s bare-subject shape is NOT a comparable precedent — that
    // template never carries an "@ company" clause at all, so it establishes no such pattern. The
    // real comparable siblings are `engagement-accepted-expert` / `engagement-changes-requested-
    // expert` above, which put the labelled form in subject AND body identically — matching
    // CLAUDE.md's "names the person with '@ company/agency' on first mention" rule, where the
    // SUBJECT (read first) is the first mention.
    const subject =
      copy.source === 'user_initiated'
        ? `${sanitizeSubjectTitle(copy.label)} removed your team's saved card`
        : // BAL-521 (F9) — matches the body's leadSentence wording verbatim ("bank or card
          // provider"), not the narrower "card provider" this used to say.
          'Your saved card was removed by your bank or card provider';

    return {
      component: React.createElement(CreditSavedCardDetachedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        headline: copy.headline,
        leadSentence: copy.leadSentence,
        consequence: copy.consequence,
        ctaUrl: `${BASE_URL}/settings/billing`,
        baseUrl: BASE_URL,
      }),
      subject,
    };
  },

  // BAL-383 (ADR-1040) promo redeemed — warm milestone confirmation to the ACTOR who
  // redeemed (recipient 'self'). `recipientName` greets the actor; `code` / `grantedLabel`
  // / `companyName` come straight from the payload (spread into `data`). The CTA points at
  // expert search — the natural next step once credit lands.
  'promo-redeemed': (data) => {
    const grantedLabel = (data.grantedLabel as string) ?? 'your credit';
    const companyName = (data.companyName as string) ?? 'your team';
    return {
      component: React.createElement(PromoRedeemedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        code: (data.code as string) ?? 'your code',
        grantedLabel,
        companyName,
        ctaUrl: `${BASE_URL}/experts`,
        baseUrl: BASE_URL,
      }),
      subject: `${grantedLabel} in Balo credit is ready`,
    };
  },

  // BAL-399 (ADR-1040 / ADR-1043) payment charged — the acting MEMBER's consultation receipt
  // (recipient 'self'). The all-in charge ONLY (`amountAudMinor` = connectedMinutes × client
  // rate); NO expert figure / margin (fee concealment). `recipientName` greets the member.
  //
  // BAL-412 (F16): ONE extra sentence on a `no_show_client` settlement — see
  // `noShowClientSentence`. Every other settlement renders exactly as it did before.
  'payment-charged': (data) => {
    const expertName = (data.expertName as string) ?? 'your expert';
    const amount = formatAudMinor(numberCount(data.amountAudMinor));
    const durationMinutes = numberCount(data.durationMinutes);
    const chargedOn = (data.chargedOn as string) ?? '';
    const noShowLine = noShowClientSentence(data, 'client', expertName);
    return {
      component: React.createElement(CaseBillingReceiptEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        previewText: `Your ${durationMinutes}-minute session with ${expertName} came to ${amount}.`,
        heading: 'Your session wrapped up',
        subtext: 'A quick receipt for your records.',
        bodyLines: [
          `Your ${durationMinutes}-minute session with ${expertName} on ${chargedOn} wrapped up.`,
          ...(noShowLine === null ? [] : [noShowLine]),
          `The total came to ${amount} — nothing further to do.`,
        ],
        ctaLabel: 'View billing',
        ctaUrl: `${BASE_URL}/settings/billing`,
        footerPrefix: 'Questions about this charge?',
        baseUrl: BASE_URL,
      }),
      subject: `Your session with ${sanitizeSubjectTitle(expertName)} — receipt`,
    };
  },

  // BAL-399 (ADR-1040 / ADR-1043) payout recorded — the delivering EXPERT's own-earnings notice
  // (recipient 'expert'). Own earnings ONLY (`amountAudMinor` = expertAccruedMinor); NO client
  // charge / markup / margin (fee concealment). `recipientName` greets the expert.
  //
  // BAL-412 (F16): ONE extra sentence on a `no_show_client` settlement — the AC's expert-side
  // "accrual confirmation". Never names or judges the client side.
  //
  // BAL-688 (ADR-1034): when the payee agency has more than one member the notice goes to its
  // billing holders and uses the agency variant; any other payee keeps this copy unchanged.
  'payout-recorded': (data) => {
    if (data.payeeAgencyIsSolo === false) {
      return agencyPayoutRecordedEmail(data);
    }
    const amount = formatAudMinor(numberCount(data.amountAudMinor));
    const durationMinutes = numberCount(data.durationMinutes);
    const recordedOn = (data.recordedOn as string) ?? '';
    const noShowLine = noShowClientSentence(data, 'expert');
    return {
      component: React.createElement(CaseBillingReceiptEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        previewText: `${amount} from your ${durationMinutes}-minute session is recorded.`,
        heading: 'Your earnings are recorded',
        subtext: "Nice work — this one's in the books.",
        bodyLines: [
          `Your ${durationMinutes}-minute session on ${recordedOn} wrapped up, and ${amount} in earnings is recorded.`,
          ...(noShowLine === null ? [] : [noShowLine]),
          'It will be included in your next payout — nothing you need to do.',
        ],
        ctaLabel: 'View earnings',
        ctaUrl: `${BASE_URL}/settings/earnings`,
        footerPrefix: 'Questions about your earnings?',
        baseUrl: BASE_URL,
      }),
      subject: 'Your session earnings are recorded',
    };
  },

  // BAL-412 (ADR-1044 §7) missed call — the acting MEMBER (recipient 'self'). APOLOGETIC
  // register (D8): Balo failed to connect them, nothing was charged, and the funds set aside
  // are back in their balance — or NEUTRAL when nobody on the client side joined either (see
  // `missedCallClientCopy`). Reuses `CaseBillingReceiptEmail` (the same shared scaffold as
  // payment-charged/payout-recorded) — carries NO figure, since nothing was charged.
  'session-missed-call-client': (data) => {
    const expertName = (data.expertName as string) ?? 'your expert';
    const scheduledOn = (data.scheduledOn as string) ?? '';
    const copy = missedCallClientCopy(data, expertName, scheduledOn);
    return {
      component: React.createElement(CaseBillingReceiptEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        previewText: copy.previewText,
        heading: copy.heading,
        subtext: 'Nothing has been charged for this one.',
        bodyLines: [
          copy.firstLine,
          'Nothing has been charged, and the funds we set aside are back in your balance.',
        ],
        ctaLabel: 'View billing',
        ctaUrl: `${BASE_URL}/settings/billing`,
        footerPrefix: 'Questions about this?',
        baseUrl: BASE_URL,
      }),
      subject: copy.subject,
    };
  },

  // BAL-412 (ADR-1044 §7) missed call — the delivering EXPERT (recipient 'expert'). FACTUAL,
  // NEVER PUNITIVE (D2/D8): no penalty in v1, but they should know it was recorded.
  'session-missed-call-expert': (data) => {
    const scheduledOn = (data.scheduledOn as string) ?? '';
    return {
      component: React.createElement(CaseBillingReceiptEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        previewText: 'A consultation was recorded as a missed call.',
        heading: 'A consultation was recorded as a missed call',
        subtext: 'No payment applies for this one.',
        bodyLines: [
          `Your consultation scheduled for ${scheduledOn} was recorded as a missed call — no payment applies.`,
          'If something went wrong on your end, let us know.',
        ],
        ctaLabel: 'View earnings',
        ctaUrl: `${BASE_URL}/settings/earnings`,
        footerPrefix: 'Questions about this?',
        baseUrl: BASE_URL,
      }),
      subject: 'A consultation was recorded as a missed call',
    };
  },

  // BAL-391 (ADR-1043) action item assigned — ONE component serves BOTH the client and
  // expert rules (the greeting differs via the per-recipient `recipientName`). Subject
  // names the retrospective actor + the project; the body carries the item text and the
  // optional due date as a helpful fact. CTA deep-links to the delivery workspace.
  'action-item-assigned': (data) => {
    const actorLabel = (data.actorLabel as string) ?? 'A teammate';
    const projectTitle = (data.projectTitle as string) ?? 'your project';
    return {
      component: React.createElement(ActionItemAssignedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        projectTitle,
        actorLabel,
        actionItemBody: (data.actionItemBody as string) ?? 'an action item',
        dueOn: data.dueOn as string | undefined,
        engagementId: (data.engagementId as string) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(actorLabel)} assigned you an action item on ${sanitizeSubjectTitle(projectTitle)}`,
    };
  },

  // BAL-387 (ADR-1013 + ADR-1043) transcript recap ready — ONE component serves BOTH the client
  // owner and the delivering expert (the greeting differs via the per-recipient `recipientName`).
  // Carries no money (fee-safe); `summaryHeadline` / `actionItemCount` come straight from the
  // payload. CTA deep-links to the MEETING RECAP `/meetings/{meetingId}` (BAL-388).
  'recap-ready': (data) => ({
    component: React.createElement(RecapReadyEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      summaryHeadline: data.summaryHeadline as string | undefined,
      actionItemCount: numberCount(data.actionItemCount),
      meetingId: (data.meetingId as string) ?? '',
      baseUrl: BASE_URL,
    }),
    subject: 'Your session recap is ready',
  }),

  /**
   * BAL-424 — the debounced unread digest. The CTA is ANCHOR-AWARE (`/engagements/{id}` for
   * an engagement thread, `/projects/{id}` for a relationship thread); the subject names the
   * counterparty, which ADR-1044 permits for a NAME and never for an address.
   */
  'conversation-unread-digest': (data) => {
    // ⚠ `senderName` IS NULLABLE BY CONTRACT: the fire-time guard sets it to `null` when the
    // coalesced window spans MORE THAN ONE sender, and the copy then names the THREAD rather
    // than misattributing everything to whoever happened to write last. A `?? 'Someone'`
    // would paper over that deliberate null with a fake attribution.
    const rawSender = data.senderName;
    const senderName = typeof rawSender === 'string' && rawSender.length > 0 ? rawSender : null;
    const title = (data.title as string) ?? 'your conversation';
    const unreadMessageCount = numberCount(data.unreadMessageCount);
    const unreadFileCount = numberCount(data.unreadFileCount);
    const summary = unreadDigestSummary(unreadMessageCount, unreadFileCount);
    return {
      component: React.createElement(ConversationUnreadDigestEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        senderName,
        title,
        unreadMessageCount,
        unreadFileCount,
        preview: data.preview as string | undefined,
        fileName: data.fileName as string | undefined,
        conversationUrl: `${BASE_URL}${conversationPath(data)}`,
        baseUrl: BASE_URL,
      }),
      subject:
        senderName === null
          ? `${summary} on ${sanitizeSubjectTitle(title)}`
          : `${summary} from ${sanitizeSubjectTitle(senderName)}`,
    };
  },

  // BAL-386 — a client member shared a submitted proposal with an EXTERNAL colleague
  // (external `email_address` path — no user row to hydrate). The magic-link CTA is
  // the ONLY link; the raw token is never rendered as copyable text. The subject
  // names the sharer (retrospective), sanitized against header injection.
  'proposal-shared': (data) => {
    const sharerName = (data.sharerName as string) ?? 'A colleague';
    const shareToken = (data.shareToken as string) ?? '';
    return {
      component: React.createElement(ProposalSharedEmail, {
        sharerName,
        sharerOrgLabel: (data.sharerOrgLabel as string) ?? 'their team',
        proposalTitle: (data.proposalTitle as string) ?? 'a proposal',
        note: data.note as string | undefined,
        expiresOn: (data.expiresOn as string) ?? '',
        viewUrl: `${BASE_URL}/shared/proposals/${shareToken}`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(sharerName)} shared a proposal with you`,
    };
  },

  // BAL-694 — Balo staff sent (or resent) a submitted proposal to the pending owner contact of a
  // company nobody has joined (external `email_address` path). The magic-link button is the ONLY
  // link; the raw token is never rendered as text. The greeting reads `contactFirstName`, because
  // `recipientName` is forced to 'team' for an external recipient. `noteHtml` is sanitised by the
  // publisher and again by `RichTextNotice` before rendering. The subject and preview line come from the shared copy helpers the staff dialog's
  // preview also uses.
  'proposal-sent-to-contact': (data) => {
    const shareToken = (data.shareToken as string) ?? '';
    const proposalTitle = (data.proposalTitle as string) ?? 'your proposal';
    const noteHtml = typeof data.noteHtml === 'string' ? data.noteHtml : undefined;
    const attachments = Array.isArray(data.attachments)
      ? (data.attachments as EmailAttachmentSpec[])
      : [];
    const attachmentFileName = attachments[0]?.filename;
    const ownerName = (data.ownerName as string) ?? 'Balo';
    return {
      component: React.createElement(ProposalSentToContactEmail, {
        previewText: proposalContactEmailPreviewLine(
          noteHtml ?? null,
          attachmentFileName !== undefined
        ),
        contactFirstName: (data.contactFirstName as string) ?? 'there',
        ownerName,
        ownerFirstName: (data.ownerFirstName as string) ?? ownerName,
        proposalTitle,
        expertName: (data.expertName as string) ?? 'an expert',
        expertOrgName: (data.expertOrgName as string | null | undefined) ?? null,
        summary: data.summary as ProposalContactEmailSummary,
        noteHtml,
        attachmentFileName,
        repliesFiled: data.repliesFiled === true,
        viewUrl: `${BASE_URL}/shared/proposals/${shareToken}`,
        baseUrl: BASE_URL,
      }),
      subject: proposalContactEmailSubject(sanitizeSubjectTitle(proposalTitle)),
    };
  },

  // BAL-717 — a public contact-form message, told to the internal contact inbox (external
  // `email_address` path). Must render with `{}`: an unknown topic falls back to the `other` label
  // and an empty name to "someone". The subject name is sanitized against header injection.
  'contact-message-submitted': (data) => {
    const topic: ContactTopic = CONTACT_TOPICS.find((t) => t === data.topic) ?? 'other';
    const topicLabel = CONTACT_TOPIC_LABELS[topic];
    const rawName = typeof data.senderName === 'string' ? data.senderName.trim() : '';
    const senderName = rawName === '' ? 'someone' : rawName;
    return {
      component: React.createElement(ContactMessageSubmittedEmail, {
        previewText: `${topicLabel} from ${senderName}`,
        topicLabel,
        senderName,
        senderEmail: (data.senderEmail as string | undefined) ?? '',
        company: typeof data.company === 'string' && data.company !== '' ? data.company : null,
        message: (data.message as string | undefined) ?? '',
        baseUrl: BASE_URL,
      }),
      subject: `New contact message: ${topicLabel} from ${sanitizeSubjectTitle(senderName)}`,
    };
  },

  // BAL-696 — someone other than the contact accepted the proposal, and the contact holds no
  // account in the company yet (external `email_address` path). No link: only the token hash is
  // stored, so the body points back to the contact's own proposal email. Once they hold the
  // company they are told in-app (`proposal-accepted-by-colleague` in-app template). The subject
  // names the acceptor retrospectively, sanitized against header injection.
  'proposal-accepted-by-colleague': (data) => {
    const acceptorName = (data.acceptorName as string) ?? 'A colleague';
    const expertName = (data.expertName as string) ?? 'an expert';
    const companyName = (data.companyName as string) ?? 'your company';
    return {
      component: React.createElement(ProposalAcceptedByColleagueEmail, {
        contactFirstName: (data.contactFirstName as string) ?? 'there',
        acceptorName,
        expertName,
        companyName,
        proposalTitle: (data.proposalTitle as string) ?? 'your proposal',
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(acceptorName)} accepted ${sanitizeSubjectTitle(expertName)}'s proposal for ${sanitizeSubjectTitle(companyName)}`,
    };
  },

  // BAL-408 — an EXTERNAL person was invited to a consultation (external `email_address`
  // path — no user row to hydrate). The magic-link CTA is the ONLY link and the raw token
  // is never rendered as copyable text (the `proposal-shared` rule). The subject names the
  // inviter retrospectively, sanitized against header injection.
  // ⚠ NO BILLING LINE — see the file docblock on `meeting-guest-emails.tsx`.
  'meeting-guest-invited': (data) => {
    const inviterName = (data.inviterName as string) ?? 'A colleague';
    const joinToken = (data.joinToken as string) ?? '';
    /**
     * ⚠⚠ A MALFORMED `accessScope` DEGRADES TO THE **WIDER** DISCLOSURE, `engagement`.
     * This block previously degraded to `meeting` while its own comment said the opposite;
     * the comment was right and the code was wrong, and the direction matters:
     *
     *   · This is a CONSENT DISCLOSURE, not a permission. It grants nothing — the grant is
     *     already stored on `meeting_guests.access_scope` and is enforced (by BAL-388)
     *     from the row, never from this string. So the only thing at stake here is what
     *     the person is TOLD.
     *   · Rendering the narrow copy for a row that actually holds `engagement` hides a
     *     RETROSPECTIVE grant from the very person it is about — the exact failure the
     *     whole disclosure exists to prevent, and unrecoverable (they have no account in
     *     which to discover it later).
     *   · Rendering the wide copy for a `meeting`-scoped row over-states what they can
     *     read. Nothing is exposed; the worst case is a guest who expects more history
     *     than they get.
     *
     * Over-disclose, never under-disclose. `meeting-guest-emails.test.ts` states the same
     * rule, and the landing's `AccessScopeDisclosure` takes the enum directly from the row
     * so it has no equivalent fallback to keep in step.
     */
    const accessScope = data.accessScope === 'meeting' ? 'meeting' : 'engagement';
    // ⚠ NO `'their team'` PLACEHOLDER. `personWithOrgLabel` drops the "@ org" clause when
    // the label is absent or IS the person (an independent expert), so the honest fallback
    // is the inviter's own name, not a stand-in that reads like an unsubstituted variable.
    const inviterOrgLabel = (data.inviterOrgLabel as string) ?? inviterName;
    return {
      component: React.createElement(MeetingGuestInvitedEmail, {
        guestName: data.guestName as string | undefined,
        inviterName,
        inviterOrgLabel,
        // Engagement-type-agnostic: the service already resolves a real title or a
        // context-specific label ('a discovery call', 'a project kickoff'), so this
        // fallback fires only on a malformed payload and must not name a case.
        meetingTitle: (data.meetingTitle as string) ?? 'a call',
        scheduledStartIso: (data.scheduledStartIso as string) ?? '',
        scheduledEndIso: (data.scheduledEndIso as string) ?? '',
        accessScope,
        expiresOn: (data.expiresOn as string) ?? '',
        joinUrl: `${BASE_URL}/join/${joinToken}`,
        // ⚠ THE SHELL'S FOOTER BASE, DELIBERATELY SEPARATE FROM `joinUrl`. `EmailShell`
        // concatenates `/legal/privacy` onto whatever it is given, so passing the join URL
        // here minted `…/join/{RAW_TOKEN}/legal/privacy` — a dead link AND a second copy of
        // the credential in the most-forwarded message on the platform.
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(inviterName)} invited you to a video call`,
    };
  },

  // BAL-436 — a host re-sent an admitted guest's join link, rotating the credential. To that
  // person ONLY, external `email_address` path. The CTA is the ONLY link and the raw token is
  // never rendered as copyable text (the `proposal-shared` rule).
  // ⚠ THE SUBJECT NAMES NOBODY. This row was self-claimed, so there is no inviter to name —
  // and no `sanitizeSubjectTitle` call is needed because nothing caller-supplied reaches it.
  // ⚠ NO BILLING LINE — see the file docblock on `meeting-guest-emails.tsx`.
  'meeting-guest-link-resent': (data) => {
    const joinToken = (data.joinToken as string) ?? '';
    return {
      component: React.createElement(MeetingGuestLinkResentEmail, {
        guestName: data.guestName as string | undefined,
        // Engagement-type-agnostic, exactly as the invite's is: the service resolves a real
        // title or a context-specific label, so this fallback fires only on a malformed
        // payload and must not name a case.
        meetingTitle: (data.meetingTitle as string) ?? 'a call',
        scheduledStartIso: (data.scheduledStartIso as string) ?? '',
        scheduledEndIso: (data.scheduledEndIso as string) ?? '',
        expiresOn: (data.expiresOn as string) ?? '',
        joinUrl: `${BASE_URL}/join/${joinToken}`,
        // ⚠ THE SHELL'S FOOTER BASE, DELIBERATELY SEPARATE FROM `joinUrl` — passing the join
        // URL here would mint `…/join/{RAW_TOKEN}/legal/privacy`: a dead link AND a second
        // copy of the credential.
        baseUrl: BASE_URL,
      }),
      subject: 'Your new link for the video call',
    };
  },

  // BAL-442 — a lobby guest recovered their own link. Email to THAT ADDRESS only (the external
  // `email_address` path — no user row to hydrate). The CTA is the ONLY credential-bearing
  // string and the raw token is never rendered as copyable text (the `proposal-shared` rule).
  // ⚠ THE SUBJECT NAMES NOBODY — this row was self-claimed, so there is no inviter, and nothing
  // caller-supplied reaches the subject.
  // ⚠ NO BILLING LINE — see the file docblock on `meeting-guest-emails.tsx`.
  'meeting-guest-reentry-link': (data) => {
    const joinToken = (data.joinToken as string) ?? '';
    const meetingId = (data.meetingId as string) ?? '';
    return {
      component: React.createElement(MeetingGuestReentryLinkEmail, {
        guestName: data.guestName as string | undefined,
        meetingTitle: (data.meetingTitle as string) ?? 'a call',
        scheduledStartIso: (data.scheduledStartIso as string) ?? '',
        scheduledEndIso: (data.scheduledEndIso as string) ?? '',
        expiresOn: (data.expiresOn as string) ?? '',
        // ⚠⚠ THE **RESUME** ROUTE, NOT `/join/{token}` (RULING 3). `app/join/[token]/page.tsx`
        // asserts a self-claimed lobby row never reaches that route, and it drags in the
        // roster/inviter path. The resume page writes the token into sessionStorage and
        // replaces into the clean lobby URL.
        joinUrl: `${BASE_URL}/join/m/${meetingId}/resume/${joinToken}`,
        // ⚠ THE SHELL'S FOOTER BASE, DELIBERATELY SEPARATE FROM `joinUrl`.
        baseUrl: BASE_URL,
      }),
      subject: 'Your link back into the video call',
    };
  },

  // BAL-408 — a guest's access was revoked. To that person ONLY, no CTA (their link is
  // dead and there is nothing else an external non-user may open).
  'meeting-guest-removed': (data) => ({
    component: React.createElement(MeetingGuestRemovedEmail, {
      guestName: data.guestName as string | undefined,
      meetingTitle: (data.meetingTitle as string) ?? 'a call',
      scheduledStartIso: (data.scheduledStartIso as string) ?? '',
      baseUrl: BASE_URL,
    }),
    subject: 'Your call invitation has been withdrawn',
  }),

  // BAL-134 — the Balo-ops salvage alert. `recipient: 'admin'` resolves to the literal
  // `OPS_NOTIFICATION_EMAIL` in the dispatcher (the `project-match-requested` precedent).
  // ⚠ THE SUBJECT NAMES NO PERSON — ops triages by meeting, and a name frozen at schedule time
  // would be stale by fire time and is PII parked in a table for nothing.
  'meeting-expert-absent-admin': (data) => ({
    component: React.createElement(MeetingExpertAbsentAdminEmail, {
      meetingId: (data.meetingId as string) ?? '',
      minutesPastStart: numberCount(data.minutesPastStart),
      contextLabel: humaniseContextType(data.contextType),
      scheduledStartIso: (data.scheduledStartIso as string) ?? '',
      baseUrl: BASE_URL,
    }),
    subject: 'Expert has not joined a consultation',
  }),

  // BAL-134 — the client nudge. ⚠ NO BILLING LINE ANYWHERE: nothing is charged until both
  // sides are present, so a charge claim would be false, and a "you will be charged" line would
  // be a threat aimed at somebody a few minutes late.
  'meeting-client-absent': (data) => ({
    component: React.createElement(MeetingClientAbsentEmail, {
      firstName: (data.recipientName as string) ?? 'there',
      // ⚠ EXPLICITLY `undefined` RATHER THAN A PLACEHOLDER — the component renders
      // party-neutral copy for it, and inventing a name on a live delivery surface is worse
      // than saying "your expert".
      waitingPartyName:
        typeof data.waitingPartyName === 'string' && data.waitingPartyName.length > 0
          ? data.waitingPartyName
          : undefined,
      meetingId: (data.meetingId as string) ?? '',
      baseUrl: BASE_URL,
    }),
    subject: 'Your consultation has started',
  }),

  // BAL-400 (D4) — the CLIENT half of `booking.confirmed`. Prospective copy names the expert
  // PARTY (`expertPartyLabel`), never a pronoun. CTA always deep-links to the case; the join
  // link is a body line, gated on `provisioned` (D2c — a Daily-room failure must never
  // promise a dead link). No calendar claim (D2a): only the expert's own calendar is written.
  'booking-confirmed-client': (data) => {
    const expertParty = (data.expertPartyLabel as string) ?? 'Your expert';
    const isNewCase = data.isNewCase === true;
    const engagementId = (data.engagementId as string) ?? '';
    const joinPath = (data.joinPath as string) ?? '';
    return {
      component: React.createElement(BookingConfirmedClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        counterpartyLabel: expertParty,
        caseTitle: (data.caseTitle as string) ?? 'your case',
        scheduledStartIso: (data.scheduledStartIso as string) ?? '',
        durationMinutes: numberCount(data.durationMinutes),
        recipientTimezone: readRecipientTimezone(data.recipientTimezone),
        isNewCase,
        priorConsultationCount: numberCount(data.priorConsultationCount),
        guestCount: numberCount(data.guestCount),
        provisioned: data.provisioned === true,
        joinUrl: `${BASE_URL}${joinPath}`,
        caseUrl: `${BASE_URL}/cases/${engagementId}`,
        baseUrl: BASE_URL,
      }),
      subject: bookingConfirmedSubject('client', expertParty, isNewCase),
    };
  },

  // BAL-400 (D4) — the EXPERT half of the same event. Prospective copy names the CLIENT
  // company (`clientCompanyName`), never an invented individual. Same CTA/join-link/no-calendar
  // rules as the client half.
  'booking-confirmed-expert': (data) => {
    const clientCompany = (data.clientCompanyName as string) ?? 'A client';
    const isNewCase = data.isNewCase === true;
    const engagementId = (data.engagementId as string) ?? '';
    const joinPath = (data.joinPath as string) ?? '';
    return {
      component: React.createElement(BookingConfirmedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        counterpartyLabel: clientCompany,
        caseTitle: (data.caseTitle as string) ?? 'the case',
        scheduledStartIso: (data.scheduledStartIso as string) ?? '',
        durationMinutes: numberCount(data.durationMinutes),
        recipientTimezone: readRecipientTimezone(data.recipientTimezone),
        isNewCase,
        priorConsultationCount: numberCount(data.priorConsultationCount),
        guestCount: numberCount(data.guestCount),
        provisioned: data.provisioned === true,
        joinUrl: `${BASE_URL}${joinPath}`,
        caseUrl: `${BASE_URL}/cases/${engagementId}`,
        baseUrl: BASE_URL,
      }),
      subject: bookingConfirmedSubject('expert', clientCompany, isNewCase),
    };
  },

  // BAL-409 — the CLIENT half of `booking.rescheduled`. Prospective copy names the expert
  // PARTY, never a pronoun. NO CALENDAR CLAIM (D14) — only the expert's own calendar is ever
  // written, and the amend has not necessarily run yet at publish time.
  // BAL-411 — `?? 'client'` is the DEPLOY-SKEW FALLBACK: an older publisher's payload may not
  // carry `initiatedBy` yet, and the pre-BAL-411 copy is exactly what that fallback reproduces.
  'booking-rescheduled-client': (data) => {
    const expertParty = (data.expertPartyLabel as string) ?? 'Your expert';
    const engagementId = (data.engagementId as string) ?? '';
    const initiatedBy: BookingRescheduledInitiator =
      data.initiatedBy === 'expert' ? 'expert' : 'client';
    return {
      component: React.createElement(BookingRescheduledClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        counterpartyLabel: expertParty,
        caseTitle: (data.caseTitle as string) ?? 'your case',
        previousScheduledStartIso: (data.previousScheduledStartIso as string) ?? '',
        scheduledStartIso: (data.scheduledStartIso as string) ?? '',
        durationMinutes: numberCount(data.durationMinutes),
        recipientTimezone: readRecipientTimezone(data.recipientTimezone),
        caseUrl: `${BASE_URL}/cases/${engagementId}`,
        baseUrl: BASE_URL,
        initiatedBy,
      }),
      subject: bookingRescheduledSubject('client', expertParty, initiatedBy),
    };
  },

  // BAL-410 — the CLIENT half of `booking.cancelled`. ⚠ ALSO the template rendered for the
  // `meeting_party_participants` fan-out arm: those recipients ARE the client side, so they read
  // the client copy. Prospective copy names the expert PARTY; the retrospective attribution
  // (`cancelledByLabel`) is assembled by the publisher, person-with-"@ party".
  // ⚠ `holdReleased` IS DELIBERATELY NOT PASSED. The email never mentions the hold — that line
  // is in-app only (the ticket: no money moved, and an email implies something went wrong).
  'booking-cancelled-client': (data) => bookingCancelledClientTemplate(data),

  // The BOOKER, told that a COLLEAGUE cancelled (`cancelledBy: 'client'`, but the recipient is not
  // the actor). Same copy as above with the actor inference switched off, so the booker reads who
  // cancelled rather than "You cancelled".
  'booking-cancelled-client-colleague': (data) => bookingCancelledClientTemplate(data, false),

  // BAL-410 — the EXPERT half. Prospective copy names the client COMPANY.
  'booking-cancelled-expert': (data) => {
    const clientCompany = (data.clientCompanyName as string) ?? 'A client';
    const engagementId = (data.engagementId as string) ?? '';
    const cancelledBy = readCancelledBy(data.cancelledBy);
    const reason = readCancelReason(data.reason);
    return {
      component: React.createElement(BookingCancelledExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        counterpartyLabel: clientCompany,
        cancelledByLabel: (data.cancelledByLabel as string) ?? clientCompany,
        caseTitle: (data.caseTitle as string) ?? 'the case',
        scheduledStartIso: (data.scheduledStartIso as string) ?? '',
        durationMinutes: numberCount(data.durationMinutes),
        recipientTimezone: readRecipientTimezone(data.recipientTimezone),
        cancelledBy,
        reason,
        caseUrl: `${BASE_URL}/cases/${engagementId}`,
        baseUrl: BASE_URL,
      }),
      subject: bookingCancelledSubject('expert', clientCompany, cancelledBy, reason),
    };
  },

  // BAL-409 — the EXPERT half of the same event. Prospective copy names the CLIENT company,
  // never an invented individual. Same no-calendar-claim rule as the client half.
  // BAL-411 — same deploy-skew fallback as the client half above.
  'booking-rescheduled-expert': (data) => {
    const clientCompany = (data.clientCompanyName as string) ?? 'A client';
    const engagementId = (data.engagementId as string) ?? '';
    const initiatedBy: BookingRescheduledInitiator =
      data.initiatedBy === 'expert' ? 'expert' : 'client';
    return {
      component: React.createElement(BookingRescheduledExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        counterpartyLabel: clientCompany,
        caseTitle: (data.caseTitle as string) ?? 'the case',
        previousScheduledStartIso: (data.previousScheduledStartIso as string) ?? '',
        scheduledStartIso: (data.scheduledStartIso as string) ?? '',
        durationMinutes: numberCount(data.durationMinutes),
        recipientTimezone: readRecipientTimezone(data.recipientTimezone),
        caseUrl: `${BASE_URL}/cases/${engagementId}`,
        baseUrl: BASE_URL,
        initiatedBy,
      }),
      subject: bookingRescheduledSubject('expert', clientCompany, initiatedBy),
    };
  },

  // BAL-411 — the expert proposed alternative times. Prospective copy names the expert
  // individual with "@ company" on first mention, mirroring the client-facing half's posture.
  'reschedule-proposal-sent': (data) => {
    const expertPerson = (data.expertPersonLabel as string) ?? 'Your expert';
    const engagementId = (data.engagementId as string) ?? '';
    const optionStartIsos = Array.isArray(data.optionStartIsos)
      ? data.optionStartIsos.filter((iso): iso is string => typeof iso === 'string')
      : [];
    return {
      component: React.createElement(RescheduleProposalSentEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        expertPersonLabel: expertPerson,
        caseTitle: (data.caseTitle as string) ?? 'your case',
        originalScheduledStartIso: (data.originalScheduledStartIso as string) ?? '',
        optionStartIsos,
        durationMinutes: numberCount(data.durationMinutes),
        recipientTimezone: readRecipientTimezone(data.recipientTimezone),
        caseUrl: `${BASE_URL}/cases/${engagementId}`,
        baseUrl: BASE_URL,
      }),
      subject: rescheduleProposalSentSubject(expertPerson),
    };
  },

  // BAL-411 — the client declined every option. Retrospective copy names the person who
  // answered, with "@ company" on first mention, never an address.
  'reschedule-proposal-declined': (data) => {
    const declinedBy = (data.declinedByLabel as string) ?? 'The client';
    const engagementId = (data.engagementId as string) ?? '';
    return {
      component: React.createElement(RescheduleProposalDeclinedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        declinedByLabel: declinedBy,
        caseTitle: (data.caseTitle as string) ?? 'the case',
        originalScheduledStartIso: (data.originalScheduledStartIso as string) ?? '',
        durationMinutes: numberCount(data.durationMinutes),
        recipientTimezone: readRecipientTimezone(data.recipientTimezone),
        caseUrl: `${BASE_URL}/cases/${engagementId}`,
        baseUrl: BASE_URL,
      }),
      subject: rescheduleProposalDeclinedSubject(declinedBy),
    };
  },

  // BAL-283 (Ruling 3) — the expert shared availability on a project-request thread. Links the
  // CONVERSATION, never a raw booking deep link (one entry point into the dialog). Retrospective
  // copy names the PERSON with "@ party" on first mention (CLAUDE.md).
  //
  // ⚠ NO `'their agency'` PLACEHOLDER (round-1 W2) — the same rule this file already states at
  // the BAL-409 arm above: an unsubstituted-looking stand-in reads worse than the bare name it
  // was trying to improve on. The honest fallback for a missing party label is the PERSON'S OWN
  // NAME, which is also exactly what `personWithOrgLabel` collapses to.
  'availability-shared-client': (data) => {
    const expertPersonName = (data.expertPersonName as string) ?? 'An expert';
    const expertPartyLabel = (data.expertPartyLabel as string) ?? expertPersonName;
    const requestId = (data.requestId as string) ?? '';
    return {
      component: React.createElement(AvailabilitySharedClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        expertPersonName,
        expertPartyLabel,
        requestTitle: (data.requestTitle as string) ?? 'your request',
        requestUrl: `${BASE_URL}/projects/${requestId}`,
        baseUrl: BASE_URL,
      }),
      subject: availabilitySharedSubject(expertPersonName, expertPartyLabel),
    };
  },

  // BAL-283 — the CLIENT half of `conversation.intro_call_booked`. No money field to leak
  // (Ruling 2); no calendar claim (only the join link, gated on `provisioned`).
  'intro-call-booked-client': (data) => {
    const expertParty = (data.expertPartyLabel as string) ?? 'Your expert';
    const requestId = (data.requestId as string) ?? '';
    const joinPath = (data.joinPath as string) ?? '';
    const callKind = introCallBookedKind(data.callKind);
    return {
      component: React.createElement(IntroCallBookedClientEmail, {
        callKind,
        firstName: (data.recipientName as string) ?? 'there',
        counterpartyLabel: expertParty,
        requestTitle: (data.requestTitle as string) ?? 'your request',
        scheduledStartIso: (data.scheduledStartIso as string) ?? '',
        durationMinutes: numberCount(data.durationMinutes),
        recipientTimezone: readRecipientTimezone(data.recipientTimezone),
        guestCount: numberCount(data.guestCount),
        provisioned: data.provisioned === true,
        joinUrl: `${BASE_URL}${joinPath}`,
        requestUrl: `${BASE_URL}/projects/${requestId}`,
        baseUrl: BASE_URL,
      }),
      subject: introCallBookedSubject('client', expertParty, callKind),
    };
  },

  // BAL-283 — the EXPERT half of the same event.
  //
  // ⚠ RETROSPECTIVE, SO IT NAMES THE PERSON "@ company" ON FIRST MENTION (round-1 MAJOR UX,
  // CLAUDE.md). A completed action reported after the fact is retrospective, not prospective —
  // the earlier "prospective" reading here was simply wrong. Its mirror
  // `availability-shared-client` already names the person; carrying only the company told the
  // expert *that* someone from Northwind booked but never *who*, while the client was told
  // exactly which named person acted. `personWithOrgLabel` (not a hand-concatenation) so a
  // client with no company label on file degrades to the bare person name.
  'intro-call-booked-expert': (data) => {
    const clientPerson = (data.clientPersonName as string) ?? 'A client';
    const clientCompany = personWithOrgLabel(clientPerson, data.clientCompanyName as string);
    const requestId = (data.requestId as string) ?? '';
    const joinPath = (data.joinPath as string) ?? '';
    const callKind = introCallBookedKind(data.callKind);
    return {
      component: React.createElement(IntroCallBookedExpertEmail, {
        callKind,
        firstName: (data.recipientName as string) ?? 'there',
        counterpartyLabel: clientCompany,
        requestTitle: (data.requestTitle as string) ?? 'the request',
        scheduledStartIso: (data.scheduledStartIso as string) ?? '',
        durationMinutes: numberCount(data.durationMinutes),
        recipientTimezone: readRecipientTimezone(data.recipientTimezone),
        guestCount: numberCount(data.guestCount),
        provisioned: data.provisioned === true,
        joinUrl: `${BASE_URL}${joinPath}`,
        requestUrl: `${BASE_URL}/projects/${requestId}`,
        baseUrl: BASE_URL,
      }),
      subject: introCallBookedSubject('expert', clientCompany, callKind),
    };
  },

  // BAL-431 / ADR-1048 — a CLIENT shared a file with one candidate track. `projectRequestId`
  // here is `data.requestId` (matches the `RequestFileSharedWithExpertPayload` field name),
  // NOT the generic `projectRequestId` alias other project.* templates use.
  //
  // ⚠ NO AUDIENCE, TRACK-COUNT OR SIBLING NAME MAY EVER APPEAR HERE (ADR-1048 §3).
  'request-file-shared-expert': (data) => {
    const clientCompanyName = (data.clientCompanyName as string) ?? 'The client';
    const sharedByPersonLabel = (data.sharedByPersonLabel as string) ?? 'The client';
    const requestId = (data.requestId as string) ?? '';
    return {
      component: React.createElement(RequestFileSharedExpertEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        clientCompanyName,
        sharedByPersonLabel,
        fileName: (data.fileName as string) ?? 'a file',
        noteExcerpt: data.noteExcerpt as string | undefined,
        requestTitle: (data.requestTitle as string) ?? 'the request',
        requestId,
        baseUrl: BASE_URL,
      }),
      subject: requestFileSharedExpertSubject(sharedByPersonLabel),
    };
  },

  // BAL-431 — the mirror: an EXPERT uploaded to their own track, notifying the client contact.
  'request-file-shared-client': (data) => {
    const expertPartyLabel = (data.expertPartyLabel as string) ?? 'Your expert';
    const expertPersonLabel = (data.expertPersonLabel as string) ?? expertPartyLabel;
    const requestId = (data.requestId as string) ?? '';
    return {
      component: React.createElement(RequestFileSharedClientEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        expertPartyLabel,
        expertPersonLabel,
        fileName: (data.fileName as string) ?? 'a file',
        noteExcerpt: data.noteExcerpt as string | undefined,
        requestTitle: (data.requestTitle as string) ?? 'the request',
        requestId,
        baseUrl: BASE_URL,
      }),
      subject: requestFileSharedClientSubject(expertPersonLabel),
    };
  },

  // BAL-409 — the guest-facing half of the same move. NO `joinUrl` (see the component's own
  // docblock): the existing link still works because the reschedule transaction extended its
  // expiry, never rotated it.
  'meeting-guest-rescheduled': (data) => ({
    component: React.createElement(MeetingGuestRescheduledEmail, {
      guestName: data.guestName as string | undefined,
      meetingTitle: (data.meetingTitle as string) ?? 'a call',
      previousScheduledStartIso: (data.previousScheduledStartIso as string) ?? '',
      scheduledStartIso: (data.scheduledStartIso as string) ?? '',
      scheduledEndIso: (data.scheduledEndIso as string) ?? '',
      expiresOn: (data.expiresOn as string) ?? '',
      baseUrl: BASE_URL,
    }),
    subject: 'This call has moved',
  }),

  // BAL-475 / BAL-476 — the Balo-organised calendar message, rendered per recipient by
  // `channels/calendar-invite-delivery.ts` alongside the ICS attachment. `summary` is
  // pre-resolved by `resolveCalendarInviteFacts`.
  //
  // ⚠ THE SUBJECT IS A LOOKUP OVER ALL FIVE TRANSITIONS, NOT A RESCHEDULE SPECIAL CASE. An
  // earlier version of this note said "subject differs only for a reschedule", which stopped
  // being true when BAL-476 put the two WITHDRAWALS on this same template: `cancelled` and
  // `guest_removed` carry their own prefixes ("Cancelled", "Invitation withdrawn"), and an
  // invite-shaped subject on either would be the one thing the copy must not do. The prefix
  // comes off `TRANSITION_CHROME`, the SAME table the body's heading does, so a subject
  // cannot drift from the email it announces.
  'meeting-calendar-invite': (data) => {
    const summary = (data.summary as string) ?? 'your call';
    const transition = (data.transition as CalendarInviteEmailTransition) ?? 'booked';
    const audience = (data.audience as CalendarInviteEmailAudience) ?? 'member';
    const base = {
      recipientName: (data.recipientName as string) ?? 'there',
      summary,
      startIso: (data.startIso as string) ?? '',
      endIso: (data.endIso as string) ?? '',
      transition,
      baseUrl: BASE_URL,
      recipientTimezone: readRecipientTimezone(data.recipientTimezone),
      ...(typeof data.addToCalendarUrl === 'string'
        ? { addToCalendarUrl: data.addToCalendarUrl }
        : {}),
    };
    // F29 (fix round 1, UX5) — the discriminated union is constructed HERE, at the one seam
    // that turns untyped `data` into typed props: a `member` audience always carries a
    // `memberJoinUrl` string (never `undefined`), matching what
    // `resolveCalendarInviteFacts` already guarantees.
    const props: MeetingCalendarInviteEmailProps =
      audience === 'guest'
        ? { ...base, audience: 'guest' }
        : { ...base, audience: 'member', memberJoinUrl: (data.memberJoinUrl as string) ?? '' };
    return {
      component: React.createElement(MeetingCalendarInviteEmail, props),
      // BAL-476 — the subject prefix comes off the SAME table the body's chrome does, so a
      // withdrawal can never ship under an invite subject. The `?? 'booked'` defaulting above
      // is what keeps the untyped `data` seam total.
      subject: `${TRANSITION_CHROME[transition].previewPrefix}: ${sanitizeSubjectTitle(summary)}`,
    };
  },

  // BAL-522 — an explicit billing-email change, to the company's MANAGE_BILLING holders
  // (includes the actor, as confirmation). Copy comes from the ONE shared derivation
  // (`buildBillingEmailChangedCopy`) the in-app factory also calls. SUBJECT uses the LABELLED
  // "@ company" form, same as the body's first mention (CLAUDE.md's retrospective-attribution
  // rule — the `credit-saved-card-detached` F4 precedent).
  'billing-email-changed': (data) => {
    const copy = buildBillingEmailChangedCopy(data);
    return {
      component: React.createElement(BillingEmailChangedEmail, {
        firstName: (data.recipientName as string) ?? 'there',
        label: copy.label,
        companyName: copy.companyName,
        newEmail: copy.newEmail,
        previousEmail: copy.previousEmail,
        ctaUrl: `${BASE_URL}/settings/billing`,
        baseUrl: BASE_URL,
      }),
      subject: `${sanitizeSubjectTitle(copy.label)} updated your team's billing email`,
    };
  },

  // BAL-522 — the PREVIOUS billing-email address, told it is no longer the contact. Email
  // only — no in-app surface for a possibly-non-user recipient. Never prints the new address.
  'billing-email-changed-previous': (data) => {
    const copy = buildBillingEmailChangedCopy(data);
    return {
      component: React.createElement(BillingEmailChangedPreviousEmail, {
        label: copy.label,
        companyName: copy.companyName,
        baseUrl: BASE_URL,
      }),
      subject: `Your address is no longer ${sanitizeSubjectTitle(copy.companyName)}'s billing contact`,
    };
  },

  // BAL-652 — the delayed, collapsed missed-call email (copy sheet §2). Template names are shared
  // with the in-app registry and resolved per channel.
  'call-missed-client': (data) => callMissedEmail('client', data),
  'call-missed-expert': (data) => callMissedEmail('expert', data),
};

export function getEmailTemplate(
  templateName: string,
  data: Record<string, unknown>
): TemplateOutput {
  const factory = templates[templateName];
  if (!factory) {
    throw new Error(`Unknown email template: ${templateName}`);
  }
  const rerouted = renderReroutedEmail(templateName, data, BASE_URL);
  if (rerouted) {
    return { ...rerouted, subject: sanitizeSubjectTitle(rerouted.subject) };
  }
  return factory(data);
}
