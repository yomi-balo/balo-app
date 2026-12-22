import {
  caseEngagementsRepository,
  caseMissedCallsRepository,
  creditReceivablesRepository,
  creditSessionsRepository,
  expertsRepository,
  meetingRecordingsRepository,
  meetingsRepository,
  transcriptsRepository,
  calendarRepository,
  calendarSubscriptionsRepository,
  engagementChangeOrdersRepository,
  engagementTimeEntriesRepository,
  projectRequestsRepository,
  proposalsRepository,
  reminderWaitsRepository,
  type OpenReceivableAlertRow,
  type AdminAlertFinding,
  type ReminderWaitRow,
} from '@balo/db';
import {
  caseAwaitingReplyTags,
  formatDateTimeShortUtc,
  TRANSCRIPT_SOURCE_WITHHELD_AFTER_MS,
  type AdminAlertDetail,
} from '@balo/shared/admin-alerts';
import { expertHasSignedInToNewBalo } from '@balo/shared/experts';
import { personWithOrgLabel } from '@balo/shared/parties';
import { LIFECYCLE_LOOKBACK_MS } from '@balo/shared/meetings';
import {
  groupReminderWaits,
  PROPOSAL_REVIEW_STALLED_AFTER_MS,
  reminderRecipientZone,
  reminderSequenceKeyPrefix,
  reminderWaitsLastStep,
  reminderWaitsStalled,
  type ReminderWait,
} from '@balo/shared/notifications';
import { changeOrderStaleCutoff, hoursLabel } from '@balo/shared/engagements';
import { businessDaysBetween } from '@balo/shared/timezone';
import { PRESENCE_UNSETTLED_ALERT_MS } from './presence-settlement-timing.js';
import { resolveWebhookBaseUrl } from '../services/calendar/webhook-url.js';
import {
  SUBSCRIPTION_EXPIRY_ALERT_MS,
  SUBSCRIPTION_UNCONFIRMED_GRACE_MS,
} from './calendar-subscription-monitor.js';
import { resolveMeetingTimers } from '../config/meeting-timers.js';
import { formatAudMinor } from '../notifications/channels/templates/credit-format.js';
import { sanitizedErrorMessage } from '../lib/sanitize-error.js';
import { proposalReviewEntities } from '../notifications/sequences/proposal-review.js';

/**
 * BAL-548 / ADR-1055 — the `admin_alerts` FINDER implementations, keyed by the NAME the
 * registry (`@balo/shared/admin-alerts`) holds on each finder-kind's `finder` field.
 * `packages/shared` cannot hold these functions (it imports no db, by rule), so the registry
 * holds a NAME and this module holds the implementation.
 * `packages/db/src/invariants/admin-alert-kinds-have-exactly-one-writer.test.ts` asserts the
 * registry's finder names and this object's keys are EQUAL SETS, both directions.
 */

// ── The finder contract (§B.4.2) ───────────────────────────────────────────

export interface AdminAlertFinderContext {
  readonly now: Date;
  readonly limit: number;
}

export interface AdminAlertFinderOutcome {
  readonly findings: readonly AdminAlertFinding[];
  /** True when the underlying read filled its batch bound — the sweep warns. "No silent caps." */
  readonly batchFilled: boolean;
  /** Set when the kind is deliberately skipped this tick (e.g. the calendar feature gate). */
  readonly skipped?: 'feature_disabled';
}

export type AdminAlertFinder = (ctx: AdminAlertFinderContext) => Promise<AdminAlertFinderOutcome>;

// ── Shared presentation helpers ─────────────────────────────────────────

