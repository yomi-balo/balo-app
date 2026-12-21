import {
  usersRepository,
  expertsRepository,
  companiesRepository,
  proposalsRepository,
  partyMembershipsRepository,
  agenciesRepository,
  caseEngagementsRepository,
} from '@balo/db';
import { CAPABILITIES, DELIVERING_EXPERT_REFUSED_LOG } from '@balo/shared/authz';
import { createLogger } from '@balo/shared/logging';
import { isSoloAgency, personWithOrgLabel } from '@balo/shared/parties';
import {
  readDeliveringExpertStanding,
  type DeliveringExpertStandingRead,
} from '../../services/meetings/delivering-party.js';
import { notificationRules, type RuleContext } from './rules.js';

const log = createLogger('notification-resolver');

/** Events whose recipients are the party's owners and admins (`data.partyAdminUserIds`). */
const PARTY_ADMIN_FANOUT_EVENTS: ReadonlySet<string> = new Set([
  'party.member_joined_via_domain',
  'party.join_request_created',
  'party.domain_added',
  'party.domain_removed',
  'party.invite_accepted',
  'party.member_removed',
  'party.member_left',
  'party.ownership_transferred',
  // BAL-692: the restored person holds role `expert`, so the owner/admin set never includes them.
  'party.member_restored',
]);

/**
 * Party-admin fan-out events that must not tell certain people, keyed by the payload fields
 * naming them. `party.member_removed` drops the acting admin (BAL-690; the removed person is
 * already absent because the publish happens after the commit). `party.ownership_transferred`
 * drops both owners (BAL-691), who have their own dedicated rules.
 */
const PARTY_ADMIN_FANOUT_EXCLUDED_PAYLOAD_KEYS: Readonly<Record<string, readonly string[]>> = {
  'party.member_removed': ['actorUserId'],
  'party.ownership_transferred': ['userId', 'previousOwnerUserId'],
};

/**
 * Events whose rules include an `admin_users` fan-out (dispatcher resolves it from
 * `data.adminUserIds`): the BAL-289 "raise invoice" nudge, the BAL-323 "ready to
 * invoice" nudge, the BAL-332 milestone signals, and the BAL-338 (D7) review-decision
 * events. Data-driven so `resolveContext` stays under the cognitive-complexity gate.
 * NB: engagement.cancelled + engagement.review_reminder are EXCLUDED (no admin
 * recipient — the admin is the actor / the owner is the sole target).
 */
const ADMIN_FANOUT_EVENTS = new Set<string>([
  'project.proposal_accepted',
  'billing.details_confirmed',
  'engagement.milestone_completed',
  'engagement.milestone_estimate_exceeded',
  'engagement.milestone_reverted',
  'engagement.scope_changed',
  'engagement.completion_requested',
  'engagement.completion_withdrawn',
  'engagement.accepted',
  'engagement.changes_requested',
  'engagement.auto_accepted',
  'change_order.requested',
  'change_order.sent',
  'change_order.approved',
  'change_order.declined',
  // BAL-468 — the daily calendar-subscription monitor's alert. Without this the rule resolves
  // to nobody and the alert is silently dropped.
  'calendar.subscription_lapse',
  // A direct project request lands on the admin triage board the instant it is created, so
  // staff get the same email + in-app pair the target expert does. Same silent-drop hazard as
  // the line above: the `admin_users` rules in rules.ts do nothing without this entry.
  'project.request_submitted',
  // BAL-705 — staff are emailed when a client opens a case by messaging an expert. Same
  // silent-drop hazard as the entries above: the `admin_users` rule resolves to nobody without it.
  'case.opened_by_message',
]);

/**
 * BAL-380: the credit dormancy/expiry notices fan out to the company's MANAGE_BILLING
 * holders (owner/admin). The dispatcher resolves recipient:'company_billing_admins' from
 * `data.billingUserIds`, hydrated here from `payload.companyId`. Company-only (wallets
 * are one-per-company); a company with zero owner/admin → `[]` → the dispatcher skips.
 */
