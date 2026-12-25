export type NotificationChannel = 'email' | 'sms' | 'in-app';

export type SmsRecipientSide = 'client' | 'expert';

export interface NotificationRule {
  channel: NotificationChannel;
  /**
   * SMS rules only: the side this recipient acts on in this event. `'client'` requires
   * `users.client_sms_opted_in_at` (enforced in `sms.adapter.ts`). `'expert'` is the expert's own
   * alert and needs no client consent. Every SMS rule declares it (`rules.test.ts`).
   */
  recipientSide?: SmsRecipientSide;
  recipient:
    | 'self'
    | 'expert'
    | 'client'
    | 'admin'
    | 'non_selected_experts'
    | 'admin_users'
    | 'email_address'
    | 'billing_creator'
    | 'party_admins'
    | 'company_billing_admins'
    | 'owner'
    // BAL-622 — the user who raised a change request (`payload.requestedByUserId`); a single
    // publisher-resolved id like `billing_creator`, so it flows the single-recipient path.
    | 'requester'
    // BAL-408 — the live participants of ONE SIDE of a meeting. None of the shipped kinds
    // expressed "the same-party members of this meeting": `party_admins` is admin-only and
    // party-scoped, `client`/`expert` are single recipients. The id list is resolved by the
    // PUBLISHER (`payload.recipientUserIds`), never by the resolver — that is what keeps a
    // `meeting_guests` read out of the notification engine.
    | 'meeting_party_participants'
    // BAL-540 — every expert whose track was live at request-close. Same
    // publisher-resolves-the-ids shape as `meeting_party_participants` (also over
    // `payload.recipientUserIds`) — a membership read has no place inside the notification
    // engine. A distinct KIND so the rules table stays legible about WHO it fans out to.
    | 'request_track_experts'
    // BAL-475 — the single recipient named INSIDE `payload.calendarInvite.recipient` (a user OR
    // a meeting guest), as an id. Resolved by the dispatcher, addressed by the email channel.
    // Used by exactly one event — never a fan-out kind, because the ICS names exactly one
    // attendee, the recipient, so one payload can never serve two people.
    | 'calendar_invite_recipient'
    // BAL-631 — the delivering expert's agency owners/admins (`data.deliveringAgencyAdminUserIds`),
    // hydrated by the resolver from the payload's `expertProfileId`; the delivering expert and the
    // actor are already excluded from the list.
    | 'delivering_agency_admins'
    // BAL-688 (ADR-1034) — the MANAGE_BILLING holders of the agency named by `payload.agencyId`
    // (`data.agencyBillingUserIds`), hydrated by the resolver. The payee agency's owners and admins,
    // and a solo expert (the owner of their own agency of one). On `agency.payout_details_needed`
    // the approved expert (`payload.memberUserId`) is already excluded from the list.
    | 'agency_billing_admins'
    // BAL-652 — the one user a Call now ring is aimed at (`payload.calleeUserId`). A single
    // publisher-resolved id like `requester`, so it flows the single-recipient path and stays out
    // of the fan-out kinds. The callee's side flips with `payload.callerSide`, which is why the
    // call rules below are paired per side.
    | 'callee'
    // BAL-691 — the owner a staff transfer just demoted to admin (`payload.previousOwnerUserId`).
    // A single publisher-resolved id like `requester`, so it flows the single-recipient path.
    // The new owner is `self` (`payload.userId`).
    | 'previous_owner';
  template: string;
  timing: 'immediate'; // No scheduling yet
  condition?: (context: RuleContext) => boolean;
  priority?: 'normal' | 'critical';
}

export interface RuleContext {
  event: string;
  payload: Record<string, unknown>;
  data: Record<string, unknown>;
}

/** The common email + in-app rule pair for a single recipient/template. */
function emailAndInApp(
  recipient: NotificationRule['recipient'],
  template: string,
  condition?: NotificationRule['condition']
): NotificationRule[] {
  return [
    {
      channel: 'email',
      recipient,
      template,
      timing: 'immediate',
      priority: 'normal',
      ...(condition ? { condition } : {}),
    },
    {
      channel: 'in-app',
      recipient,
      template,
      timing: 'immediate',
      ...(condition ? { condition } : {}),
    },
  ];
}

/** BAL-689: the invited address already belongs to a Balo user (publisher set `userId`). */
const hasInviteeAccount: NonNullable<NotificationRule['condition']> = (ctx) =>
  typeof ctx.payload.userId === 'string';

/** BAL-684: the role change promoted the member to admin. */
const isMadeAdmin: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.payload.change === 'made_admin';

/** BAL-684: the role change demoted the member to the base role. */
const isMadeBase: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.payload.change === 'made_base';

/** BAL-684: a non-owner promoted someone, so the publisher named the owner to tell. */
const madeAdminWithOwnerToTell: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.payload.change === 'made_admin' && typeof ctx.payload.ownerUserId === 'string';

/** BAL-690: the removal happened in a company. */
const isCompanyParty: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.payload.partyType === 'company';

/** BAL-685: the removal happened in an agency. */
const isAgencyParty: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.payload.partyType === 'agency';

/** The publisher resolved at least one fan-out recipient into `payload.recipientUserIds`. */
const hasPartyRecipients: NonNullable<NotificationRule['condition']> = (ctx) =>
  Array.isArray(ctx.payload.recipientUserIds) && ctx.payload.recipientUserIds.length > 0;

/** BAL-688: the payee agency has billing holders (hydrated from `payload.agencyId`) to tell. */
const payeeBillingHoldersResolved: NonNullable<NotificationRule['condition']> = (ctx) =>
  typeof ctx.payload.agencyId === 'string' &&
  Array.isArray(ctx.data.agencyBillingUserIds) &&
  ctx.data.agencyBillingUserIds.length > 0;

/**
 * BAL-688: no payee agency was known at booking, or it has no billing holders, so the delivering
 * expert is told, as before. The exact complement of {@link payeeBillingHoldersResolved}.
 */
const payeeBillingHoldersMissing: NonNullable<NotificationRule['condition']> = (ctx) =>
  !payeeBillingHoldersResolved(ctx);

/** Creator FYI fires only when the creator differs from the owner (recipientId). */
const creatorIsDistinctMember: NonNullable<NotificationRule['condition']> = (ctx) =>
  typeof ctx.payload.creatorUserId === 'string' &&
  ctx.payload.creatorUserId !== ctx.payload.recipientId;

/** The change-order requester is notified only when they are not already the owner recipient. */
const requesterIsDistinctFromOwner: NonNullable<NotificationRule['condition']> = (ctx) =>
  typeof ctx.payload.requestedByUserId === 'string' &&
  ctx.payload.requestedByUserId !== ctx.payload.recipientId;

/** SMS gate: the recipient has a verified phone (mirrors `booking-confirmed-sms`). */
const recipientPhoneVerified: NonNullable<NotificationRule['condition']> = (ctx) => {
  const user = ctx.data.user as { phoneVerifiedAt?: string | Date } | undefined;
  return !!user?.phoneVerifiedAt;
};

/**
 * BAL-411 — the SMS arm on `reschedule_proposal.sent` fires only when the ORIGINAL start is
 * imminent. Payload-only, deliberately: unlike `recipientPhoneVerified` above, this condition
 * carries NO phone-verification check, because `meeting_party_participants` is a FAN-OUT
 * recipient (`payload.recipientUserIds`, resolved by the web action) — there is no single
 * `data.user` to hydrate here the way a `'self'`/`'expert'` rule's `ctx.data.user` has one. The
 * per-RECIPIENT phone-verified gate lives where it CAN run per-recipient: `sms.adapter.ts`'s
 * `processSmsJob`, which resolves each fan-out recipient's own user row before sending.
 */
const rescheduleProposalIsUrgent: NonNullable<NotificationRule['condition']> = (ctx) =>
  typeof ctx.payload.hoursToStart === 'number' && ctx.payload.hoursToStart < 2;

/**
 * `engagement.expert_reassigned` and `proposal.expert_reassigned`: the new expert is told unless
 * they assigned themselves.
 */
const reassignedToSomeoneElse: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.payload.assignedToSelf !== true;

/** BAL-702: the handover revoked at least one staff-sent proposal link. */
export function hasRevokedStaffLinks(payload: Record<string, unknown>): boolean {
  return Array.isArray(payload.revokedStaffLinks) && payload.revokedStaffLinks.length > 0;
}

/**
 * BAL-702 — `proposal.expert_reassigned`'s Balo-side arm: a staff-sent link died with the old
 * track, or nobody has joined the company, so only Balo staff can get the proposal to the client.
 */
const handoverNeedsBalo: NonNullable<NotificationRule['condition']> = (ctx) =>
  hasRevokedStaffLinks(ctx.payload) || ctx.data.awaitingClientClaim === true;

/**
 * `engagement.expert_reassigned`: the SMS arm fires only when the next consultation is imminent.
 * Payload-only, for the same fan-out reason as {@link rescheduleProposalIsUrgent}: the per-recipient
 * phone gate lives in `sms.adapter.ts`.
 */
const nextConsultationIsImminent: NonNullable<NotificationRule['condition']> = (ctx) =>
  typeof ctx.payload.hoursToNextConsultation === 'number' &&
  ctx.payload.hoursToNextConsultation >= 0 &&
  ctx.payload.hoursToNextConsultation < 2;

/**
 * BAL-283 (owner amendment) — the flat 24h re-notify window for
 * `conversation.availability_shared`. PAYLOAD-ONLY and CLOCK-FREE: it compares the two
 * instants the publisher already holds (`sharedAtIso`, `previousSharedAtIso`), so it is
 * deterministic, unit-testable, and needs no last-sent store — of which the engine has none.
 *
 * ⚠ IT THROTTLES ON THE LAST *SHARE*, NOT THE LAST SUCCESSFUL DELIVERY. A suppressed or
 * failed send still advances `availability_shared_at`. Accepted — see the payload's own
 * docblock for why the expert's toast is worded to never claim the client was emailed.
 *
 * ⚠ FAILS OPEN on an unparseable timestamp: the cost is one extra email, versus silently
 * dropping a legitimate first nudge.
 */
const AVAILABILITY_RESHARE_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;

const availabilityReshareWindowElapsed: NonNullable<NotificationRule['condition']> = (ctx) => {
  const previous = ctx.payload.previousSharedAtIso;
  if (typeof previous !== 'string') return true; // first share
  const previousAt = Date.parse(previous);
  const sharedAt = Date.parse(String(ctx.payload.sharedAtIso));
  if (!Number.isFinite(previousAt) || !Number.isFinite(sharedAt)) return true;
  return sharedAt - previousAt >= AVAILABILITY_RESHARE_MIN_INTERVAL_MS;
};

/**
 * Fires only when the publisher set `payload.recipientEmail`, exactly the field
 * `dispatchExternalEmail` hard-reads, so a missing address never trips the dispatcher's "missing
 * payload.recipientEmail" warn. BAL-522: `billing.email_changed` carries it only when there IS a
 * previous address (never on a first-ever explicit set — there is nobody to notify). BAL-696: the
 * contact holds no account in the company, so the publisher set it.
 */