/** `en-GB`, UTC, short — e.g. `12 Jul 2027`. Presentation only; never touches money/settlement math. */
function formatDateShort(date: Date): string {
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function personName(
  firstName: string | null,
  lastName: string | null,
  fallback = 'An expert'
): string {
  const name = [firstName, lastName].filter((part): part is string => part !== null).join(' ');
  return name.length > 0 ? name : fallback;
}

/** `'Recording failed'` / `'Recording failed at ingest'` — one title-builder for both the
 *  recording and transcript failure finders, avoiding a nested template literal (sonarjs). */
function failedTitle(subject: string, failedStage: string | null): string {
  const stageSuffix = failedStage === null ? '' : ` at ${failedStage}`;
  return `${subject} failed${stageSuffix}`;
}

// ── Per-kind cutoffs (§B.4.2) ────────────────────────────────────────────

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

/** An application submitted minutes ago is not "waiting". */
export const EXPERT_APPLICATION_PENDING_CUTOFF_MS = 2 * MS_PER_HOUR;
/** A receivable opened today is still being auto-settled. */
export const RECEIVABLE_OPEN_CUTOFF_MS = 24 * MS_PER_HOUR;
/** ⚠ MUST NOT DIVERGE from `credit-session-meter-sweep.ts`'s `SETTLED_MISSING_CREDIT_MINUTES`
 *  (60) — R4: this finder calls the SAME read IN ADDITION, and a different cutoff here would
 *  make the two alarms disagree about what "stuck" means for the identical condition. */
export const SESSION_SETTLED_NO_LEDGER_CREDIT_CUTOFF_MS = 60 * MS_PER_MINUTE;
/** Past the ingest retry ladder. */
export const RECORDING_FAILED_CUTOFF_MS = 15 * MS_PER_MINUTE;
/** Past the pipeline retry ladder. */
export const TRANSCRIPT_FAILED_CUTOFF_MS = 15 * MS_PER_MINUTE;
/** A batch job that answers in minutes is not withheld.
 *  BAL-550 — the VALUE is hoisted to `@balo/shared/admin-alerts`'s
 *  `TRANSCRIPT_SOURCE_WITHHELD_AFTER_MS` (one definition for this finder's cutoff and the
 *  capture-health lens's `withheld` chip threshold); this export's NAME and every reference to
 *  it stay untouched (D1). */
export const TRANSCRIPT_CAPTURE_WITHHELD_SOURCE_CUTOFF_MS = TRANSCRIPT_SOURCE_WITHHELD_AFTER_MS;
/** An in-flight booking-time provision (≤ 4 Daily calls, ≤ 40 s) must not flap a row open. */
export const MEETING_UNPROVISIONED_GRACE_MS = 3 * MS_PER_MINUTE;
/** BAL-586 — how long past its `scheduled_end` a still-live meeting waits before it alerts. */
export const MEETING_STRANDED_AFTER_END_MS = 60 * MS_PER_MINUTE;
/**
 * BAL-586 — how long past `overrunStopCeiling` an occupied `in_progress` meeting waits before it
 * alerts: two lifecycle sweeps, so a call the sweep is about to force-stop never alerts.
 */
export const MEETING_STRANDED_PAST_STOP_MS = 10 * MS_PER_MINUTE;
/** BAL-586 — connected minutes past the estimate before a presence session alerts as overrunning. */
export const PRESENCE_OVERRUN_MARGIN_MINUTES = 30;
/** BAL-586 — where the `session.presence_stuck` evidence sends an operator for a refused session. */
export const PRESENCE_SETTLEMENT_EXHAUSTED_RUNBOOK = 'docs/ops/presence-settlement-exhausted.md';

// ── expert.application_pending ──────────────────────────────────────────

async function expertApplicationPending(
  ctx: AdminAlertFinderContext
): Promise<AdminAlertFinderOutcome> {
  const cutoff = new Date(ctx.now.getTime() - EXPERT_APPLICATION_PENDING_CUTOFF_MS);
  const rows = await expertsRepository.listPendingApplicationsForAlerts(cutoff, ctx.limit);
  const batchFilled = rows.length === ctx.limit;

  const findings: AdminAlertFinding[] = rows.map((row) => {
    const name = personName(row.userFirstName, row.userLastName);
    const statusLabel =
      row.applicationStatus === 'under_review' ? 'under review' : 'awaiting review';
    return {
      entityType: 'expert',
      entityId: row.expertProfileId,
      detail: {
        title: `${name} is waiting for an application decision`,
        entityLabel: row.agencyName === null ? name : `${name} @ ${row.agencyName}`,
        evidence: `Application submitted ${formatDateShort(row.submittedAt)} and still ${statusLabel}.`,
        facts: [
          ['Applicant', name],
          ['Agency', row.agencyName ?? 'Independent'],
          ['Status', statusLabel],
          ['Submitted', formatDateShort(row.submittedAt)],
        ],
      },
    };
  });

  return { findings, batchFilled };
}

// ── project.change_order_stale ───────────────────────────────────────────

async function projectChangeOrderStale(
  ctx: AdminAlertFinderContext
): Promise<AdminAlertFinderOutcome> {
  // A weekend `now` is anchored to the Friday before it (same UTC time of day), so the cutoff
  // is five full business days back and the alert never fires on the fourth.
  const cutoff = changeOrderStaleCutoff(ctx.now);
  const rows = await engagementChangeOrdersRepository.listStaleSentForAlerts(cutoff, ctx.limit);
  const batchFilled = rows.length === ctx.limit;

  const findings: AdminAlertFinding[] = rows.map((row) => {
    const person = personName(row.expertFirstName, row.expertLastName);
    const expertLabel = row.agencyName === null ? person : `${person} @ ${row.agencyName}`;
    const projectTitle = row.projectTitle ?? 'Project';
    const waiting = businessDaysBetween(row.sentAt, ctx.now);
    const sentOn = formatDateShort(row.sentAt);
    return {
      entityType: 'engagement',
      entityId: row.engagementId,
      detail: {
        title: `A change is waiting on ${row.clientCompanyName}`,
        entityLabel: `${projectTitle} · ${row.clientCompanyName}`,
        evidence: `${expertLabel} sent it on ${sentOn} — ${String(waiting)} business days without a decision.`,
        facts: [
          ['Client', row.clientCompanyName],
          ['Expert', expertLabel],
          ['Sent', sentOn],
          ['Business days waiting', String(waiting)],
        ],
      },
    };
  });

  return { findings, batchFilled };
}

// ── project.over_estimate ────────────────────────────────────────────────

async function projectOverEstimate(ctx: AdminAlertFinderContext): Promise<AdminAlertFinderOutcome> {
  const rows = await engagementTimeEntriesRepository.listOverEstimateForAlerts(ctx.limit);
  const batchFilled = rows.length === ctx.limit;

  const findings: AdminAlertFinding[] = rows.map((row) => {
    const person = personName(row.expertFirstName, row.expertLastName);
    const expertLabel = row.agencyName === null ? person : `${person} @ ${row.agencyName}`;
    const projectTitle = row.projectTitle ?? 'Project';
    const logged = hoursLabel(row.loggedMinutes);
    const estimate = hoursLabel(row.estimatedMinutes);
    return {
      entityType: 'engagement',
      entityId: row.engagementId,
      detail: {
        title: 'A project has gone over its estimate',
        entityLabel: `${projectTitle} · ${row.clientCompanyName}`,
        evidence: `${expertLabel} has logged ${logged}; the estimate is ${estimate}.`,
        facts: [
          ['Client', row.clientCompanyName],
          ['Expert', expertLabel],
          ['Logged', logged],
          ['Estimate', estimate],
        ],
      },
    };
  });

  return { findings, batchFilled };
}

// ── receivable.open ──────────────────────────────────────────────────────

async function receivableOpen(ctx: AdminAlertFinderContext): Promise<AdminAlertFinderOutcome> {
  const cutoff = new Date(ctx.now.getTime() - RECEIVABLE_OPEN_CUTOFF_MS);
  const rows = await creditReceivablesRepository.listOpen(cutoff, ctx.limit);
  const batchFilled = rows.length === ctx.limit;

  // ⚠ THE ALERT'S GRAIN IS THE COMPANY, NOT THE RECEIVABLE (R5). This read returns one row per
  // receivable; folding into one Finding per company is this finder's job.
  const byCompany = new Map<string, OpenReceivableAlertRow[]>();
  for (const row of rows) {
    const existing = byCompany.get(row.companyId);
    if (existing === undefined) {
      byCompany.set(row.companyId, [row]);
    } else {
      existing.push(row);
    }
  }

  const findings: AdminAlertFinding[] = [...byCompany.entries()].flatMap(
    ([companyId, receivables]) => {
      const [firstReceivable] = receivables;
      if (firstReceivable === undefined) {
        return [];
      }
      const companyName = firstReceivable.companyName;
      const totalMinor = receivables.reduce((sum, r) => sum + r.amountMinor, 0);
      const oldestOpenedAt = receivables.reduce(
        (oldest, r) => (r.openedAt < oldest ? r.openedAt : oldest),
        firstReceivable.openedAt
      );
      // ⚠⚠ A-F8 — the READ is bounded at `ctx.limit` RECEIVABLES, but the FINDING is
      // company-GRAINED (R5): a company whose open receivables straddle the batch cut can have
      // some counted here and the rest silently excluded from this tick's read entirely — so
      // "N open receivables" can UNDERCOUNT. Ordering is deterministic (oldest-first, then id),
      // so a company's rendered count never flaps between ticks — but when the batch filled,
      // treat every count and total in THIS tick as a LOWER BOUND, not an exact figure. The `+`
      // says so; it is deliberately blanket across every company this tick rather than
      // per-company, because cheaply proving any ONE company's set is complete would need a
      // second, unbounded query this finder is not meant to run.
      const countLabel = batchFilled ? `${receivables.length}+` : String(receivables.length);
      const showsPlural = batchFilled || receivables.length > 1;
      const amountLabel = batchFilled
        ? `${formatAudMinor(totalMinor)}+`
        : formatAudMinor(totalMinor);

      return [
        {
          entityType: 'company',
          entityId: companyId,
          detail: {
            title: showsPlural
              ? `${companyName} has ${countLabel} open receivables`
              : `${companyName} has an open receivable`,
            entityLabel: companyName,
            evidence: `${amountLabel} owed across ${countLabel} receivable${showsPlural ? 's' : ''}, oldest opened ${formatDateShort(oldestOpenedAt)}.`,
            facts: [
              ['Amount owed', amountLabel],
              ['Receivable count', countLabel],
              ['Oldest opened', formatDateShort(oldestOpenedAt)],
              ['Receivable ids', receivables.map((r) => r.receivableId).join(', ')],
            ],
          },
        },
      ];
    }
  );

  return { findings, batchFilled };
}

// ── session.settled_no_ledger_credit ────────────────────────────────────

/**
 * R4 — `findSettledMissingLedgerCredit` is ALREADY called by
 * `apps/api/src/jobs/credit-session-meter-sweep.ts:416`
 * (`apps/api/src/invariants/settled-implies-ledger-credit.test.ts:110` asserts that file's
 * source still contains the call). This finder calls it IN ADDITION — that file is left
 * completely untouched.
 */
async function sessionSettledNoLedgerCredit(
  ctx: AdminAlertFinderContext
): Promise<AdminAlertFinderOutcome> {
  const cutoff = new Date(ctx.now.getTime() - SESSION_SETTLED_NO_LEDGER_CREDIT_CUTOFF_MS);
  const sessions = await creditSessionsRepository.findSettledMissingLedgerCredit(cutoff, ctx.limit);
  const batchFilled = sessions.length === ctx.limit;

  const findings: AdminAlertFinding[] = sessions.map((session) => {
    const settledAt = session.settledAt ?? ctx.now;
    const overdraftLabel =
      session.overdraftSettledMinor === null
        ? 'n/a'
        : formatAudMinor(session.overdraftSettledMinor);
    const detail: AdminAlertDetail = {
      title: 'Settled session has no ledger credit',
      entityLabel: `Session settled ${formatDateShort(settledAt)}`,
      evidence:
        'Marked settled but no overdraft_settlement ledger row exists — money may have been ' +
        'charged with nothing recorded against the wallet.',
      facts: [
        ['Wallet', session.walletId],
        ['Company', session.companyId],
        ['Settled', formatDateShort(settledAt)],
        ['Overdraft settled', overdraftLabel],
        ['Stripe PaymentIntent', session.stripePaymentIntentId ?? 'none'],
      ],
      ...(session.meetingId === null ? {} : { targetId: session.meetingId }),
    };
    return { entityType: 'session', entityId: session.id, detail };
  });

  return { findings, batchFilled };
}

// ── recording.failed ─────────────────────────────────────────────────────

async function recordingFailed(ctx: AdminAlertFinderContext): Promise<AdminAlertFinderOutcome> {
  const cutoff = new Date(ctx.now.getTime() - RECORDING_FAILED_CUTOFF_MS);
  const rows = await meetingRecordingsRepository.listFailedSince(cutoff, ctx.limit);
  const batchFilled = rows.length === ctx.limit;

  const findings: AdminAlertFinding[] = rows.map((row) => {
    // ⚠ A-F5 — `failureReason` may echo a raw vendor error body (the `sanitize-error.ts`
    // doctrine: Mux's `invalid_parameters` bodies can echo the offending input, e.g. a live
    // Daily signed access link). Unlike the webhook handlers this doctrine already covers, a
    // permanently-failed row never self-closes, so an unsanitized string here sits in `detail`
    // — a staff-readable but still persisted column — forever.
    const sanitizedFailureReason =
      row.failureReason === null ? null : sanitizedErrorMessage(row.failureReason);
    return {
      entityType: 'recording',
      entityId: row.recordingId,
      detail: {
        title: failedTitle('Recording', row.failedStage),
        entityLabel: `Consultation ${formatDateShort(row.meetingScheduledStart)}`,
        evidence: `${sanitizedFailureReason ?? 'The recording pipeline failed'} — no playable recording exists.`,
        facts: [
          ['Consultation', formatDateShort(row.meetingScheduledStart)],
          ['Failed stage', row.failedStage ?? 'unknown'],
          ['Failure reason', sanitizedFailureReason ?? 'none recorded'],
          ['Daily recording id', row.dailyRecordingId ?? 'none'],
          ['Mux asset id', row.muxAssetId ?? 'none'],
        ],
        targetId: row.meetingId,
      },
    };
  });

  return { findings, batchFilled };
}

// ── transcript.failed ────────────────────────────────────────────────────

async function transcriptFailed(ctx: AdminAlertFinderContext): Promise<AdminAlertFinderOutcome> {
  const cutoff = new Date(ctx.now.getTime() - TRANSCRIPT_FAILED_CUTOFF_MS);
  const rows = await transcriptsRepository.listFailedSince(cutoff, ctx.limit);
  const batchFilled = rows.length === ctx.limit;

  const findings: AdminAlertFinding[] = rows.map((row) => {
    // ⚠ A-F5 — same doctrine as `recordingFailed` above: never persist a raw vendor error body.
    const sanitizedFailureReason =
      row.failureReason === null ? null : sanitizedErrorMessage(row.failureReason);
    return {
      entityType: 'transcript',
      entityId: row.transcriptId,
      detail: {
        title: failedTitle('Transcript', row.failedStage),
        entityLabel: `Consultation ${formatDateShort(row.meetingScheduledStart)}`,
        evidence: `${sanitizedFailureReason ?? 'The transcript pipeline failed'} — the recap will not reach ready.`,
        facts: [
          ['Consultation', formatDateShort(row.meetingScheduledStart)],
          ['Failed stage', row.failedStage ?? 'unknown'],
          ['Failure reason', sanitizedFailureReason ?? 'none recorded'],
        ],
        targetId: row.meetingId,
      },
    };
  });

  return { findings, batchFilled };
}

// ── transcript_capture.withheld_source ──────────────────────────────────

/**
 * R6 — despite the kind's NAME, this is a `meeting_recordings` predicate, not a transcripts
 * one. See `meetingRecordingsRepository.listWithheldTranscriptSourceSince`'s docblock.
 */
async function transcriptCaptureWithheldSource(
  ctx: AdminAlertFinderContext
): Promise<AdminAlertFinderOutcome> {
  const cutoff = new Date(ctx.now.getTime() - TRANSCRIPT_CAPTURE_WITHHELD_SOURCE_CUTOFF_MS);
  const rows = await meetingRecordingsRepository.listWithheldTranscriptSourceSince(
    cutoff,
    ctx.limit
  );
  const batchFilled = rows.length === ctx.limit;

  const findings: AdminAlertFinding[] = rows.map((row) => ({
    entityType: 'recording',
    entityId: row.recordingId,
    detail: {
      title: 'Batch transcription job never answered',
      entityLabel: `Consultation ${formatDateShort(row.meetingScheduledStart)}`,
      evidence:
        'The Daily Batch Processor job was submitted and has not answered — the vendor source ' +
        'is withheld from cleanup and the transcript is stalled.',
      facts: [
        ['Consultation', formatDateShort(row.meetingScheduledStart)],
        ['Transcript job id', row.transcriptJobId ?? 'none'],
        ['Job submitted', formatDateShort(row.transcriptJobSubmittedAt)],
        ['Daily recording id', row.dailyRecordingId ?? 'none'],
      ],
      targetId: row.meetingId,
    },
  }));

  return { findings, batchFilled };
}

// ── calendar.subscription_lapse ─────────────────────────────────────────

type CalendarLapseArm = 'expiring' | 'unconfirmed' | 'unsubscribed';

const ARM_DESCRIPTIONS: Record<CalendarLapseArm, string> = {
  expiring: 'the subscription is expiring soon',
  unconfirmed: 'a created subscription was never confirmed',
  unsubscribed: 'the connection is ACTIVE but has no live subscription at all',
};

const ARM_ORDER: readonly CalendarLapseArm[] = ['expiring', 'unconfirmed', 'unsubscribed'];

function describeArms(arms: ReadonlySet<CalendarLapseArm>): string {
  const ordered = ARM_ORDER.filter((arm) => arms.has(arm));
  return ordered.map((arm) => ARM_DESCRIPTIONS[arm]).join('; ') || 'no arm recorded';
}

/**
 * R5 — three v1 kinds sit on populations an existing cron already sweeps. This finder calls
 * the SAME repository reads INDEPENDENTLY of `calendar-subscription-monitor.ts`; it does not
 * move them, and it does NOT enqueue a reconcile (self-heal stays the monitor's job — a read
 * that writes would violate D3).
 *
 * ⚠⚠ ALL THREE ARMS ARE GATED, NOT JUST THE THIRD — `listActiveConnectionsWithoutSubscription`
 * carries a HARD caller contract ("THE CALLER MUST GATE THIS ARM ON THE FEATURE BEING
 * CONFIGURED"), and gating only that arm would still let the other two alert daily, forever,
 * on a condition self-heal cannot repair while the feature is off — exactly the reasoning
 * `calendar-subscription-monitor.ts`'s own docblock states for gating its whole sweep.
 */
async function calendarSubscriptionLapse(
  ctx: AdminAlertFinderContext
): Promise<AdminAlertFinderOutcome> {
  const featureConfigured = resolveWebhookBaseUrl() !== null;
  if (!featureConfigured) {
    return { findings: [], batchFilled: false, skipped: 'feature_disabled' };
  }

  const nowMs = ctx.now.getTime();
  const expiring = await calendarSubscriptionsRepository.listExpiringBefore(
    new Date(nowMs + SUBSCRIPTION_EXPIRY_ALERT_MS),
    ctx.limit
  );
  const unconfirmed = await calendarSubscriptionsRepository.listUnconfirmedBefore(
    new Date(nowMs - SUBSCRIPTION_UNCONFIRMED_GRACE_MS),
    ctx.limit
  );
  const unsubscribed =
    await calendarSubscriptionsRepository.listActiveConnectionsWithoutSubscription(ctx.limit);

  const batchFilled =
    expiring.length === ctx.limit ||
    unconfirmed.length === ctx.limit ||
    unsubscribed.length === ctx.limit;

  const armsByConnection = new Map<string, Set<CalendarLapseArm>>();
  const addArm = (connectionId: string, arm: CalendarLapseArm): void => {
    const existing = armsByConnection.get(connectionId);
    if (existing === undefined) {
      armsByConnection.set(connectionId, new Set([arm]));
    } else {
      existing.add(arm);
    }
  };
  for (const row of expiring) addArm(row.connectionId, 'expiring');
  for (const row of unconfirmed) addArm(row.connectionId, 'unconfirmed');
  for (const row of unsubscribed) addArm(row.connectionId, 'unsubscribed');

  const connectionIds = [...armsByConnection.keys()];
  const labels = await calendarRepository.listConnectionAlertLabels(connectionIds);

  const findings: AdminAlertFinding[] = connectionIds.flatMap((connectionId) => {
    const label = labels.get(connectionId);
    // ⚠ A connection missing from the hydration is the answer, not an error — it was
    // soft-deleted between the arm's read and this one (a disconnect racing the sweep).
    if (label === undefined) {
      return [];
    }
    const arms = armsByConnection.get(connectionId) ?? new Set<CalendarLapseArm>();
    const name = personName(label.userFirstName, label.userLastName);

    return [
      {
        entityType: 'calendar',
        entityId: connectionId,
        detail: {
          title: `${name}'s ${label.provider} calendar sync needs attention`,
          entityLabel: label.agencyName === null ? name : `${name} @ ${label.agencyName}`,
          evidence: `${describeArms(arms)}.`,
          facts: [
            ['Expert', name],
            ['Agency', label.agencyName ?? 'Independent'],
            ['Provider', label.provider],
            ['Arms', ARM_ORDER.filter((arm) => arms.has(arm)).join(', ')],
            ['Connected since', formatDateShort(label.connectionCreatedAt)],
          ],
        },
      },
    ];
  });

  return { findings, batchFilled };
}

// ── meeting.unprovisioned ────────────────────────────────────────────────

/**
 * BAL-581 — live `scheduled` meetings whose call room is not ready. Calls the SAME repository
 * read as the venue repair producer (`jobs/meeting-venue-repair.ts`), INDEPENDENTLY of it
 * (ADR-1055: a finder never enqueues — self-heal stays the repair job's, exactly the
 * `calendarSubscriptionLapse` precedent above). Rows self-close when the room becomes ready, or
 * when the meeting leaves `scheduled` (cancelled / ended `venue_unavailable`) or its
 * `scheduled_start` falls out of the lookback (past `scheduled_start + missedCallTerminationMs`
 * — the instant the lifecycle sweep ends it) — exactly the registry's `closes` sentence.
 */
async function meetingUnprovisioned(
  ctx: AdminAlertFinderContext
): Promise<AdminAlertFinderOutcome> {
  const timers = resolveMeetingTimers();
  const rows = await meetingsRepository.listUnprovisionedScheduled({
    scheduledStartAfter: new Date(ctx.now.getTime() - timers.missedCallTerminationMs),
    createdBefore: new Date(ctx.now.getTime() - MEETING_UNPROVISIONED_GRACE_MS),
    limit: ctx.limit,
  });
  const batchFilled = rows.length === ctx.limit;

  const findings: AdminAlertFinding[] = rows.map((row) => ({
    entityType: 'meeting',
    entityId: row.meetingId,
    detail: {
      title: 'Meeting has no call room',
      entityLabel: `Meeting ${formatDateTimeShortUtc(row.scheduledStart)}`,
      evidence: row.roomNameStamped
        ? 'A call room is stamped on this meeting but its name does not match the meeting, so nobody can join. The repair job retries booked consultations on a bounded checkpoint schedule until shortly after the start; this row closes once the room is set up or the meeting leaves scheduled.'
        : "The Daily call room was never created, so nobody can join. The repair job retries booked consultations on a bounded checkpoint schedule until shortly after the start; if this row persists, check Sentry and the meeting's context.",
      facts: [
        ['Starts', formatDateTimeShortUtc(row.scheduledStart)],
        ['Booked', formatDateTimeShortUtc(row.createdAt)],
        ['Room', row.roomNameStamped ? 'name mismatch' : 'never created'],
        ['Meeting id', row.meetingId],
      ],
    },
  }));

  return { findings, batchFilled };
}

// ── case.awaiting_expert_reply ────────────────────────────────────────────

/**
 * Two arms over open cases with no call booked. The message arm is a case a client started by
 * message that no expert-side sender has answered; the call arm is a client's unanswered Call now
 * ring that nothing has followed up. Each "open" predicate lives in one repository query shared
 * with the case page's nudge, so this finder and the page cannot disagree. A case in both arms
 * is reported once, as the call (the more specific signal). A row closes itself when the expert
 * (or an agency colleague) replies, a call is booked, or the case closes. Each arm reads
 * `limit + 1` rows so a full batch is detectable without a silent cap.
 */
async function caseAwaitingExpertReply(
  ctx: AdminAlertFinderContext
): Promise<AdminAlertFinderOutcome> {
  const [messageRows, callRows] = await Promise.all([
    caseEngagementsRepository.listAwaitingExpertReplyForAlerts(ctx.limit + 1),
    caseMissedCallsRepository.listOpenForAlerts(ctx.limit + 1),
  ]);
  const batchFilled = messageRows.length > ctx.limit || callRows.length > ctx.limit;

  const callEntries = callRows.slice(0, ctx.limit).map((row) => {
    const expertName = personName(row.expertFirstName, row.expertLastName);
    const clientWho = personWithOrgLabel(
      personName(row.callerFirstName, row.callerLastName, 'A client'),
      row.companyIsPersonal ? null : row.companyName
    );
    const expertWho = personWithOrgLabel(expertName, row.agencyName);
    const finding: AdminAlertFinding = {
      entityType: 'engagement',
      entityId: row.engagementId,
      detail: {
        title: `${clientWho} tried to call ${expertWho}`,
        entityLabel: row.caseTitle,
        evidence: `No answer at ${formatDateTimeShortUtc(row.ringCreatedAt)}${
          row.clientLeftMessage ? ' · left a message' : ''
        }`,
        facts: [
          ['Case', row.caseTitle],
          ['Expert', expertName],
          ['Tried to call', formatDateTimeShortUtc(row.ringCreatedAt)],
        ],
        tags: caseAwaitingReplyTags({
          trigger: 'call',
          expertSignedIn: expertHasSignedInToNewBalo({
            legacyBubbleId: row.expertLegacyBubbleId,
            lastActiveAt: row.expertLastActiveAt,
          }),
          expertHasCalendar: row.expertHasActiveCalendar,
          expertHasVerifiedMobile: row.expertPhoneVerified,
        }),
      },
    };
    return { at: row.ringCreatedAt, finding };
  });
  const callEngagementIds = new Set(callEntries.map((entry) => entry.finding.entityId));

  const messageEntries = messageRows
    .slice(0, ctx.limit)
    .filter((row) => !callEngagementIds.has(row.engagementId))
    .map((row) => {
      const expertName = personName(row.expertFirstName, row.expertLastName);
      const clientName = personName(
        row.clientSenderFirstName,
        row.clientSenderLastName,
        'A client'
      );
      const clientWho = personWithOrgLabel(
        clientName,
        row.companyIsPersonal ? null : row.companyName
      );
      const expertWho = personWithOrgLabel(expertName, row.agencyName);
      const finding: AdminAlertFinding = {
        entityType: 'engagement',
        entityId: row.engagementId,
        detail: {
          title: `${clientWho} messaged ${expertWho}`,
          entityLabel: row.caseTitle,
          evidence: 'Opened a case with a message',
          facts: [
            ['Case', row.caseTitle],
            ['Expert', expertName],
            ['First message', formatDateTimeShortUtc(row.firstClientMessageAt)],
          ],
          tags: caseAwaitingReplyTags({
            expertSignedIn: expertHasSignedInToNewBalo({
              legacyBubbleId: row.expertLegacyBubbleId,
              lastActiveAt: row.expertLastActiveAt,
            }),
            expertHasCalendar: row.expertHasActiveCalendar,
          }),
        },
      };
      return { at: row.firstClientMessageAt, finding };
    });

  const findings = [...callEntries, ...messageEntries]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, ctx.limit)
    .map((entry) => entry.finding);

  return { findings, batchFilled };
}