const BILLING_FANOUT_EVENTS = new Set<string>([
  'credit.dormancy_reminder',
  'credit.balance_expired',
  // BAL-379: auto-top-up executed / failed carry `companyId` → the billing admins (same
  // payload-only hydration as dormancy_reminder — only `billingUserIds`).
  'credit.auto_topup.executed',
  'credit.auto_topup.failed',
  // BAL-535: a covering credit cleared an open receivable → the billing admins. Omitting this
  // entry fails SILENTLY the same way — see the warning above.
  'credit.receivable.cleared',
  // BAL-378: session settlement / grace notices carry `companyId` → the billing admins.
  // (`session.low_balance` / `session.near_wrap` are `self`-only — no fan-out entry.)
  'session.grace_entered',
  'session.settled',
  'session.settlement_failed',
  'session.topup_nudge',
  // BAL-377 / BAL-381: a member's "nudge {Admin} to top up" fans out to the company's
  // MANAGE_BILLING holders (the nudging member lacks MANAGE_BILLING → naturally excluded).
  'credit.topup.requested',
  // BAL-521 §3: a saved card left the wallet (either door) → the company's MANAGE_BILLING
  // holders. Omitting this entry fails SILENTLY — the rule still resolves, the dispatcher just
  // finds no `data.billingUserIds` and the fan-out delivers to nobody. See this file's own
  // docblock warning above.
  'credit.saved_card.detached',
  // BAL-522: an explicit billing-email change → the company's MANAGE_BILLING holders (includes
  // the actor, as confirmation). Omitting this entry fails SILENTLY the same way — see the
  // warning above.
  'billing.email_changed',
  // BAL-478: a Case booking was refused before any write for lack of funding → the company's
  // MANAGE_BILLING holders. Omitting this entry fails SILENTLY the same way — see the warning
  // above: the rule still resolves, the dispatcher just finds no `data.billingUserIds`.
  'booking.funding_blocked',
  // ⚠⚠ BAL-412's `session.missed_call` is DELIBERATELY NOT LISTED HERE, and the omission is a
  // DECISION, not a gap (omitting an entry for a genuine fan-out event would silently drop the
  // alert — see the file docblock's warning). This event has NO `company_billing_admins`
  // recipient: its two recipients are `self` (via `payload.userId`) and `expert` (via
  // `payload.expertProfileId`, hydrated by the generic `expertProfileId → data.expert` branch
  // below). The MONEY side is already covered — a missed call settles at zero, and the billing
  // admins' receipt is the unaffected `session.settled` event.
]);

/**
 * BAL-348: hydrate the agency SUMMARY (projected `{ id, name, memberCount }` — no PII)
 * for the owner-facing `agency.provisioned` template. Extracted so `resolveContext`
 * stays under the cognitive-complexity gate. NB: `agency.provisioned` carries
 * `ownerUserId` (NOT `userId`), so the shared `payload.userId → data.user` hydration
 * never fires for it — the owner's name is resolved from `recipientId` by the adapter.
 */
async function hydrateAgencyProvisioned(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  if (event === 'agency.provisioned' && typeof payload.agencyId === 'string') {
    data.agency = await agenciesRepository.getSummaryById(payload.agencyId);
  }
}

/** Events whose `admin_users` arm goes to the request's Balo owner, else every platform admin. */
const OWNER_OR_ADMINS_EVENTS: ReadonlySet<string> = new Set([
  'project.track_passed',
  'proposal.expert_reassigned',
]);

/**
 * BAL-604 / BAL-702: resolve the `admin_users` fan-out for {@link OWNER_OR_ADMINS_EVENTS}. The publisher names only
 * the Balo owner (`baloOwnerUserId`); this is the one home of the fallback admin set, so web never
 * spells a platform-role list. The owner is used only while they are STILL a platform admin: a
 * demoted or departed owner (or none) falls back to every admin, so the alert never goes to someone
 * who can no longer act on it. The event is deliberately NOT in `ADMIN_FANOUT_EVENTS`, which would
 * overwrite the owner with all admins.
 */
async function hydrateOwnerOrAdmins(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  if (!OWNER_OR_ADMINS_EVENTS.has(event)) return;
  const owner = payload.baloOwnerUserId;
  const admins = await usersRepository.findIdsByPlatformRoles(['admin', 'super_admin']);
  data.adminUserIds = typeof owner === 'string' && admins.includes(owner) ? [owner] : admins;
}

