/**
 * BAL-134 (§6) — THE TWO MEETING-ABSENCE PROMISES, AND THEIR FIRE-TIME GUARDS.
 *
 * `SCHEDULED_RECHECKS`' own docblock names "BAL-134 (client/expert absent)" as an outstanding
 * consumer of BAL-420's primitive. This module is that consumer.
 *
 * ── ⚠⚠ CANCELLATION IS NOT THE MECHANISM. THE RECHECK IS. ────────────────────────────────
 *
 * `schedule.ts` makes it a rule: anything CONDITIONAL must register a `recheck`, "because a
 * cancel can always be missed" — and a CLAIMED row is deliberately uncancellable, so there is a
 * window (one claim TTL per stranded attempt) in which no cancel can reach the promise at all.
 * Both guards below therefore RE-READ LIVE STATE at fire time and `markSkipped` with a reason.
 * The presence writer's `cancelScheduledNotification` calls are a cheap optimisation layered on
 * top, and are explicitly best-effort.
 *
 * ⚠ A SKIP IS A NORMAL OUTCOME AND MUST NEVER READ AS A FAILURE. The dispatch tick records it
 * as `skip_reason` + `log.info`, never `last_error`. For the expert alert, the skip is in fact
 * the COMMON case: most experts turn up.
 *
 * ── ⚠ BOTH PROMISES ARE ARMED FROM THE LIFECYCLE SWEEP, NOT FROM BOOKING ────────────────
 *
 * The sweep is the only place that reliably observes *"the expert never joined"* — an event
 * whose whole nature is that nothing happened. `mode: 'first_wins'` makes repeated ticks a
 * cheap no-op (`already_pending`), and a `scheduledFor` in the PAST is legal and simply fires
 * on the next tick — so a sweep that first sees a meeting at start+3min still schedules the
 * start+5min alert correctly rather than losing it.
 *
 * ── ⚠⚠ `correlationId` IS A FRESH uuid PER PROMISE, NEVER THE MEETING ID ─────────────────
 *
 * `publisher.publish` mints the BullMQ jobId via `buildJobId(event, correlationId)` (BAL-531),
 * and `lib/queue.ts` retains completed jobs `{ count: 100 }` on ONE SHARED queue, so a value
 * stable per meeting forever would silently collide with its own earlier send — `queue.add`
 * no-ops while the dispatch tick still marks the row `published`. That is BAL-424's documented
 * defect; it is not repeated here. The guards SPREAD `row.payload`, so the id is stable across
 * a REBUILD of the same promise, which is the other half of the requirement.
 */
import { randomUUID } from 'node:crypto';
import {
  meetingPresenceRepository,
  meetingRingsRepository,
  meetingsRepository,
  clientPartyRecipientsRepository,
  type Meeting,
} from '@balo/db';
import { MEETING_SERVER_EVENTS, trackServer } from '@balo/analytics/server';
import { createLogger } from '@balo/shared/logging';
import { joinWindowOpensAt } from '@balo/shared/engagements';
import {
  clipUnansweredRingIntervals,
  meetingVenueReadyAt,
  summarisePresence,
  venueAbsenceAnchor,
  type MeetingTimers,
  type PresenceFacts,
} from '@balo/shared/meetings';
import { resolveMeetingTimers } from '../../config/meeting-timers.js';
import { resolveCaseBillingSubject } from '../../services/credit-session/case-billing-subject.js';
import {
  deliveringPartyName,
  type DeliveringOwner,
} from '../../services/meetings/delivering-party.js';
import { scheduleNotification } from './schedule.js';
import { isScheduledKeyDecided } from './scheduled-key-decided.js';
import type { ScheduledRecheck } from './rechecks.js';

const log = createLogger('meeting-absence-scheduling');

/** The registry key for the expert-absent guard. ⚠ Must match `SCHEDULED_RECHECKS`. */
export const MEETING_EXPERT_ABSENT_RECHECK = 'meeting_expert_absent';