// ── meeting.stranded ─────────────────────────────────────────────────────

/** `1 participant still shows` / `2 participants still show`, naming observers when present. */
function participantsStillShow(count: number, observers: number): string {
  const subject = count === 1 ? '1 participant' : `${String(count)} participants`;
  const observerWord = observers === 1 ? 'observer' : 'observers';
  const observerNote = observers === 0 ? '' : ` (incl. ${String(observers)} ${observerWord})`;
  return `${subject}${observerNote} ${count === 1 ? 'still shows' : 'still show'}`;
}

/** `1 h 5 min`, `2 h`, `45 min`, `3 days` — a coarse duration for operator prose. */
function humanizeDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / MS_PER_MINUTE));
  const days = Math.floor(totalMinutes / (24 * 60));
  if (days >= 1) return days === 1 ? '1 day' : `${String(days)} days`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${String(minutes)} min`;
  return minutes === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(minutes)} min`;
}

/** The status-specific lead of a stranded meeting's evidence, e.g. `Still in progress 1 h after …`. */
function strandedLead(status: string, overdue: string): string {
  switch (status) {
    case 'scheduled':
      return `Never started and is still marked scheduled ${overdue} after its scheduled end`;
    case 'waiting_for_participants':
      return `Still waiting for participants ${overdue} after its scheduled end`;
    default:
      return `Still in progress ${overdue} after its scheduled end`;
  }
}