/**
 * BAL-380: hydrate the company's MANAGE_BILLING holders for the credit dormancy/expiry
 * fan-out (dispatcher resolves recipient:'company_billing_admins' from
 * `data.billingUserIds`). Extracted so `resolveContext` stays under the
 * cognitive-complexity gate. Company-only (wallets are one-per-company);
 * `listBillingUserIds` derives the billing-role set from the pure authz map (never a
 * hardcoded role IN (...)) and excludes soft-removed members, so a company with zero
 * owner/admin → `[]` → the dispatcher skips the fan-out.
 */
async function hydrateBillingFanout(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  if (BILLING_FANOUT_EVENTS.has(event) && typeof payload.companyId === 'string') {
    data.billingUserIds = await partyMembershipsRepository.listBillingUserIds(payload.companyId);
  }
}

/**
 * BAL-377 / BAL-381: name the nudging member for the `credit.topup.requested` templates.
 * The payload carries `requestedByUserId` (NOT `userId`), so the shared `payload.userId →
 * data.user` hydration never fires for it — hydrate the requester's display name into
 * `data.requesterName` here. Degrades to 'A teammate' when name-less (email signups collect
 * the name in onboarding). Server-side email/in-app only — no client bundle, no PII leak.
 */
async function hydrateTopupRequester(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  if (event === 'credit.topup.requested' && typeof payload.requestedByUserId === 'string') {
    const user = await usersRepository.findById(payload.requestedByUserId);
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
    data.requesterName = name.length > 0 ? name : 'A teammate';
  }
}

/**
 * BAL-521 §3 — name the member who removed the card, for the `user_initiated` copy arm. The
 * payload carries `detachedByUserId` (NOT `userId` — see the payload's own docblock), so the
 * shared `payload.userId → data.user` hydration never fires and the actor is never mailed as a
 * `self` recipient on top of the billing fan-out.
 *
 * Hydrates TWO fields from ONE lookup: `detachedByName` (bare — the actor's name alone, kept for
 * any caller that wants it unlabelled) and `detachedByLabel` ("Dana @ Northwind Industrial" via
 * the shared `personWithOrgLabel`, used in BOTH the subject and the body's first mention per
 * CLAUDE.md's retrospective-attribution rule — F4). Degrades to 'A teammate' when the name is
 * empty — and (F5) the org clause is staple-on ONLY when a real name resolved: 'A teammate'
 * already implies the recipient's own company, so `detachedByLabel` stays the bare 'A teammate'
 * rather than gaining a company clause that would read as if an outsider acted. Reads
 * `data.company` for the org label — already hydrated above from `payload.companyId` (context
 * only), i.e. BEFORE this hydrator runs. The `stripe_webhook` door has no actor, so neither
 * field is set and the templates never read them on that arm.
 */
async function hydrateSavedCardDetachActor(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  if (event === 'credit.saved_card.detached' && typeof payload.detachedByUserId === 'string') {
    const user = await usersRepository.findById(payload.detachedByUserId);
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
    const bareName = name.length > 0 ? name : 'A teammate';
    data.detachedByName = bareName;
    const company = data.company as { name?: string } | undefined;
    data.detachedByLabel = name.length > 0 ? personWithOrgLabel(bareName, company?.name) : bareName;
  }
}