/** The registry key for the client-absent guard. */
export const MEETING_CLIENT_ABSENT_RECHECK = 'meeting_client_absent';

/**
 * Dedup + cancel handle for the ops alert.
 *
 * ⚠ THIS EXACT SHAPE IS THE DOCUMENTED EXAMPLE ON `scheduled_notifications.dedupe_key` —
 * BAL-134 is the consumer that docblock was written for.
 */
export function expertAbsentKey(meetingId: string): string {
  return `meeting_expert_absent:${meetingId}`;
}

/** Dedup + cancel handle for the client nudge. */
export function clientAbsentKey(meetingId: string): string {
  return `meeting_client_absent:${meetingId}`;
}

/**
 * Every skip reason each guard can record — defined ONCE, so the re-armable lists and the guards'
 * own returns are typed from the same union and a typo fails `typecheck`.
 */
export const EXPERT_ABSENT_SKIP_REASONS = [
  'malformed_payload',
  'meeting_missing',
  'meeting_terminal',
  'already_decided',
  'venue_unavailable',
  'venue_ready_late',
  'expert_joined_before_alert',
] as const;
export type ExpertAbsentSkipReason = (typeof EXPERT_ABSENT_SKIP_REASONS)[number];

export const CLIENT_ABSENT_SKIP_REASONS = [
  'malformed_payload',
  'meeting_missing',
  'meeting_terminal',
  'already_decided',
  'client_joined_before_nudge',
  'expert_left_before_nudge',
  'case_closed',
  'no_recipients',
] as const;
export type ClientAbsentSkipReason = (typeof CLIENT_ABSENT_SKIP_REASONS)[number];

/**
 * BAL-654 — the skip reasons after which a promise may legitimately be armed again.
 * Every other skip is final, and so is a published or claimed row: see {@link scheduledKeyDecided}.
 *
 *   · expert-absent: the room was not ready, or became ready late — the anchor moved. A terminally
 *     `failed` row re-arms too ({@link EXPERT_ABSENT_DECIDED_OPTIONS}): the ops alert must not be
 *     silenced by one failed delivery;
 *   · client-absent: the expert left before the nudge — they may come back and wait again.
 */
const EXPERT_ABSENT_REARMABLE_REASONS: readonly ExpertAbsentSkipReason[] = [
  'venue_unavailable',
  'venue_ready_late',
  'already_decided',
];
const CLIENT_ABSENT_REARMABLE_REASONS: readonly ClientAbsentSkipReason[] = [
  'expert_left_before_nudge',
  'already_decided',
];
const EXPERT_ABSENT_DECIDED_OPTIONS = { failedRearms: true } as const;

function expertAbsentSkip(reason: ExpertAbsentSkipReason): { publish: false; reason: string } {
  return { publish: false, reason };
}

function clientAbsentSkip(reason: ClientAbsentSkipReason): { publish: false; reason: string } {
  return { publish: false, reason };
}

/**
 * ⚠ THE ONE STATE READ BOTH GUARDS SHARE — extracted rather than written twice.
 *
 * The two rechecks are structurally similar by nature (read the meeting, read its presence,
 * decide), and two copies of the load-and-summarise step would be exactly the cross-file
 * duplication SonarCloud's new-code gate flags. It also means the two guards can never disagree
 * about what "the meeting's presence" is.
 *
 * ⚠ THE PRESENCE IS CLIPPED EXACTLY AS THE LIFECYCLE SWEEP CLIPS IT: the presence an unanswered
 * IN-PLACE ring left behind never reads as attendance at the booking (`clipUnansweredRingIntervals`
 * to `joinWindowOpensAt`). Every recheck and the sweep that armed it therefore agree on who has
 * "ever been present".
 */