/**
 * BAL-586 — meetings still in a live status an hour past their `scheduled_end`. No lookback
 * floor: unlike the lifecycle sweep's in-window batch, a stranded meeting stays visible however
 * old it is, and `Past sweep lookback` tells the operator the meeting has left that in-window batch
 * and is now the lifecycle sweep's stranded arm's, which keeps repairing it. An
 * occupied `in_progress` call additionally waits for the lifecycle sweep's forced stop
 * (`overrunStopCeiling`) plus {@link MEETING_STRANDED_PAST_STOP_MS}, so a call that is legitimately
 * still running never alerts; the repository applies that in SQL. Rows self-close when the
 * meeting ends or is cancelled.
 */
async function meetingStranded(ctx: AdminAlertFinderContext): Promise<AdminAlertFinderOutcome> {
  const timers = resolveMeetingTimers();
  const nowMs = ctx.now.getTime();
  const rows = await meetingsRepository.listStrandedLive({
    scheduledEndBefore: new Date(nowMs - MEETING_STRANDED_AFTER_END_MS),
    liveCeilingBefore: new Date(nowMs - timers.overrunStopGraceMs - MEETING_STRANDED_PAST_STOP_MS),
    limit: ctx.limit,
  });
  const batchFilled = rows.length === ctx.limit;
  const lookbackFloor = nowMs - LIFECYCLE_LOOKBACK_MS;
  const endAction =
    'Until an admin end action exists, the delivering expert or a client principal can end it from the meeting page.';

  const findings: AdminAlertFinding[] = rows.map((row) => {
    const lead = strandedLead(row.status, humanizeDuration(nowMs - row.scheduledEnd.getTime()));
    const occupied = row.openIntervalCount > 0 && row.oldestOpenJoinedAt !== null;
    const observers = row.openIntervalCount - row.openBillableIntervalCount;
    const drawing =
      row.openBillableIntervalCount > 0
        ? ' Any presence session on it is still drawing credit every minute.'
        : '';
    const state = occupied
      ? `${lead}, and ${participantsStillShow(row.openIntervalCount, observers)} as connected (since ${formatDateTimeShortUtc(row.oldestOpenJoinedAt ?? ctx.now)}).${drawing}`
      : `${lead}; nobody is connected and it was never moved to ended.`;
    return {
      entityType: 'meeting',
      entityId: row.meetingId,
      detail: {
        title:
          occupied && row.status === 'in_progress'
            ? 'Live meeting ran past its forced stop'
            : 'Live meeting was never ended',
        entityLabel: `Meeting ${formatDateTimeShortUtc(row.scheduledStart)}`,
        evidence: `${state} ${endAction}`,
        facts: [
          ['Status', row.status],
          [
            'Scheduled (UTC)',
            `${formatDateTimeShortUtc(row.scheduledStart)} to ${formatDateTimeShortUtc(row.scheduledEnd)}`,
          ],
          ['Open presence intervals', String(row.openIntervalCount)],
          ['Past sweep lookback', row.scheduledStart.getTime() < lookbackFloor ? 'yes' : 'no'],
          ['Meeting id', row.meetingId],
        ],
      },
    };
  });

  return { findings, batchFilled };
}