/**
 * BAL-478 fix round 2 (B2) — name the booker for `booking.funding_blocked`'s retrospective
 * copy, AND drop them from the billing-admin fan-out when they are themselves a holder. The
 * payload carries `requestedByUserId` (NOT `userId`), so the generic `payload.userId → data.user`
 * hydration never fires and the booker is never mailed as a `self` recipient on top of the
 * fan-out.
 *
 * ⚠⚠ UNLIKE `hydrateSavedCardDetachActor` / `hydrateBillingEmailChangeActor`, whose actor
 * self-inclusion is DELIBERATE ("receipt of your own billing action" — BAL-522/BAL-381), the
 * booker here took no billing action at all — they tried to book a consultation. Mailing them
 * about their own company's funding gap ("Hi Sam, Sam @ Northwind went to book…") is not a
 * confirmation, it is self-referential noise, and the common case (`no_wallet`) is exactly a
 * solo owner who IS the only billing admin. Filtering `data.billingUserIds` here is therefore
 * CORRECT for this event specifically — do not copy the filter to the other actor-naming
 * events above without the same reasoning holding for them.
 *
 * An empty `billingUserIds` after filtering already skips dispatch — no separate "skip" branch
 * needed. Hydrates TWO fields from ONE lookup, mirroring `hydrateSavedCardDetachActor`:
 * `requestedByName` (bare) and `requestedByLabel` ("Dana @ Northwind Industrial" via
 * `personWithOrgLabel`, staple-on ONLY when a real name resolved — F5, so a nameless booker
 * reads as the bare 'A teammate' rather than 'A teammate @ Northwind Industrial').
 */
async function hydrateBookingFundingBlockedActor(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  if (event !== 'booking.funding_blocked' || typeof payload.requestedByUserId !== 'string') {
    return;
  }
  const requestedByUserId = payload.requestedByUserId;
  const user = await usersRepository.findById(requestedByUserId);
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  const bareName = name.length > 0 ? name : 'A teammate';
  data.requestedByName = bareName;
  const company = data.company as { name?: string } | undefined;
  data.requestedByLabel = name.length > 0 ? personWithOrgLabel(bareName, company?.name) : bareName;

  const billingUserIds = data.billingUserIds;
  if (Array.isArray(billingUserIds)) {
    data.billingUserIds = billingUserIds.filter((id) => id !== requestedByUserId);
  }
}

/**
 * BAL-522 — name the member who changed the billing email, for the `company_billing_admins`
 * fan-out. The payload carries `changedByUserId` (NOT `userId` — see the payload's own
 * docblock), so the shared `payload.userId → data.user` hydration never fires and the actor is
 * never mailed as a `self` recipient on top of the fan-out.
 *
 * Hydrates TWO fields from ONE lookup, mirroring `hydrateSavedCardDetachActor`:
 * `changedByName` (bare) and `changedByLabel` ("Dana @ Northwind Industrial" via
 * `personWithOrgLabel`, staple-on only when a real name resolved). Reads `data.company` for the
 * org label — already hydrated above from `payload.companyId` (context only), i.e. BEFORE this
 * hydrator runs.
 */
async function hydrateBillingEmailChangeActor(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  if (event === 'billing.email_changed' && typeof payload.changedByUserId === 'string') {
    const user = await usersRepository.findById(payload.changedByUserId);
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
    const bareName = name.length > 0 ? name : 'A teammate';
    data.changedByName = bareName;
    const company = data.company as { name?: string } | undefined;
    data.changedByLabel = name.length > 0 ? personWithOrgLabel(bareName, company?.name) : bareName;
  }
}

/**
 * BAL-684 — name the member who changed a role. The payload's actor key is `actorUserId`
 * (`userId` is the TARGET, hydrated as `data.user` above), so the actor needs its own lookup.
 * STRINGS ONLY (BAL-530): `actorName` (bare, for the owner FYI) and `actorLabel`
 * ("Dana @ Northwind Industrial" via `personWithOrgLabel`, only when a real name resolved).
 * The party name is the payload's snapshot.
 */
async function hydrateRoleChangeActor(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  if (event !== 'party.member_role_changed' || typeof payload.actorUserId !== 'string') return;
  const user = await usersRepository.findById(payload.actorUserId);
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  const bareName = name.length > 0 ? name : 'A teammate';
  const partyName = typeof payload.partyName === 'string' ? payload.partyName : undefined;
  data.actorName = bareName;
  data.actorLabel = name.length > 0 ? personWithOrgLabel(bareName, partyName) : bareName;
}

/** BAL-631: engagement events that also notify the delivering expert's agency owners/admins. */
const DELIVERING_AGENCY_FANOUT_EVENTS: ReadonlySet<string> = new Set([
  'engagement.changes_requested',
  'engagement.milestone_estimate_exceeded',
  'engagement.cancelled',
]);

