import { randomUUID } from 'node:crypto';
import { meetingRingsRepository, scheduledNotificationsRepository } from '@balo/db';
import { CALL_NOW_MESSAGE_WINDOW_MS } from '@balo/shared/meetings';
import { createLogger } from '@balo/shared/logging';
import type { RuleContext } from '../engine/rules.js';
import type { CallMissedEmailDuePayload } from '../events.js';
import { cancelScheduledNotification, scheduleNotification } from './schedule.js';
import type { ScheduledRecheck } from './rechecks.js';

const log = createLogger('call-missed-email');

/**
 * BAL-652 — the delayed missed-call EMAIL. The bell item is immediate (a `call.no_answer` rule);
 * only the email waits, so a burst of missed rings from one person folds into one message and a
 * callback inside the window cancels it.
 *
 * ⚠ `first_wins` on a key naming only the (caller, callee) pair: the window is anchored on the
 * FIRST missed ring and later misses fold into the same promise. The recheck rebuilds the count,
 * the latest case and the latest instant from live state at fire time.
 *
 * ⚠ THE RECHECK IS THE AUTHORITY, NOT THE KEY. The dedup folds on `status = 'pending'` only, so
 * between a claim and its terminal mark a second promise can be inserted; the guard is what keeps
 * a stale or already-answered miss from sending.
 */

/** Dedup + cancel handle: one pending promise per (caller, callee). */
export function callMissedKey(callerUserId: string, calleeUserId: string): string {
  return `call-missed:${callerUserId}:${calleeUserId}`;
}

/**
 * BAL-707 — dedup + cancel handle for the immediate email that quotes a client's message: one per
 * message. The digest reads the same key (`CALL_MISSED_MESSAGE_KEY_PREFIX`) to leave that message
 * out, so the row doubles as the durable "already emailed" marker.
 */
export const CALL_MISSED_MESSAGE_KEY_PREFIX = 'call-missed-message:';

/** One pending guard per ring: only the first flagged message of a ring gets the immediate email. */
export function callMissedRingGuardKey(ringId: string): string {
  return `call-missed-ring:${ringId}`;
}

export function callMissedMessageKey(messageId: string): string {
  return `${CALL_MISSED_MESSAGE_KEY_PREFIX}${messageId}`;
}

/** The collapse window: ten minutes from the first missed ring. */
export const CALL_MISSED_EMAIL_DELAY_MS = 10 * 60 * 1000;

/** The registry key under which {@link callMissedEmailRecheck} is registered. */
export const CALL_MISSED_EMAIL_RECHECK = 'call_missed_email';