// ── session.presence_stuck ───────────────────────────────────────────────

type PresenceStuckArm = 'overrunning' | 'unsettled';

const PRESENCE_ARM_ORDER: readonly PresenceStuckArm[] = ['overrunning', 'unsettled'];

/**
 * BAL-586 — ONE kind over TWO reads, folded per session (the `calendarSubscriptionLapse`
 * precedent), so a session that overruns and then sits unsettled past its meeting's end keeps ONE
 * row. `findPresenceUnsettled` is ALREADY read by `credit-session-meter-sweep.ts` pass 6
 * (through its filtered sibling); this finder calls the unfiltered read IN ADDITION, and must stay
 * unfiltered so a session the backstop marked exhausted is still alarmed.
 */
async function sessionPresenceStuck(
  ctx: AdminAlertFinderContext
): Promise<AdminAlertFinderOutcome> {
  const [overrunning, unsettled] = await Promise.all([
    creditSessionsRepository.listPresenceOverrunning({
      marginMinutes: PRESENCE_OVERRUN_MARGIN_MINUTES,
      limit: ctx.limit,
    }),
    creditSessionsRepository.findPresenceUnsettled(
      new Date(ctx.now.getTime() - PRESENCE_UNSETTLED_ALERT_MS),
      ctx.limit
    ),
  ]);
  const batchFilled = overrunning.length === ctx.limit || unsettled.length === ctx.limit;

  const armsBySession = new Map<string, Set<PresenceStuckArm>>();
  const addArm = (sessionId: string, arm: PresenceStuckArm): void => {
    const existing = armsBySession.get(sessionId);
    if (existing === undefined) {
      armsBySession.set(sessionId, new Set([arm]));
    } else {
      existing.add(arm);
    }
  };
  for (const row of overrunning) addArm(row.sessionId, 'overrunning');
  for (const row of unsettled) addArm(row.id, 'unsettled');

  const sessionIds = [...armsBySession.keys()];
  const labels = await creditSessionsRepository.listPresenceAlertLabels(sessionIds);

  const findings: AdminAlertFinding[] = sessionIds.flatMap((sessionId) => {
    const label = labels.get(sessionId);
    // A session missing from the hydration was soft-deleted between the reads and this one.
    if (label === undefined) {
      return [];
    }
    const arms = armsBySession.get(sessionId) ?? new Set<PresenceStuckArm>();
    const guard = label.exhaustionGuard ?? 'unknown guard';
    const orderedArms = PRESENCE_ARM_ORDER.filter((arm) => arms.has(arm));
    const armEvidence: Record<PresenceStuckArm, string> = {
      overrunning: `${String(label.connectedMinutes)} connected minutes against an estimate of ${String(label.estimatedMinutes)}`,
      unsettled: `the meeting ended ${label.meetingEndedAt === null ? 'earlier' : formatDateTimeShortUtc(label.meetingEndedAt)} and the session has not settled`,
    };
    const evidence = label.settlementExhausted
      ? `Settlement refused this session permanently (${guard}); the backstop no longer retries it and it needs manual repair — see ${PRESENCE_SETTLEMENT_EXHAUSTED_RUNBOOK}.`
      : orderedArms.map((arm) => armEvidence[arm]).join('; ');

    let title = `${label.companyName}'s consultation is still drawing credit past its estimate`;
    if (label.settlementExhausted) {
      title = `Settlement refused for ${label.companyName}'s consultation`;
    } else if (arms.has('unsettled')) {
      title = `${label.companyName}'s consultation ended but never settled`;
    }

    return [
      {
        entityType: 'session',
        entityId: sessionId,
        targetId: label.meetingId,
        detail: {
          title,
          entityLabel: `${label.companyName} · ${formatDateTimeShortUtc(label.meetingScheduledStart)}`,
          evidence,
          facts: [
            ['Arms', orderedArms.join(', ')],
            ['Company', label.companyName],
            [
              'Minutes drawn / estimated',
              `${String(label.connectedMinutes)} / ${String(label.estimatedMinutes)}`,
            ],
            ['Credit drawn', formatAudMinor(label.creditDrawnMinor)],
            [
              'Meeting',
              `${label.meetingStatus}, ${formatDateTimeShortUtc(label.meetingScheduledStart)}`,
            ],
            ...(label.settlementExhausted ? [['Settlement refused', guard] as const] : []),
          ],
        },
      },
    ];
  });

  return { findings, batchFilled };
}