export async function loadAbsenceState(
  meetingId: string
): Promise<{ meeting: Meeting; facts: PresenceFacts } | null> {
  const meeting = await meetingsRepository.findById(meetingId);
  if (meeting === undefined) {
    return null;
  }
  const [rows, rings] = await Promise.all([
    meetingPresenceRepository.listByMeeting(meetingId),
    meetingRingsRepository.listForMeeting(meetingId),
  ]);
  const intervals = rows.map((row) => ({
    party: row.party,
    joinedAt: row.joinedAt,
    leftAt: row.leftAt,
  }));
  return {
    meeting,
    facts: summarisePresence(
      clipUnansweredRingIntervals(intervals, rings, joinWindowOpensAt(meeting.scheduledStart))
    ),
  };
}

/**
 * BAL-474 (R6F-13, widened by D17.5) — is this meeting's Case no longer active, WHENEVER it closed? Joins are
 * refused on a closed case (`engagement_not_active`), so a nudge that says "{expert} is in the room and ready
 * when you are" invites a client to a call they cannot enter, and the expert is told the same by the in-call
 * "case closed" copy. D17.5 widens this past the original before-the-start check: a case closed AFTER the start
 * is still an invitation the client cannot use, so it is suppressed too. A read failure answers `false`: the
 * nudge is only ever suppressed on evidence, never on an error.
 */