const hasRecipientEmail: NonNullable<NotificationRule['condition']> = (ctx) =>
  typeof ctx.payload.recipientEmail === 'string' && ctx.payload.recipientEmail.length > 0;

/** BAL-696 — the contact now holds the company, so the publisher set `ownerUserId`. */
const hasOwnerUserId: NonNullable<NotificationRule['condition']> = (ctx) =>
  typeof ctx.payload.ownerUserId === 'string';

/** BAL-696 — the request has a Balo owner, so the publisher set `recipientUserId`. */
const hasRecipientUserId: NonNullable<NotificationRule['condition']> = (ctx) =>
  typeof ctx.payload.recipientUserId === 'string';

/**
 * `engagement.case_closed`'s CLIENT gate: skip a no-reviewer close rather than dead-lettering.
 * An owner-miss (BAL-572) publishes with `recipientId` absent, so this stays false and the
 * expert arm below is unaffected.
 */
const hasRecipientId: NonNullable<NotificationRule['condition']> = (ctx) =>
  typeof ctx.payload.recipientId === 'string';

/**
 * BAL-720 — the Balo-side alert on a submitted or resubmitted proposal. The resolver's
 * owner-else-admins hydrator sets `data.awaitingClientClaim` from the company's live membership
 * (the one shared predicate), so the alert exists only while nobody has joined the company.
 */
const awaitingClientClaim: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.data.awaitingClientClaim === true;

/**
 * BAL-604 — `project.track_passed`'s CLIENT gate: tell the client only when the track had been
 * opened to them. The publisher computes `clientSawTrack` with `relationshipIsOpened`, the one
 * client-visibility rule, so an expert who passed while unopened (e.g. from `invited`) is never
 * announced to a client who never saw them. Strictly `true`: anything else stays silent.
 */
const passedAfterClientSawTrack: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.payload.clientSawTrack === true;

/**
 * BAL-572 — `engagement.case_closed`'s EXPERT gate: the +30d inactivity sweep only, never a
 * client's deliberate `resolved` close. The expert already knows when they mark a case
 * resolved; a quiet close is the one they were not part of deciding.
 */
const closeReasonIsAutoInactive: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.payload.closeReason === 'auto_inactive';

/**
 * BAL-652 — Call now rules key on the CALLER's side, because the callee is the opposite one: a
 * client calling reaches an expert, an expert calling reaches a client. Payload-only.
 */
const calleeIsExpert: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.payload.callerSide === 'client';

const calleeIsClient: NonNullable<NotificationRule['condition']> = (ctx) =>
  ctx.payload.callerSide === 'expert';

/**
 * BAL-652 — the ring SMS fires only for a ring `startCallNow` wrote as `reachedBy: 'sms'`. That
 * decision (number, consent, presence, hours, daily cap) is made once, before the ring row is
 * written, so the rule never re-checks any of it. A ring whose `expiresAt` is missing or already
 * past is stale (a delayed or retried job) and sends nothing: an SMS for a call that can no longer
 * be answered is only noise.
 */
const ringReachedBySms: NonNullable<NotificationRule['condition']> = (ctx) => {
  if (ctx.payload.reachedBy !== 'sms') {
    return false;
  }
  const { expiresAt } = ctx.payload;
  return typeof expiresAt === 'string' && Date.parse(expiresAt) > Date.now();
};