// ── project.proposal_review_stalled ──────────────────────────────────────

/** Bounds the reminder rows one tick reads; a full read warns through `batchFilled`. */
export const PROPOSAL_REVIEW_STALLED_ROW_LIMIT = 2000;

/** The zone a wait's steps are placed in: its recipient's saved zone, else the platform default. */
function waitRecipientZone(wait: ReminderWait<ReminderWaitRow>): string {
  const [first] = wait.steps.values();
  return reminderRecipientZone(first?.recipient?.timezone);
}

/**
 * Requests still waiting on the client's review whose follow-ups have all gone (sent, skipped or
 * missed) and whose last step was due more than two days ago. The candidate requests come from the sequence's own
 * `proposalReviewEntities`, so a request whose only proposals await changes is never a candidate,
 * and the stalled rule is the shared `reminderWaitsStalled`. Only waits at the request's current
 * anchor count: an older anchor's follow-ups say nothing about this wait. A failed send is
 * also reported by `scheduled_notification.failed`.
 */
async function projectProposalReviewStalled(
  ctx: AdminAlertFinderContext
): Promise<AdminAlertFinderOutcome> {
  const entities = proposalReviewEntities(await proposalsRepository.listReviewCandidates());
  if (entities.length === 0) {
    return { findings: [], batchFilled: false };
  }

  const keyPrefix = reminderSequenceKeyPrefix('proposal_review');
  const earliestAnchor = Math.min(...entities.map((entity) => entity.anchor.getTime()));
  const rows = await reminderWaitsRepository.listRows({
    keyPrefixes: entities.map((entity) => `${keyPrefix}${entity.entityId}:`),
    createdSince: new Date(earliestAnchor),
    limit: PROPOSAL_REVIEW_STALLED_ROW_LIMIT,
  });

  const waitsByRequest = new Map<string, ReminderWait<ReminderWaitRow>[]>();
  for (const wait of groupReminderWaits(rows)) {
    const group = waitsByRequest.get(wait.entityId);
    if (group === undefined) {
      waitsByRequest.set(wait.entityId, [wait]);
    } else {
      group.push(wait);
    }
  }

  const findings: AdminAlertFinding[] = [];
  for (const entity of entities) {
    const anchorIso = entity.anchor.toISOString();
    const current = (waitsByRequest.get(entity.entityId) ?? []).filter(
      (wait) => wait.anchorIso === anchorIso
    );
    const last = reminderWaitsLastStep(current, ctx.now, waitRecipientZone);
    if (
      last === null ||
      !reminderWaitsStalled(current, ctx.now, PROPOSAL_REVIEW_STALLED_AFTER_MS, waitRecipientZone)
    ) {
      continue;
    }
    const [firstWait] = current;
    const [firstRow] = firstWait?.steps.values() ?? [];
    const namedRow = last.row ?? firstRow;
    const requestTitle =
      typeof entity.fresh.title === 'string' ? entity.fresh.title : 'Project request';
    const awaiting =
      typeof entity.fresh.awaitingCount === 'number' ? entity.fresh.awaitingCount : 0;
    const companyName = namedRow?.entity?.companyName ?? null;
    const company = companyName ?? 'the client';
    const person = personName(
      namedRow?.recipient?.firstName ?? null,
      namedRow?.recipient?.lastName ?? null,
      'The client'
    );
    const waitingOn = companyName === null ? person : `${person} @ ${companyName}`;
    findings.push({
      entityType: 'project_request',
      entityId: entity.entityId,
      detail: {
        title: `Proposals are still waiting on ${company}`,
        entityLabel: `${requestTitle} · ${company}`,
        evidence: `No more follow-ups will go to ${waitingOn}. ${String(last.sent)} of ${String(last.total)} were sent; the last was due ${formatDateShort(last.at)}.`,
        facts: [
          ['Client', company],
          ['Waiting on', waitingOn],
          ['Proposals awaiting', String(awaiting)],
          ['Waiting since', formatDateShort(entity.anchor)],
          ['Last follow-up due', formatDateShort(last.at)],
        ],
      },
    });
  }

  return {
    findings: findings.slice(0, ctx.limit),
    batchFilled: findings.length > ctx.limit || rows.length >= PROPOSAL_REVIEW_STALLED_ROW_LIMIT,
  };
}