export async function isCaseNoLongerActive(meetingId: string): Promise<boolean> {
  try {
    const subject = await resolveCaseBillingSubject(meetingId, { requireActive: false });
    return subject !== undefined && !subject.isActive;
  } catch (error) {
    log.warn(
      {
        meetingId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'Case-closure read failed — treating the case as open for the client nudge'
    );
    return false;
  }
}

/** `meetings.status` values on which either promise is moot. */
export function isTerminal(meeting: Meeting): boolean {
  return meeting.status === 'ended' || meeting.status === 'cancelled';
}

/**
 * ⚠ THE ONE PAYLOAD-FIELD READER BOTH GUARDS SHARE. A row written by an older build, or
 * hand-edited, is SKIPPED — never published blind against a meeting id we could not read.
 */
export function meetingIdFrom(payload: Record<string, unknown>): string | null {
  const meetingId = payload.meetingId;
  return typeof meetingId === 'string' && meetingId.length > 0 ? meetingId : null;
}

/**
 * THE EXPERT-ABSENT GUARD. Publishes only if the expert STILL has not joined.
 *
 * ⚠⚠ BAL-581 — TWO VENUE SKIP REASONS, BOTH READING THE SAME ANCHOR THE ARM SITE USED
 * (`venueAbsenceAnchor`): `venue_unavailable` when the room is still not ready at fire time —
 * that meeting is the `meeting.unprovisioned` admin alert's, not a missing expert's — and
 * `venue_ready_late` when the room IS ready but fire time is still inside the alert window
 * measured from the anchor (a promise armed before the room existed: an older build's arm, or
 * clock skew). Both free the pending slot; the next sweep tick re-arms at the anchored instant.
 *
 * ⚠ "EVER JOINED", NOT "IS HERE NOW". An expert who joined and dropped out again has been
 * reached — Balo's operational commitment ("someone will contact them") has already been
 * discharged by their arrival, and paging ops for a network blip is how a load-bearing alert
 * gets muted by its recipients.
 */
export const meetingExpertAbsentRecheck: ScheduledRecheck = async (row) => {
  const meetingId = meetingIdFrom(row.payload);
  if (meetingId === null) {
    return expertAbsentSkip('malformed_payload');
  }

  const state = await loadAbsenceState(meetingId);
  if (state === null) {
    return expertAbsentSkip('meeting_missing');
  }
  if (isTerminal(state.meeting)) {
    return expertAbsentSkip('meeting_terminal');
  }
  // ⚠ ONCE PER MEETING — closes the claim-window race a cancel cannot reach, and a sibling the
  // arm site's own read missed.
  if (
    await isScheduledKeyDecided(
      expertAbsentKey(meetingId),
      EXPERT_ABSENT_REARMABLE_REASONS,
      row.id,
      EXPERT_ABSENT_DECIDED_OPTIONS
    )
  ) {
    return expertAbsentSkip('already_decided');
  }

  // ⚠⚠ BAL-581 — THE ALERT BLAMES THE EXPERT; IT MAY ONLY FIRE WHEN A ROOM EXISTED FOR THE
  // WHOLE ALERT WINDOW. Both checks read the SAME anchor the arm site used
  // (`venueAbsenceAnchor`), so the two can never disagree about when "the expert is absent"
  // starts being measured from.
  const venueReadyAt = meetingVenueReadyAt(state.meeting);
  if (venueReadyAt === null) {
    // The venue is still not ready — this meeting is the `meeting.unprovisioned` admin alert's,
    // not a missing expert's.
    return expertAbsentSkip('venue_unavailable');
  }
  const anchor = venueAbsenceAnchor(state.meeting.scheduledStart, venueReadyAt);
  // ⚠ A promise armed before the room existed (an older build's arm, or clock skew): skip — the
  // pending slot is now free and the next sweep tick re-arms it at the anchored instant.
  if (
    anchor !== null &&
    Date.now() < anchor.getTime() + resolveMeetingTimers().expertAbsentAlertMs
  ) {
    return expertAbsentSkip('venue_ready_late');
  }

  if (state.facts.expertEverPresent) {
    return expertAbsentSkip('expert_joined_before_alert');
  }

  const minutesPastStart = Number(row.payload.minutesPastStart);
  // ⚠⚠ KEYED ON THE ROW'S OWN ATTEMPT COUNTER, SO ONE PROMISE EMITS AT MOST ONE EVENT.
  //
  // A guard runs BEFORE the publish, and a throw in `publishStoredEvent` / `markPublished`
  // leaves the row `claimed` — so it is re-claimed once the claim TTL lapses and this guard
  // runs AGAIN. Emitting unconditionally therefore reported N alerts for one absence, which
  // contradicts `packages/analytics/src/events/meeting.ts`'s own "one per meeting" statement
  // and would inflate the metric ops sizes its staffing on.
  //
  // `claim` stamps `attempts = attempts + 1` in the same statement that hands us the row, so
  // `attempts <= 1` is exactly "this is the first time anyone has tried to send this promise" —
  // a fact about THIS ROW, not a guess. The residual is stated rather than hidden: if every
  // attempt then fails, one event was emitted for an alert that never went out. That is one
  // false positive, bounded, and the row lands terminal `failed` with a `log.error` beside it —
  // strictly better than one true positive plus N-1 phantoms.
  if (row.attempts <= 1) {
    trackServer(MEETING_SERVER_EVENTS.MEETING_EXPERT_ABSENT_ALERT, {
      meeting_id: meetingId,
      minutes_past_start: Number.isFinite(minutesPastStart) ? minutesPastStart : 0,
      // ⚠ THE MEETING ID — there is no acting human on an alert about an absence.
      distinct_id: meetingId,
    });
  }
  log.warn({ meetingId, minutesPastStart }, 'Expert has not joined — publishing the ops alert');

  // ⚠ SPREAD, NEVER BUILD FRESH — `correlationId` must survive, or the dispatch tick terminally
  // fails the row (`publisher.publish` derives the BullMQ jobId from it).
  return { publish: true, payload: { ...row.payload } };
};

/**
 * THE CLIENT-ABSENT GUARD. Publishes only if the expert is STILL waiting alone.
 *
 * Six ways it skips, and each is a different fact:
 *   · the client turned up — the nudge is moot;
 *   · the EXPERT left — nudging a client to join a room with nobody in it would be worse than
 *     silence, and this is the case cancellation alone cannot cover (nothing about the expert
 *     leaving triggers a cancel);
 *   · the meeting is terminal;
 *   · the case is no longer active, whenever it closed (R6F-13, widened by D17.5) — the client cannot join
 *     it, so the nudge would invite them to a call that refuses them;
 *   · the payload names no meeting, or no company — `malformed_payload`;
 *   · the company has no live recipient — `no_recipients`.
 *
 * ⚠ THE LAST TWO ARE SKIPS RATHER THAN EMPTY PUBLISHES, AND THAT IS A CORRECTION. Publishing
 * with an empty `recipientUserIds` delivers nothing on either channel while the dispatch tick
 * marks the row `published` — a promise recorded as kept that reached nobody. A `skipped` row
 * carries its reason and is legible; a `published` row that sent nothing is not.
 *
 * ⚠ THE RECIPIENT LIST IS **REBUILT** FROM LIVE STATE, not inherited: the company's current
 * owner/admins plus the meeting's booker while they still hold `participate` on it. An admin who
 * left between schedule and fire must not be nudged, and one who joined should be. The owning
 * company is resolved ONCE when the nudge is armed and travels on the payload; the guard
 * deliberately does not re-read the meeting's context.
 */
export const meetingClientAbsentRecheck: ScheduledRecheck = async (row) => {
  const meetingId = meetingIdFrom(row.payload);
  if (meetingId === null) {
    return clientAbsentSkip('malformed_payload');
  }

  const state = await loadAbsenceState(meetingId);
  if (state === null) {
    return clientAbsentSkip('meeting_missing');
  }
  if (isTerminal(state.meeting)) {
    return clientAbsentSkip('meeting_terminal');
  }
  if (
    await isScheduledKeyDecided(clientAbsentKey(meetingId), CLIENT_ABSENT_REARMABLE_REASONS, row.id)
  ) {
    return clientAbsentSkip('already_decided');
  }
  if (state.facts.clientSideEverPresent) {
    return clientAbsentSkip('client_joined_before_nudge');
  }
  if (!state.facts.expertOpen) {
    return clientAbsentSkip('expert_left_before_nudge');
  }
  // R6F-13, widened by D17.5 — the client cannot join a case that is no longer active, whenever it closed,
  // so there is no one to nudge.
  if (await isCaseNoLongerActive(meetingId)) {
    return clientAbsentSkip('case_closed');
  }

  // ⚠⚠ A MISSING OR BLANK `companyId` IS A MALFORMED PAYLOAD, EXACTLY LIKE A MISSING
  // `meetingId` — and it used to be treated as neither. The old branch resolved an EMPTY
  // recipient list, returned `publish: true`, logged "publishing the client nudge", and
  // delivered NOTHING while the dispatch tick recorded the row terminal `published`. That is
  // the worst possible shape for a promise: silent, and indistinguishable in the table from a
  // nudge that actually reached somebody. The same function already `markSkipped`s a missing
  // `meetingId`; this is the same class of defect and gets the same treatment.
  const companyId = row.payload.companyId;
  if (typeof companyId !== 'string' || companyId.length === 0) {
    return clientAbsentSkip('malformed_payload');
  }

  // ⚠ AND AN EMPTY RESOLVED LIST IS A SKIP FOR THE SAME REASON, NOT A SILENT SEND. Both
  // channels fan out from `recipientUserIds`, so an empty list delivers nothing; recording that
  // as `published` would be a lie in the one table anybody would check.
  const { recipientUserIds, includedBookingMember, bookerAddedBeyondAdmins } =
    await clientPartyRecipientsRepository.resolveClientPartyRecipients({ meetingId, companyId });
  if (recipientUserIds.length === 0) {
    log.warn(
      { meetingId, companyId },
      'Client nudge has no live recipient on the owning company — skipping rather than recording a delivery that reached nobody'
    );
    return clientAbsentSkip('no_recipients');
  }

  // ⚠ KEYED ON THE ROW'S OWN ATTEMPT COUNTER, SO ONE PROMISE EMITS AT MOST ONE EVENT — the same
  // `attempts <= 1` rule, and the same bounded residual, as the expert-absent alert above.
  if (row.attempts <= 1) {
    trackServer(MEETING_SERVER_EVENTS.MEETING_CLIENT_ABSENT_NUDGED, {
      meeting_id: meetingId,
      recipient_count: recipientUserIds.length,
      included_booking_member: includedBookingMember,
      booker_added_beyond_admins: bookerAddedBeyondAdmins,
      // ⚠ THE MEETING ID — there is no acting human on a nudge about an absence.
      distinct_id: meetingId,
    });
  }

  log.info(
    {
      meetingId,
      recipientCount: recipientUserIds.length,
      includedBookingMember,
      bookerAddedBeyondAdmins,
    },
    'Expert is waiting alone — publishing the client nudge'
  );
  const waitingPartyName = await resolveWaitingPartyName(meetingId, row.payload);
  return { publish: true, payload: { ...row.payload, recipientUserIds, waitingPartyName } };
};

/**
 * Parse the stored delivering-party ids. `null` for anything that is not the shape
 * `scheduleClientAbsentNudge` writes — the payload is a jsonb blob, so it is narrowed here.
 */
function parseStoredWaitingParty(value: unknown): DeliveringOwner | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { expertProfileId, deliveringAgency } = value as Record<string, unknown>;
  if (expertProfileId !== null && typeof expertProfileId !== 'string') {
    return null;
  }
  if (typeof deliveringAgency !== 'object' || deliveringAgency === null) {
    return null;
  }
  const { from, deliveringAgencyId } = deliveringAgency as Record<string, unknown>;
  if (from === 'expert_profile') {
    return { expertProfileId, deliveringAgency: { from } };
  }
  if (
    from === 'engagement' &&
    (deliveringAgencyId === null || typeof deliveringAgencyId === 'string')
  ) {
    return { expertProfileId, deliveringAgency: { from, deliveringAgencyId } };
  }
  return null;
}