/** The delivering expert's user id when `data.expert` was hydrated, else `null`. */
function hydratedExpertUserId(data: Record<string, unknown>): string | null {
  const expert = data.expert as { user?: { id?: unknown } } | undefined;
  const id = expert?.user?.id;
  return typeof id === 'string' ? id : null;
}

/**
 * BAL-687: one warn per event when the recipient expert is dropped because their live membership
 * of the pinned agency ended, with exactly `{ userId, engagementId, surface }` (no names, no
 * emails). The rule itself lives in `deliveringExpertStanding`; this only reports its answer.
 * An event with no `expert` rule drops nobody, so it is not a refusal and logs nothing.
 */
function noteDepartedExpert(
  event: string,
  engagementId: string,
  expertUserId: string | null
): void {
  const hasExpertRule = (notificationRules[event] ?? []).some(
    (rule) => rule.recipient === 'expert'
  );
  if (!hasExpertRule) return;
  log.warn(
    { userId: expertUserId, engagementId, surface: `notification:${event}` },
    DELIVERING_EXPERT_REFUSED_LOG
  );
}

/**
 * BAL-631 / BAL-687: hydrate `data.deliveringAgencyAdminUserIds` (+ `data.deliveringAgencyName`).
 * The agency is the engagement's pin (`delivering_agency_id`), so a later change to the delivering
 * profile's agency link cannot move the notice. The recipients are `listAdminUserIds('agency', ...)`
 * (the MANAGE_MEMBERS holder set, never a role list written here) minus the delivering expert (who
 * already gets their own notice) and minus the actor. A missing engagement or a NULL pin gets `[]`.
 */
async function hydrateAgencyAdminList(
  payload: Record<string, unknown>,
  data: Record<string, unknown>,
  facts: DeliveringExpertStandingRead | undefined
): Promise<void> {
  if (facts?.deliveringAgencyId == null) {
    data.deliveringAgencyAdminUserIds = [];
    return;
  }
  const [adminIds, agency] = await Promise.all([
    partyMembershipsRepository.listAdminUserIds('agency', facts.deliveringAgencyId),
    agenciesRepository.getSummaryById(facts.deliveringAgencyId),
  ]);
  const excluded = new Set<string>();
  if (facts.deliveringExpertUserId !== null) excluded.add(facts.deliveringExpertUserId);
  if (typeof payload.actorUserId === 'string') excluded.add(payload.actorUserId);
  data.deliveringAgencyAdminUserIds = adminIds.filter((id) => !excluded.has(id));
  if (agency !== undefined) data.deliveringAgencyName = agency.name;
}

/**
 * BAL-700: `data.deliveringExpertName` for a departed expert, so a rerouted notice can name them
 * whatever the event's own payload carries. Written only when departed; never logged. A missing
 * or soft-deleted user leaves it unset and the copy falls back to a neutral label.
 */
async function hydrateDepartedExpertName(
  data: Record<string, unknown>,
  expertUserId: string | null | undefined
): Promise<void> {
  if (expertUserId == null) return;
  const [user] = await usersRepository.findNamesByIds([expertUserId]);
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  if (name.length > 0) data.deliveringExpertName = name;
}

/**
 * BAL-687: for an event on an engagement whose recipient expert is hydrated, decide whether that
 * expert still stands as the delivering expert of the pinned agency. When they do not
 * (`membership_ended`), `data.deliveringExpertDeparted` is set (written ONLY when true) and the
 * pinned agency's owners/admins are hydrated, so the dispatcher can send the expert's notices to
 * them. The BAL-631 oversight events always hydrate the admin list. Events without an
 * `engagementId`, and events with neither a fan-out nor a hydrated expert, make no reads.
 */
async function hydrateDeliveringAgency(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  const engagementId = payload.engagementId;
  if (typeof engagementId !== 'string') return;
  const expertUserId = hydratedExpertUserId(data);
  const fanOut = DELIVERING_AGENCY_FANOUT_EVENTS.has(event);
  if (!fanOut && expertUserId === null) return;

  const facts = await readDeliveringExpertStanding(engagementId, expertUserId);
  const departed = facts?.standing === 'membership_ended';
  if (departed) {
    data.deliveringExpertDeparted = true;
    noteDepartedExpert(event, engagementId, expertUserId);
  }
  if (fanOut || departed) {
    await Promise.all([
      hydrateAgencyAdminList(payload, data, facts),
      departed ? hydrateDepartedExpertName(data, facts?.deliveringExpertUserId) : undefined,
    ]);
  }
}

