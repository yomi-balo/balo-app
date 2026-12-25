import {
  formatAudMinor,
  formatExpiryDateShort,
  buildSavedCardDetachedCopy,
} from './credit-format.js';
import { buildBillingEmailChangedCopy } from './billing-email-changed.js';
import { calendarProviderLabel } from '../../../lib/apiroc/provider-labels.js';
import { optionalText, pluralize } from './shared.js';
import { renderReroutedInApp } from './rerouted-notice.js';
import { passedStageClause } from './project-track-passed-stage.js';
import { partyDomainAddedBody } from './party-domain-ownership.js';
import { baseRoleWithArticle } from './party-member-role.js';
import { teamSettingsPath } from './team-settings-path.js';
import {
  departureHandoverLine,
  liveWorkNeedsExpertSentence,
} from './party-agency-departure-copy.js';
import { consultationClause } from './review-email-shared.js';
import {
  reassignedClientBody,
  reassignedClientHeadline,
  reassignedExpertBody,
  reassignedExpertHeadline,
  reassignedFields,
  reassignedPath,
} from './engagement-expert-reassigned-copy.js';
import {
  proposalReassignedClientBody,
  proposalReassignedClientHeadline,
  proposalReassignedExpertBody,
  proposalReassignedExpertHeadline,
  proposalReassignedFields,
  proposalReassignedOwnerBody,
  proposalReassignedOwnerHeadline,
  proposalReassignedOwnerPath,
  proposalReassignedPath,
} from './proposal-expert-reassigned-copy.js';
import {
  buildTopUpFigure,
  companyLabelAtStart,
  companyLabelFor,
  readCompanyName,
  resolveFundingBlockNotice,
  topUpPhrase,
  type FundingBlockNotice,
  type TopUpFigure,
} from './top-up-figure.js';
import { EXPERT_CALENDAR_SETTINGS_PATH } from '@balo/shared/calendar';
import { CASE_INACTIVITY_DAYS, joinTitles } from '@balo/shared/engagements';
import { readMilestoneTitles } from './engagement-review-decision-emails.js';
import { personWithOrgLabel, possessive } from '@balo/shared/parties';
import { proposalChangeSectionPhrase } from '@balo/shared/project-requests';
import { REASON_LABEL, readCloseReason } from './close-reason-label.js';
import { timeEntryChangedSentence } from './engagement-time-entry-changed.js';
import { formatCallTimeForRecipient } from './call-missed.js';
import { expertBookableOnCaseCopy, expertBookableOnCasePath } from './expert-bookable-on-case.js';

interface InAppOutput {
  title: string;
  body: string;
  actionUrl?: string;
  /** Extra row metadata; the adapter's fixed `correlationId` and `template` keys win over it. */
  metadata?: Readonly<Record<string, string>>;
}

/** BAL-720: the staff Send-to-client card for one proposal, or the request page when an id is absent. */
function proposalReviewPath(
  projectRequestId: string | undefined,
  relationshipId: string | undefined
): string | undefined {
  if (!projectRequestId) return undefined;
  return relationshipId
    ? `/projects/${projectRequestId}/proposal/${relationshipId}`
    : `/projects/${projectRequestId}`;
}

/** Coerce a merged-payload numeric field to a number; 0 when absent/non-numeric. */
function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** BAL-694 — the contact's trimmed first name; "The contact" when absent, blank or not a string. */
function contactFirstNameOrFallback(data: Record<string, unknown>): string {
  const { contactFirstName } = data;
  const trimmed = typeof contactFirstName === 'string' ? contactFirstName.trim() : '';
  return trimmed === '' ? 'The contact' : trimmed;
}

/** BAL-694 — the staff proposal page for a contact-proposal alert; none without both ids. */
function proposalContactActionUrl(data: Record<string, unknown>): string | undefined {
  const { projectRequestId, relationshipId } = data;
  if (typeof projectRequestId !== 'string' || typeof relationshipId !== 'string') {
    return undefined;
  }
  return `/projects/${projectRequestId}/proposal/${relationshipId}`;
}

/** Length of an array-valued payload field; 0 when absent or not an array. */
function arrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/**
 * BAL-474 — the body of the balance dunning card. The dated top-up figure, what it gates, then
 * one short suffix per optional fact: promo credit does not count towards clearing the hold, and
 * an earlier settlement payment needed a card confirmation (a PAST fact, true after a card swap).
 * Above the top-up page's per-top-up maximum the lead reads "top-ups totalling …" and names it.
 */
function dunningInAppBody(
  figure: TopUpFigure,
  facts: { promoWasGranted: boolean; confirmationWasRequested: boolean }
): string {
  const lead = figure.exceedsSingleTopUp
    ? `As of ${figure.asOf}, top-ups totalling ${figure.amount} or more clear it (each up to ${figure.maxTopUp}).`
    : `As of ${figure.asOf}, a top-up of ${figure.amount} or more clears it.`;
  const sentences = [lead, "Until it's clear, new consultations can't be booked."];
  if (facts.promoWasGranted) {
    sentences.push("Promo credit doesn't count towards clearing it.");
  }
  if (facts.confirmationWasRequested) {
    sentences.push(
      'One earlier payment needed an extra card confirmation — worth a check in billing settings.'
    );
  }
  return sentences.join(' ');
}

/**
 * BAL-478 / BAL-474 — the body of the funding-blocked card, one arm per `FundingBlockNotice`. The
 * `unfunded` arm quotes no figure; the balance arms quote the dated top-up, and the failed-heal
 * `hold_fallback` arm quotes none (never `A$0.00`).
 */
function fundingBlockedInAppBody(
  notice: FundingBlockNotice,
  labels: { requestedByLabel: string; expertPartyLabel: string; companyLabel: string }
): string {
  const { requestedByLabel, expertPartyLabel, companyLabel } = labels;
  switch (notice.variant) {
    case 'hold':
      return `${requestedByLabel} tried to book with ${expertPartyLabel}. As of ${notice.figure.asOf}, ${companyLabel}'s balance needs ${topUpPhrase(notice.figure)} before new consultations can be booked. Nothing was booked.`;
    case 'hold_fallback':
      return `${requestedByLabel} tried to book with ${expertPartyLabel} while an earlier hold was still on ${companyLabel}'s account, although the balance already covered it. It lifts automatically within a day, or at once with any top-up. Nothing was booked.`;
    case 'reserved':
      return `${requestedByLabel} tried to book with ${expertPartyLabel}. As of ${notice.figure.asOf}, part of ${companyLabel}'s balance was set aside for ${pluralize(notice.count, 'upcoming consultation')} — ${topUpPhrase(notice.figure)} would make room for it. Nothing was booked.`;
    default:
      return `${requestedByLabel} tried to book a consultation with ${expertPartyLabel}, but it couldn't go through. Nothing was booked, so no time was held. Add a payment method or top up, then try booking again.`;
  }
}

/**
 * BAL-410 — the client-side cancellation opening sentence, extracted so the body assembly stays
 * a single expression and SonarCloud's no-nested-ternary rule is satisfied structurally rather
 * than by formatting.
 *
 * Three arms, in precedence order: the client's own act, the expert's time-off variant, and the
 * ordinary "somebody cancelled it" case. All gender-neutral, all non-adversarial.
 */
function resolveClientCancelOpening(
  cancelledByClient: boolean,
  timeOff: boolean,
  labels: { expertParty: string; cancelledByLabel: string }
): string {
  if (cancelledByClient) {
    return `You cancelled your consultation with ${labels.expertParty}.`;
  }
  if (timeOff) {
    return `Your consultation with ${labels.expertParty} was cancelled — that time is no longer available.`;
  }
  return `${labels.cancelledByLabel} cancelled your consultation.`;
}

/**
 * BAL-410 — the client-side `booking.cancelled` notice. `cancelledByClient` selects the
 * "You cancelled" opening: true only for the acting client, never for the colleague key.
 *
 * ⚠⚠ THIS IS THE **ONLY** SURFACE THAT MENTIONS THE HOLD, AND ONLY WHEN ONE WAS ACTUALLY
 * RELEASED. The ticket: "Hold released → client → in-app only. Not email — no money moved, and
 * an email implies something went wrong." `holdReleased` is `false` in the overwhelmingly
 * common case (nobody joined early), so the line is APPENDED rather than always present —
 * claiming a release that did not happen would be a money statement that is simply untrue.
 */
function bookingCancelledClientNotice(
  data: Record<string, unknown>,
  cancelledByClient: boolean
): InAppOutput {
  const expertParty = (data.expertPartyLabel as string) ?? 'Your expert';
  const cancelledByLabel = (data.cancelledByLabel as string) ?? expertParty;
  const engagementId = data.engagementId as string | undefined;
  const timeOff = data.reason === 'expert_time_off';
  const opening = resolveClientCancelOpening(cancelledByClient, timeOff, {
    expertParty,
    cancelledByLabel,
  });
  return {
    title: 'Consultation cancelled',
    body:
      data.holdReleased === true
        ? `${opening} Nothing was charged, and the credit we were holding is back in your balance.`
        : `${opening} Nothing was charged.`,
    actionUrl: engagementId ? `/cases/${engagementId}` : undefined,
  };
}

/**
 * BAL-412 (F16, ADR-1044 §7) — the IN-APP half of the no-show notice; the email half is
 * `noShowClientSentence` in `./index.ts`.
 *
 * ⚠ THE TWO ARE DELIBERATELY SEPARATE, NOT A MISSED EXTRACTION. An in-app body is a single short
 * line appended to an existing sentence; the email is a standalone body line with room for the
 * waited duration. Sharing one string would force one register to fit the other's budget, and
 * the copy — not the mechanism — is the whole point of this notice.
 *
 * Same rules as the email: FACTUAL, NEVER PUNITIVE, GENDER-NEUTRAL, no individual named on
 * either side, no penalty implied (D2/D8). Fee-safe — a shape label and the SNAPSHOTTED floor
 * (`billing_floor_minutes`), never a second money figure. Returns `''` (appends nothing) for
 * every other shape and for every `live_capture` / `external` / pre-0071 row.
 */
function noShowClientClause(
  data: Record<string, unknown>,
  lens: 'client' | 'expert',
  expertName?: string
): string {
  if (data.settlementShape !== 'no_show_client') {
    return '';
  }
  const floorMinutes = numberOrZero(data.billingFloorMinutes);
  if (lens === 'expert') {
    // ⚠ Never says "client" — the expert-lens fee boundary is asserted on the whole body string
    // (`case-billing-templates.test.ts`), and naming the absent party would read as blame.
    return ` Settled as a no-show — your time is recorded at the ${floorMinutes}-minute minimum.`;
  }
  const who = expertName ?? 'your consultant';
  return ` No one from your side joined — ${who} was there and waiting, so it settles at the ${floorMinutes}-minute minimum.`;
}

/**
 * Format a minor-unit price (cents) + currency code for an in-app body, e.g.
 * `formatPriceCents(120000, 'aud') === 'AUD 1,200'`. Guards both fields: a
 * non-number price or absent currency degrades gracefully rather than rendering
 * `NaN`/`undefined`. No external money library — inline by design.
 */
function formatPriceCents(priceCents: unknown, currency: unknown): string {
  const code = typeof currency === 'string' && currency.length > 0 ? currency.toUpperCase() : '';
  if (typeof priceCents !== 'number' || !Number.isFinite(priceCents)) {
    return code || 'an amount';
  }
  const amount = (priceCents / 100).toLocaleString();
  return code ? `${code} ${amount}` : amount;
}

/**
 * BAL-345 — the joiner/requester display name from the resolver-hydrated
 * `data.user` (payload.userId). Degrades to "A teammate" when the name is unset.
 */
function partyMemberName(data: Record<string, unknown>): string {
  const user = data.user as { firstName?: string | null; lastName?: string | null } | undefined;
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  return name.length > 0 ? name : 'A teammate';
}

/** BAL-689 — where an invite notice opens: the expert application, or the accept screen. */
function inviteActionUrl(isAgency: boolean, inviteId: unknown): string | undefined {
  if (isAgency) return '/expert/apply';
  return typeof inviteId === 'string' ? `/onboarding/invite/${inviteId}` : undefined;
}

/**
 * BAL-424 — the deep link for a conversation notice, CHOSEN BY THE ANCHOR.
 *
 * `relationship` → the project request; `engagement` → the delivery workspace. A Case has NO
 * request, so the old unconditional `/projects/${projectRequestId}` would have produced a
 * dead link (or none at all) for exactly the surface this ticket generalises the event for.
 * Falls back to no link rather than to a wrong one.
 *
 * ⚠ TODO(BAL-421) — `/engagements/[id]` CURRENTLY FILTERS `engagement_type = 'project'`, so
 * this path 404s for a case / package / retainer thread. UNREACHABLE TODAY: all four
 * producers (`post-conversation-message.ts`, `confirm-case-file-upload.ts`, and the
 * digest's two arms) hard-code `contextType: 'relationship'`, so only the `/projects/{id}`
 * branch is ever taken. BAL-421 ships the case surface and owns widening that route — the
 * link is written to the shape the plan specified rather than redesigned here.
 */
function conversationActionUrl(data: Record<string, unknown>): string | undefined {
  if (data.contextType === 'engagement') {
    const engagementId = (data.engagementId ?? data.contextId) as string | undefined;
    return engagementId ? `/engagements/${engagementId}` : undefined;
  }
  const projectRequestId = data.projectRequestId as string | undefined;
  return projectRequestId ? `/projects/${projectRequestId}` : undefined;
}