/**
 * The party name the nudge renders, resolved at fire time so no name is stored:
 * the stored delivering-party ids first, then the legacy stored `waitingPartyName` string (rows
 * scheduled before names stopped being persisted), then `null` — which renders party-neutral copy.
 */
async function resolveWaitingPartyName(
  meetingId: string,
  payload: Record<string, unknown>
): Promise<string | null> {
  const legacyName =
    typeof payload.waitingPartyName === 'string' && payload.waitingPartyName.length > 0
      ? payload.waitingPartyName
      : null;
  if (payload.waitingParty === undefined) {
    return legacyName;
  }
  const owner = parseStoredWaitingParty(payload.waitingParty);
  if (owner === null) {
    log.warn(
      { meetingId },
      'Client nudge has a malformed stored waitingParty — rendering neutral copy'
    );
    return null;
  }
  return (await deliveringPartyName(owner)) ?? legacyName;
}

export interface ScheduleExpertAbsentAlertInput {
  readonly meetingId: string;
  readonly scheduledStart: Date;
  /**
   * BAL-581 — `venueAbsenceAnchor(scheduledStart, venueReadyAt)`: the instant the expert's
   * absence is measured from. Equals `scheduledStart` for every meeting whose room existed
   * before its start (every pre-BAL-581 meeting, unchanged behaviour).
   */
  readonly absenceAnchor: Date;
  readonly contextType: string;
  readonly timers: MeetingTimers;
}