/** BAL-688: events whose recipients are the payee agency's MANAGE_BILLING holders. */
const AGENCY_BILLING_EVENTS: ReadonlySet<string> = new Set([
  'payout.recorded',
  'agency.payout_details_needed',
]);

/**
 * BAL-688 (ADR-1034): hydrate the payee agency's billing holders and the facts the copy needs.
 * Runs only when `payload.agencyId` is a string (a `payout.recorded` with no payee agency
 * hydrates nothing here). A payee agency whose holder list comes back empty makes the rules fall
 * back to the delivering expert, so the notice still reaches someone.
 *
 * - `data.agencyBillingUserIds`: `listUserIdsWithCapability('agency', agencyId, MANAGE_BILLING)`,
 *   never a role list written here. On `agency.payout_details_needed` the approved expert
 *   (`payload.memberUserId`) is excluded; on `payout.recorded` the delivering expert is KEPT when
 *   they hold the capability, so a solo expert (the owner of their agency of one) still gets it.
 * - `data.payeeAgencyName` and `data.payeeAgencyIsSolo` (`isSoloAgency` over the agency's
 *   `getExpertStanding`: one live member who consults): the copy keeps today's solo wording when
 *   `payeeAgencyIsSolo` is not `false`. A lone owner without an expert profile is not solo.
 * - `data.memberName` (the new event only): the approved expert's name.
 *
 * A solo agency on the new event resolves to `[]` (the only holder is the approved expert).
 */
async function hydrateAgencyBilling(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  if (!AGENCY_BILLING_EVENTS.has(event)) return;
  const agencyId = payload.agencyId;
  if (typeof agencyId !== 'string') return;

  const memberUserId = event === 'agency.payout_details_needed' ? payload.memberUserId : undefined;
  const [holderIds, summary, standing, member] = await Promise.all([
    partyMembershipsRepository.listUserIdsWithCapability(
      'agency',
      agencyId,
      CAPABILITIES.MANAGE_BILLING
    ),
    agenciesRepository.getSummaryById(agencyId),
    agenciesRepository.getExpertStanding(agencyId),
    typeof memberUserId === 'string' ? usersRepository.findById(memberUserId) : undefined,
  ]);

  data.agencyBillingUserIds = holderIds.filter((id) => id !== memberUserId);
  if (summary !== undefined) {
    data.payeeAgencyName = summary.name;
    data.payeeAgencyIsSolo = isSoloAgency(standing);
  }
  if (typeof memberUserId === 'string') {
    const name = [member?.firstName, member?.lastName].filter(Boolean).join(' ').trim();
    data.memberName = name.length > 0 ? name : 'A new expert';
  }
}

/** BAL-652: the Call now events whose templates name the caller, the case and the callee's clock. */
const CALL_EVENTS: ReadonlySet<string> = new Set([
  'call.ringing',
  'call.no_answer',
  'call.missed_email_due',
]);

/**
 * BAL-652: hydrate the display strings the call templates read. ⚠ STRINGS ONLY (BAL-530) — whatever
 * lands on `data` rides every per-channel BullMQ job, so no repository row is stored; each value is
 * projected to the one field a template needs.
 *
 * · `callCaseTitle` — the case title, 'your case' when the case is unreadable;
 * · `callerFirstName` — the caller's first name (client-facing copy), 'Your expert' when absent;
 * · `callerCompanyName` — the client company, read only when a CLIENT is calling (an expert caller
 *   has no company in this copy), 'Your client' when absent;
 * · `callerPersonLabel` — "Jordan Lee @ Northwind Industrial", the retrospective expert-facing form;
 * · `calleeTimeZone` — the zone the callee's local time is shown in: an expert callee's profile
 *   zone (what the call-hours gate used), else the saved user zone, else 'UTC'.
 */