/** BAL-594 — the snapshotted party name and domain, with neutral fallbacks. */
function partyDomainInputs(data: Record<string, unknown>): { partyName: string; domain: string } {
  const partyName = typeof data.partyName === 'string' ? data.partyName.trim() : '';
  const domain = typeof data.domain === 'string' ? data.domain.trim() : '';
  return { partyName: partyName || 'your organization', domain: domain || 'A domain' };
}

/** BAL-684 — the "Name @ Party" actor label (resolver-hydrated), degrading to "A teammate". */
function roleChangeActorLabel(data: Record<string, unknown>): string {
  return typeof data.actorLabel === 'string' && data.actorLabel.length > 0
    ? data.actorLabel
    : 'A teammate';
}

/** BAL-684 — the bare actor name (resolver-hydrated), degrading to "A teammate". */
function roleChangeActorName(data: Record<string, unknown>): string {
  return typeof data.actorName === 'string' && data.actorName.length > 0
    ? data.actorName
    : 'A teammate';
}

/** BAL-690 — the removed person's snapshotted name, degrading to "A teammate". */
function removedMemberName(data: Record<string, unknown>): string {
  return typeof data.removedName === 'string' && data.removedName.length > 0
    ? data.removedName
    : 'A teammate';
}

/** BAL-691 — a payload name snapshot, degrading to "A teammate". */
function ownershipPersonLabel(name: unknown): string {
  return typeof name === 'string' && name.length > 0 ? name : 'A teammate';
}

/** BAL-684 — the snapshotted party name from the payload. */
function roleChangePartyName(data: Record<string, unknown>): string {
  const name = typeof data.partyName === 'string' ? data.partyName.trim() : '';
  return name || 'your organization';
}

/** BAL-345 — human noun for the party type carried in `data.partyType`. */
function partyTypeNoun(data: Record<string, unknown>): string {
  if (data.partyType === 'company') return 'company';
  if (data.partyType === 'agency') return 'agency';
  return 'organization';
}

/**
 * BAL-348 — the approved/declined in-app deep-link. Lands the requester on the
 * `/onboarding/join-result` terminal screen, which RE-VALIDATES the party
 * relationship server-side (the `status`/`party` query params are never trusted).
 *
 * The landing surface is COMPANY-ONLY (it reads `companiesRepository.findById` and
 * gates on `PARTY_TYPE = 'company'`), but `party.join_request_approved/declined` are
 * defined for BOTH company and agency parties. So the landing link is emitted only for
 * a company party; an agency party (or a payload with no `partyId`) falls back to
 * `/dashboard` for approved and omits the link for declined (its terminal screen offers
 * "create your own" — no dead-end).
 */
function joinResultActionUrl(
  status: 'approved' | 'declined',
  data: Record<string, unknown>
): string | undefined {
  const partyId = data.partyId;
  if (data.partyType !== 'company' || typeof partyId !== 'string' || partyId.length === 0) {
    return status === 'approved' ? '/dashboard' : undefined;
  }
  return `/onboarding/join-result?status=${status}&party=${partyId}`;
}

/** The common in-app shape: title + body linking to the project request. */
function projectRequestNotice(
  title: string,
  body: string,
  data: Record<string, unknown>
): InAppOutput {
  const projectRequestId = data.projectRequestId as string | undefined;
  return { title, body, actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined };
}

/** BAL-332 — the common in-app shape for a milestone notice, deep-linked to the workspace. */
function engagementNotice(
  title: string,
  body: string,
  data: Record<string, unknown>,
  actionUrlSuffix = ''
): InAppOutput {
  const engagementId = data.engagementId as string | undefined;
  return {
    title,
    body,
    actionUrl: engagementId ? `/engagements/${engagementId}${actionUrlSuffix}` : undefined,
  };
}

/** BAL-631 — the query suffix agency-oversight notices append so the back link returns to the lens. */
const FROM_AGENCY = '?from=agency';

/** BAL-332 — "n/m" milestone progress from the payload counts; "" when either is absent. */
function milestoneProgress(data: Record<string, unknown>): string {
  const done = data.completedCount;
  const total = data.totalCount;
  return typeof done === 'number' && typeof total === 'number' ? `${done}/${total}` : '';
}

/** BAL-622 — "{n} added · {n} edited · {n} removed" from the payload line counts; zero counts are dropped. */
function changeOrderLineCounts(data: Record<string, unknown>): string {
  const parts = (
    [
      ['added', data.linesAdded],
      ['edited', data.linesEdited],
      ['removed', data.linesRemoved],
    ] as const
  )
    .filter(([, count]) => typeof count === 'number' && count > 0)
    .map(([label, count]) => `${count} ${label}`);
  return parts.length > 0 ? parts.join(' · ') : 'No milestone changes';
}

/** BAL-622 — verbatim user text as a curly-quoted lead-in for a following sentence; "" when blank. */
function quotedLeadIn(text: unknown): string {
  return typeof text === 'string' && text.trim().length > 0 ? `“${text.trim()}” ` : '';
}

/**
 * BAL-622 — what a T&M change order moved on the plan. The cap is a price figure, so a T&M
 * payload carrying a price label means the cap moved; the estimate label always rides alongside.
 */
function changeOrderChangeClause(data: Record<string, unknown>, priceKey: string): string {
  const price = data[priceKey];
  const estimate = data.estimateChangeLabel;
  return [price, estimate]
    .filter((label): label is string => typeof label === 'string' && label.length > 0)
    .map((label) => ` ${label}.`)
    .join('');
}

/** BAL-622 — the pricing-aware "what was updated" phrase on an approved change. */
function approvedUpdateClause(data: Record<string, unknown>): string {
  if (data.pricingMethod !== 'tm') return 'The plan and price are updated.';
  const capMoved = typeof data.expertPriceChangeLabel === 'string';
  return capMoved
    ? 'The plan, estimates and cap are updated.'
    : 'The plan and estimates are updated.';
}

/** Admin changes-requested suffix: the round ordinal when present, else the legacy review cycle. */
function changeRoundLabel(round: number | undefined, cycle: number | undefined): string {
  if (round) return ` (round ${round} of changes)`;
  return cycle ? ` (review cycle ${cycle})` : '';
}

/** File-share body: names the file and quotes the sender's note when one rode along. */
function fileShareBody(party: string, data: Record<string, unknown>): string {
  const noteExcerpt = data.noteExcerpt as string | undefined;
  if (!noteExcerpt) return `${party} shared a file on this request.`;
  const fileName = (data.fileName as string | undefined) ?? 'a file';
  return `${party} shared ${fileName}: “${noteExcerpt}”`;
}