export const notificationRules: Record<string, NotificationRule[]> = {
  'user.welcome': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'welcome',
      timing: 'immediate',
      priority: 'critical',
    },
  ],
  'expert.application_submitted': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'application-submitted',
      timing: 'immediate',
      priority: 'critical',
    },
  ],
  'expert.approved': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'expert-approved',
      timing: 'immediate',
      priority: 'critical',
    },
  ],
  // BAL-549 — the applicant's application was declined. EMAIL ONLY (no in-app): a decision this
  // consequential belongs in the inbox, and the applicant has no reason to return to a bell for
  // it. `priority: 'critical'` matches `expert.approved` — both are terminal decisions on a
  // person's standing with Balo.
  'expert.application_declined': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'expert-application-declined',
      timing: 'immediate',
      priority: 'critical',
    },
  ],
  // BAL-593 — a Balo-staff edit changed something on an `approved` application. EMAIL ONLY (no
  // in-app, no SMS), matching Decision 6: this is not time-sensitive the way a decision is, so
  // `priority: 'normal'` rather than `expert.approved` / `expert.application_declined`'s
  // `critical`. Published only for an edit on an ALREADY-APPROVED application — a pending edit
  // (`submitted` / `under_review`) sends nothing, and the planner's `no_changes` result never
  // publishes at all (H3/H5).
  'expert.application_edited': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'expert-application-edited',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  // BAL-325: referral invite to an EXTERNAL email (not a Balo user). The
  // 'email_address' recipient reads the address straight from the event payload in
  // the dispatcher — there is no user row to hydrate. Email channel only (no in-app
  // for a non-user).
  'expert.referral_invited': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'expert-referral-invited',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  // BAL-386: a client member shared a submitted proposal with an EXTERNAL colleague.
  // The 'email_address' recipient reads the address straight from the event payload
  // in the dispatcher — there is no user row to hydrate. Email channel ONLY, external
  // recipient, NO expert notification (mirrors expert.referral_invited).
  'proposal.shared': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'proposal-shared',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  // BAL-694: Balo staff sent (or resent) a submitted proposal to the pending owner contact of a
  // company nobody has joined. External `email_address` recipient (no user row), email only. The
  // adapter sends it as "{Owner} via Balo" with Reply-To the owner, from `payload.senderIdentity`.
  'proposal.sent_to_contact': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'proposal-sent-to-contact',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  // BAL-717: a public contact-form message, told to the internal contact inbox only. External
  // `email_address` recipient (`payload.recipientEmail`, pinned to the inbox constant by the publish
  // schema), one immediate email, no SMS. The adapter sends it from the sender's display name with
  // Reply-To the sender, from `payload.senderIdentity`; the jobId keys on the row id, so each
  // message is its own send.
  'contact.message_submitted': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'contact-message-submitted',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  // BAL-694: the contact's first open of their link on Balo — IN-APP to the Balo owner alone,
  // resolved by the publisher into `payload.recipientUserId`.
  'proposal.contact_opened': [
    {
      channel: 'in-app',
      recipient: 'self',
      template: 'proposal-contact-opened',
      timing: 'immediate',
    },
  ],
  // BAL-696: someone other than the contact accepted the proposal. The contact hears about it by
  // email while they hold no account in the company (`email_address`), and in-app once they do
  // (`owner`); the Balo owner (`self`, resolved by the publisher into `recipientUserId`) gets an
  // in-app notice. Each arm is gated on the one payload field its recipient reads. No SMS.
  'proposal.accepted_by_colleague': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'proposal-accepted-by-colleague',
      timing: 'immediate',
      priority: 'normal',
      condition: hasRecipientEmail,
    },
    {
      channel: 'in-app',
      recipient: 'owner',
      template: 'proposal-accepted-by-colleague',
      timing: 'immediate',
      condition: hasOwnerUserId,
    },
    {
      channel: 'in-app',
      recipient: 'self',
      template: 'proposal-accepted-by-colleague-balo-owner',
      timing: 'immediate',
      condition: hasRecipientUserId,
    },
  ],
  // BAL-697: a client's emailed reply was filed on a request — IN-APP to the Balo owner alone,
  // resolved by the ingest into `payload.recipientUserId`.
  'request.email_reply_received': [
    {
      channel: 'in-app',
      recipient: 'self',
      template: 'request-email-reply-received',
      timing: 'immediate',
    },
  ],
  // BAL-694: the day-3 follow-up while the contact link is still unopened — IN-APP to the Balo
  // owner (resolved at schedule time into `payload.recipientUserId`).
  'proposal.contact_unopened_reminder': [
    {
      channel: 'in-app',
      recipient: 'self',
      template: 'proposal-contact-unopened-reminder',
      timing: 'immediate',
    },
  ],
  // A DIRECT request: the client picked this expert. Two audiences, and BOTH must be told.
  //
  // ⚠ The expert is the one who has to act, so they get email + in-app (the
  // `project.expert_invited` pairing). Balo gets the same pair because this request lands on
  // the admin triage board (`/projects?lens=admin`, "Needs triage") the instant it is created
  // — before this rule, staff were never told a request existed, while the MATCH arm
  // (`project.match_requested`) did notify them. That asymmetry was unintentional: both arms
  // need triage, only one announced itself.
  //
  // ⚠ `admin_users`, NOT `admin`. `admin` resolves to OPS_NOTIFICATION_EMAIL, which is
  // SILENTLY SKIPPED when the env var is unset — the failure mode the api warns about at boot.
  // `admin_users` fans out to real `admin`/`super_admin` accounts, resolved at DISPATCH time,
  // so it also reaches staff promoted after the rule was written.
  // ⚠⚠ Adding an `admin_users` rule is NOT enough on its own — the event must also be listed
  // in `ADMIN_FANOUT_EVENTS` (resolver.ts) or hydrated by `hydrateOwnerElseAdmins`
  // (owner-else-admins.ts, for owner-first alerts), or `data.adminUserIds` is never hydrated and the
  // fan-out resolves to nobody, silently. See BAL-468's note there.
  'project.request_submitted': [
    {
      channel: 'email',
      recipient: 'expert',
      template: 'project-request-submitted',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'expert',
      template: 'project-request-submitted',
      timing: 'immediate',
    },
    {
      channel: 'email',
      recipient: 'admin_users',
      template: 'project-request-submitted-admin',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'project-request-submitted-admin',
      timing: 'immediate',
    },
  ],
  'project.match_requested': [
    {
      channel: 'email',
      recipient: 'admin',
      template: 'project-match-requested',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  'project.exploratory_requested': [
    {
      channel: 'email',
      recipient: 'client',
      template: 'project-exploratory-requested',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'client',
      template: 'project-exploratory-requested',
      timing: 'immediate',
    },
  ],
  'project.expert_invited': [
    {
      channel: 'email',
      recipient: 'expert',
      template: 'project-expert-invited',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'expert',
      template: 'project-expert-invited',
      timing: 'immediate',
    },
  ],
  'project.eoi_submitted': [
    {
      channel: 'email',
      recipient: 'client',
      template: 'project-eoi-submitted',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'client',
      template: 'project-eoi-submitted',
      timing: 'immediate',
    },
  ],
  // BAL-272: the client asked this expert for a formal proposal — a commit
  // moment, so it is email-worthy (unlike per-message chatter, in-app only).
  'project.proposal_requested': [
    {
      channel: 'email',
      recipient: 'expert',
      template: 'project-proposal-requested',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'expert',
      template: 'project-proposal-requested',
      timing: 'immediate',
    },
    // BAL-315: client heads-up when an ADMIN requested a proposal on the client's
    // behalf. In-app only (email is a deferred follow-up). Gated on `initiatedBy`
    // so the client's OWN request (`initiatedBy: 'client'`) never self-notifies.
    // recipient:'client' resolves via payload.recipientId (the request owner).
    {
      channel: 'in-app',
      recipient: 'client',
      template: 'project-proposal-requested-client',
      timing: 'immediate',
      // BAL-720: an invite-to-propose on a company nobody has joined has no client to tell.
      condition: (ctx) =>
        ctx.payload.initiatedBy === 'admin' && ctx.payload.invitedToPropose !== true,
    },
  ],
  // BAL-288: the expert submitted a formal proposal — a commit moment the client
  // is waiting on, so email-worthy (plus in-app). recipient:'client' resolves via
  // payload.recipientId (the request owner's user id).
  // BAL-720: the client arm needs a recipient (none while nobody has joined); the Balo owner,
  // else every admin, is alerted while the company is awaiting claim.
  'project.proposal_submitted': [
    ...emailAndInApp('client', 'project-proposal-submitted', hasRecipientId),
    ...emailAndInApp('admin_users', 'project-proposal-submitted-admin', awaitingClientClaim),
  ],
  // BAL-663: the follow-up while proposals still await review — email only. The recipient is
  // already resolved to a user id at schedule time (`payload.recipientUserId`), so `self`.
  'project.proposal_review_reminder': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'project-proposal-review-reminder',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  // BAL-664: the follow-up while an invited expert has not yet answered — email only, to the
  // expert's own user (resolved at schedule time into `payload.recipientUserId`).
  'project.invitation_reminder': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'project-invitation-reminder',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  // BAL-289: the client accepted an expert's proposal — a decision that fans out
  // to THREE audiences in one event. The WINNING expert (recipient:'expert',
  // resolved from the hydrated data.expert) gets a congratulatory in-app + email;
  // the NON-SELECTED experts (recipient:'non_selected_experts', fan-out over
  // data.nonSelectedExpertUserIds) get a gracious in-app + email; and the ADMINS
  // (recipient:'admin_users', fan-out over data.adminUserIds) get an in-app "raise
  // invoice" ops nudge. The two fan-out recipients are resolved to id[] by the
  // dispatcher's additive fan-out branch (one delivery row per recipient).
  'project.proposal_accepted': [
    {
      channel: 'in-app',
      recipient: 'expert',
      template: 'project-proposal-accepted',
      timing: 'immediate',
    },
    {
      channel: 'email',
      recipient: 'expert',
      template: 'project-proposal-accepted',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'non_selected_experts',
      template: 'project-proposal-not-selected',
      timing: 'immediate',
    },
    {
      channel: 'email',
      recipient: 'non_selected_experts',
      template: 'project-proposal-not-selected',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'project-proposal-accepted-admin',
      timing: 'immediate',
    },
  ],
  // BAL-291: the client approved kickoff — the engagement is live. Notifies BOTH
  // sides (email + in-app each): the delivering expert (recipient:'expert', resolved
  // from the hydrated data.expert via payload.expertProfileId) gets a "time to deliver"
  // nudge; the approving client (recipient:'client', resolved via payload.recipientId)
  // gets a "your expert is ready" confirmation.
  'project.kickoff_approved': [
    ...emailAndInApp('expert', 'project-kickoff-approved-expert'),
    ...emailAndInApp('client', 'project-kickoff-approved-client'),
  ],
  // BAL-290 (A6.4): the client requested changes on a submitted proposal — a commit
  // moment the expert must act on, so email-worthy (plus in-app). recipient:'expert'
  // resolves from the hydrated data.expert (resolver maps payload.expertProfileId →
  // user id), exactly like project.proposal_accepted's winning-expert path.
  'project.changes_requested': emailAndInApp('expert', 'project-changes-requested'),
  // BAL-290 (A6.4): the expert resubmitted an updated proposal (v(n+1)) — the client
  // is waiting on it, so email-worthy (plus in-app). recipient:'client' resolves via
  // payload.recipientId (the request owner's user id), like project.proposal_submitted.
  // BAL-720: as `project.proposal_submitted` — the client arm needs a recipient, the Balo arm needs
  // the company to be awaiting claim.
  'project.proposal_resubmitted': [
    ...emailAndInApp('client', 'project-proposal-resubmitted', hasRecipientId),
    ...emailAndInApp('admin_users', 'project-proposal-resubmitted-admin', awaitingClientClaim),
  ],
  // BAL-400 (D4) — a consultation was booked into a case. Two-party fan-out (mirrors
  // `recap.ready`): the CLIENT (recipient:'client' via payload.recipientId — conditioned on
  // its presence so the rule skips gracefully when absent) + the delivering EXPERT
  // (recipient:'expert' via payload.expertProfileId → the resolver hydrates data.expert,
  // always present so UNCONDITIONED). Email + in-app to each; NO admin fan-out. NO SMS — the
  // legacy SMS rule was structurally incapable of firing (resolver.ts hydrates data.user
  // from payload.userId only, which this payload never carries) and the ticket's own spec
  // puts SMS at the ~2h reminder, a separate, unbuilt event.
  'booking.confirmed': [
    ...emailAndInApp('client', 'booking-confirmed-client', (ctx) => !!ctx.payload.recipientId),
    ...emailAndInApp('expert', 'booking-confirmed-expert'),
  ],
  // BAL-409 — a booked consultation was moved by the CLIENT. Same recipient/condition shape as
  // `booking.confirmed`: the CLIENT (conditioned on `recipientId`'s presence) + the delivering
  // EXPERT (unconditioned — always present). Email + in-app to each; NO SMS, NO admin fan-out.
  'booking.rescheduled': [
    ...emailAndInApp('client', 'booking-rescheduled-client', (ctx) => !!ctx.payload.recipientId),
    ...emailAndInApp('expert', 'booking-rescheduled-expert'),
  ],
  // BAL-478 — a Case booking was refused before any write because the paying company has
  // neither an active mandate nor enough available credit. Fans out to the company's
  // MANAGE_BILLING holders (recipient 'company_billing_admins', resolved from
  // data.billingUserIds) via email + in-app. NO SMS.
  'booking.funding_blocked': emailAndInApp('company_billing_admins', 'booking-funding-blocked'),
  // BAL-410 — a booked consultation was CANCELLED. THREE recipient arms, not two, and the third
  // is what closes the ticket's "Cancelled by expert → client → email + in-app" requirement:
  //
  //   · `client` — the ACTING client's own confirmation. Conditioned on `recipientId`, which the
  //     publisher sets ONLY on a client-initiated cancel.
  //   · `expert` — the delivering expert, UNCONDITIONED (resolved from `payload.expertProfileId`
  //     via `resolver.ts`'s `data.expert` hydration). Reached on every arm: it is the
  //     counterparty notice on a client cancel and the actor's own confirmation otherwise.
  //   · `meeting_party_participants` — the CLIENT-side members the publisher resolved into
  //     `payload.recipientUserIds`, in TWO arms that are exclusive on `cancelledBy`:
  //       - expert/admin cancel → the company's owner/admins plus the booker, rendering the
  //         CLIENT template (these recipients were not the actor);
  //       - client cancel → the BOOKER alone, when a colleague (not the booker) cancelled,
  //         rendering `booking-cancelled-client-colleague` so the booker is not told "you
  //         cancelled".
  //     ⚠ The list is resolved by the PUBLISHER (`publish-booking-cancelled.ts`), never hydrated
  //     here — that is what keeps a membership read out of the notification engine (the shipped
  //     BAL-408 contract).
  //
  // The two fan-out arms are MUTUALLY EXCLUSIVE on `cancelledBy`, and the `client` arm (the
  // actor, via `recipientId`) and the colleague arm (the booker, via `recipientUserIds`) address
  // DISJOINT users by construction — the publisher never lists the actor — so nobody is told
  // twice.
  //
  // NO SMS. The ticket asks for it under 2h, but `recipientPhoneVerified` reads `ctx.data.user`,
  // which `resolver.ts` hydrates ONLY from `payload.userId` — a field no booking payload carries.
  // That is the exact defect recorded above for the legacy `booking-confirmed-sms` rule, and
  // adding `userId` to route around it would collide with `recipient: 'self'` resolution. A
  // half-wired SMS rule that can never fire is worse than none; see the PR body.
  //
  // The hold-release note is NOT a fourth rule and NOT a second event: the in-app CLIENT template
  // branches on `holdReleased`, and the EMAIL template ignores it (no money moved — an email
  // about it implies something went wrong).
  'booking.cancelled': [
    ...emailAndInApp('client', 'booking-cancelled-client', (ctx) => !!ctx.payload.recipientId),
    ...emailAndInApp('expert', 'booking-cancelled-expert'),
    ...emailAndInApp(
      'meeting_party_participants',
      'booking-cancelled-client',
      (ctx) => hasPartyRecipients(ctx) && ctx.payload.cancelledBy !== 'client'
    ),
    ...emailAndInApp(
      'meeting_party_participants',
      'booking-cancelled-client-colleague',
      (ctx) => hasPartyRecipients(ctx) && ctx.payload.cancelledBy === 'client'
    ),
  ],
  // ── BAL-411 — the expert-initiated reschedule proposal ─────────────────────────────────
  //
  // The expert proposed up to three alternative times. `meeting_party_participants` reads the
  // publisher-resolved `payload.recipientUserIds` (the client company's admin holders,
  // resolved by the web action — the same `meeting.client_absent` fan-out shape). Email +
  // in-app always; SMS ONLY when the original start is under 2h away (`rescheduleProposalIsUrgent`),
  // `priority: 'critical'` because the deadline is close.
  'reschedule_proposal.sent': [
    {
      channel: 'email',
      recipient: 'meeting_party_participants',
      template: 'reschedule-proposal-sent',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'meeting_party_participants',
      template: 'reschedule-proposal-sent',
      timing: 'immediate',
    },
    {
      channel: 'sms',
      recipient: 'meeting_party_participants',
      recipientSide: 'client',
      template: 'reschedule-proposal-sent-sms',
      timing: 'immediate',
      priority: 'critical',
      condition: rescheduleProposalIsUrgent,
    },
  ],
  // The client declined every option — tell the expert who asked. `recipient: 'expert'`
  // resolves via `payload.expertProfileId` (the generic `resolver.ts` hydration).
  'reschedule_proposal.declined': emailAndInApp('expert', 'reschedule-proposal-declined'),
  // BAL-420 reminder tick — still unanswered as the original start closes in. IN-APP ONLY (the
  // urgent case already got SMS at propose time); same fan-out shape as `.sent`.
  'reschedule_proposal.unanswered': [
    {
      channel: 'in-app',
      recipient: 'meeting_party_participants',
      template: 'reschedule-proposal-unanswered',
      timing: 'immediate',
    },
  ],

  // BAL-283 (Ruling 3) — the expert shared availability on a project-request thread.
  // `recipient: 'client'` resolves via `payload.recipientId` (the request's creator — §10.4 of
  // the plan: no recipient kind expresses "all members with conversation visibility", and
  // `party_admins` is the sanctioned widening if the owner wants it later). Email + in-app,
  // BOTH gated on the flat 24h re-notify window — a repeat in-app row inside 24h is the same
  // noise as a repeat email.
  'conversation.availability_shared': [
    ...emailAndInApp('client', 'availability-shared-client', availabilityReshareWindowElapsed),
  ],
  // BAL-283 — a free intro call was booked on a project-request thread. Two-party fan-out
  // (mirrors `booking.confirmed`): the CLIENT (recipient:'client' via `payload.recipientId`,
  // always present — the booking actor) + the delivering EXPERT (recipient:'expert' via
  // `payload.expertProfileId` → the resolver hydrates data.expert). Email + in-app to each; NO
  // admin fan-out, NO SMS (an intro call is not the ~2h-reminder-worthy commitment a reschedule
  // proposal is).
  'conversation.intro_call_booked': [
    ...emailAndInApp('client', 'intro-call-booked-client'),
    ...emailAndInApp('expert', 'intro-call-booked-expert'),
  ],

  // BAL-431 / ADR-1048 — a CLIENT shared a file with one candidate track. `recipient:
  // 'expert'` resolves via `payload.expertProfileId` (the generic resolver hydration). Email +
  // in-app; NO SMS — routine async, and an SMS would leak urgency the share does not have.
  // Neither touches `resolver.ts`'s admin/billing fan-out allowlists — no membership read.
  'request_file.shared_with_expert': emailAndInApp('expert', 'request-file-shared-expert'),
  // BAL-431 — an EXPERT uploaded to their own track. `recipient: 'client'` resolves via
  // `payload.recipientId` (the request's creator). Email + in-app; no SMS.
  'request_file.shared_with_client': emailAndInApp('client', 'request-file-shared-client'),

  // BAL-409 — the guest-facing half of the same move. EMAIL ONLY — a guest is a non-user with
  // no in-app surface (matching `meeting.guest_invited`'s posture). `recipient: 'email_address'`
  // resolves off `payload.recipientEmail`, the same lever every guest event uses.
  'meeting.guest_rescheduled': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'meeting-guest-rescheduled',
      timing: 'immediate',
      priority: 'normal',
    },
  ],

  // BAL-475 — a Balo-organised ICS invite (ADR-1044 Rulings 1/3/4). EMAIL ONLY: the ICS is the
  // product. ONE publish per recipient per write (see `calendarInviteCorrelationId`); never a
  // fan-out kind — the ICS names exactly one attendee, the recipient, so one payload can never
  // serve two people. No `condition` — a conditional rule is one an edit can silently disarm.
  'meeting.calendar_invite': [
    {
      channel: 'email',
      recipient: 'calendar_invite_recipient',
      template: 'meeting-calendar-invite',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  'message.received': [
    {
      channel: 'in-app',
      recipient: 'client',
      template: 'new-message',
      timing: 'immediate',
    },
  ],
  // BAL-271 conversation events (BAL-424 renamed them off the `project.` prefix — the
  // anchor is now the ADR-1045 §2 seam, so the same event fires for a Case with no
  // project). BOTH STAY IN-APP ONLY AND IMMEDIATE: a per-message email is spam. The EMAIL is
  // the separate, DEBOUNCED `conversation.unread_digest_due` below, scheduled +10 minutes by
  // the worker's follow-up hook. One event, two conditioned rules — the payload's
  // recipientRole routes to exactly one of them.
  //
  // ⚠⚠ EACH OF THESE TWO EVENTS MUST KEEP AT LEAST ONE RULE. `processNotificationEvent`
  // RETURNS EARLY on an event with no rules, and the follow-up hook that schedules the
  // digest runs AFTER that lookup — so emptying either array would silently disable the
  // unread email for that half of the exchange.
  'conversation.message_posted': [
    {
      channel: 'in-app',
      recipient: 'client',
      template: 'conversation-message-posted',
      timing: 'immediate',
      condition: (ctx) => ctx.payload.recipientRole === 'client',
    },
    {
      channel: 'in-app',
      recipient: 'expert',
      template: 'conversation-message-posted',
      timing: 'immediate',
      condition: (ctx) => ctx.payload.recipientRole === 'expert',
    },
  ],
  'conversation.file_shared': [
    {
      channel: 'in-app',
      recipient: 'client',
      template: 'conversation-file-shared',
      timing: 'immediate',
      condition: (ctx) => ctx.payload.recipientRole === 'client',
    },
    {
      channel: 'in-app',
      recipient: 'expert',
      template: 'conversation-file-shared',
      timing: 'immediate',
      condition: (ctx) => ctx.payload.recipientRole === 'expert',
    },
  ],
  /**
   * BAL-424 — the 10-minute debounced unread digest. EMAIL ONLY (the in-app notice already
   * fired immediately, above), routed by `recipientRole` exactly like the two events that
   * schedule it.
   *
   * ⚠ ONE PROMISE COVERS MESSAGES **AND** FILE SHARES. Both publishers call the same
   * scheduler on the same dedupe key
   * `conversation-unread:{conversationId}:{recipientUserId}`, so a message at T+0 and a file
   * at T+3min fold into ONE email.
   *
   * ⚠ IT IS GUARDED. `conversation_unread` re-reads live state at fire time and skips when
   * the recipient's `conversation_read_states` watermark has passed every unread message AND
   * file — the dedupe key is NOT a rate limit (ADR-1047 Decision 5).
   *
   * ⚠ BOTH ARMS RESOLVE `recipient: 'self'`, UNLIKE THE TWO IMMEDIATE EVENTS ABOVE. Those
   * split `client` / `expert` because the two sides resolve their user id from DIFFERENT
   * payload fields (`recipientId` vs a hydrated `expertProfileId`). Here the recipient was
   * ALREADY resolved to a user id at SCHEDULE time and stored as `recipientUserId` — the
   * recheck needs a user id to read the watermark by — so both arms name the same field. The
   * pair is kept, conditioned on `recipientRole`, so exactly one rule fires per publish and
   * the two sides can diverge in copy or priority later without restructuring the event.
   */
  'conversation.unread_digest_due': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'conversation-unread-digest',
      timing: 'immediate',
      priority: 'normal',
      condition: (ctx) => ctx.payload.recipientRole === 'client',
    },
    {
      channel: 'email',
      recipient: 'self',
      template: 'conversation-unread-digest',
      timing: 'immediate',
      priority: 'normal',
      condition: (ctx) => ctx.payload.recipientRole === 'expert',
    },
  ],
  // BAL-324: admin billing reminder. One event, two audiences. The OWNER
  // (recipient:'client' → payload.recipientId) always gets email + in-app with
  // the "complete billing" CTA. The request CREATOR (recipient:'billing_creator'
  // → payload.creatorUserId) gets an email + in-app FYI ONLY when the action set
  // `creatorUserId` (creator ≠ owner AND a company member) — the condition guards
  // the resolver too, so a self-notify can never slip through.
  'project.billing_reminder': [
    ...emailAndInApp('client', 'project-billing-reminder-owner'),
    ...emailAndInApp(
      'billing_creator',
      'project-billing-reminder-creator',
      creatorIsDistinctMember
    ),
  ],
  // BAL-540 — the request ended. TWO recipient arms.
  //  · `request_track_experts` — every expert whose track was live at close, fanned out over the
  //    PUBLISHER-resolved `payload.recipientUserIds`. Resolved by the publisher, never hydrated here,
  //    for the same reason `meeting_party_participants` is (BAL-408): a membership read has no place
  //    inside the notification engine.
  //  · `client` — conditioned on `payload.recipientId`, which the publisher sets ONLY when BALO closed
  //    the request. A client closing their own request gets the toast, not an email.
  'project.request_closed': [
    ...emailAndInApp('request_track_experts', 'project-request-closed-expert'),
    {
      channel: 'email',
      recipient: 'client',
      template: 'project-request-closed-client',
      timing: 'immediate',
      priority: 'normal',
      condition: (ctx) => !!ctx.payload.recipientId,
    },
  ],
  // BAL-540 — one track ended. Single expert, resolved from `payload.expertProfileId` via the
  // resolver's `data.expert` hydration — the `project.proposal_requested` shape exactly.
  'project.track_declined': emailAndInApp('expert', 'project-track-declined'),
  // BAL-604 — the delivering expert passed. NOTHING to the expert (the toast covers them). TWO arms:
  //  · `admin_users` — over `data.adminUserIds` (the Balo owner, else every platform admin; the
  //    resolver fills it from `payload.baloOwnerUserId`). Always, so Balo can invite someone else.
  //  · `client` — via `payload.recipientId`, only once the client had seen the track.
  'project.track_passed': [
    ...emailAndInApp('admin_users', 'project-track-passed-admin'),
    ...emailAndInApp('client', 'project-track-passed-client', passedAfterClientSawTrack),
  ],
  // BAL-541 (D11): a Balo staffer was assigned as a request's Balo owner. IN-APP ONLY, to the
  // NEW owner alone (recipient:'self' via payload.userId) — this is Balo's own internal
  // staffing and neither client nor expert has a reason to learn it, so there is no other
  // recipient arm and no email channel. `condition` suppresses the notification on a
  // self-assignment (actor === new owner) — the decision lives HERE, not at the call site,
  // so it has one home (the `billing.details_confirmed` literal-array precedent, NOT
  // `emailAndInApp`).
  'project.request_owner_assigned': [
    {
      channel: 'in-app',
      recipient: 'self',
      template: 'project-request-owner-assigned',
      timing: 'immediate',
      condition: (ctx) => ctx.payload.assignedByUserId !== ctx.payload.userId,
    },
  ],
  // BAL-323: the client captured their company's billing details (first-time only —
  // the publisher never emits this on an edit or the repeat-company auto-skip). The
  // admins (fanned out over data.adminUserIds) get an in-app "ready to invoice"
  // nudge — IN-APP ONLY (not time-sensitive; no email, no SMS).
  'billing.details_confirmed': [
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'billing-details-confirmed-admin',
      timing: 'immediate',
    },
  ],
  // BAL-332 (D2): the delivering expert marked a milestone complete. Fans out to the
  // CLIENT company owner (recipient:'client' via payload.recipientId; email + in-app —
  // a delivery moment the client reviews against) and the Balo ADMINS
  // (recipient:'admin_users' fan-out over data.adminUserIds; in-app ops signal). The
  // owner rules skip gracefully when recipientId is absent (retainer / no-owner).
  'engagement.milestone_completed': [
    ...emailAndInApp('client', 'engagement-milestone-completed-client'),
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'engagement-milestone-completed-admin',
      timing: 'immediate',
    },
  ],
  // BAL-624: a time entry took a milestone past its estimate for the first time at that
  // estimate. CLIENT owner (recipient:'client' via payload.recipientId; email + in-app) and
  // Balo ADMINS (recipient:'admin_users' fan-out; in-app). No expert rule: the expert logged
  // the time and sees the over-state on the page.
  'engagement.milestone_estimate_exceeded': [
    ...emailAndInApp('client', 'engagement-milestone-estimate-exceeded-client'),
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'engagement-milestone-estimate-exceeded-admin',
      timing: 'immediate',
    },
    // BAL-631: the delivering expert's agency owners/admins (in-app only).
    {
      channel: 'in-app',
      recipient: 'delivering_agency_admins',
      template: 'engagement-milestone-estimate-exceeded-agency',
      timing: 'immediate',
    },
  ],
  // BAL-626 (D15b): someone other than the author edited or removed a time entry. The AUTHOR
  // alone (recipient:'self' via payload.userId; email + in-app — their billable hours). The
  // condition is the never-self guard: a self-edit notifies nobody. Not an admin fan-out.
  'engagement.time_entry_changed': emailAndInApp(
    'self',
    'engagement-time-entry-changed',
    (ctx) => ctx.payload.actorUserId !== ctx.payload.userId
  ),
  // BAL-332 (D2): the expert reopened a completed milestone. IN-APP ONLY to BOTH the
  // client owner and the admins — reverts are never silent, but they aren't
  // email-worthy. One template shared by both rules.
  'engagement.milestone_reverted': [
    {
      channel: 'in-app',
      recipient: 'client',
      template: 'engagement-milestone-reverted',
      timing: 'immediate',
    },
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'engagement-milestone-reverted',
      timing: 'immediate',
    },
  ],
  // BAL-333 (D3): the delivering expert changed the delivery plan (add / material edit
  // / remove). CLIENT owner (recipient:'client' via payload.recipientId; email + in-app
  // — the client is TOLD, not asked; the price is unchanged, stated in copy) + Balo
  // ADMINS (recipient:'admin_users' fan-out over data.adminUserIds; in-app ops signal).
  // Owner rules skip gracefully when recipientId is absent (retainer / no-owner). No SMS.
  'engagement.scope_changed': [
    ...emailAndInApp('client', 'engagement-scope-changed-client'),
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'engagement-scope-changed-admin',
      timing: 'immediate',
    },
  ],
  // BAL-334 (D4): the delivering expert marked the WHOLE project complete — it now
  // sits under the client's review. The CLIENT company owner (recipient:'client' via
  // payload.recipientId; email = VARIANT 1 CompletionRequestEmail + in-app) is ASKED
  // to review; the Balo ADMINS (recipient:'admin_users' fan-out; in-app ops signal)
  // are told it's under review. Owner rules skip gracefully when recipientId is absent.
  'engagement.completion_requested': [
    ...emailAndInApp('client', 'engagement-completion-requested-client'),
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'engagement-completion-requested-admin',
      timing: 'immediate',
    },
  ],
  // BAL-334 (D4): the expert withdrew the completion request — the project is active
  // again. IN-APP ONLY to BOTH the client owner and the admins (never silent, not
  // email-worthy). One template shared by both rules.
  'engagement.completion_withdrawn': [
    {
      channel: 'in-app',
      recipient: 'client',
      template: 'engagement-completion-withdrawn',
      timing: 'immediate',
    },
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'engagement-completion-withdrawn',
      timing: 'immediate',
    },
  ],
  // BAL-334 (D4): Balo cancelled the engagement. Notifies BOTH parties (email + in-app
  // each): the CLIENT company owner (recipient:'client' via payload.recipientId) and
  // the delivering EXPERT (recipient:'expert' via payload.expertProfileId → data.expert).
  // No admin recipient — the admin is the actor. One template serves both rules.
  'engagement.cancelled': [
    ...emailAndInApp('client', 'engagement-cancelled'),
    ...emailAndInApp('expert', 'engagement-cancelled'),
    // BAL-631: the delivering expert's agency owners/admins (email + in-app).
    ...emailAndInApp('delivering_agency_admins', 'engagement-cancelled-agency'),
  ],
  // BAL-338 (D7): the client ACCEPTED the project (explicit). Fans out to the
  // delivering EXPERT (recipient:'expert' via payload.expertProfileId → data.expert;
  // email + in-app — congratulations, Balo handles the final invoice) and the Balo
  // ADMINS (recipient:'admin_users' fan-out; email + in-app — THE MONEY TRIGGER,
  // "Ready to invoice: final installment").
  //
  // BAL-390: the ACCEPTING client now also gets a fused acceptance-confirmation +
  // rating ask, recipient:'self' via payload.userId — MIRRORING payment.charged, where
  // the acting member gets their own personal receipt (credit.topup.completed and
  // promo.redeemed do the same). Acceptance is the trigger for the final invoice, so
  // the client should hold written evidence of it without logging in. This DELIBERATELY
  // OVERTURNS this rule's former "No client recipient (they just acted)" comment — that
  // was the outlier, not the pattern. EMAIL ONLY: they just clicked accept, so an in-app
  // "you accepted" is noise. Gated on payload.userId so an older publisher (or a
  // retainer/no-actor path) skips rather than sending a half-populated email. This is
  // the client's FIRST AND ONLY email at this moment, so D7's "one email, never two"
  // holds.
  'engagement.accepted': [
    ...emailAndInApp('expert', 'engagement-accepted-expert'),
    ...emailAndInApp('admin_users', 'engagement-accepted-admin'),
    {
      channel: 'email',
      recipient: 'self',
      template: 'engagement-accepted-client',
      timing: 'immediate',
      priority: 'normal',
      condition: (ctx) => typeof ctx.payload.userId === 'string',
    },
  ],
  // BAL-338 (D7): the client requested changes instead of accepting — the project is
  // active again. The delivering EXPERT (recipient:'expert'; email + in-app — the
  // client's note verbatim + "the review window restarts when you re-request") must
  // act; the Balo ADMINS (recipient:'admin_users' fan-out; IN-APP ONLY) get an ops
  // signal.
  'engagement.changes_requested': [
    ...emailAndInApp('expert', 'engagement-changes-requested-expert'),
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'engagement-changes-requested-admin',
      timing: 'immediate',
    },
    // BAL-631: the delivering expert's agency owners/admins (in-app only).
    {
      channel: 'in-app',
      recipient: 'delivering_agency_admins',
      template: 'engagement-changes-requested-agency',
      timing: 'immediate',
    },
  ],
  // BAL-622 change orders. Admin rules carry NO amounts (fee concealment): the figures live on
  // the project page behind the platform capability. Client-addressed events gate on
  // `recipientId` so a no-owner project skips rather than dead-lettering.
  'change_order.requested': [
    ...emailAndInApp('expert', 'change-order-requested-expert'),
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'change-order-requested-admin',
      timing: 'immediate',
    },
  ],
  'change_order.sent': [
    ...emailAndInApp('client', 'change-order-sent-client', hasRecipientId),
    ...emailAndInApp('requester', 'change-order-sent-client', requesterIsDistinctFromOwner),
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'change-order-sent-admin',
      timing: 'immediate',
    },
  ],
  'change_order.approved': [
    ...emailAndInApp('expert', 'change-order-approved-expert'),
    {
      channel: 'email',
      recipient: 'admin_users',
      template: 'change-order-approved-admin',
      timing: 'immediate',
    },
  ],
  'change_order.declined': [
    ...emailAndInApp('expert', 'change-order-declined-expert'),
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'change-order-declined-admin',
      timing: 'immediate',
    },
  ],
  'change_order.answered': [
    ...emailAndInApp('client', 'change-order-answered-client', hasRecipientId),
    ...emailAndInApp('requester', 'change-order-answered-client', requesterIsDistinctFromOwner),
  ],
  'change_order.withdrawn': [
    {
      channel: 'in-app',
      recipient: 'client',
      template: 'change-order-withdrawn-client',
      timing: 'immediate',
      condition: hasRecipientId,
    },
    {
      channel: 'in-app',
      recipient: 'requester',
      template: 'change-order-withdrawn-client',
      timing: 'immediate',
      condition: requesterIsDistinctFromOwner,
    },
  ],
  // BAL-338 (D7): the review window elapsed with no client decision — the D7 sweep
  // auto-accepted (server-published). Fans out to the CLIENT company owner
  // (recipient:'client' via payload.recipientId; email = VARIANT 3 AutoAcceptedEmail
  // verbatim + in-app), the delivering EXPERT (recipient:'expert'; email + in-app), and
  // the Balo ADMINS (recipient:'admin_users' fan-out; email + in-app — the money
  // trigger). Client rules skip gracefully when recipientId is absent (retainer/no-owner).
  'engagement.auto_accepted': [
    ...emailAndInApp('client', 'engagement-auto-accepted-client'),
    ...emailAndInApp('expert', 'engagement-auto-accepted-expert'),
    ...emailAndInApp('admin_users', 'engagement-auto-accepted-admin'),
  ],
  // BAL-338 (D7): T-2 review reminder (server-published). Targets the CLIENT company
  // owner only (recipient:'client' via payload.recipientId; email = VARIANT 2
  // ReviewReminderEmail verbatim + in-app). Published by the `delivery_review` reminder
  // sequence, which arms a step only for a live owner, so the payload always carries recipientId.
  'engagement.review_reminder': emailAndInApp('client', 'engagement-review-reminder-client'),
  // BAL-390 (D4): a CASE was closed — ONE fused email: close confirmation → case
  // summary → the star-rating ask. Targets the client-side reviewer (recipient:'client'
  // via payload.recipientId; email + in-app), conditioned on recipientId so a
  // no-reviewer close skips rather than dead-lettering. NO admin fan-out.
  //
  // BAL-572 adds the delivering EXPERT (recipient:'expert'; email + in-app), gated to
  // `closeReason === 'auto_inactive'` — a client's deliberate resolve never reaches this arm.
  // No agency owner/admin fan-out: the delivering expert only.
  //
  // ⚠ TWO PUBLISHERS. `resolveCaseAction` (the recap's client-side close) publishes
  // `closeReason: 'resolved'`; the api's hourly `case-inactivity-sweep` publishes
  // `closeReason: 'auto_inactive'`, which is the only arm that ever reaches the expert.
  'engagement.case_closed': [
    ...emailAndInApp('client', 'engagement-case-closed-client', hasRecipientId),
    ...emailAndInApp('expert', 'engagement-case-closed-expert', closeReasonIsAutoInactive),
  ],
  // BAL-707 — a waiting client hears the expert can now be booked: one event per case, so the
  // recipient is the payload's `recipientId` (the dispatcher's `client` path). No SMS.
  'expert.bookable_on_case': emailAndInApp(
    'client',
    'expert-bookable-on-case-client',
    hasRecipientId
  ),
  // BAL-705: a client opened a case by messaging an expert. The expert (email + in-app) is the one
  // who has to reply; Balo staff get an email so a case no one answers is noticed.
  //
  // ⚠ NO ordinary `conversation.message_posted` is published for the opening message, so this
  // event is the ONLY notice: the expert must not get two emails for one message.
  //
  // ⚠ `admin_users`, NOT `admin` — `admin` resolves to OPS_NOTIFICATION_EMAIL, which is silently
  // skipped when the env var is unset. `admin_users` also needs the event in
  // `ADMIN_FANOUT_EVENTS` (resolver.ts). No SMS (not time-critical) and no admin in-app row.
  'case.opened_by_message': [
    ...emailAndInApp('expert', 'case-opened-by-message-expert'),
    {
      channel: 'email',
      recipient: 'admin_users',
      template: 'case-opened-by-message-admin',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  // An agency owner/admin handed an engagement to a teammate. The client side
  // (`meeting_party_participants`, over the publisher-resolved `payload.recipientUserIds`) hears by
  // email + in-app, and by SMS only when the next consultation is under 2h away. The NEW expert
  // (`expert`, via `payload.expertProfileId`) hears by email + in-app unless they assigned
  // themselves. The departed expert is not told: their membership already ended.
  'engagement.expert_reassigned': [
    ...emailAndInApp(
      'meeting_party_participants',
      'engagement-expert-reassigned-client',
      hasPartyRecipients
    ),
    ...emailAndInApp('expert', 'engagement-expert-reassigned-expert', reassignedToSomeoneElse),
    {
      channel: 'sms',
      recipient: 'meeting_party_participants',
      recipientSide: 'client',
      template: 'engagement-expert-reassigned-sms',
      timing: 'immediate',
      priority: 'critical',
      condition: (ctx) => hasPartyRecipients(ctx) && nextConsultationIsImminent(ctx),
    },
  ],
  // An agency owner/admin handed a departed expert's open proposal to a teammate. The client side
  // (`meeting_party_participants`, over the publisher-resolved `payload.recipientUserIds`) hears by
  // email + in-app. The NEW expert (`expert`, via `payload.expertProfileId`) hears by email + in-app
  // unless they assigned themselves. No SMS: nothing here is time-critical, and the departed expert
  // is not told.
  'proposal.expert_reassigned': [
    ...emailAndInApp(
      'meeting_party_participants',
      'proposal-expert-reassigned-client',
      hasPartyRecipients
    ),
    ...emailAndInApp('expert', 'proposal-expert-reassigned-expert', reassignedToSomeoneElse),
    // A staff-sent link died with the old track, or nobody has joined the company: the Balo owner
    // (else every platform admin, via `data.adminUserIds`) sends from the new track. Independent of
    // the client arm, which is skipped when the request has no client recipient yet.
    ...emailAndInApp('admin_users', 'proposal-expert-reassigned-owner', handoverNeedsBalo),
  ],
  // BAL-390: the star-rating nudge at +24h / +7d off the terminal anchor
  // (server-published by the hourly review-nudge sweep). EMAIL ONLY to the reviewer
  // (recipient:'self' via payload.userId — the onboarding.reminder shape): the ask IS
  // the in-email star row, and an in-app copy would carry neither stars nor token.
  // One event covers both cadence steps; the step lives in the payload, not the rule.
  //
  // ⚠ NOT `engagement.review_reminder` above — that is BAL-338's pre-auto-accept
  // "review the delivered work" nudge. Different meaning, payload and template.
  'review.reminder': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'review-nudge',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  // BAL-345 domain auto-join. `party_admins` is a fan-out recipient (one delivery
  // per admin) resolved from data.partyAdminUserIds; `self` (approve/decline)
  // resolves to payload.userId (the requester). The base-member joiner/requester
  // is naturally excluded from the admin fan-out (they lack MANAGE_MEMBERS).
  //
  // member_joined: admins-only FYI, IN-APP ONLY (not email-worthy — an auto-join
  // is low-signal). request_created: admins must act → email + in-app.
  // approved/declined: the requester is waiting → email + in-app.
  'party.member_joined_via_domain': [
    {
      channel: 'in-app',
      recipient: 'party_admins',
      template: 'party-member-joined-via-domain',
      timing: 'immediate',
    },
  ],
  'party.join_request_created': emailAndInApp('party_admins', 'party-join-request-created'),
  'party.join_request_approved': emailAndInApp('self', 'party-join-request-approved'),
  'party.join_request_declined': emailAndInApp('self', 'party-join-request-declined'),
  // BAL-594: Balo staff changed a party's domains. Owners and admins are told by email +
  // in-app (`party_admins`, resolved from data.partyAdminUserIds); no SMS. A reassign
  // publishes both events, one per party.
  'party.domain_added': emailAndInApp('party_admins', 'party-domain-added'),
  'party.domain_removed': emailAndInApp('party_admins', 'party-domain-removed'),
  // BAL-684: a party owner/admin changed a member's role. The member (`self`, payload.userId)
  // hears about a promotion by email + in-app and about a demotion in-app only. When a
  // non-owner promoted someone, the publisher names the owner in `payload.ownerUserId` and the
  // owner gets an in-app FYI. Deliberately NOT in PARTY_ADMIN_FANOUT_EVENTS: the audience is
  // the target and the owner, never every admin.
  'party.member_role_changed': [
    ...emailAndInApp('self', 'party-member-made-admin', isMadeAdmin),
    {
      channel: 'in-app',
      recipient: 'self',
      template: 'party-member-made-base',
      timing: 'immediate',
      condition: isMadeBase,
    },
    {
      channel: 'in-app',
      recipient: 'owner',
      template: 'party-member-made-admin-owner',
      timing: 'immediate',
      condition: madeAdminWithOwnerToTell,
    },
  ],
  // BAL-690 / BAL-685: an owner/admin removed a member. A company removal tells the removed
  // person (`self`) by email + in-app; an agency removal tells them by email only. The owner and
  // other admins (`party_admins`, actor excluded by the resolver) get an in-app FYI for both.
  // No SMS.
  'party.member_removed': [
    ...emailAndInApp('self', 'party-member-removed', isCompanyParty),
    {
      channel: 'email',
      recipient: 'self',
      template: 'party-agency-member-removed',
      timing: 'immediate',
      priority: 'normal',
      condition: isAgencyParty,
    },
    {
      channel: 'in-app',
      recipient: 'party_admins',
      template: 'party-member-removed-admins',
      timing: 'immediate',
    },
  ],
  // BAL-691: Balo staff moved ownership. The new owner (`self`) and the previous owner
  // (`previous_owner`) each hear by email + in-app; the party's other owners/admins
  // (`party_admins`, both owners excluded by the resolver) get an in-app FYI. No SMS.
  'party.ownership_transferred': [
    ...emailAndInApp('self', 'party-ownership-transferred-new-owner'),
    ...emailAndInApp('previous_owner', 'party-ownership-transferred-previous-owner'),
    {
      channel: 'in-app',
      recipient: 'party_admins',
      template: 'party-ownership-transferred-admins',
      timing: 'immediate',
    },
  ],
  // BAL-703: Balo staff made a live member the owner of a company with no owner. The new owner
  // (`self`) hears by email + in-app; the company's other owners/admins (`party_admins`, the new
  // owner excluded by the resolver) get an in-app FYI. No previous owner, no SMS.
  'party.owner_assigned': [
    ...emailAndInApp('self', 'party-owner-assigned-new-owner'),
    {
      channel: 'in-app',
      recipient: 'party_admins',
      template: 'party-owner-assigned-admins',
      timing: 'immediate',
    },
  ],
  // BAL-692: Balo staff carried a dormant expert profile to the person's own account. The expert
  // on the new account (`self`) hears by email + in-app. The old agency is not told. No SMS.
  'expert.profile_reattached': emailAndInApp('self', 'expert-profile-reattached'),
  // BAL-692: Balo staff put a removed expert back on the agency team. The restored person
  // (`self`) hears by email only; the agency's owner and admins (`party_admins`) get an in-app
  // FYI. No SMS.
  'party.member_restored': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'party-member-restored',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'party_admins',
      template: 'party-member-restored-admins',
      timing: 'immediate',
    },
  ],
  // BAL-685: an agency member left. The owner and admins (`party_admins`) hear by email + in-app.
  'party.member_left': emailAndInApp('party_admins', 'party-member-left'),
  // BAL-689: an owner/admin invited an address on one of the team's own domains. The
  // invitee may have no account, so the email goes to the address on the payload
  // ('email_address', the same external-address path as expert.referral_invited); there is
  // no user row to hydrate. When the address already belongs to a Balo user the publisher
  // also sets payload.userId, and that person gets an in-app copy (`self`).
  'party.member_invited': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'party-member-invited',
      timing: 'immediate',
      priority: 'normal',
    },
    {
      channel: 'in-app',
      recipient: 'self',
      template: 'party-member-invited',
      timing: 'immediate',
      condition: hasInviteeAccount,
    },
  ],
  // BAL-689: someone joined by accepting an invite. Owners and admins (`party_admins`,
  // resolved from data.partyAdminUserIds) get an in-app FYI only: an admin already knows
  // they sent the invite, so no email, like party.member_joined_via_domain.
  'party.invite_accepted': [
    {
      channel: 'in-app',
      recipient: 'party_admins',
      template: 'party-invite-accepted',
      timing: 'immediate',
    },
  ],
  // BAL-348: a corporate expert provisioned a new agency. The new OWNER
  // (recipient:'owner' → payload.ownerUserId; a single recipient, NOT a fan-out) gets
  // an email + in-app milestone notice naming the team. Corporate-only gating lives at
  // the emit site — SOLO / JOIN / already_linked never publish this event.
  'agency.provisioned': emailAndInApp('owner', 'agency-provisioned'),
  // BAL-396 §7 (Objection 5) — `calendar.auth_error` already existed and already fired; it had
  // no rule, so `engine/worker.ts`'s `log.warn('No notification rules found for event')` was
  // its only effect. This is the missing rule, not a new event. `recipient: 'expert'` resolves
  // via `payload.expertProfileId` (resolver.ts) — the connection's own expert, email + in-app.
  'calendar.auth_error': emailAndInApp('expert', 'calendar-reconnect-required'),
  // BAL-656 — the drift check put a call back after the expert moved or deleted its calendar
  // event. `self` resolves to `payload.userId`, the calendar owner. Email + in-app.
  'calendar.drift_reverted': emailAndInApp('self', 'calendar-drift-reverted'),
  // BAL-468 — the daily calendar-subscription monitor's non-zero-arm alert. IN-APP ONLY,
  // matching `billing.details_confirmed`'s shape: this is an ops signal for Balo staff, not a
  // time-critical email — the `log.error('apiroc_subscription_expiry_alert')` in the sweep
  // itself is the real paging channel. `recipient: 'admin_users'` (NOT `'admin'`, which
  // resolves to the single `OPS_NOTIFICATION_EMAIL` literal and silently skips the send when
  // that var is unset). Server-only (published by the sweep).
  'calendar.subscription_lapse': [
    {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'calendar-subscription-lapse-admin',
      timing: 'immediate',
    },
  ],
  // BAL-374: onboarding-completion reminder — EMAIL ONLY to the un-onboarded user
  // (recipient 'self' via payload.userId). No in-app (the user hasn't onboarded, the
  // bell is irrelevant). One event fires for all three cadence steps; the step lives
  // in the payload/correlationId, not the rule. Server-only (published by the sweep).
  'onboarding.reminder': [
    {
      channel: 'email',
      recipient: 'self',
      template: 'onboarding-reminder',
      timing: 'immediate',
      priority: 'normal',
    },
  ],
  // BAL-380 (ADR-1040 Lane 3): dormancy reminder + balance expired. Both fan out to
  // the company's MANAGE_BILLING holders (recipient 'company_billing_admins', resolved
  // from data.billingUserIds) via email + in-app. Warm, non-countdown copy; the
  // template switches on payload.window (60|30). Server-only (published by the sweep).
  'credit.dormancy_reminder': emailAndInApp('company_billing_admins', 'credit-dormancy-reminder'),
  'credit.balance_expired': emailAndInApp('company_billing_admins', 'credit-balance-expired'),
  // BAL-379 (ADR-1040): between-session auto-top-up executed / failed. Both fan out to the
  // company's MANAGE_BILLING holders (recipient 'company_billing_admins', resolved from
  // data.billingUserIds) via email + in-app. Warm executed confirmation; calm, non-dunning
  // failed copy. Server-only (published from the Stripe webhook / settlement path post-commit).
  'credit.auto_topup.executed': emailAndInApp(
    'company_billing_admins',
    'credit-auto-topup-executed'
  ),
  'credit.auto_topup.failed': emailAndInApp('company_billing_admins', 'credit-auto-topup-failed'),
  // BAL-535 (ADR-1040 Amendment 6 §F): a covering cash credit cleared an open receivable,
  // releasing the company's soft account hold. Fans out to the company's MANAGE_BILLING holders
  // (recipient 'company_billing_admins', resolved from data.billingUserIds) via email + in-app.
  // Warm, congratulatory — the resolution moment, never adversarial. Server-only (published from
  // the Stripe webhook post-commit).
  'credit.receivable.cleared': emailAndInApp('company_billing_admins', 'credit-receivable-cleared'),
  // BAL-378 (ADR-1040 Lane 2): in-session drawdown / settlement notices. Warm, no
  // "overdraft" anywhere (billing admins are client-side too). Self events carry `userId`
  // (resolver hydrates data.user → the SMS `phoneVerifiedAt` gate); fan-out events carry
  // `companyId` → data.billingUserIds. Server-published (meter driver / endSession / webhook /
  // nudge) — every rule's email/sms template MUST exist (getEmailTemplate/getSmsTemplate throw
  // on a missing template → dead job).
  //
  // Low balance: self, in-app only (routine).
  'session.low_balance': [
    {
      channel: 'in-app',
      recipient: 'self',
      template: 'session-low-balance',
      timing: 'immediate',
    },
  ],
  // Grace entered: self in-app + SMS (urgent, verified-phone gated) + an async in-app ping to
  // the billing admins.
  'session.grace_entered': [
    {
      channel: 'in-app',
      recipient: 'self',
      template: 'session-grace-entered',
      timing: 'immediate',
    },
    {
      channel: 'sms',
      recipient: 'self',
      recipientSide: 'client',
      template: 'session-grace-entered-sms',
      timing: 'immediate',
      priority: 'critical',
      condition: recipientPhoneVerified,
    },
    {
      channel: 'in-app',
      recipient: 'company_billing_admins',
      template: 'session-grace-entered-admin',
      timing: 'immediate',
    },
  ],
  // Near wrap: self in-app + SMS (urgent, verified-phone gated).
  'session.near_wrap': [
    {
      channel: 'in-app',
      recipient: 'self',
      template: 'session-near-wrap',
      timing: 'immediate',
    },
    {
      channel: 'sms',
      recipient: 'self',
      recipientSide: 'client',
      template: 'session-near-wrap-sms',
      timing: 'immediate',
      priority: 'critical',
      condition: recipientPhoneVerified,
    },
  ],
  // Settled receipt + settlement-failed dunning: billing admins, email + in-app.
  'session.settled': emailAndInApp('company_billing_admins', 'session-settled'),
  'session.settlement_failed': emailAndInApp('company_billing_admins', 'session-settlement-failed'),
  // Member top-up nudge: billing admins, in-app.
  'session.topup_nudge': [
    {
      channel: 'in-app',
      recipient: 'company_billing_admins',
      template: 'session-topup-nudge',
      timing: 'immediate',
    },
  ],
  // BAL-377 (ADR-1040 Lane 1). A top-up charged successfully → a warm receipt to the
  // PURCHASER (recipient 'self' via payload.userId; email + in-app). Server-published from
  // the Stripe webhook post-commit.
  'credit.topup.completed': emailAndInApp('self', 'credit-topup-completed'),
  // BAL-377 / BAL-381. A member without MANAGE_BILLING nudged the billing holder(s) →
  // fans out to the company's MANAGE_BILLING holders (recipient 'company_billing_admins',
  // resolved from data.billingUserIds) via email + in-app. Publishable from apps/web.
  'credit.topup.requested': emailAndInApp('company_billing_admins', 'credit-topup-requested'),
  // BAL-521 §3. A saved card left the wallet — by the client pressing Remove, or by the bank /
  // card provider detaching it at Stripe. Fans out to the company's MANAGE_BILLING holders
  // (recipient 'company_billing_admins' → data.billingUserIds) via email + in-app. NO SMS:
  // nothing is lost by seeing it later. Server-published from BOTH doors.
  'credit.saved_card.detached': emailAndInApp(
    'company_billing_admins',
    'credit-saved-card-detached'
  ),
  // BAL-522. An EXPLICIT billing-email change from /settings/billing. Fans out to the company's
  // MANAGE_BILLING holders (recipient 'company_billing_admins' → data.billingUserIds) via email
  // + in-app — includes the ACTOR, as confirmation. A THIRD rule notifies the PREVIOUS address
  // (email only — no in-app surface for a non-user, the `meeting.guest_removed` /
  // `meeting.guest_link_resent` shape), gated on `hasRecipientEmail` so a first-ever set never
  // trips the dispatcher's missing-payload warn. No SMS (routine). The SEED gets no notification
  // at all (decision 2 — a separate, unlisted event).
  'billing.email_changed': [
    ...emailAndInApp('company_billing_admins', 'billing-email-changed'),
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'billing-email-changed-previous',
      timing: 'immediate',
      priority: 'normal',
      condition: hasRecipientEmail,
    },
  ],
  // BAL-383 (ADR-1040): promo code redeemed — a warm, retrospective milestone
  // confirmation to the ACTOR who redeemed (recipient 'self' via payload.userId; the
  // resolver hydrates data.user, the delivery worker greets by name). NOT a wallet-state
  // notice, so NOT the company_billing_admins fan-out. Email + in-app, no SMS.
  'promo.redeemed': emailAndInApp('self', 'promo-redeemed'),
  // BAL-399 (ADR-1040 / ADR-1043): Case billing finalized. `payment.charged` is the acting
  // member's PERSONAL consultation receipt (recipient 'self' via payload.userId; email + in-app) —
  // DISTINCT from the billing-admin `session.settled` fan-out (Owner Decision O1: a person who is
  // both simply gets both, no suppression). `payout.recorded` is the delivering expert's own
  // earnings notice (recipient 'expert' via payload.expertProfileId → data.expert; email + in-app).
  // Both server-published once at `finalizeBilling`; templates carry own-side figures ONLY.
  'payment.charged': emailAndInApp('self', 'payment-charged'),
  // BAL-688 (ADR-1034): the payout belongs to the PAYEE AGENCY, so when it has billing holders the
  // notice goes to them (recipient 'agency_billing_admins'; a solo expert is the owner of their
  // agency of one, so they still get it); with no payee agency, or one with no holder, it falls
  // back to the delivering expert as before. The two pairs are mutually exclusive.
  'payout.recorded': [
    ...emailAndInApp('agency_billing_admins', 'payout-recorded', payeeBillingHoldersResolved),
    ...emailAndInApp('expert', 'payout-recorded', payeeBillingHoldersMissing),
  ],
  // BAL-688 (ADR-1034): an expert was approved while their agency has no payout details. Tells the
  // agency's billing holders (minus the approved expert) to add them. Email + in-app, no SMS.
  'agency.payout_details_needed': emailAndInApp(
    'agency_billing_admins',
    'agency-payout-details-needed'
  ),
  // BAL-412 (ADR-1044 §7, D8): the expert never joined — nothing was charged, the hold is
  // released in full. One event, TWO conditioned rules on TWO DIFFERENT recipient kinds (the
  // `recap.ready` two-rules-on-one-event pattern, but neither is conditioned — both always
  // fire, since a `missed_call` settlement always names both parties): the acting member
  // (recipient 'self' via payload.userId, APOLOGETIC register — Balo failed them) and the
  // delivering expert (recipient 'expert' via payload.expertProfileId → data.expert, FACTUAL
  // register — no penalty in v1, but they should know it was recorded). Published EXACTLY ONCE
  // from `finalizeBilling`, gated on `settlementShape === 'missed_call'`.
  'session.missed_call': [
    ...emailAndInApp('self', 'session-missed-call-client'),
    ...emailAndInApp('expert', 'session-missed-call-expert'),
  ],
  // BAL-391 (ADR-1043): an action item was assigned to a SIDE of the engagement. One
  // event, two conditioned rules keyed on payload.assigneeParty (the
  // conversation.message_posted routing precedent, renamed off `project.` by BAL-424) —
  // the assigned side only gets email +
  // in-app: 'client' → recipient:'client' via payload.recipientId (client company
  // owner; skips gracefully when absent); 'expert' → recipient:'expert' via
  // payload.expertProfileId → the resolver hydrates data.expert. NO admin fan-out
  // (assignee-only).
  'action_item.assigned': [
    ...emailAndInApp(
      'client',
      'action-item-assigned',
      (ctx) => ctx.payload.assigneeParty === 'client'
    ),
    ...emailAndInApp(
      'expert',
      'action-item-assigned',
      (ctx) => ctx.payload.assigneeParty === 'expert'
    ),
  ],
  // BAL-387 (ADR-1013 + ADR-1043): a transcript recap is ready. Two-party fan-out (mirrors
  // engagement.cancelled): the CLIENT company owner (recipient:'client' via payload.recipientId
  // — conditioned on its presence so a retainer/no-owner recap skips the client rule) + the
  // delivering EXPERT (recipient:'expert' via payload.expertProfileId → the resolver hydrates
  // data.expert). Email + in-app to each; NO admin fan-out. Carries no money (lens-safe).
  'recap.ready': [
    ...emailAndInApp('client', 'recap-ready', (ctx) => !!ctx.payload.recipientId),
    ...emailAndInApp('expert', 'recap-ready'),
  ],

  // ── BAL-408 / ADR-1044 — the guest participation model ────────────────────────────
  //
  // ⚠ `admit` AND `deny` PUBLISH NOTHING, DELIBERATELY. The person is standing in the
  // lobby watching the UI: an email arriving after a DENY is hostile, and one after an
  // ADMIT is redundant with the door opening in front of them. There is no rule key for
  // either, and adding one would be a product regression rather than a gap.

  // The guest themselves — an EXTERNAL address with no Balo user row, so the dispatcher
  // reads it straight off `payload.recipientEmail` (the `expert.referral_invited` /
  // `proposal.shared` path). EMAIL ONLY: there is no in-app surface for a non-user.
  // ⚠ ONE PUBLISH PER GUEST, never a fan-out — the payload carries that guest's RAW join
  // token, and the dispatcher shares one payload across a fan-out.
  'meeting.guest_invited': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'meeting-guest-invited',
      timing: 'immediate',
      priority: 'normal',
    },
  ],

  // The guest's OWN party — a roster-changed FYI. IN-APP ONLY: low signal, and an email
  // per added colleague would be noise. `meeting_party_participants` reads the
  // publisher-resolved `payload.recipientUserIds`; resolving WHO they are is the invite
  // service's job (it already holds the party), which keeps `engine/resolver.ts` free of
  // any `meeting_guests` read.
  'meeting.guest_added': [
    {
      channel: 'in-app',
      recipient: 'meeting_party_participants',
      template: 'meeting-guest-added',
      timing: 'immediate',
    },
  ],

  // That person, and only that person. Email only, same external path as the invite.
  // ⚠ SHIPPED IN FULL SINCE BAL-476: this email PLUS a `METHOD:CANCEL` to that same person,
  // published by `removeGuest` on the `meeting.calendar_invite` event with
  // `transition: 'guest_removed'`. Nothing is sent to the remaining party and no sequence is
  // bumped (R2).
  'meeting.guest_removed': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'meeting-guest-removed',
      timing: 'immediate',
      priority: 'normal',
    },
  ],

  // BAL-436 — a host re-sent the join link to an admitted guest who never arrived. That
  // person, and only that person; the same external `email_address` path as the invite,
  // because there is no in-app surface for a non-user.
  // ⚠ EMAIL ONLY AND ONE PUBLISH PER RE-SEND — the payload carries a freshly ROTATED RAW join
  // token, and the dispatcher shares one payload across a fan-out. Never widen the recipient.
  // ⚠ `immediate`: the point of a re-send is that somebody is stuck outside a live call.
  'meeting.guest_link_resent': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'meeting-guest-link-resent',
      timing: 'immediate',
      priority: 'normal',
    },
  ],

  // BAL-442 — a lobby guest recovered their OWN link. That person, and only that person; the
  // same external `email_address` path as the invite, because there is no in-app surface for a
  // non-user.
  // ⚠⚠ EMAIL ONLY AND ONE PUBLISH PER REQUEST — the payload carries a freshly ROTATED RAW join
  // token, and the dispatcher shares ONE payload across a fan-out. A second rule here, or a
  // fan-out recipient kind, would email a live credential for a stranger's row to everybody on
  // the meeting. Never widen the recipient.
  // ⚠ NO SMS, and NO notification to the host or the counterparty — telling either that an
  // address is in the lobby is precisely the disclosure this whole surface avoids.
  // ⚠ `immediate`: somebody is locked out of a call that may be happening now.
  // ⚠ NO CONDITION — a conditional rule is one a future edit can make not fire at all.
  'meeting.guest_reentry_link_sent': [
    {
      channel: 'email',
      recipient: 'email_address',
      template: 'meeting-guest-reentry-link',
      timing: 'immediate',
      priority: 'normal',
    },
  ],

  // ── BAL-134 / ADR-1049 — the two absence promises (§6.2) ────────────────────────────────
  //
  // ⚠⚠ THE BALO-STAFF PATH ALREADY EXISTS — DO NOT INVENT A PARALLEL ONE. The ticket's note
  // that this "may need a separate path rather than a new template" is WRONG:
  // `dispatcher.ts` resolves `recipient: 'admin'` + `channel: 'email'` to the literal
  // `process.env.OPS_NOTIFICATION_EMAIL`, setting BOTH `recipientEmail` and `recipientId` to
  // it, and `notification_log`'s exactly-one CHECK against `recipient_email` keeps the send
  // auditable. The shipped precedent is `project.match_requested` above. A normal rule plus a
  // template IS the pattern.
  //
  // ⚠ `critical`, AND THAT IS NOT DECORATION. Balo has committed to CONTACTING the expert, so
  // a human must actually see this. ⚠ WHEN `OPS_NOTIFICATION_EMAIL` IS UNSET the dispatcher
  // `log.warn`s and SILENTLY SKIPS — which is why BAL-134 adds it to `.env.example` and emits
  // one boot-time `log.warn` from `index.ts`.
  //
  // ⚠ NO IN-APP ARM: ops is an inbox, not a Balo user with a notification bell.
  'meeting.expert_absent': [
    {
      channel: 'email',
      recipient: 'admin',
      template: 'meeting-expert-absent-admin',
      timing: 'immediate',
      priority: 'critical',
    },
  ],

  // The CLIENT company's side — a helpful fact, never a billing threat. `meeting_party_
  // participants` reads the publisher-resolved `payload.recipientUserIds` (rebuilt at fire
  // time by the recheck), which is what keeps a membership read out of `engine/resolver.ts`.
  //
  // ⚠⚠ **NO SMS ARM (D13) — DEFERRED, NOT DROPPED.** The AC says "SMS + in-app"; two
  // INDEPENDENT structural blocks in the shipped code make it unbuildable here. (1)
  // `processSmsJob` resolves the number from `usersRepository.findById(payload.recipientId)
  // .phone`, so a guest or delegate with no user row is unreachable BY CONSTRUCTION — and
  // those are exactly the people BAL-408 exists to support. (2) The `recipientPhoneVerified`
  // gate reads `ctx.data.user`, which the resolver hydrates ONLY on the single-recipient path;
  // a FAN-OUT never populates it, so the verified-phone gate cannot even be EVALUATED on the
  // recipient kind this nudge needs. The AC amendment and a follow-up ticket are recorded in
  // the PR rather than the gap being quietly reinterpreted.
  //
  // ⚠ BOTH ARMS SHARE ONE TEMPLATE NAME, resolved per channel — `getEmailTemplate` throws on a
  // miss (→ a dead job), and `getInAppTemplate` silently degrades to "You have a new
  // notification", so BOTH registries must carry `meeting-client-absent`.
  'meeting.client_absent': [
    {
      channel: 'in-app',
      recipient: 'meeting_party_participants',
      template: 'meeting-client-absent',
      timing: 'immediate',
    },
    {
      channel: 'email',
      recipient: 'meeting_party_participants',
      template: 'meeting-client-absent',
      timing: 'immediate',
      priority: 'normal',
    },
  ],

  // ── BAL-414 (D1/D2) — searchability derives from the checklist symmetrically ────────────
  //
  // The calendar-CAUSED de-list publishes NOTHING here — it rides the strengthened
  // `calendar.auth_error` / `calendar-reconnect-required` email instead (one email per
  // underlying cause; the suppression is `publishNotification: false` at the
  // `flipToReconnectRequired` call site, not a rule condition). This rule only ever fires for
  // a non-calendar regression (rate / payouts / profile / phone / availability-rules) or the
  // expert's own calendar-disconnect action. `recipient: 'expert'` resolves via
  // `payload.expertProfileId` (resolver.ts), same as `calendar.auth_error` above.
  'expert.searchability_lost': emailAndInApp('expert', 'expert-searchability-lost'),

  // IN-APP ONLY (D2) — both directions of cause. A flapping calendar connection (break, heal,
  // break, heal) must never generate email churn; there is no re-list email at all. No
  // `inAppOnly` helper exists — the literal array matches `calendar.subscription_lapse` (above)
  // and `party.member_joined_via_domain`.
  'expert.searchability_restored': [
    {
      channel: 'in-app',
      recipient: 'expert',
      template: 'expert-searchability-restored',
      timing: 'immediate',
    },
  ],

  // ── BAL-652 — Call now notifications (copy sheet §1–2) ───────────────────────────────────
  //
  // `call.declined`, `call.stopped` and `call.connected` HAVE NO RULE, on purpose: the caller is
  // watching the call room (§3), a replaced booking sends nothing (§4), and "Not now" must not
  // produce a missed-call message. The worker's retraction table (`EVENT_RETRACTIONS`) still runs
  // for them, because it sits before the rules lookup.
  //
  // RING, BELL (BAL-653) — one `critical` in-app row per callee side, written at ring start so the
  // call toast can show on every open tab. The engine marks it read when the ring ends (any
  // outcome), so it never lingers as a stale "incoming call" item.
  //
  // RING SMS — one rule per callee side, because the side flips with `callerSide` while
  // `recipientSide` is fixed per rule. `critical`: a ring lives for seconds.
  'call.ringing': [
    {
      channel: 'in-app',
      recipient: 'callee',
      template: 'call-ringing-expert',
      timing: 'immediate',
      priority: 'critical',
      condition: calleeIsExpert,
    },
    {
      channel: 'in-app',
      recipient: 'callee',
      template: 'call-ringing-client',
      timing: 'immediate',
      priority: 'critical',
      condition: calleeIsClient,
    },
    {
      channel: 'sms',
      recipient: 'callee',
      recipientSide: 'expert',
      template: 'call-ringing-sms-expert',
      timing: 'immediate',
      priority: 'critical',
      condition: (ctx) => ringReachedBySms(ctx) && calleeIsExpert(ctx),
    },
    {
      channel: 'sms',
      recipient: 'callee',
      recipientSide: 'client',
      template: 'call-ringing-sms-client',
      timing: 'immediate',
      priority: 'critical',
      condition: (ctx) => ringReachedBySms(ctx) && calleeIsClient(ctx),
    },
  ],

  // BAL-654 — WAITING-PARTY SMS, one event per audience. The scheduled recheck
  // (`scheduling/meeting-waiting-sms.ts`) has already resolved the single recipient, gated
  // consent, hours and presence, and written `recipientUserId`, so these rules carry no
  // condition. `recipient: 'self'` reads that field; the SMS adapter re-gates client opt-in by
  // `recipientSide`. `critical`: the other party is in the room now.
  'meeting.waiting_for_client': [
    {
      channel: 'sms',
      recipient: 'self',
      recipientSide: 'client',
      template: 'meeting-waiting-sms-client',
      timing: 'immediate',
      priority: 'critical',
    },
  ],
  'meeting.waiting_for_expert': [
    {
      channel: 'sms',
      recipient: 'self',
      recipientSide: 'expert',
      template: 'meeting-waiting-sms-expert',
      timing: 'immediate',
      priority: 'critical',
    },
  ],

  // MISSED CALL, BELL — one item per missed ring. ⚠ KEEP AT LEAST ONE RULE: the delayed email
  // is scheduled by the worker's follow-up (`scheduleMissedCallEmailFromContext`), and an event
  // with no rules returns before follow-ups run.
  'call.no_answer': [
    {
      channel: 'in-app',
      recipient: 'callee',
      template: 'call-missed-expert',
      timing: 'immediate',
      condition: calleeIsExpert,
    },
    {
      channel: 'in-app',
      recipient: 'callee',
      template: 'call-missed-client',
      timing: 'immediate',
      condition: calleeIsClient,
    },
    // BAL-707 — Balo staff hear of every unanswered CLIENT ring (needs `ADMIN_FANOUT_EVENTS`).
    // Sent at ring end, so it cannot quote a message the client has not yet written.
    {
      channel: 'email',
      recipient: 'admin_users',
      template: 'call-no-answer-admin',
      timing: 'immediate',
      priority: 'normal',
      condition: calleeIsExpert,
    },
  ],

  // MISSED CALL, EMAIL — held 10 minutes per (caller, callee) and re-checked at fire time
  // (`scheduling/call-missed.ts`). The template names are shared with the in-app rules above and
  // resolved per channel, so BOTH registries carry them.
  'call.missed_email_due': [
    {
      channel: 'email',
      recipient: 'callee',
      template: 'call-missed-expert',
      timing: 'immediate',
      priority: 'normal',
      condition: calleeIsExpert,
    },
    {
      channel: 'email',
      recipient: 'callee',
      template: 'call-missed-client',
      timing: 'immediate',
      priority: 'normal',
      condition: calleeIsClient,
    },
  ],
};