/** A string field off an untyped payload, or `undefined`. */
function readString(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** `'client'`/`'expert'` off an untyped payload, or `undefined`. */
function readSide(payload: Record<string, unknown>): 'client' | 'expert' | undefined {
  const side = payload.callerSide;
  return side === 'client' || side === 'expert' ? side : undefined;
}

/**
 * Schedule the email promise from one `call.no_answer` event. Malformed → a warn and nothing
 * scheduled. Called by the worker's follow-up hook after the immediate rules have dispatched.
 */
export async function scheduleMissedCallEmailFromContext(ctx: RuleContext): Promise<void> {
  const callerUserId = readString(ctx.payload, 'callerUserId');
  const calleeUserId = readString(ctx.payload, 'calleeUserId');
  const engagementId = readString(ctx.payload, 'engagementId');
  const startedAt = readString(ctx.payload, 'startedAt');
  const callerSide = readSide(ctx.payload);

  if (
    callerUserId === undefined ||
    calleeUserId === undefined ||
    engagementId === undefined ||
    startedAt === undefined ||
    callerSide === undefined
  ) {
    log.warn(
      { event: ctx.event, ringId: ctx.payload.ringId },
      'Missed-call email not scheduled — incomplete ring payload'
    );
    return;
  }

  const payload: CallMissedEmailDuePayload = {
    // An occurrence id minted per promise, NOT the (caller, callee) pair: a pair-stable value would
    // collide with its own earlier send in the shared queue's completed set and drop a later email.
    // `first_wins` discards the uuid of a folded schedule, so there is one uuid per row.
    correlationId: randomUUID(),
    callerUserId,
    calleeUserId,
    callerSide,
    engagementId,
    firstMissedAtIso: startedAt,
    lastMissedAtIso: startedAt,
    missedCount: 1,
  };

  const { outcome } = await scheduleNotification('call.missed_email_due', payload, {
    key: callMissedKey(callerUserId, calleeUserId),
    delayMs: CALL_MISSED_EMAIL_DELAY_MS,
    mode: 'first_wins',
    recheck: CALL_MISSED_EMAIL_RECHECK,
  });

  log.info({ callerUserId, calleeUserId, outcome }, 'Missed-call email scheduled');
}

/**
 * THE FIRE-TIME GUARD. Skips when the call connected in either direction, when the callee chose
 * "Not now", when a ring between the pair is still live, or when no unanswered ring remains in the
 * window; otherwise it publishes with the live count, the latest missed ring's case, caller side
 * and instant.
 *
 * ⚠ A LIVE RING HANDS THE EMAIL TO THAT RING'S OUTCOME. Mailing "you missed a call" while the
 * pair is ringing again would be wrong, so the recheck skips (`ring_live`) and the skip frees the
 * pending slot. If that ring ends unanswered its own `call.no_answer` schedules a fresh email; if
 * it connects, the drop-on-connect rule above holds; if it is declined, the "Not now" rule holds.
 * TWO ACCEPTED LOSSES: the fresh email counts misses from the new ring only, and a live ring that
 * ends `stopped` (the caller hangs up, or the room can't be provisioned) schedules nothing, so the
 * earlier miss gets no email. Its bell item from `call.no_answer` still records it.
 */
export const callMissedEmailRecheck: ScheduledRecheck = async (row) => {
  if (row.payload.ringMessageGuard === true) {
    return { publish: false, reason: 'ring_message_guard' };
  }
  const callerUserId = readString(row.payload, 'callerUserId');
  const calleeUserId = readString(row.payload, 'calleeUserId');
  const firstMissedAtIso = readString(row.payload, 'firstMissedAtIso');
  const since = firstMissedAtIso === undefined ? undefined : new Date(firstMissedAtIso);
  if (
    callerUserId === undefined ||
    calleeUserId === undefined ||
    since === undefined ||
    Number.isNaN(since.getTime())
  ) {
    return { publish: false, reason: 'malformed_payload' };
  }

  const summary = await meetingRingsRepository.summarizeMissedCallWindow({
    callerUserId,
    calleeUserId,
    since,
    now: new Date(),
  });

  if (summary.connectedSince) {
    return { publish: false, reason: 'connected_before_send' };
  }
  if (summary.calleeDeclinedSince) {
    return { publish: false, reason: 'declined_before_send' };
  }
  if (summary.liveRingBetween) {
    return { publish: false, reason: 'ring_live' };
  }
  if (summary.unansweredCount === 0 || summary.latestUnanswered === null) {
    return { publish: false, reason: 'no_missed_ring' };
  }

  return {
    publish: true,
    payload: {
      // ⚠ SPREAD FIRST — it carries `correlationId`, which the tick re-validates because the
      // publisher derives the BullMQ jobId from it.
      ...row.payload,
      missedCount: summary.unansweredCount,
      // The message path keeps its own ring's case, so the quote sits under the right title.
      ...(typeof row.payload.leftMessageId === 'string'
        ? {}
        : {
            engagementId: summary.latestUnanswered.engagementId,
            callerSide: summary.latestUnanswered.callerSide,
          }),
      lastMissedAtIso: summary.latestUnanswered.createdAt.toISOString(),
    },
  };
};

/** `sent`: the quoted email is scheduled. `fallback`: nothing scheduled for this message. */
export type MissedCallMessageEmailResult = 'sent' | 'fallback';

export interface SendMissedCallEmailWithMessageInput {
  readonly ringId: string;
  readonly messageId: string;
}

/**
 * BAL-707 — a client left a message from an unanswered ring's end card. Swaps the 10-minute
 * missed-call email for one that goes out on the next per-minute tick and quotes the message.
 *
 * Only a still-`unanswered` ring with a client caller qualifies, and only the FIRST flagged
 * message of a ring: a ring-scoped `first_wins` guard row makes that atomic, so repeat or parallel
 * posts return `fallback`. The pending 10-minute promise is cancelled and its earliest anchor
 * carried over, so the email's count and time still reflect the first miss.
 * ⚠ The caller still schedules the digest either way. While the quoted email is pending, claimed
 * or published, its row excludes the message from the digest; if that email is skipped or fails
 * the row stops excluding, so the digest then covers the message. A throw here is a `fallback`.
 */
export async function sendMissedCallEmailWithMessage(
  input: SendMissedCallEmailWithMessageInput
): Promise<MissedCallMessageEmailResult> {
  try {
    return await scheduleMissedCallMessageEmail(input);
  } catch (error) {
    log.error(
      {
        ringId: input.ringId,
        messageId: input.messageId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'Missed-call message email failed — falling back to the digest'
    );
    return 'fallback';
  }
}

async function scheduleMissedCallMessageEmail(
  input: SendMissedCallEmailWithMessageInput
): Promise<MissedCallMessageEmailResult> {
  const ring = await meetingRingsRepository.findById(input.ringId);
  if (ring?.status !== 'unanswered' || ring.callerSide !== 'client') {
    log.info(
      { ringId: input.ringId, messageId: input.messageId, reason: 'ring_not_unanswered_client' },
      'Missed-call message email not scheduled — falling back to the digest'
    );
    return 'fallback';
  }

  const guard = await scheduleNotification(
    'call.missed_email_due',
    {
      correlationId: randomUUID(),
      callerUserId: ring.callerUserId,
      calleeUserId: ring.calleeUserId,
      callerSide: 'client',
      engagementId: ring.engagementId,
      firstMissedAtIso: ring.createdAt.toISOString(),
      lastMissedAtIso: ring.createdAt.toISOString(),
      missedCount: 1,
      ringMessageGuard: true,
    },
    {
      key: callMissedRingGuardKey(input.ringId),
      at: new Date(Date.now() + CALL_NOW_MESSAGE_WINDOW_MS + 60_000),
      mode: 'first_wins',
      recheck: CALL_MISSED_EMAIL_RECHECK,
    }
  );
  if (guard.outcome !== 'scheduled') {
    log.info(
      { ringId: input.ringId, messageId: input.messageId, reason: 'ring_already_emailed' },
      'Missed-call message email not scheduled — falling back to the digest'
    );
    return 'fallback';
  }

  const pendingKey = callMissedKey(ring.callerUserId, ring.calleeUserId);
  const rows = await scheduledNotificationsRepository.findByDedupeKey(pendingKey);
  const pending = rows.find((row) => row.status === 'pending');
  const pendingFirst =
    pending === undefined ? undefined : readString(pending.payload, 'firstMissedAtIso');
  const pendingFirstAt = pendingFirst === undefined ? undefined : new Date(pendingFirst);
  const firstMissedAt =
    pendingFirstAt !== undefined &&
    !Number.isNaN(pendingFirstAt.getTime()) &&
    pendingFirstAt < ring.createdAt
      ? pendingFirstAt
      : ring.createdAt;

  await cancelScheduledNotification(pendingKey);

  const payload: CallMissedEmailDuePayload = {
    correlationId: randomUUID(),
    callerUserId: ring.callerUserId,
    calleeUserId: ring.calleeUserId,
    callerSide: 'client',
    engagementId: ring.engagementId,
    firstMissedAtIso: firstMissedAt.toISOString(),
    lastMissedAtIso: ring.createdAt.toISOString(),
    missedCount: 1,
    leftMessageId: input.messageId,
  };
  const { outcome } = await scheduleNotification('call.missed_email_due', payload, {
    key: callMissedMessageKey(input.messageId),
    at: new Date(),
    mode: 'first_wins',
    recheck: CALL_MISSED_EMAIL_RECHECK,
  });

  log.info(
    { ringId: input.ringId, messageId: input.messageId, outcome },
    'Missed-call message email scheduled'
  );
  return 'sent';
}