/** BAL-652 — a string field off the merged template data, or `fallback`. */
function callText(data: Record<string, unknown>, key: string, fallback: string): string {
  const value = data[key];
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

/**
 * BAL-653 — the metadata every call row carries (`ringId`, `callerUserId`, `callerLabel`,
 * `startedAt`), so the toast groups by caller id and never parses title text. A field the payload
 * lacks is left out.
 */
function callRowMetadata(
  data: Record<string, unknown>,
  callerLabel: string
): Record<string, string> {
  const metadata: Record<string, string> = { callerLabel };
  for (const key of ['ringId', 'callerUserId', 'startedAt', 'callerSide']) {
    const value = data[key];
    if (typeof value === 'string' && value.length > 0) {
      metadata[key] = value;
    }
  }
  return metadata;
}

/**
 * BAL-653 — the bell item for a LIVE Call now ring, for either callee side. It is retracted
 * (marked read) by the engine when the ring ends. The action is the call room, which is not an
 * auto-read path, so visiting the case never clears a live ring.
 */
function ringingCallItem(
  calleeSide: 'client' | 'expert',
  data: Record<string, unknown>
): InAppOutput {
  const caller =
    calleeSide === 'client'
      ? callText(data, 'callerFirstName', 'Your expert')
      : callText(data, 'callerCompanyName', 'Your client');
  const meetingId = data.meetingId as string | undefined;
  return {
    title: `${caller} is calling`,
    body: `About ${callText(data, 'callCaseTitle', 'your case')}.`,
    actionUrl: meetingId ? `/meetings/${meetingId}/call` : undefined,
    metadata: callRowMetadata(data, caller),
  };
}

/**
 * BAL-652 — the bell item for a missed Call now ring, for either callee side. The title and the
 * opening of the body differ by side (copy sheet §2); the time is the ring's start in the
 * callee's own zone, and the action opens the case.
 */
function missedCallItem(
  calleeSide: 'client' | 'expert',
  data: Record<string, unknown>
): InAppOutput {
  const caseTitle = callText(data, 'callCaseTitle', 'your case');
  const time = formatCallTimeForRecipient(
    callText(data, 'startedAt', ''),
    callText(data, 'calleeTimeZone', 'UTC')
  );
  const when = time.length > 0 ? ` at ${time}` : '';
  const engagementId = data.engagementId as string | undefined;
  const actionUrl = engagementId ? `/cases/${engagementId}` : undefined;

  if (calleeSide === 'client') {
    const caller = callText(data, 'callerFirstName', 'Your expert');
    return {
      title: `Missed call from ${caller}`,
      body: `${caller} tried to reach you${when} about ${caseTitle}.`,
      actionUrl,
      metadata: callRowMetadata(data, caller),
    };
  }
  return {
    title: `Missed call from ${callText(data, 'callerPersonLabel', 'Your client')}`,
    body: `They tried to reach you${when} about ${caseTitle}.`,
    actionUrl: engagementId ? `/cases/${engagementId}?reply=1` : undefined,
    metadata: callRowMetadata(data, callText(data, 'callerCompanyName', 'Your client')),
  };
}

/**
 * BAL-688 (ADR-1034) — the payee agency's names for the agency variant of `payout-recorded`.
 * `agency` is the bare name ("your agency" if the resolver could not read it); `person` is the
 * delivering expert with their agency on first mention ("Dana @ CloudPeak").
 */
export function agencyPayeeNames(data: Record<string, unknown>): {
  agency: string;
  person: string;
} {
  const agencyName = typeof data.payeeAgencyName === 'string' ? data.payeeAgencyName.trim() : '';
  const expertName = typeof data.expertName === 'string' ? data.expertName : 'your expert';
  return {
    agency: agencyName.length > 0 ? agencyName : 'your agency',
    person: personWithOrgLabel(expertName, agencyName),
  };
}

const templates: Record<string, (data: Record<string, unknown>) => InAppOutput> = {
  // BAL-400 (D4) — a consultation was booked into a case. The CLIENT in-app notice: prospective
  // copy names the PARTY (`expertPartyLabel`), never a pronoun. Deep-links to the case, never to
  // `/meeting/:id` (that route does not exist — `meetings.join_url` is the raw Daily URL and
  // never crosses to the client).
  'booking-confirmed-client': (data) => {
    const expertParty = (data.expertPartyLabel as string) ?? 'Your expert';
    const engagementId = data.engagementId as string | undefined;
    const isNewCase = data.isNewCase === true;
    return {
      title: 'Consultation confirmed',
      body: isNewCase
        ? `Your consultation with ${expertParty} is confirmed.`
        : `Another consultation with ${expertParty} is confirmed.`,
      actionUrl: engagementId ? `/cases/${engagementId}` : undefined,
    };
  },

  // BAL-400 (D4) — the EXPERT half of the same event: prospective copy names the CLIENT PARTY
  // (`clientCompanyName`), never an invented individual.
  'booking-confirmed-expert': (data) => {
    const clientCompany = (data.clientCompanyName as string) ?? 'A client';
    const engagementId = data.engagementId as string | undefined;
    const isNewCase = data.isNewCase === true;
    return {
      title: 'New booking',
      body: isNewCase
        ? `${clientCompany} booked a consultation with you.`
        : `${clientCompany} booked another consultation with you.`,
      actionUrl: engagementId ? `/cases/${engagementId}` : undefined,
    };
  },

  // BAL-409 — the CLIENT half of `booking.rescheduled`: prospective copy names the expert
  // PARTY, matching `booking-confirmed-client`'s posture. Never `/meeting/:id` (no such route)
  // and never `meetings.join_url`.
  // BAL-411 — `initiatedBy` now branches the body: the expert-initiated arm ("you confirmed a
  // new time") is what the client sees right after THEY accepted the expert's proposal — the
  // client just acted, so the copy says so rather than presenting it as something that
  // happened to them.
  'booking-rescheduled-client': (data) => {
    const expertParty = (data.expertPartyLabel as string) ?? 'Your expert';
    const engagementId = data.engagementId as string | undefined;
    const initiatedBy = data.initiatedBy === 'expert' ? 'expert' : 'client';
    return {
      title: 'Consultation moved',
      body:
        initiatedBy === 'expert'
          ? `You confirmed a new time with ${expertParty}.`
          : `Your consultation with ${expertParty} was moved to a new time.`,
      actionUrl: engagementId ? `/cases/${engagementId}` : undefined,
    };
  },

  // BAL-409 — the EXPERT half of the same event: prospective copy names the CLIENT PARTY.
  // BAL-411 — `initiatedBy` now branches the body: the expert-initiated arm ("accepted your
  // new time") is what the expert sees when the CLIENT accepted the expert's OWN proposal.
  'booking-rescheduled-expert': (data) => {
    const clientCompany = (data.clientCompanyName as string) ?? 'A client';
    const engagementId = data.engagementId as string | undefined;
    const initiatedBy = data.initiatedBy === 'expert' ? 'expert' : 'client';
    return {
      title: 'Booking moved',
      body:
        initiatedBy === 'expert'
          ? `${clientCompany} accepted your new time.`
          : `${clientCompany} moved a consultation with you to a new time.`,
      actionUrl: engagementId ? `/cases/${engagementId}` : undefined,
    };
  },

  // BAL-410 — the CLIENT half of `booking.cancelled`. ⚠ ALSO what the `meeting_party_participants`
  // fan-out arm renders for an expert/admin cancel: those recipients ARE the client side. The hold
  // line lives in `bookingCancelledClientNotice`.
  'booking-cancelled-client': (data) =>
    bookingCancelledClientNotice(data, data.cancelledBy === 'client'),

  // The BOOKER, told that a COLLEAGUE cancelled: the client-side copy with the "you cancelled"
  // opening switched off.
  'booking-cancelled-client-colleague': (data) => bookingCancelledClientNotice(data, false),

  // BAL-410 — the EXPERT half. Prospective copy names the client COMPANY; retrospective copy
  // names the person who cancelled. ⚠ NO hold language on this side at all — the hold is the
  // CLIENT's money and the expert has no business being told about its state.
  'booking-cancelled-expert': (data) => {
    const clientCompany = (data.clientCompanyName as string) ?? 'A client';
    const cancelledByLabel = (data.cancelledByLabel as string) ?? clientCompany;
    const engagementId = data.engagementId as string | undefined;
    return {
      title: 'Booking cancelled',
      body:
        data.cancelledBy === 'expert'
          ? `You cancelled a consultation with ${clientCompany}. That slot is open again.`
          : `${cancelledByLabel} cancelled a consultation with you. That slot is open again.`,
      actionUrl: engagementId ? `/cases/${engagementId}` : undefined,
    };
  },

  // BAL-411 — the expert proposed alternative times. Prospective copy names the expert PARTY,
  // matching `booking-rescheduled-client`'s posture.
  'reschedule-proposal-sent': (data) => {
    const expertParty = (data.expertPartyLabel as string) ?? 'Your expert';
    const engagementId = data.engagementId as string | undefined;
    return {
      title: 'New time suggested',
      body: `${expertParty} suggested a few other times for your consultation.`,
      actionUrl: engagementId ? `/cases/${engagementId}` : undefined,
    };
  },

  // BAL-411 — the client declined every option. Retrospective copy names the person who
  // answered, with "@ company" on first mention.
  'reschedule-proposal-declined': (data) => {
    const declinedBy = (data.declinedByLabel as string) ?? 'The client';
    const engagementId = data.engagementId as string | undefined;
    return {
      title: 'Original time kept',
      body: `${declinedBy} kept the original time.`,
      actionUrl: engagementId ? `/cases/${engagementId}` : undefined,
    };
  },

  // BAL-411 — the BAL-420 reminder: still unanswered as the original start closes in.
  // Prospective copy names the expert PARTY. Deadline stated as a helpful fact, never a
  // countdown.
  'reschedule-proposal-unanswered': (data) => {
    const expertParty = (data.expertPartyLabel as string) ?? 'Your expert';
    const engagementId = data.engagementId as string | undefined;
    return {
      title: 'A time suggestion is waiting',
      body: `${expertParty}'s suggested times are still open — pick one, or keep your original booking.`,
      actionUrl: engagementId ? `/cases/${engagementId}` : undefined,
    };
  },

  // BAL-283 (Ruling 3) — the expert shared availability on a project-request thread.
  // Retrospective copy names the PERSON with "@ party" on first mention (CLAUDE.md). Deep-links
  // the CONVERSATION, never a raw booking deep link — one entry point into the dialog.
  //
  // ⚠ `personWithOrgLabel`, NEVER `` `${person} @ ${party}` `` (round-1 W1): for an INDEPENDENT
  // expert the party label IS the person's own name, and the hand-concatenation rendered
  // "Dana Okoro @ Dana Okoro". ⚠ AND NO `'their agency'` PLACEHOLDER (round-1 W2) — this file's
  // sibling `templates/index.ts` carries the standing warning against exactly that string; the
  // honest fallback for a missing party label is the person's own name.
  'availability-shared-client': (data) => {
    const expertPersonName = (data.expertPersonName as string) ?? 'An expert';
    const expertPartyLabel = (data.expertPartyLabel as string) ?? expertPersonName;
    const requestId = data.requestId as string | undefined;
    return {
      title: 'An expert is ready to talk',
      body: `${personWithOrgLabel(expertPersonName, expertPartyLabel)} shared their availability — pick a time.`,
      actionUrl: requestId ? `/projects/${requestId}` : undefined,
    };
  },

  // BAL-283 — the CLIENT half of `conversation.intro_call_booked`. Names the expert PARTY,
  // matching `booking-confirmed-client`'s posture (the client already knows who they booked —
  // the party is the useful identifier). No money field to leak.
  'intro-call-booked-client': (data) => {
    const expertParty = (data.expertPartyLabel as string) ?? 'your expert';
    const requestId = data.requestId as string | undefined;
    const isCall = data.callKind === 'call';
    return {
      title: isCall ? 'Call confirmed' : 'Intro call confirmed',
      body: `Your ${isCall ? 'call' : 'intro call'} with ${expertParty} is confirmed.`,
      actionUrl: requestId ? `/projects/${requestId}` : undefined,
    };
  },

  // BAL-283 — the EXPERT half of the same event.
  //
  // ⚠ RETROSPECTIVE, NOT PROSPECTIVE (round-1 MAJOR UX). A completed action reported after the
  // fact is retrospective, so it names the PERSON "@ company" on first mention (CLAUDE.md) —
  // the earlier comment here mislabelled "booked" as prospective and the copy followed it,
  // telling the expert only *that* someone from the company booked, never *who*.
  'intro-call-booked-expert': (data) => {
    const clientPerson = (data.clientPersonName as string) ?? 'A client';
    const requestId = data.requestId as string | undefined;
    const isCall = data.callKind === 'call';
    return {
      title: isCall ? 'New call booked' : 'New intro call booked',
      body: `${personWithOrgLabel(clientPerson, data.clientCompanyName as string)} booked ${isCall ? 'a call' : 'an intro call'} with you.`,
      actionUrl: requestId ? `/projects/${requestId}` : undefined,
    };
  },

  // BAL-431 / ADR-1048 — a CLIENT shared a file with one candidate track.
  //
  // ⚠⚠ NO AUDIENCE, TRACK-COUNT OR SIBLING NAME MAY EVER APPEAR HERE (ADR-1048 §3) — this
  // in-app body is exactly as audience-shaped as the expert serializer, and `getInAppTemplate`
  // never throws on a miss, so a typo'd template name here silently ships generic copy rather
  // than a build failure.
  'request-file-shared-expert': (data) => {
    const clientCompanyName = (data.clientCompanyName as string) ?? 'The client';
    const requestId = data.requestId as string | undefined;
    return {
      title: 'New file shared',
      body: fileShareBody(clientCompanyName, data),
      actionUrl: requestId ? `/projects/${requestId}` : undefined,
    };
  },

  // BAL-431 — the mirror: an EXPERT uploaded to their own track, notifying the client contact.
  'request-file-shared-client': (data) => {
    const expertPartyLabel = (data.expertPartyLabel as string) ?? 'Your expert';
    const requestId = data.requestId as string | undefined;
    return {
      title: `New file from ${expertPartyLabel}`,
      body: fileShareBody(expertPartyLabel, data),
      actionUrl: requestId ? `/projects/${requestId}` : undefined,
    };
  },

  'new-message': (data) => {
    const caseId = data.caseId as string | undefined;
    return {
      title: 'New message',
      body: 'You have a new message in your consultation',
      actionUrl: caseId ? `/cases/${caseId}` : undefined,
    };
  },

  'project-exploratory-requested': (data) => {
    const title = (data.title as string) ?? 'your project';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Book your exploratory call',
      body: `Balo wants a quick call about "${title}"`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  /**
   * ⚠ LOAD-BEARING. `getInAppTemplate` does NOT throw on an unknown name — it silently returns
   * the generic "You have a new notification". An absent entry therefore ships a meaningless
   * nudge with green CI, which is why `in-app-templates.test.ts` asserts the REAL title + body.
   *
   * The EXPERT's copy: they were chosen by name, and they are the one who has to act.
   */
  'project-request-submitted': (data) => {
    const title = (data.title as string) ?? 'a new project';
    const projectRequestId = data.projectRequestId as string | undefined;
    const sourceCase = data.sourceCase as { title?: string } | undefined;
    // BAL-589 — converted from a case: name the client COMPANY, the same attribution the
    // `-admin` variant below uses, since the submitting person is not on the payload.
    const body = sourceCase?.title
      ? `${(data.company as { name?: string } | undefined)?.name ?? 'A client'} wants to turn "${sourceCase.title}" into a project.`
      : `A client sent you a direct request for "${title}"`;
    return {
      title: 'New project request for you',
      body,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  /**
   * The BALO STAFF copy for the same event — a different audience needs a different verb.
   * The expert is asked to respond; Balo is asked to TRIAGE, which is the word the admin board
   * uses ("Needs triage").
   *
   * ⚠ Names the COMPANY, not a person. `data.company` is hydrated (name only, BAL-530); the
   * submitting user is NOT on the payload, and `data.expert` carries `{ user: { id } }` with no
   * name — so there is no person to attribute this to without widening the resolver's
   * hydration. Naming the party is the correct fallback per the copy rules.
   *
   * ⚠ Links to the admin triage board — the same destination the `project-match-requested`
   * EMAIL uses.
   */
  'project-request-submitted-admin': (data) => {
    const company = data.company as { name?: string } | undefined;
    const companyName = company?.name ?? 'A client';
    const title = (data.title as string) ?? 'a new project';
    return {
      title: 'New request needs triage',
      body: `${companyName} sent a direct request: "${title}"`,
      actionUrl: '/projects?lens=admin',
    };
  },

  'project-expert-invited': (data) => {
    const title = (data.title as string) ?? 'a new project';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: "You're invited to a project",
      body: `Balo invited you to express interest in "${title}"`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  'project-eoi-submitted': (data) => {
    const title = (data.title as string) ?? 'your project';
    const expertName = (data.expertName as string) ?? 'An expert';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'An expert is interested',
      body: `${expertName} expressed interest in "${title}"`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  'project-proposal-requested': (data) => {
    const title = (data.title as string) ?? 'a project';
    const projectRequestId = data.projectRequestId as string | undefined;
    // BAL-720 (pending-MJ): Balo invited the expert straight to a proposal, so no client asked.
    const body =
      data.invitedToPropose === true
        ? `Balo invited you to send a proposal for "${title}"`
        : `The client requested your proposal for "${title}"`;
    return {
      title: 'Proposal requested',
      body,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  // BAL-315: client heads-up when an admin requested a proposal on their behalf.
  'project-proposal-requested-client': (data) => {
    const title = (data.title as string) ?? 'your project';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Proposal requested for you',
      body: `Balo asked an expert to send a proposal for "${title}"`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  'project-proposal-submitted': (data) => {
    const title = (data.title as string) ?? 'a project';
    const expertName = (data.expertName as string) ?? 'Your expert';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Proposal received',
      body: `${expertName} sent a proposal for "${title}"`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  'project-proposal-accepted': (data) => {
    const title = (data.title as string) ?? 'a project';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Proposal accepted',
      body: `Your proposal for "${title}" was accepted`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  'project-kickoff-approved-expert': (data) => {
    const title = (data.title as string) ?? 'a project';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Kickoff approved',
      body: `Kickoff approved for "${title}" — time to deliver`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  'project-kickoff-approved-client': (data) => {
    const title = (data.title as string) ?? 'a project';
    const expertName = (data.expertName as string) ?? 'Your expert';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Kickoff approved',
      body: `${expertName} is ready — kickoff approved for "${title}"`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  'project-proposal-not-selected': (data) => {
    const title = (data.title as string) ?? 'a project';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Proposal not selected',
      body: `The client chose another proposal for "${title}"`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  'project-changes-requested': (data) => {
    const title = (data.projectTitle as string) ?? 'a project';
    const clientName = (data.clientName as string) ?? 'The client';
    const section = typeof data.section === 'string' ? data.section : 'general';
    const projectRequestId = data.projectRequestId as string | undefined;
    // BAL-720 (pending-MJ): staff raised it, so the expert is told Balo reviews the revision first.
    const baloSuffix = data.requestedBy === 'balo' ? ' before Balo sends it to the client' : '';
    return {
      title: 'Changes requested',
      body: `${clientName} asked for a change to ${proposalChangeSectionPhrase(section)} in your proposal for "${title}"${baloSuffix}`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  'project-proposal-resubmitted': (data) => {
    const title = (data.projectTitle as string) ?? 'a project';
    const expertName = (data.expertName as string) ?? 'Your expert';
    const version = typeof data.version === 'number' ? data.version : undefined;
    const projectRequestId = data.projectRequestId as string | undefined;
    const versionLabel = version ? ` (v${version})` : '';
    return {
      title: 'Updated proposal',
      body: `${expertName} sent an updated proposal${versionLabel} for "${title}"`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  // BAL-720 — Balo's alert that a proposal landed on a company nobody has joined (pending-MJ).
  'project-proposal-submitted-admin': (data) => {
    const title = (data.title as string) ?? 'a project';
    const submitter = (data.submitterLabel as string) ?? 'An expert';
    const companyName = (data.clientCompanyName as string) ?? 'the client';
    const projectRequestId = data.projectRequestId as string | undefined;
    const relationshipId = data.relationshipId as string | undefined;
    return {
      title: 'Proposal ready to review',
      body: `${submitter} sent a proposal for "${title}". Review it and send it to ${companyName}.`,
      actionUrl: proposalReviewPath(projectRequestId, relationshipId),
    };
  },

  'project-proposal-resubmitted-admin': (data) => {
    const title = (data.projectTitle as string) ?? 'a project';
    const submitter = (data.submitterLabel as string) ?? 'An expert';
    const companyName = (data.clientCompanyName as string) ?? 'the client';
    const version = typeof data.version === 'number' ? data.version : undefined;
    const versionLabel = version ? ` (v${version})` : '';
    const projectRequestId = data.projectRequestId as string | undefined;
    const relationshipId = data.relationshipId as string | undefined;
    return {
      title: 'Updated proposal ready to review',
      body: `${submitter} sent an updated proposal${versionLabel} for "${title}". Review it and send it to ${companyName}.`,
      actionUrl: proposalReviewPath(projectRequestId, relationshipId),
    };
  },

  'project-proposal-accepted-admin': (data) => {
    const clientName = (data.clientName as string) ?? 'A client';
    const company = (data.clientCompanyName as string) ?? '';
    // First-mention "Name @ Company" rule; degrade to the bare name when absent.
    const who = company ? `${clientName} @ ${company}` : clientName;
    const title = (data.title as string) ?? 'a project';
    const amount = formatPriceCents(data.priceCents, data.currency);
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Proposal accepted — raise invoice',
      body: `${who} accepted a proposal for "${title}" (${amount})`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  // BAL-345 domain auto-join. `data.user` (the joiner/requester) is hydrated by
  // the resolver from payload.userId; `data.partyType` names the party. member/
  // request notices go to party admins; approved/declined go to the requester.
  'party-member-joined-via-domain': (data) => {
    const actorName = partyMemberName(data);
    return {
      title: 'New teammate joined',
      body: `${actorName} joined your ${partyTypeNoun(data)} via a matched email domain`,
      actionUrl: teamSettingsPath(data.partyType),
    };
  },

  'party-join-request-created': (data) => {
    const actorName = partyMemberName(data);
    return {
      title: 'Join request',
      body: `${actorName} requested to join your ${partyTypeNoun(data)}`,
      actionUrl: teamSettingsPath(data.partyType),
    };
  },

  // BAL-348: the deep-link now lands the requester on the join-result terminal screen
  // (was /dashboard) so a request-mode requester who never finished onboarding reaches
  // the correct "you're in" screen. The route re-validates membership server-side.
  'party-join-request-approved': (data) => ({
    title: "You're in",
    body: `Your request to join the ${partyTypeNoun(data)} was approved`,
    actionUrl: joinResultActionUrl('approved', data),
  }),

  // BAL-348: adds a deep-link (was none) to the declined terminal screen, which offers
  // the "create your own company" action.
  'party-join-request-declined': (data) => ({
    title: 'Request declined',
    body: `Your request to join the ${partyTypeNoun(data)} was not approved`,
    actionUrl: joinResultActionUrl('declined', data),
  }),

  // BAL-594 — Balo staff changed a party's domains. Names the snapshotted party and domain,
  // never the staffer. Deep-links to the party's domains list.
  'party-domain-added': (data) => {
    const { partyName, domain } = partyDomainInputs(data);
    return {
      title: 'Domain added',
      body: partyDomainAddedBody(data.partyType, partyName, domain),
      actionUrl: teamSettingsPath(data.partyType),
    };
  },

  'party-domain-removed': (data) => {
    const { partyName, domain } = partyDomainInputs(data);
    return {
      title: 'Domain removed',
      body: `${domain} is no longer linked to ${partyName}. New signups with a ${domain} email won't join ${partyName}.`,
      actionUrl: teamSettingsPath(data.partyType),
    };
  },

  // BAL-684 — member role changes. `data.actorLabel` ("Name @ Party") and `data.actorName`
  // (bare) are resolver-hydrated; `data.user` is the member whose role changed.
  'party-member-made-admin': (data) => ({
    title: "You're now an admin",
    body: `${roleChangeActorLabel(data)} made you an admin of ${roleChangePartyName(data)}`,
    actionUrl: teamSettingsPath(data.partyType),
  }),

  'party-member-made-base': (data) => ({
    title: 'Your access changed',
    body: `${roleChangeActorLabel(data)} made you ${baseRoleWithArticle(data.partyType)} of ${roleChangePartyName(data)}`,
    actionUrl: teamSettingsPath(data.partyType),
  }),

  'party-member-made-admin-owner': (data) => ({
    title: 'New admin on your team',
    body: `${roleChangeActorName(data)} made ${partyMemberName(data)} an admin of ${roleChangePartyName(data)}`,
    actionUrl: teamSettingsPath(data.partyType),
  }),

  // BAL-690 — member removal. Payload snapshots (`actorName`, `removedName`, `partyName`) drive
  // the copy. The removed person has no team page to open any more, so no actionUrl for them.
  'party-member-removed': (data) => ({
    title: `Removed from ${roleChangePartyName(data)}`,
    body: `${roleChangeActorName(data)} @ ${roleChangePartyName(data)} removed you. Your Balo account stays open.`,
  }),

  // An agency payload carries `liveWorkCount`; a company payload doesn't, and reads as before.
  'party-member-removed-admins': (data) => {
    const removedBy = `Removed by ${roleChangeActorName(data)}.`;
    const count = data.liveWorkCount;
    return {
      title: `${removedMemberName(data)} was removed from ${roleChangePartyName(data)}`,
      body:
        typeof count === 'number' && count > 0
          ? `${removedBy} ${liveWorkNeedsExpertSentence(count)}`
          : removedBy,
      actionUrl: teamSettingsPath(data.partyType),
    };
  },

  // BAL-691 — staff moved ownership. Names and the party come from the payload snapshots.
  'party-ownership-transferred-new-owner': (data) => ({
    title: 'You’re now the owner',
    body: `Balo moved ownership of ${roleChangePartyName(data)} to you.`,
    actionUrl: teamSettingsPath(data.partyType),
  }),

  'party-ownership-transferred-previous-owner': (data) => ({
    title: 'Ownership moved',
    body: `Balo moved ownership of ${roleChangePartyName(data)} to ${ownershipPersonLabel(data.newOwnerName)}. You’re now an admin.`,
    actionUrl: teamSettingsPath(data.partyType),
  }),

  'party-ownership-transferred-admins': (data) => ({
    title: 'New owner',
    body: `${ownershipPersonLabel(data.newOwnerName)} now owns ${roleChangePartyName(data)}. ${ownershipPersonLabel(data.previousOwnerName)} is an admin.`,
    actionUrl: teamSettingsPath(data.partyType),
  }),

  // BAL-703 — staff made a live member the owner of a company that had none.
  'party-owner-assigned-new-owner': (data) => ({
    title: 'You’re now the owner',
    body: `Balo made you the owner of ${roleChangePartyName(data)}.`,
    actionUrl: teamSettingsPath(data.partyType),
  }),

  'party-owner-assigned-admins': (data) => ({
    title: 'New owner',
    body: `${ownershipPersonLabel(data.newOwnerName)} now owns ${roleChangePartyName(data)}.`,
    actionUrl: teamSettingsPath(data.partyType),
  }),

  // BAL-692 — staff carried a dormant expert profile to the recipient's own account.
  'expert-profile-reattached': () => ({
    title: 'Your expert profile is now on this account',
    body: 'Your approval, expertise and reviews came with it. Finish the setup checklist in expert settings (calendar, availability, payout details and the rest) to appear in search again.',
    actionUrl: '/expert/settings',
  }),

  // BAL-692 — staff put a removed expert back on the agency team; the recipients are the
  // agency's owners and admins. `memberName` and `partyName` are the payload's snapshots;
  // `approved` (absent reads as false) picks whether clients can book them once set up.
  'party-member-restored-admins': (data) => {
    const member = ownershipPersonLabel(data.memberName);
    const party = roleChangePartyName(data);
    return {
      title: `${member} is back on the team`,
      body:
        data.approved === true
          ? `Balo put ${member} back on ${party} as an expert. Once they finish setting up, clients can book them again.`
          : `Balo put ${member} back on ${party}. Their expert application continues from where it was.`,
      actionUrl: teamSettingsPath('agency'),
    };
  },

  // BAL-685 — an agency member left.
  'party-member-left': (data) => {
    const leaver =
      typeof data.leaverName === 'string' && data.leaverName.length > 0
        ? data.leaverName
        : 'A teammate';
    return {
      title: `${leaver} left ${roleChangePartyName(data)}`,
      body: departureHandoverLine(typeof data.liveWorkCount === 'number' ? data.liveWorkCount : 0),
      actionUrl: teamSettingsPath('agency'),
    };
  },

  // An agency handed an engagement to a different expert; the client side and the new expert each
  // get their own notice, deep-linked to the work.
  'engagement-expert-reassigned-client': (data) => {
    const fields = reassignedFields(data);
    return {
      title: reassignedClientHeadline(fields),
      body: reassignedClientBody(fields),
      actionUrl: reassignedPath(data),
    };
  },
  'engagement-expert-reassigned-expert': (data) => {
    const fields = reassignedFields(data);
    return {
      title: reassignedExpertHeadline(fields),
      body: reassignedExpertBody(fields),
      actionUrl: reassignedPath(data),
    };
  },

  // An agency handed a departed expert's open proposal to a teammate; the client side and the new
  // expert each get their own notice, deep-linked to the request page.
  'proposal-expert-reassigned-client': (data) => {
    const fields = proposalReassignedFields(data);
    return {
      title: proposalReassignedClientHeadline(fields),
      body: proposalReassignedClientBody(fields),
      actionUrl: proposalReassignedPath(data),
    };
  },
  'proposal-expert-reassigned-expert': (data) => {
    const fields = proposalReassignedFields(data);
    return {
      title: proposalReassignedExpertHeadline(fields),
      body: proposalReassignedExpertBody(fields),
      actionUrl: proposalReassignedPath(data),
    };
  },
  'proposal-expert-reassigned-owner': (data) => {
    const fields = proposalReassignedFields(data);
    return {
      title: proposalReassignedOwnerHeadline(fields),
      body: proposalReassignedOwnerBody(fields),
      actionUrl: proposalReassignedOwnerPath(data),
    };
  },

  // BAL-689 — own-domain invites. The invitee copy names the inviter with "@ party" on first
  // mention (retrospective attribution); the admin FYI names the joiner (`data.user`).
  'party-member-invited': (data) => {
    const partyName = typeof data.partyName === 'string' ? data.partyName : 'your team';
    const inviterName = typeof data.inviterName === 'string' ? data.inviterName : 'A teammate';
    const isAgency = data.partyType === 'agency';
    return {
      title: `You're invited to join ${partyName}`,
      body: `${inviterName} @ ${partyName} invited you. ${
        isAgency ? 'Apply as an expert to join the team.' : 'Open the invite to join the team.'
      }`,
      actionUrl: inviteActionUrl(isAgency, data.inviteId),
    };
  },

  'party-invite-accepted': (data) => {
    const partyName = typeof data.partyName === 'string' ? data.partyName : 'your team';
    const inviterName = typeof data.inviterName === 'string' ? data.inviterName : 'A teammate';
    return {
      title: `${partyMemberName(data)} joined ${partyName}`,
      body: `They accepted the invite from ${inviterName}.`,
      actionUrl: teamSettingsPath('company'),
    };
  },

  // BAL-348 agency provisioned — owner in-app milestone. `data.agency` is the
  // resolver-hydrated summary (name only). Deep-links to team/members settings.
  'agency-provisioned': (data) => {
    const agency = data.agency as { name?: string } | undefined;
    const teamName = agency?.name ?? 'Your team';
    return {
      title: 'Your team is set up',
      body: `${teamName} is on Balo — colleagues who sign up with your email domain will join automatically.`,
      actionUrl: teamSettingsPath('agency'),
    };
  },

  // BAL-688 (ADR-1034) agency payout details needed — an expert was approved while their agency
  // has no payout details. In-app to the agency's billing holders; deep-links to the Payouts tab.
  'agency-payout-details-needed': (data) => {
    const memberName = (data.memberName as string) ?? 'A new expert';
    const agencyName =
      typeof data.payeeAgencyName === 'string' && data.payeeAgencyName.trim().length > 0
        ? data.payeeAgencyName
        : 'your agency';
    return {
      title: 'Payout details needed',
      body: `${memberName} was approved. Add ${possessive(agencyName)} payout details so they can appear in search.`,
      actionUrl: '/expert/settings?tab=payouts',
    };
  },

  // BAL-396 §7 (Objection 5) — `calendar.auth_error` already existed and already published;
  // this is its first in-app entry (no rule existed either — see `engine/rules.ts`). Recipient
  // is the delivering expert. Straight into the calendar tab — the whole point of the nudge.
  //
  // No booking-state split: any RECONNECT_REQUIRED connection makes the busy read fail closed,
  // so bookings with the expert are paused for every recipient, including one whose second
  // connection keeps the DB `bookable` flag true. The body makes no claim about search.
  'calendar-reconnect-required': (data) => {
    const providerLabel = calendarProviderLabel(data.provider);
    return {
      title: 'Reconnect your calendar',
      body: `Balo lost access to your ${providerLabel}. We can't check it for busy time, so bookings with you are paused until it's reconnected.`,
      actionUrl: EXPERT_CALENDAR_SETTINGS_PATH,
    };
  },

  // BAL-656 — the drift check put a call back. The body carries no time: an in-app entry has no
  // recipient zone to render it in, and the email carries it. Straight to the call.
  'calendar-drift-reverted': (data) => {
    const advice =
      data.canProposeNewTime === true
        ? 'To change it, propose a new time in Balo.'
        : 'To change it, get in touch through the conversation for this call or with Balo.';
    const lead =
      data.change === 'deleted'
        ? "You removed this call from your calendar, so we've added it back."
        : "You moved this call in your calendar, so we've put it back.";
    return {
      title: 'This call is still booked',
      body: `${lead} ${advice}`,
      actionUrl: typeof data.managePath === 'string' ? data.managePath : '/',
    };
  },

  // BAL-414 (D1/D2) — the NON-calendar de-list. Recipient is the delivering expert. Straight
  // into settings — the whole point of the nudge.
  'expert-searchability-lost': (data) => {
    const count = arrayLength(data.failingItems);
    const suffix = count > 0 ? ` — ${pluralize(count, 'item')} left to finish` : '';
    return {
      title: "You've stopped appearing in search",
      // UX WARNING (fix round 1) — the email version already states the public-profile pause;
      // this in-app body previously omitted it entirely.
      body: `You've stopped appearing in Balo search and your public profile link is on hold. Finish setting up your profile to come back${suffix}.`,
      actionUrl: '/expert/settings',
    };
  },

  // BAL-414 (D2) — the re-list, IN-APP ONLY (no email rule). Both directions of cause: a
  // flapping calendar connection must never generate email churn, but the in-app confirmation
  // still fires every genuine transition.
  'expert-searchability-restored': () => ({
    title: "You're back in search",
    body: 'Your Balo search listing and public profile are live again.',
    actionUrl: '/expert/settings',
  }),

  // BAL-332 (D2) milestone completed — CLIENT owner ("your expert delivered").
  'engagement-milestone-completed-client': (data) => {
    const actor = (data.actorExpertLabel as string) ?? 'Your expert';
    const milestone = (data.milestoneTitle as string) ?? 'a milestone';
    const progress = milestoneProgress(data);
    const suffix = progress ? ` (${progress})` : '';
    return engagementNotice(
      'Milestone completed',
      `${actor} completed '${milestone}'${suffix}.`,
      data
    );
  },

  // BAL-624 milestone over estimate — CLIENT owner. Hours only, never money.
  'engagement-milestone-estimate-exceeded-client': (data) => {
    const milestone = (data.milestoneTitle as string) ?? 'a milestone';
    const logged = (data.loggedHoursLabel as string) ?? '';
    const estimate = (data.estimatedHoursLabel as string) ?? '';
    return engagementNotice(
      'Milestone over estimate',
      `'${milestone}' is at ${logged}; the estimate is ${estimate}.`,
      data
    );
  },

  // BAL-631 milestone over estimate — delivering agency's owners/admins.
  'engagement-milestone-estimate-exceeded-agency': (data) => {
    const milestone = (data.milestoneTitle as string) ?? 'a milestone';
    const title = (data.projectTitle as string) ?? 'the project';
    const logged = (data.loggedHoursLabel as string) ?? '';
    const estimate = (data.estimatedHoursLabel as string) ?? '';
    const expert = optionalText(data.deliveringExpertName);
    const deliverer = expert ? ` ${expert} is delivering.` : '';
    return engagementNotice(
      'Milestone over estimate',
      `'${milestone}' on '${title}' is at ${logged}; the estimate is ${estimate}.${deliverer}`,
      data,
      FROM_AGENCY
    );
  },

  // BAL-624 milestone over estimate — ADMIN ops signal (project-scoped).
  'engagement-milestone-estimate-exceeded-admin': (data) => {
    const title = (data.projectTitle as string) ?? 'A project';
    const milestone = (data.milestoneTitle as string) ?? 'a milestone';
    const logged = (data.loggedHoursLabel as string) ?? '';
    const estimate = (data.estimatedHoursLabel as string) ?? '';
    return engagementNotice(
      'Milestone over estimate',
      `${title}: '${milestone}' is over its estimate (${logged} of ${estimate}).`,
      data
    );
  },

  // BAL-626 time entry changed by someone else — the entry's AUTHOR.
  'engagement-time-entry-changed': (data) => {
    const removed = data.change === 'removed';
    const actor = (data.actorExpertLabel as string) ?? 'Someone on your team';
    const hours = (data.hoursLabel as string) ?? '';
    const date = (data.workedOnLabel as string) ?? '';
    const title = (data.projectTitle as string) ?? 'your project';
    return engagementNotice(
      removed ? 'Time entry removed' : 'Time entry changed',
      timeEntryChangedSentence({
        actor,
        change: removed ? 'removed' : 'edited',
        workedOnLabel: date,
        hoursLabel: hours,
        projectTitle: title,
      }),
      data
    );
  },

  // BAL-332 (D2) milestone completed — ADMIN ops signal (project-scoped).
  'engagement-milestone-completed-admin': (data) => {
    const title = (data.projectTitle as string) ?? 'A project';
    const milestone = (data.milestoneTitle as string) ?? 'a milestone';
    const progress = milestoneProgress(data);
    const suffix = progress ? ` (${progress})` : '';
    return engagementNotice(
      'Milestone completed',
      `${title}: '${milestone}' completed${suffix}.`,
      data
    );
  },

  // BAL-332 (D2) milestone reverted — shared by the client-owner + admin rules.
  'engagement-milestone-reverted': (data) => {
    const actor = (data.actorExpertLabel as string) ?? 'Your expert';
    const milestone = (data.milestoneTitle as string) ?? 'a milestone';
    return engagementNotice(
      'Milestone reopened',
      `${actor} moved '${milestone}' back to in progress.`,
      data
    );
  },

  // BAL-333 (D3) delivery-plan scope changed — CLIENT owner (exact ticket copy).
  'engagement-scope-changed-client': (data) => {
    const actor = (data.actorExpertLabel as string) ?? 'Your expert';
    const summary = (data.changeSummary as string) ?? 'updated the delivery plan';
    const detail = data.changeDetail as string | undefined;
    const whatChanged = detail === undefined ? '' : ` What changed: ${detail}`;
    return engagementNotice(
      'Delivery plan updated',
      `${actor} updated the delivery plan: ${summary}.${whatChanged}`,
      data
    );
  },

  // BAL-333 (D3) delivery-plan scope changed — ADMIN ops signal (project-scoped, same summary).
  'engagement-scope-changed-admin': (data) => {
    const title = (data.projectTitle as string) ?? 'A project';
    const actor = (data.actorExpertLabel as string) ?? 'The expert';
    const summary = (data.changeSummary as string) ?? 'updated the delivery plan';
    return engagementNotice('Delivery plan updated', `${title}: ${actor} ${summary}.`, data);
  },

  // BAL-334 (D4) completion requested — CLIENT owner ("review it and make it official").
  'engagement-completion-requested-client': (data) => {
    const actor = (data.actorExpertLabel as string) ?? 'Your expert';
    const title = (data.projectTitle as string) ?? 'your project';
    const autoDate = (data.autoDate as string) ?? 'the review deadline';
    if (data.isResubmission === true) {
      return engagementNotice(
        'Ready for your review again',
        `${actor} marked '${title}' ready again after your feedback — take a look. If there's nothing to change, it's marked accepted on ${autoDate}.`,
        data
      );
    }
    return engagementNotice(
      'Project complete — review it',
      `${actor} marked '${title}' complete 🎉 — take a look and make it official. Closes out as delivered on ${autoDate} if no one responds.`,
      data
    );
  },

  // BAL-334 (D4) completion requested — ADMIN ops signal (project-scoped, auto-accept date).
  'engagement-completion-requested-admin': (data) => {
    const title = (data.projectTitle as string) ?? 'A project';
    const company = (data.clientCompanyName as string) ?? 'the client';
    const autoDate = (data.autoDate as string) ?? 'the review deadline';
    return engagementNotice(
      'Sent for review',
      `${title} sent for ${company} review — auto-accepts ${autoDate}.`,
      data
    );
  },

  // BAL-334 (D4) completion withdrawn — shared by the client-owner + admin rules.
  'engagement-completion-withdrawn': (data) => {
    const actor = (data.actorExpertLabel as string) ?? 'The expert';
    const title = (data.projectTitle as string) ?? 'the project';
    return engagementNotice(
      'Back to active',
      `${actor} withdrew the completion request on ${title} — the project is active again.`,
      data
    );
  },

  // BAL-334 (D4) engagement cancelled — shared by the client-owner + expert rules.
  'engagement-cancelled': (data) => {
    const title = (data.projectTitle as string) ?? 'The project';
    const cancelledOn = (data.cancelledOn as string) ?? 'an earlier date';
    return engagementNotice(
      'Engagement cancelled',
      `${title} has been cancelled. Balo cancelled the engagement on ${cancelledOn}.`,
      data
    );
  },

  // BAL-631 engagement cancelled — delivering agency's owners/admins.
  'engagement-cancelled-agency': (data) => {
    const title = (data.projectTitle as string) ?? 'The project';
    const cancelledOn = (data.cancelledOn as string) ?? 'an earlier date';
    const client = optionalText(data.clientCompanyName);
    const expert = optionalText(data.deliveringExpertName);
    const actor = optionalText(data.actorLabel);
    const forClient = client ? ` for ${client}` : '';
    const deliveredBy = expert ? `, delivered by ${expert},` : '';
    const cancelledBy = actor ? ` Cancelled by ${actor}.` : '';
    return engagementNotice(
      'Project cancelled',
      `'${title}'${forClient}${deliveredBy} was cancelled on ${cancelledOn}.${cancelledBy}`,
      data,
      FROM_AGENCY
    );
  },

  // BAL-338 (D7) client accepted — EXPERT (congrats). Retrospective person naming.
  'engagement-accepted-expert': (data) => {
    const actor = (data.actorClientLabel as string) ?? 'The client';
    const title = (data.projectTitle as string) ?? 'the project';
    return engagementNotice(
      'Project accepted 🎉',
      `${actor} accepted '${title}' — congratulations on the delivery. Balo takes care of the final invoice.`,
      data
    );
  },

  // BAL-338 (D7) client accepted — ADMIN (money signal).
  'engagement-accepted-admin': (data) => {
    const actor = (data.actorClientLabel as string) ?? 'The client';
    const title = (data.projectTitle as string) ?? 'A project';
    return engagementNotice(
      'Ready to invoice: final installment',
      `${actor} accepted '${title}' — final installment is ready to invoice.`,
      data
    );
  },

  // BAL-338 (D7) client requested changes — EXPERT (act).
  'engagement-changes-requested-expert': (data) => {
    const actor = (data.actorClientLabel as string) ?? 'The client';
    const title = (data.projectTitle as string) ?? 'the project';
    const tagged = readMilestoneTitles(data.taggedMilestoneTitles);
    const verb = tagged.length === 1 ? 'is' : 'are';
    const taggedClause =
      tagged.length > 0 ? ` — ${joinTitles(tagged)} ${verb} back in progress` : '';
    return engagementNotice(
      'Changes requested',
      `${actor} requested changes on '${title}'${taggedClause}. Mark it ready again when it's fixed.`,
      data
    );
  },

  // BAL-631 client requested changes — delivering agency's owners/admins.
  'engagement-changes-requested-agency': (data) => {
    const actor = (data.actorClientLabel as string) ?? 'The client';
    const title = (data.projectTitle as string) ?? 'the project';
    const expert = optionalText(data.deliveringExpertName);
    const deliveredBy = expert ? `, delivered by ${expert}` : '';
    return engagementNotice(
      'Changes requested',
      `${actor} requested changes on '${title}'${deliveredBy}. Open the project to see what's needed.`,
      data,
      FROM_AGENCY
    );
  },

  // BAL-338 (D7) client requested changes — ADMIN ops signal (review cycle {n}).
  'engagement-changes-requested-admin': (data) => {
    const actor = (data.actorClientLabel as string) ?? 'The client';
    const title = (data.projectTitle as string) ?? 'A project';
    const round = typeof data.roundNumber === 'number' ? data.roundNumber : undefined;
    const cycle = typeof data.reviewCycle === 'number' ? data.reviewCycle : undefined;
    const cycleLabel = changeRoundLabel(round, cycle);
    return engagementNotice(
      'Changes requested',
      `${actor} requested changes on '${title}'${cycleLabel}.`,
      data
    );
  },

  // BAL-622 change order requested — EXPERT (act). The client's note verbatim.
  'change-order-requested-expert': (data) => {
    const actor = (data.actorClientLabel as string) ?? 'The client';
    const title = (data.projectTitle as string) ?? 'the project';
    return engagementNotice(
      `${actor} asked for a change to ${title}`,
      `${quotedLeadIn(data.note)}Propose a change if it affects scope or price, or answer it from the project page.`,
      data
    );
  },

  // BAL-622 change order requested — ADMIN ops signal (prospective party, no amounts).
  'change-order-requested-admin': (data) => {
    const actor = (data.actorClientLabel as string) ?? 'The client';
    const title = (data.projectTitle as string) ?? 'A project';
    const expertParty = (data.expertPartyLabel as string) ?? 'the expert';
    return engagementNotice(
      'Change requested',
      `${title}: ${actor} asked ${expertParty} for a change.`,
      data
    );
  },

  // BAL-622 change order sent — CLIENT (review it). Client figures only; nothing is
  // applied until the client approves.
  'change-order-sent-client': (data) => {
    const actor = (data.actorExpertLabel as string) ?? 'Your expert';
    const title = (data.projectTitle as string) ?? 'your project';
    const client = (data.clientCompanyName as string) ?? 'the client';
    const changeClause = changeOrderChangeClause(data, 'clientPriceChangeLabel');
    return engagementNotice(
      `${actor} proposed a change to ${title}`,
      `${changeOrderLineCounts(data)}.${changeClause} Nothing changes unless ${client} approves it.`,
      data
    );
  },

  // BAL-622 change order sent — ADMIN ops signal. Names the waiting party; no amounts.
  'change-order-sent-admin': (data) => {
    const title = (data.projectTitle as string) ?? 'A project';
    const client = (data.clientCompanyName as string) ?? 'the client';
    return engagementNotice('Change sent', `${title}: waiting on ${client}.`, data);
  },

  // BAL-622 change order approved — EXPERT (warm milestone). Expert figures only.
  'change-order-approved-expert': (data) => {
    const actor = (data.actorClientLabel as string) ?? 'The client';
    const title = (data.projectTitle as string) ?? 'the project';
    const on = (data.approvedOn as string) ?? 'today';
    const changeClause = changeOrderChangeClause(data, 'expertPriceChangeLabel');
    return engagementNotice(
      `${actor} approved your change to ${title}`,
      `Approved on ${on}. ${approvedUpdateClause(data)}${changeClause}`,
      data
    );
  },

  // BAL-622 change order declined — EXPERT. The reason verbatim.
  'change-order-declined-expert': (data) => {
    const actor = (data.actorClientLabel as string) ?? 'The client';
    const title = (data.projectTitle as string) ?? 'the project';
    return engagementNotice(
      `${actor} declined the change to ${title}`,
      `${quotedLeadIn(data.reason)}You can propose a different change from the project page.`,
      data
    );
  },

  // BAL-622 change order declined — ADMIN ops signal.
  'change-order-declined-admin': (data) => {
    const title = (data.projectTitle as string) ?? 'A project';
    const client = (data.clientCompanyName as string) ?? 'The client';
    return engagementNotice('Change declined', `${title}: ${client} declined the change.`, data);
  },

  // BAL-622 change order answered — CLIENT. The expert's answer verbatim.
  'change-order-answered-client': (data) => {
    const actor = (data.actorExpertLabel as string) ?? 'Your expert';
    return engagementNotice(
      `${actor} answered your change request`,
      `${quotedLeadIn(data.answer)}Nothing on the project changed.`,
      data
    );
  },

  // BAL-622 change order withdrawn — CLIENT.
  'change-order-withdrawn-client': (data) => {
    const actor = (data.actorExpertLabel as string) ?? 'Your expert';
    const title = (data.projectTitle as string) ?? 'your project';
    return engagementNotice(
      'Change withdrawn',
      `${actor} withdrew the proposed change to ${title}. Nothing changed.`,
      data
    );
  },

  // BAL-338 (D7) auto-accepted — CLIENT (wrapped up as delivered).
  'engagement-auto-accepted-client': (data) => {
    const title = (data.projectTitle as string) ?? 'Your project';
    return engagementNotice(
      'Project complete 🎉',
      `'${title}' is complete — wrapped up as delivered after the review window. Balo will be in touch about the final invoice.`,
      data
    );
  },

  // BAL-338 (D7) auto-accepted — EXPERT (congrats).
  'engagement-auto-accepted-expert': (data) => {
    const title = (data.projectTitle as string) ?? 'The project';
    const autoDate = (data.autoDate as string) ?? 'the review deadline';
    return engagementNotice(
      'Project complete 🎉',
      `'${title}' closed out as delivered on ${autoDate} after the review window. Balo takes care of the final invoice.`,
      data
    );
  },

  // BAL-338 (D7) auto-accepted — ADMIN (money signal; auto path noted).
  'engagement-auto-accepted-admin': (data) => {
    const title = (data.projectTitle as string) ?? 'A project';
    const reviewDays = typeof data.reviewDays === 'number' ? data.reviewDays : 7;
    return engagementNotice(
      'Ready to invoice: final installment',
      `'${title}' accepted automatically (${reviewDays}-day window) — final installment is ready to invoice.`,
      data
    );
  },

  // BAL-338 (D7) T-2 review reminder — CLIENT (one friendly nudge).
  'engagement-review-reminder-client': (data) => {
    const title = (data.projectTitle as string) ?? 'Your project';
    const autoDate = (data.autoDate as string) ?? 'soon';
    return engagementNotice(
      'Your completed project is waiting 👋',
      `'${title}' wraps up as delivered on ${autoDate} — take a look and make it official.`,
      data
    );
  },

  // BAL-390 (D4) case closed — CLIENT. The in-app copy carries the RECORD only: the
  // star row and its magic-link token live in the email and nowhere else, so the bell
  // never has to render an ask it cannot satisfy. `closeReason` distinguishes a
  // deliberate resolve from an automatic close: the automatic arm states the rule as a
  // plain fact and reads as Balo tidying up, never as a reprimand, and its title says
  // Balo closed it ("We've closed this case"). Copy is DRAFT pending MJ sign-off.
  // ⚠ DELIBERATELY NOT `engagementNotice`, whose whole job is to build an engagements URL —
  // that route 404s for a CASE by construction (its loader filters engagement_type = project).
  // BAL-388's resolve action is this event FIRST publisher, so the deep link is the RECAP.
  // `?from=notification` keeps `recap_viewed.source` measurable. No `meetingId` ⇒ NO actionUrl.
  'engagement-case-closed-client': (data) => {
    const title = (data.caseTitle as string) ?? 'Your case';
    const closedDate = (data.closedDate as string) ?? 'today';
    const autoClosed = data.closeReason === 'auto_inactive';
    const body = autoClosed
      ? `'${title}' has had no consultations, bookings or messages for ${CASE_INACTIVITY_DAYS} days, so we closed it out on ${closedDate} rather than leave it hanging.`
      : `'${title}' is wrapped up as of ${closedDate}. Everything from it stays here whenever you need it.`;
    const meetingId = data.meetingId as string | undefined;
    return {
      title: autoClosed ? "We've closed this case" : 'Case closed',
      body,
      actionUrl: meetingId ? `/meetings/${meetingId}?from=notification` : undefined,
    };
  },

  // BAL-572 case closed — EXPERT. `auto_inactive` ONLY (the rule gates delivery to that
  // arm) — a client's deliberate `resolved` close never reaches an expert here. Links
  // `/cases/{id}`, which always resolves — unlike the client's `/meetings/{meetingId}` recap
  // link above, there is no reviewer-side meeting anchor here. Copy is DRAFT pending MJ
  // sign-off. Uses `consultationClause` (shared with the expert EMAIL) rather than
  // `pluralize`, so the two channels read identically — "one consultation", never "1
  // consultation" on one channel and "one" on the other. Dropped entirely at 0 — a
  // never-consulted case reads naturally without it.
  'engagement-case-closed-expert': (data) => {
    const title = (data.caseTitle as string) ?? 'A case';
    const clientCompany = (data.clientCompanyName as string) ?? 'The client';
    const closedDate = (data.closedDate as string) ?? 'today';
    const engagementId = (data.engagementId as string) ?? '';
    const consultations = consultationClause(numberOrZero(data.consultationCount));
    const worked = consultations === '' ? '' : ` You worked on it${consultations}.`;
    return {
      title: "We've closed this case",
      body:
        `'${title}' with ${clientCompany} has had no consultations, bookings or messages for ` +
        `${CASE_INACTIVITY_DAYS} days, so we closed it out on ${closedDate} rather than leave it ` +
        `hanging.${worked}`,
      actionUrl: `/cases/${engagementId}`,
    };
  },

  // BAL-705 — a client opened a case by messaging the expert. Title is the email subject; the
  // body is the case title. The link is the case (not `conversationActionUrl`).
  'case-opened-by-message-expert': (data) => {
    const clientName = (data.clientName as string) ?? 'A client';
    const clientCompanyName = optionalText(data.clientCompanyName) ?? null;
    const engagementId = (data.engagementId as string) ?? '';
    return {
      title: `${personWithOrgLabel(clientName, clientCompanyName)} sent you a message`,
      body: (data.caseTitle as string) ?? 'A new case',
      actionUrl: `/cases/${engagementId}`,
    };
  },

  // BAL-707 — a waiting client is told the expert can now be booked. Opens the case at the
  // booking picker, attributed to this notice.
  'expert-bookable-on-case-client': (data) => {
    const copy = expertBookableOnCaseCopy({
      expertFirstName: (data.expertFirstName as string) ?? 'your expert',
      caseTitle: (data.caseTitle as string) ?? 'your case',
    });
    return {
      title: copy.subject,
      body: copy.inAppBody,
      actionUrl: expertBookableOnCasePath((data.engagementId as string) ?? ''),
    };
  },

  // BAL-468 — the daily calendar-subscription monitor's non-zero-arm alert. Mirrors
  // `billing-details-confirmed-admin`'s shape: an ops signal for Balo staff, factual and
  // non-alarming. `actionUrl: undefined` — no admin surface exists for this yet (open
  // question in the BAL-468 plan). Every field degrades via `numberOrZero` so an absent count
  // renders `0`, never `NaN`/`undefined`.
  'calendar-subscription-lapse-admin': (data) => {
    const expiring = numberOrZero(data.expiringCount);
    const unconfirmed = numberOrZero(data.unconfirmedCount);
    const unsubscribed = numberOrZero(data.unsubscribedConnectionCount);
    // ⚠ ALL THREE ARMS, NOT TWO (PR #223 review). The monitor alerts on count > 0 in ANY arm,
    // so omitting `unconfirmedCount` meant an arm-2-only alert rendered "0 … and 0 …" — a
    // notification whose own numbers said nothing was wrong. The `log.error` paging signal
    // always carried all three; this brings the human-readable half into line with it.
    return {
      title: 'Calendar subscriptions need attention',
      body: `${expiring} calendar subscription(s) expire within 48 hours, ${unconfirmed} have never been confirmed by the calendar provider, and ${unsubscribed} connection(s) have none — the renewal sweep may be falling behind.`,
    };
  },

  // BAL-323: MJ's "ready to invoice" nudge once a company's billing details land.
  'billing-details-confirmed-admin': (data) => {
    const companyName = (data.companyName as string) ?? 'a company';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Billing details confirmed',
      body: `Billing details confirmed for ${companyName} — ready to invoice.`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  // BAL-541 (D11): the new Balo owner alone — self-assign is suppressed upstream by the
  // rule's `condition`, so this template only ever renders for someone ELSE's assignment.
  'project-request-owner-assigned': (data) => {
    // pending-MJ — NOTE for the checkpoint: the ticket's copy sketch was request-title-only
    // ("You're now the Balo owner of {request title}"); the "for {company}" clause is a
    // plan-level addition. Flag both the addition and the wording at MJ review.
    const title = (data.title as string) ?? 'a project request';
    const company = (data.clientCompanyName as string) ?? 'a client';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: "You're the Balo owner",
      body: `You're now the Balo owner of '${title}' for ${company}.`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  // BAL-694: the contact's FIRST open of their proposal link, to the Balo owner. "Opened" always
  // means opened on Balo, never the email.
  'proposal-contact-opened': (data) => {
    const firstName = contactFirstNameOrFallback(data);
    const proposalTitle = (data.proposalTitle as string) ?? 'a proposal';
    return {
      title: `${firstName} opened the proposal on Balo`,
      body: proposalTitle,
      actionUrl: proposalContactActionUrl(data),
    };
  },

  // BAL-696: someone other than the contact accepted the proposal. The contact, once they hold
  // the company, lands on the project; the Balo owner lands on the staff proposal page and sees
  // which company the acceptor sits in.
  'proposal-accepted-by-colleague': (data) => {
    const acceptorName = (data.acceptorName as string) ?? 'A colleague';
    const projectRequestId = data.projectRequestId as string | undefined;
    const relationshipId = data.relationshipId as string | undefined;
    const hasIds = typeof projectRequestId === 'string' && typeof relationshipId === 'string';
    return {
      title: `${acceptorName} accepted the proposal`,
      body: (data.proposalTitle as string) ?? 'a proposal',
      actionUrl: hasIds ? `/projects/${projectRequestId}?thread=${relationshipId}` : undefined,
    };
  },

  'proposal-accepted-by-colleague-balo-owner': (data) => {
    const acceptorName = (data.acceptorName as string) ?? 'A colleague';
    const companyName = (data.companyName as string) ?? 'the client';
    return {
      title: `${acceptorName} @ ${companyName} accepted the proposal`,
      body: (data.proposalTitle as string) ?? 'a proposal',
      actionUrl: proposalContactActionUrl(data),
    };
  },

  // BAL-697: a client's emailed reply was filed on the request. The title says only that it
  // arrived (and from where); the reply itself is read on the request, never in the bell.
  'request-email-reply-received': (data) => {
    const requestTitle = (data.requestTitle as string) ?? 'a project request';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title:
        data.held === true
          ? 'An email reply came from an outside address'
          : 'A client replied by email',
      body: requestTitle,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  // BAL-694: the day-3 staff follow-up while the contact link is still unopened.
  'proposal-contact-unopened-reminder': (data) => {
    const firstName = contactFirstNameOrFallback(data);
    const attachedHint = data.pdfAttached === true ? ' They may have read the attached PDF.' : '';
    return {
      title: 'Proposal not opened on Balo yet',
      body: `${firstName} hasn't opened the proposal on Balo yet.${attachedHint}`,
      actionUrl: proposalContactActionUrl(data),
    };
  },

  'conversation-message-posted': (data) => {
    const senderName = (data.senderName as string) ?? 'Someone';
    const preview = (data.preview as string) ?? 'sent you a message';
    return {
      title: 'New message',
      body: `${senderName}: ${preview}`,
      actionUrl: conversationActionUrl(data),
    };
  },

  'conversation-file-shared': (data) => {
    const senderName = (data.senderName as string) ?? 'Someone';
    const fileName = (data.fileName as string) ?? 'a file';
    return {
      title: 'New file shared',
      body: `${senderName} shared ${fileName}`,
      actionUrl: conversationActionUrl(data),
    };
  },

  // BAL-324 admin billing reminder — OWNER (must add billing details).
  'project-billing-reminder-owner': (data) => {
    const title = (data.title as string) ?? 'your project';
    return projectRequestNotice(
      'Complete your billing details',
      `Add your billing details to kick off "${title}"`,
      data
    );
  },

  // BAL-324 admin billing reminder — CREATOR (FYI, no action of their own).
  'project-billing-reminder-creator': (data) => {
    const title = (data.title as string) ?? 'your project';
    return projectRequestNotice(
      'Billing details still needed',
      `"${title}" is on hold until your company's billing details are added`,
      data
    );
  },

  // BAL-380 (ADR-1040 Lane 3) dormancy reminder — company billing admins. Switches on
  // the merged-payload `window` (60|30). Warm, non-countdown: "still here", the date as
  // a plain fact, and a note that any activity keeps it going. Deep-links to expert search.
  'credit-dormancy-reminder': (data) => {
    const balance = formatAudMinor(numberOrZero(data.balanceMinor));
    const shortDate = formatExpiryDateShort((data.expiresAt as string) ?? '');
    if (data.window === 30) {
      return {
        title: `Your balance stays available until ${shortDate}`,
        body: `${balance} is still here. A good time to put it to use.`,
        actionUrl: '/experts',
      };
    }
    return {
      title: 'Your balance is still here',
      body: `${balance}, available until ${shortDate}. Any activity keeps it going.`,
      actionUrl: '/experts',
    };
  },

  // BAL-380 (ADR-1040 Lane 3) balance expired — company billing admins. Soft-toned,
  // provisional, no balance figure (0 post-expiry). Deep-links to the wallet/billing
  // panel (delivered by a later credit-system lane).
  'credit-balance-expired': () => ({
    title: 'About your balance',
    body: 'Your balance reached its expiry date. Add credit to pick back up anytime.',
    actionUrl: '/settings/billing',
  }),

  // BAL-379 (ADR-1040) auto-top-up executed — company billing admins. Warm, factual: the balance
  // ran low and was topped up on the saved card. AUD face value only (NO fee/overdraft). Billing.
  'credit-auto-topup-executed': (data) => {
    const reloaded = formatAudMinor(numberOrZero(data.reloadedMinor));
    const balanceAfter = formatAudMinor(numberOrZero(data.balanceAfterMinor));
    return {
      title: 'Auto-top-up complete',
      body: `We added ${reloaded} to keep things moving — your balance is now ${balanceAfter}.`,
      actionUrl: '/settings/billing',
    };
  },

  // BAL-535 (ADR-1040 Amendment 6 §F) receivable cleared — company billing admins. Warm,
  // congratulatory: the balance now covers what the consultations came to, so the account's soft
  // hold is released. AUD face value only, and the balance is the only figure — the cleared
  // receivables' Σ is a stale snapshot and is never quoted. Sent once per write on every path
  // that clears the hold, so no line may depend on which path it was; "no longer stops new
  // bookings" claims only that the hold is gone.
  'credit-receivable-cleared': (data) => {
    const balanceAfter = formatAudMinor(numberOrZero(data.balanceAfterMinor));
    return {
      title: 'Account clear',
      body: `Your balance now covers what your consultations came to, so it no longer stops new bookings. Your balance is now ${balanceAfter}.`,
      actionUrl: '/settings/billing',
    };
  },

  // BAL-379 (ADR-1040) auto-top-up failed — company billing admins. Calm, non-dunning (nothing
  // owed, nothing on hold). `reason` switches SCA vs hard-decline copy. AUD face value only.
  'credit-auto-topup-failed': (data) => {
    const attempted = formatAudMinor(numberOrZero(data.attemptedMinor));
    if (data.reason === 'requires_action') {
      return {
        title: 'Confirm your card to keep auto-top-up on',
        body: `Adding ${attempted} automatically needs a quick confirmation on your card — nothing's on hold.`,
        actionUrl: '/settings/billing',
      };
    }
    return {
      title: 'A quick card update keeps auto-top-up on',
      body: `We couldn't add ${attempted} automatically — nothing's owed or on hold; a card update keeps it going.`,
      actionUrl: '/settings/billing',
    };
  },

  // BAL-378 (ADR-1040 Lane 2) in-session drawdown / settlement in-app notices. Warm,
  // non-countdown; "extra time" is the client name for what was drawn past the balance — the
  // word "overdraft" NEVER appears. Money via `formatAudMinor` (no inline formatting).

  // Low balance — the in-session member (self).
  'session-low-balance': (data) => ({
    title: 'Balance running low',
    body: `About ${numberOrZero(data.minutesRemaining)} minutes of balance left — top up any time to stay ahead of it.`,
    actionUrl: '/settings/billing',
  }),

  // Entered grace — the in-session member (self). Lens-neutral (self may be client or member).
  'session-grace-entered': () => ({
    title: "We're keeping you going",
    body: "You've used your balance — no interruption. Extra time from here settles afterward.",
    actionUrl: '/settings/billing',
  }),

  // Entered grace — the billing admins' async ping.
  'session-grace-entered-admin': () => ({
    title: 'A session is running on grace',
    body: "A teammate's session continued past the balance — the extra time will settle to your card.",
    actionUrl: '/settings/billing',
  }),

  // Nearing the wrap — the in-session member (self).
  'session-near-wrap': (data) => ({
    title: 'Coming up on a good place to wrap',
    body: `About ${numberOrZero(data.graceRemainingMinutes)} more minutes of the extra time we set aside.`,
    actionUrl: '/settings/billing',
  }),

  // Settled receipt — billing admins.
  'session-settled': (data) => {
    const overdraft = numberOrZero(data.overdraftSettledMinor);
    const expertName = (data.expertName as string) ?? 'your expert';
    if (overdraft > 0) {
      // BAL-714 — GST charged on top of the extra time: state the card total, and that the tax is on top.
      const taxMinor = numberOrZero(data.taxMinor);
      const taxLabel = typeof data.taxLabel === 'string' && data.taxLabel ? data.taxLabel : 'tax';
      const taxClause =
        taxMinor > 0
          ? `, plus ${formatAudMinor(taxMinor)} ${taxLabel} — ${formatAudMinor(overdraft + taxMinor)} charged in total`
          : '';
      return {
        title: 'Extra time settled',
        body: `We settled ${formatAudMinor(overdraft)} of extra time from your session with ${expertName} to your card${taxClause}.`,
        actionUrl: '/settings/billing',
      };
    }
    return {
      title: 'Session wrapped up',
      body: `Your session with ${expertName} stayed within your balance — nothing extra to settle.`,
      actionUrl: '/settings/billing',
    };
  },

  // BAL-474 (ADR-1040 Amendment 7 §G, owner ruling D6.2) balance dunning — billing admins. ONE
  // wallet-grain notice quoting the TOTAL top-up that clears the account hold
  // (`topUpNeededMinor`, dated `asOfIso`), neutral about how many consultations ran over. The
  // claim never publishes without a figure, so its absence is a contract break: this throws
  // rather than render `A$0.00`. The link is always the top-up page — a covering cash credit is
  // the only thing that clears the hold.
  'session-settlement-failed': (data) => {
    const figure = buildTopUpFigure(numberOrZero(data.topUpNeededMinor), data.asOfIso);
    if (figure === null) {
      throw new Error(
        'session-settlement-failed needs a positive topUpNeededMinor and an asOfIso — the dunning claim never publishes without a figure'
      );
    }
    return {
      title: `${companyLabelAtStart(readCompanyName(data.company))}'s balance needs a top-up`,
      body: dunningInAppBody(figure, {
        promoWasGranted: numberOrZero(data.promoGrantedSinceDebtMinor) > 0,
        confirmationWasRequested: data.confirmationWasRequested === true,
      }),
      actionUrl: '/billing/top-up',
    };
  },

  // Member top-up nudge — billing admins.
  'session-topup-nudge': (data) => {
    const requestedByName = (data.requestedByName as string) ?? 'A teammate';
    return {
      title: `${requestedByName} asked for a top-up`,
      body: `${requestedByName} is in a session and asked you to top up the team balance.`,
      actionUrl: '/settings/billing',
    };
  },

  // BAL-377 (ADR-1040 Lane 1) top-up receipt — the purchaser. Warm + factual: the credit
  // landed and the balance is ready. Mentions a promo bonus when one was granted. NO fee
  // figure (BAL-357). Deep-links to expert search (put the balance to use).
  'credit-topup-completed': (data) => {
    const balanceAfter = formatAudMinor(numberOrZero(data.balanceAfterMinor));
    const promoGrantedMinor = numberOrZero(data.promoGrantedMinor);
    const promoSuffix =
      promoGrantedMinor > 0 ? ` (including ${formatAudMinor(promoGrantedMinor)} bonus)` : '';
    return {
      title: "You're topped up",
      body: `Your balance is now ${balanceAfter}${promoSuffix}, ready when you are.`,
      actionUrl: '/experts',
    };
  },

  // BAL-377 / BAL-381 top-up nudge — company billing admins. Names the nudging member
  // (data.requesterName, hydrated by the resolver). Deep-links to the top-up composer.
  'credit-topup-requested': (data) => {
    const memberName = (data.requesterName as string) ?? 'A teammate';
    return {
      title: 'Top-up requested',
      body: `${memberName} asked you to top up your team's balance.`,
      actionUrl: '/billing/top-up',
    };
  },

  // BAL-478 / BAL-474 funding-blocked — company billing admins (minus the booker, if they hold —
  // fix round 2 B2). `requestedByLabel` arrives PRE-COMPOSED from the resolver's
  // `hydrateBookingFundingBlockedActor` (F4/F5 — "@ company" staple-on only when a real name
  // resolved), matching the email factory's body and its own subject; this factory does NOT
  // recompute `personWithOrgLabel` a second time. The payload's `blockKind` picks the arm
  // (`resolveFundingBlockNotice`, shared with the email factory): `unfunded` quotes no figure and
  // links to billing settings; the two balance arms quote the dated top-up figure — or, for a
  // hold the booking API could not clear, none — and link to the top-up page.
  //
  // ⚠⚠ FIX ROUND 3 — every sentence must stay true AT READ TIME, and promise no OUTCOME.
  // "Nothing was booked" is a past fact, never a present-tense claim about the slot's live
  // availability, and a figure is dated "as of" the instant it was read. "Try booking again"
  // describes the action available, never a guaranteed result — a top-up covers only what it
  // covers and the gate can refuse a second time.
  'booking-funding-blocked': (data) => {
    const requestedByLabel = (data.requestedByLabel as string) ?? 'A teammate';
    const expertPartyLabel = (data.expertPartyLabel as string) ?? 'an expert';
    const notice = resolveFundingBlockNotice(
      data.blockKind,
      numberOrZero(data.topUpNeededMinor),
      data.asOfIso,
      numberOrZero(data.reservedBookingCount)
    );
    return {
      title: "A booking couldn't go through",
      body: fundingBlockedInAppBody(notice, {
        requestedByLabel,
        expertPartyLabel,
        companyLabel: companyLabelFor(readCompanyName(data.company)),
      }),
      actionUrl: notice.variant === 'unfunded' ? '/settings/billing' : '/billing/top-up',
    };
  },

  // BAL-521 §3 saved card removed — company billing admins, from EITHER door. Copy comes from
  // the ONE shared derivation (`buildSavedCardDetachedCopy`, F3) the email factory in `index.ts`
  // also calls, so the two channels cannot drift. Deep-links to billing settings (NOT
  // `/billing/top-up` — that route resolves to nothing for this destination).
  'credit-saved-card-detached': (data) => {
    const copy = buildSavedCardDetachedCopy(data);
    return {
      title: copy.headline,
      body: `${copy.leadSentence} ${copy.consequence}`,
      actionUrl: '/settings/billing',
    };
  },

  // BAL-522 — an explicit billing-email change, company billing admins (includes the actor, as
  // confirmation). Copy comes from the ONE shared derivation (`buildBillingEmailChangedCopy`)
  // the email factory in `index.ts` also calls. NO entry for `billing-email-changed-previous` —
  // that rule is email-only (no in-app surface for a possibly-non-user recipient).
  'billing-email-changed': (data) => {
    const copy = buildBillingEmailChangedCopy(data);
    const replaces = copy.previousEmail === null ? '' : ` It replaces ${copy.previousEmail}.`;
    return {
      title: 'Billing email updated',
      body: `${copy.label} set ${copy.companyName}'s billing email to ${copy.newEmail}.${replaces}`,
      actionUrl: '/settings/billing',
    };
  },

  // BAL-383 (ADR-1040) promo redeemed — the ACTOR who redeemed (recipient 'self'). Warm,
  // congratulatory, no countdown. `grantedLabel` / `companyName` come from the payload;
  // deep-links to expert search (the natural next step once credit lands).
  'promo-redeemed': (data) => {
    const grantedLabel = (data.grantedLabel as string) ?? 'Your credit';
    const companyName = (data.companyName as string) ?? 'your team';
    return {
      title: 'Credit added 🎉',
      body: `${grantedLabel} is ready for ${companyName} — find an expert whenever you are.`,
      actionUrl: '/experts',
    };
  },

  // BAL-399 (ADR-1040 / ADR-1043) payment charged — the acting MEMBER's consultation receipt
  // (recipient 'self'). The all-in charge ONLY; NO expert figure / margin. Deep-links to billing.
  //
  // BAL-412 (F16): ONE extra clause on a `no_show_client` settlement — see
  // `noShowClientClause`. Every other settlement renders exactly as it did before.
  'payment-charged': (data) => {
    const amount = formatAudMinor(numberOrZero(data.amountAudMinor));
    const expertName = (data.expertName as string) ?? 'your expert';
    return {
      title: 'Session receipt',
      body: `Your session with ${expertName} came to ${amount}.${noShowClientClause(data, 'client', expertName)}`,
      actionUrl: '/settings/billing',
    };
  },

  // BAL-399 (ADR-1040 / ADR-1043) payout recorded — the delivering EXPERT's own-earnings notice
  // (recipient 'expert'). Own earnings ONLY; NO client charge / markup / margin. Links to earnings.
  //
  // BAL-412 (F16): the AC's expert-side no-show "accrual confirmation" — in-app, factual, and
  // never a judgement about the client side.
  //
  // BAL-688 (ADR-1034): a payee agency with more than one member gets the agency variant (the
  // notice goes to its billing holders); any other payee keeps this copy unchanged.
  'payout-recorded': (data) => {
    const amount = formatAudMinor(numberOrZero(data.amountAudMinor));
    if (data.payeeAgencyIsSolo === false) {
      const { agency, person } = agencyPayeeNames(data);
      return {
        title: 'Earnings recorded',
        body: `${amount} from a recent session by ${person} is recorded for ${agency}.${noShowClientClause(data, 'expert')}`,
        actionUrl: '/settings/earnings',
      };
    }
    return {
      title: 'Earnings recorded',
      body: `${amount} from your recent session is recorded and on its way.${noShowClientClause(data, 'expert')}`,
      actionUrl: '/settings/earnings',
    };
  },

  // BAL-412 (ADR-1044 §7) missed call — the acting MEMBER (recipient 'self'). APOLOGETIC
  // register: Balo failed to connect them, nothing was charged, the hold is back in their
  // balance. Carries NO figure (nothing was charged) — nothing to conceal.
  //
  // ⚠ `missed_call` only records that the expert never joined. When the payload's
  // `clientSideEverPresent` is a KNOWN `false`, nobody on the client side joined either, so the
  // notice is NEUTRAL and names nobody as absent — the email's `missedCallClientCopy` rule.
  // `true`, `null` (presence read failed) and an absent field keep the apology.
  'session-missed-call-client': (data) => {
    const expertName = (data.expertName as string) ?? 'your expert';
    const released =
      'Nothing has been charged, and the funds we set aside are back in your balance.';
    if (data.clientSideEverPresent === false) {
      return {
        title: "Your session didn't go ahead",
        body: `Nobody joined your session with ${expertName}. ${released}`,
        actionUrl: '/settings/billing',
      };
    }
    return {
      title: "We're sorry — your session didn't connect",
      body: `${expertName} wasn't able to join. ${released}`,
      actionUrl: '/settings/billing',
    };
  },

  // BAL-412 (ADR-1044 §7) missed call — the delivering EXPERT (recipient 'expert'). FACTUAL,
  // NEVER PUNITIVE (D2/D8): no penalty in v1, but they should know it was recorded.
  'session-missed-call-expert': () => ({
    title: 'A consultation was recorded as a missed call',
    body: 'No payment applies for this one. If something went wrong on your end, let us know.',
    actionUrl: '/settings/earnings',
  }),

  // BAL-391 (ADR-1043) action item assigned — the assigned side (client owner OR expert).
  // One template serves both. Gender-neutral; `actorLabel` is the retrospective person;
  // the due date reads as a helpful fact (never a countdown). Deep-links to the workspace.
  'action-item-assigned': (data) => {
    const actor = (data.actorLabel as string) ?? 'A teammate';
    const body = (data.actionItemBody as string) ?? 'an action item';
    const dueOn = data.dueOn as string | undefined;
    const dueSuffix = dueOn ? ` · noted for ${dueOn}` : '';
    return engagementNotice(
      'New action item',
      `${actor} assigned you '${body}'${dueSuffix}.`,
      data
    );
  },

  // BAL-387 (ADR-1013 + ADR-1043) transcript recap ready — the client owner OR the delivering
  // expert. One template serves both. Carries no money (fee-safe); the headline (when present)
  // + action-item count read as helpful facts.
  //
  // ⚠ BAL-388 RE-POINTED THE DEEP LINK to the MEETING RECAP `/meetings/{meetingId}` — this
  // notification IS the recap's primary entry point, and `meetingId` has been REQUIRED on
  // `RecapReadyPayload` since BAL-418. It deliberately does NOT use `engagementNotice`, whose
  // whole job is to build an `/engagements/{id}` URL.
  'recap-ready': (data) => {
    const count = numberOrZero(data.actionItemCount);
    const headline = (data.summaryHeadline as string) ?? '';
    const plural = count === 1 ? '' : 's';
    const countSuffix = count > 0 ? ` · ${count} action item${plural}` : '';
    const body =
      headline.length > 0
        ? `${headline}${countSuffix}`
        : `Your session summary is ready${countSuffix}.`;
    const meetingId = data.meetingId as string | undefined;
    return {
      title: 'Session recap ready',
      body,
      // `?from=notification` is what makes `recap_viewed.source` readable for the recap's
      // PRIMARY entry point — the recap page whitelists exactly this value.
      actionUrl: meetingId ? `/meetings/${meetingId}?from=notification` : undefined,
    };
  },

  /**
   * BAL-408 — a guest joined YOUR side of a meeting. A low-signal roster FYI, fanned out
   * over the publisher-resolved `recipientUserIds` (in-app only; an email per added
   * colleague would be noise).
   *
   * ⚠ THIS ENTRY IS LOAD-BEARING IN A WAY A MISSING EMAIL TEMPLATE IS NOT. `getInAppTemplate`
   * does NOT throw on an unknown name — it silently returns the generic
   * "You have a new notification". So an absent template here degrades to a meaningless
   * notification with a green CI, which is why `in-app-templates.test.ts` asserts the REAL
   * title and body rather than merely that something rendered.
   *
   * ⚠ NAME ONLY, NEVER AN EMAIL ADDRESS — `guestDisplayName` is already name-only by payload
   * contract, and the fallback is the neutral "Someone", never an address or a local part.
   *
   * NO `actionUrl`: there is no meeting surface to deep-link to yet (BAL-421 / BAL-132 own
   * it), and a link to nowhere is worse than none.
   */
  'meeting-guest-added': (data) => {
    const guest = (data.guestDisplayName as string) ?? 'Someone';
    const title = (data.meetingTitle as string) ?? 'your consultation';
    return {
      title: 'Someone new is joining',
      body: `${guest} was added to ${title}.`,
    };
  },

  /**
   * BAL-134 — the expert is in the room and nobody from the client side has arrived.
   *
   * ⚠ THIS ENTRY IS LOAD-BEARING IN A WAY A MISSING EMAIL TEMPLATE IS NOT. `getInAppTemplate`
   * does NOT throw on an unknown name — it silently returns the generic "You have a new
   * notification". An absent entry therefore degrades to a MEANINGLESS in-app nudge with a
   * green CI, which is why `in-app-templates.test.ts` asserts the real title and body.
   *
   * ⚠ NO BILLING LINE AND NO COUNTDOWN. Nothing is charged until both sides are present, so a
   * charge claim would be false; a "you will be charged" line would be a threat aimed at
   * somebody a few minutes late. A quiet fact, and a way in.
   *
   * ⚠ PROSPECTIVE COPY NAMES THE **PARTY** (the expert's agency, or an independent expert's own
   * name), never an invented individual and never a pronoun. Absent ⇒ "Your expert".
   */
  'meeting-client-absent': (data) => {
    const waiting = data.waitingPartyName;
    const who = typeof waiting === 'string' && waiting.length > 0 ? waiting : 'Your expert';
    const meetingId = data.meetingId as string | undefined;
    return {
      title: 'Your consultation has started',
      body: `${who} is in the room and ready when you are.`,
      // ⚠ STRAIGHT INTO THE CALL — the whole point of the nudge is one tap to the room.
      ...(meetingId === undefined ? {} : { actionUrl: `/meetings/${meetingId}/call` }),
    };
  },

  /**
   * BAL-540 — the request closed while this expert's track was live. REGISTER (pending-MJ):
   * factual and non-adversarial — the client stopped looking; nothing is asked of the expert.
   * Prospective copy names the PARTY (CLAUDE.md).
   */
  'project-request-closed-expert': (data) => {
    const title = (data.title as string) ?? 'a project';
    const companyName = (data.clientCompanyName as string) ?? 'The client';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Request closed',
      body: `${companyName} has stopped looking for an expert for "${title}". Your proposal was withdrawn along with the request, and the files you had access to stay exactly as they were. There's nothing further to do here.`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  /**
   * BAL-540 — Balo closed the request on the client's behalf. Carries the CATEGORY
   * (`REASON_LABEL[reason]`) and NEVER the staff-only `close_note` (D11, pending-MJ).
   */
  'project-request-closed-client': (data) => {
    const title = (data.title as string) ?? 'your project';
    const projectRequestId = data.projectRequestId as string | undefined;
    const reasonLabel = REASON_LABEL[readCloseReason(data.reason)];
    return {
      title: 'Request closed',
      body: `We've closed "${title}" — ${reasonLabel}.`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  /**
   * BAL-540 — one track was declined (client, or Balo on the client's behalf). Two bodies
   * keyed on `stage`: an `invited` decline is a plain invitation withdrawal (nothing beyond
   * the brief was ever shared); anything later reads as "not proceeding" — REGISTER
   * (pending-MJ): factual, non-adversarial, gender-neutral.
   */
  'project-track-declined': (data) => {
    const title = (data.title as string) ?? 'a project';
    const companyName = (data.clientCompanyName as string) ?? 'The client';
    const projectRequestId = data.projectRequestId as string | undefined;
    const body =
      data.stage === 'invited'
        ? `${companyName} withdrew your invitation to "${title}". Nothing was shared with you beyond the brief.`
        : `${companyName} decided not to proceed with your track on "${title}". There's nothing further to do here.`;
    return {
      title: 'Not proceeding',
      body,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  /**
   * BAL-604 — the delivering expert passed on a project. Staff copy: Balo can invite someone else.
   * REGISTER (pending-MJ): factual, gender-neutral; the expert is named, the client by company.
   */
  'project-track-passed-admin': (data) => {
    const title = (data.title as string) ?? 'a project';
    const companyName = (data.clientCompanyName as string) ?? 'the client';
    const expertName = (data.expertName as string) ?? 'An expert';
    const projectRequestId = data.projectRequestId as string | undefined;
    const stageClause = passedStageClause(data.fromStatus, data.onDirectLeg);
    return {
      title: 'Expert passed',
      body: `${expertName} passed on “${title}” (${companyName})${stageClause} — Balo can invite someone else.`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  /**
   * BAL-604 — client copy, sent only once the client had seen the track (the rule's condition).
   * REGISTER (pending-MJ): calm; Balo is already finding other experts.
   */
  'project-track-passed-client': (data) => {
    const title = (data.title as string) ?? 'your project';
    const expertName = (data.expertName as string) ?? 'An expert';
    const projectRequestId = data.projectRequestId as string | undefined;
    return {
      title: 'Expert no longer available',
      body: `${expertName} is no longer available for “${title}”. Balo is looking for other experts.`,
      actionUrl: projectRequestId ? `/projects/${projectRequestId}` : undefined,
    };
  },

  // BAL-652 — a missed Call now ring (copy sheet §2). One bell item per missed ring; the toast's
  // grouping is BAL-653's.
  'call-ringing-client': (data) => ringingCallItem('client', data),
  'call-ringing-expert': (data) => ringingCallItem('expert', data),
  'call-missed-client': (data) => missedCallItem('client', data),
  'call-missed-expert': (data) => missedCallItem('expert', data),
};

export function getInAppTemplate(templateName: string, data: Record<string, unknown>): InAppOutput {
  const factory = templates[templateName];
  if (!factory) {
    return { title: 'Notification', body: 'You have a new notification' };
  }
  const base = factory(data);
  return renderReroutedInApp(templateName, data, base) ?? base;
}