/**
 * ARM the ops salvage alert for `absenceAnchor + EXPERT_ABSENT_ALERT_MS`.
 *
 * ⚠ IDEMPOTENT PER MEETING BY THE DEDUPE KEY, which is what lets the per-minute sweep call it
 * on every tick: the second call answers `already_pending` and writes nothing.
 */
export async function scheduleExpertAbsentAlert(
  input: ScheduleExpertAbsentAlertInput
): Promise<void> {
  // ⚠ THE KEY FOLDS ONLY ONTO PENDING ROWS — a fired alert must not be armed again.
  if (
    await isScheduledKeyDecided(
      expertAbsentKey(input.meetingId),
      EXPERT_ABSENT_REARMABLE_REASONS,
      undefined,
      EXPERT_ABSENT_DECIDED_OPTIONS
    )
  ) {
    return;
  }
  const fireAt = new Date(input.absenceAnchor.getTime() + input.timers.expertAbsentAlertMs);
  const { outcome } = await scheduleNotification(
    'meeting.expert_absent',
    {
      correlationId: randomUUID(),
      meetingId: input.meetingId,
      scheduledStartIso: input.scheduledStart.toISOString(),
      // ⚠ BAL-581 — measured from `fireAt` back to `scheduledStart`, NOT from the alert window
      // alone: for a late-anchored meeting this is bigger than `expertAbsentAlertMs`, and the
      // ops email's "has not joined N minutes after the scheduled start" stays literally true.
      minutesPastStart: Math.round((fireAt.getTime() - input.scheduledStart.getTime()) / 60_000),
      contextType: input.contextType,
    },
    {
      key: expertAbsentKey(input.meetingId),
      at: fireAt,
      mode: 'first_wins',
      recheck: MEETING_EXPERT_ABSENT_RECHECK,
    }
  );
  log.info({ meetingId: input.meetingId, outcome }, 'Expert-absent alert armed');
}