// ── billing.no_tax_rule ──────────────────────────────────────────────────

/**
 * An accepted request whose billing gate is confirmed but whose tax never locked. There is no
 * cutoff: the lock commits with the gate, so an unlocked row here is already stuck. It closes
 * itself once the lock lands or the request leaves `accepted`.
 */
async function billingNoTaxRule(ctx: AdminAlertFinderContext): Promise<AdminAlertFinderOutcome> {
  const rows = await projectRequestsRepository.listTaxLockBlockedForAlerts(ctx.limit);
  const batchFilled = rows.length === ctx.limit;

  const findings: AdminAlertFinding[] = rows.map((row) => ({
    entityType: 'project_request',
    entityId: row.requestId,
    detail: {
      title: 'Upfront invoice held: no tax rule applies',
      entityLabel: `${row.title} · ${row.companyName}`,
      evidence: `Billing details confirmed ${formatDateShort(row.clientBillingConfirmedAt)} so the tax can't lock. Check the tax rules and the client's billing details, then use Try again on the request.`,
      facts: [
        ['Client', row.companyName],
        ['Billing country', row.billingCountryCode ?? 'Not on file'],
        ['Billing confirmed', formatDateShort(row.clientBillingConfirmedAt)],
      ],
    },
  }));

  return { findings, batchFilled };
}

// ── The registry ─────────────────────────────────────────────────────────

/**
 * ⚠ THE KEYS OF THIS RECORD ARE THE `finder` STRINGS IN `ADMIN_ALERT_KINDS`, AND NOTHING ELSE.
 * `packages/db/src/invariants/admin-alert-kinds-have-exactly-one-writer.test.ts` asserts the
 * two sets are EQUAL in both directions, so a renamed finder or an orphaned implementation
 * fails CI rather than throwing at 03:00 on a Sunday.
 */
export const ADMIN_ALERT_FINDERS: Readonly<Record<string, AdminAlertFinder>> = {
  expertApplicationPending,
  projectChangeOrderStale,
  projectOverEstimate,
  receivableOpen,
  sessionSettledNoLedgerCredit,
  recordingFailed,
  transcriptFailed,
  transcriptCaptureWithheldSource,
  calendarSubscriptionLapse,
  meetingUnprovisioned,
  meetingStranded,
  sessionPresenceStuck,
  projectProposalReviewStalled,
  caseAwaitingExpertReply,
  billingNoTaxRule,
};