async function hydrateCallContext(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  const { engagementId, callerUserId, calleeUserId, callerSide } = payload;
  if (
    !CALL_EVENTS.has(event) ||
    typeof engagementId !== 'string' ||
    typeof callerUserId !== 'string' ||
    typeof calleeUserId !== 'string'
  ) {
    return;
  }
  const calleeIsExpert = callerSide === 'client';

  const [caseRow, callerNames] = await Promise.all([
    caseEngagementsRepository.findByEngagementId(engagementId),
    usersRepository.findNamesByIds([callerUserId]),
  ]);
  data.callCaseTitle = caseRow?.title ?? 'your case';

  const caller = callerNames[0];
  const firstName = caller?.firstName?.trim() ?? '';
  const fullName = [caller?.firstName, caller?.lastName].filter(Boolean).join(' ').trim();
  data.callerFirstName = firstName.length > 0 ? firstName : 'Your expert';

  const company =
    callerSide === 'client' && caseRow !== undefined
      ? await companiesRepository.findNameById(caseRow.companyId)
      : undefined;
  const companyName = company?.name ?? 'Your client';
  data.callerCompanyName = companyName;
  data.callerPersonLabel =
    fullName.length > 0 ? personWithOrgLabel(fullName, company?.name) : companyName;

  const zones = await usersRepository.findTimezoneContext(
    calleeUserId,
    calleeIsExpert ? caseRow?.expertProfileId : undefined
  );
  data.calleeTimeZone = zones?.expert?.timezone ?? zones?.savedTimezone ?? 'UTC';
}

/**
 * BAL-345 / BAL-594 / BAL-690: the party-admin fan-out events notify the party's admin
 * (MANAGE_MEMBERS) members. Events in PARTY_ADMIN_FANOUT_EXCLUDED_PAYLOAD_KEYS drop every user
 * named by the listed payload fields.
 */
async function hydratePartyAdminFanout(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  if (!PARTY_ADMIN_FANOUT_EVENTS.has(event)) return;
  const { partyType, partyId } = payload;
  if ((partyType !== 'company' && partyType !== 'agency') || typeof partyId !== 'string') return;
  const adminUserIds = await partyMembershipsRepository.listAdminUserIds(partyType, partyId);
  const excludedIds = new Set<unknown>(
    (PARTY_ADMIN_FANOUT_EXCLUDED_PAYLOAD_KEYS[event] ?? []).map((key) => payload[key])
  );
  data.partyAdminUserIds = adminUserIds.filter((id) => !excludedIds.has(id));
}