export interface ScheduleClientAbsentNudgeInput {
  readonly meetingId: string;
  readonly companyId: string;
  readonly scheduledStart: Date;
  /** `max(scheduled_start, expert first join)` — the EXPERT-PRESENT clock start. */
  readonly clockStart: Date;
  /** The delivering party's ids; the recheck resolves the name at fire time, so none is stored. */
  readonly waitingParty: DeliveringOwner;
  readonly timers: MeetingTimers;
}

/**
 * ARM the client nudge for `clockStart + CLIENT_ABSENT_NUDGE_MS`.
 *
 * ⚠ ANCHORED ON THE EXPERT-PRESENT CLOCK START, NOT ON `scheduled_start` — an expert who joins
 * at 10:05 has been waiting five minutes at 10:10, not ten. This is the whole reason
 * `CLIENT_ABSENT_NUDGE_MS` is a separate constant from `EXPERT_ABSENT_ALERT_MS` despite sharing
 * a default.
 *
 * ⚠ `companyId` RIDES THE PAYLOAD so the fire-time guard can rebuild the recipient list without
 * re-resolving the meeting's context — which would be a second answer to "who owns this
 * meeting" and could disagree with the one that armed it.
 */
export async function scheduleClientAbsentNudge(
  input: ScheduleClientAbsentNudgeInput
): Promise<void> {
  if (
    await isScheduledKeyDecided(clientAbsentKey(input.meetingId), CLIENT_ABSENT_REARMABLE_REASONS)
  ) {
    return;
  }
  // R6F-13, widened by D17.5 — a case that is no longer active, whenever it closed, is never nudged; the
  // fire-time recheck applies the same rule.
  if (await isCaseNoLongerActive(input.meetingId)) {
    log.info(
      { meetingId: input.meetingId },
      'Client-absent nudge not armed — the case is no longer active'
    );
    return;
  }
  const fireAt = new Date(input.clockStart.getTime() + input.timers.clientAbsentNudgeMs);
  const { outcome } = await scheduleNotification(
    'meeting.client_absent',
    {
      correlationId: randomUUID(),
      meetingId: input.meetingId,
      // Seeded, then REBUILT by the guard at fire time — see `meetingClientAbsentRecheck`.
      recipientUserIds: [],
      scheduledStartIso: input.scheduledStart.toISOString(),
      waitingPartyName: null,
      waitingParty: {
        expertProfileId: input.waitingParty.expertProfileId,
        deliveringAgency: input.waitingParty.deliveringAgency,
      },
      companyId: input.companyId,
    },
    {
      key: clientAbsentKey(input.meetingId),
      at: fireAt,
      mode: 'first_wins',
      recheck: MEETING_CLIENT_ABSENT_RECHECK,
    }
  );
  log.info({ meetingId: input.meetingId, outcome }, 'Client-absent nudge armed');
}