export async function resolveContext(
  event: string,
  payload: Record<string, unknown>
): Promise<RuleContext> {
  const data: Record<string, unknown> = {};

  // Hydrate the user (present in all current events)
  if (typeof payload.userId === 'string') {
    data.user = await usersRepository.findById(payload.userId);
  }

  // Hydrate the target expert (e.g. project.request_submitted) so the
  // dispatcher's `recipient: 'expert'` resolves to the expert's user id.
  if (typeof payload.expertProfileId === 'string') {
    data.expert = await expertsRepository.findUserIdByProfileId(payload.expertProfileId);
  }

  // Hydrate the buyer company (e.g. project.match_requested) so the ops template
  // can name the requesting org. The admin recipient is resolved by the
  // dispatcher to OPS_NOTIFICATION_EMAIL — this is context only.
  //
  // ⚠ BAL-530 — `findNameById`, NEVER `findById`. Whatever lands on `data` is serialized into
  // EVERY per-channel BullMQ job (`dispatcher.ts:66` → `channelQueue.add` at `:82`) and retained
  // in Redis (`removeOnComplete: {count:100}` / `removeOnFail: {count:500}`). `findById` returns
  // the whole row — `billingEmail` and its three BAL-522 provenance columns, `domain`, and the
  // `domainJoinMode` / `membershipAuthority` governance columns — for the ~22 event types that
  // carry a `companyId`. The shape of memory `reference_drizzle_with_hydration_leaks_secrets`.
  // ALL FOUR readers of `data.company` want only `name` (resolver `:161`, `:188`;
  // `templates/index.ts:426`; `templates/billing-email-changed.tsx:38`). TypeScript will NOT
  // catch a regression here — `data` is `Record<string, unknown>`, so `data.company` is
  // `unknown` and every consumer casts locally. The resolver test's key-set whitelist is the
  // only enforcement.
  if (typeof payload.companyId === 'string') {
    data.company = await companiesRepository.findNameById(payload.companyId);
  }

  // Admin fan-out recipients (dispatcher resolves recipient:'admin_users' from
  // data.adminUserIds). See ADMIN_FANOUT_EVENTS above for the membership + exclusions.
  if (ADMIN_FANOUT_EVENTS.has(event)) {
    data.adminUserIds = await usersRepository.findIdsByPlatformRoles(['admin', 'super_admin']);
  }

  // BAL-345 / BAL-594: the admin-facing party events fan out to the party's admin
  // (MANAGE_MEMBERS) members. `data.user` (the joiner/requester) is already
  // hydrated above from payload.userId — no requesterUserId/joinedUserId special
  // case needed. listAdminUserIds derives the admin-role set from the pure authz
  // map (never a hardcoded role IN (...)), so a base-member joiner is excluded.
  await hydratePartyAdminFanout(event, payload, data);

  // BAL-380: credit dormancy/expiry billing fan-out (extracted — see hydrateBillingFanout).
  // data.company is already hydrated above from payload.companyId (context only).
  await hydrateBillingFanout(event, payload, data);

  // BAL-377/BAL-381: name the nudging member for the credit.topup.requested templates.
  await hydrateTopupRequester(event, payload, data);

  // BAL-521 §3: name the member who removed the saved card, for the user_initiated copy arm
  // (extracted — see hydrateSavedCardDetachActor).
  await hydrateSavedCardDetachActor(event, payload, data);

  // BAL-522: name the member who changed the billing email, for the fan-out copy.
  await hydrateBillingEmailChangeActor(event, payload, data);

  // BAL-684: name the member who changed a role (extracted — see hydrateRoleChangeActor).
  await hydrateRoleChangeActor(event, payload, data);

  // BAL-478 fix round 2 (B2): name the booker for booking.funding_blocked AND drop them from
  // the billing fan-out if they are themselves a holder (extracted — see
  // hydrateBookingFundingBlockedActor).
  await hydrateBookingFundingBlockedActor(event, payload, data);

  // BAL-348: agency.provisioned hydration (extracted — see hydrateAgencyProvisioned).
  await hydrateAgencyProvisioned(event, payload, data);

  // BAL-604 / BAL-702: owner-else-admins recipients (extracted — see hydrateOwnerOrAdmins).
  await hydrateOwnerOrAdmins(event, payload, data);

  // BAL-631 / BAL-687: delivering-agency admin recipients and the departed-expert flag
  // (extracted — see hydrateDeliveringAgency).
  await hydrateDeliveringAgency(event, payload, data);

  // BAL-688: payee-agency billing recipients (extracted — see hydrateAgencyBilling).
  await hydrateAgencyBilling(event, payload, data);

  // BAL-652: Call now display strings (extracted — see hydrateCallContext).
  await hydrateCallContext(event, payload, data);

  // BAL-289: project.proposal_accepted ALSO fans out to the non-selected experts —
  // the OTHER live 'submitted' proposals on the same request, excluding the accepted
  // one (the winning expert is already covered by `data.expert` above).
  if (event === 'project.proposal_accepted') {
    const projectRequestId = payload.projectRequestId;
    if (typeof projectRequestId === 'string') {
      const all = await proposalsRepository.listByRequest(projectRequestId);
      const siblingProfileIds = all
        .filter(
          (p) =>
            p.status === 'submitted' &&
            p.relationshipId !== payload.relationshipId &&
            p.expertProfileId !== payload.expertProfileId
        )
        .map((p) => p.expertProfileId);
      data.nonSelectedExpertUserIds =
        siblingProfileIds.length > 0
          ? await expertsRepository.findUserIdsByProfileIds(siblingProfileIds)
          : [];
    }
  }

  return { event, payload, data };
}
