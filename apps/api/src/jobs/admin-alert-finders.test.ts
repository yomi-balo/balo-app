import { describe, it, expect, beforeEach, vi } from 'vitest';
import { businessDaysBetween } from '@balo/shared/timezone';
import { reminderSequenceKey } from '@balo/shared/notifications';

/**
 * BAL-548 / ADR-1055 — unit coverage per finder: the cutoff arithmetic, `batchFilled` when the
 * read fills its bound, the produced Finding's grain, and — for `calendarSubscriptionLapse` —
 * the feature gate and the three-arm dedup.
 */

const {
  mockListPendingApplicationsForAlerts,
  mockListOpen,
  mockFindSettledMissingLedgerCredit,
  mockListFailedSinceRecordings,
  mockListWithheldTranscriptSourceSince,
  mockListFailedSinceTranscripts,
  mockListExpiringBefore,
  mockListUnconfirmedBefore,
  mockListActiveConnectionsWithoutSubscription,
  mockListConnectionAlertLabels,
  mockListUnprovisionedScheduled,
  mockListStrandedLive,
  mockListPresenceOverrunning,
  mockFindPresenceUnsettled,
  mockListPresenceAlertLabels,
  mockListStaleSentForAlerts,
  mockListOverEstimateForAlerts,
  mockListReviewCandidates,
  mockListReminderWaitRows,
  mockListAwaitingExpertReplyForAlerts,
  mockListOpenMissedCallsForAlerts,
  mockListTaxLockBlockedForAlerts,
} = vi.hoisted(() => ({
  mockListPendingApplicationsForAlerts: vi.fn(),
  mockListOpen: vi.fn(),
  mockFindSettledMissingLedgerCredit: vi.fn(),
  mockListFailedSinceRecordings: vi.fn(),
  mockListWithheldTranscriptSourceSince: vi.fn(),
  mockListFailedSinceTranscripts: vi.fn(),
  mockListExpiringBefore: vi.fn(),
  mockListUnconfirmedBefore: vi.fn(),
  mockListActiveConnectionsWithoutSubscription: vi.fn(),
  mockListConnectionAlertLabels: vi.fn(),
  mockListUnprovisionedScheduled: vi.fn(),
  mockListStrandedLive: vi.fn(),
  mockListPresenceOverrunning: vi.fn(),
  mockFindPresenceUnsettled: vi.fn(),
  mockListPresenceAlertLabels: vi.fn(),
  mockListStaleSentForAlerts: vi.fn(),
  mockListOverEstimateForAlerts: vi.fn(),
  mockListReviewCandidates: vi.fn(),
  mockListReminderWaitRows: vi.fn(),
  mockListAwaitingExpertReplyForAlerts: vi.fn(),
  mockListOpenMissedCallsForAlerts: vi.fn(),
  mockListTaxLockBlockedForAlerts: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  caseEngagementsRepository: {
    listAwaitingExpertReplyForAlerts: mockListAwaitingExpertReplyForAlerts,
  },
  caseMissedCallsRepository: { listOpenForAlerts: mockListOpenMissedCallsForAlerts },
  projectRequestsRepository: { listTaxLockBlockedForAlerts: mockListTaxLockBlockedForAlerts },
  proposalsRepository: { listReviewCandidates: mockListReviewCandidates },
  reminderWaitsRepository: { listRows: mockListReminderWaitRows },
  clientPartyRecipientsRepository: { bookerStillParticipatesInCompany: vi.fn() },
  engagementChangeOrdersRepository: { listStaleSentForAlerts: mockListStaleSentForAlerts },
  engagementTimeEntriesRepository: { listOverEstimateForAlerts: mockListOverEstimateForAlerts },
  expertsRepository: { listPendingApplicationsForAlerts: mockListPendingApplicationsForAlerts },
  creditReceivablesRepository: { listOpen: mockListOpen },
  creditSessionsRepository: {
    findSettledMissingLedgerCredit: mockFindSettledMissingLedgerCredit,
    listPresenceOverrunning: mockListPresenceOverrunning,
    findPresenceUnsettled: mockFindPresenceUnsettled,
    listPresenceAlertLabels: mockListPresenceAlertLabels,
  },
  meetingRecordingsRepository: {
    listFailedSince: mockListFailedSinceRecordings,
    listWithheldTranscriptSourceSince: mockListWithheldTranscriptSourceSince,
  },
  meetingsRepository: {
    listUnprovisionedScheduled: mockListUnprovisionedScheduled,
    listStrandedLive: mockListStrandedLive,
  },
  transcriptsRepository: { listFailedSince: mockListFailedSinceTranscripts },
  calendarRepository: { listConnectionAlertLabels: mockListConnectionAlertLabels },
  calendarSubscriptionsRepository: {
    listExpiringBefore: mockListExpiringBefore,
    listUnconfirmedBefore: mockListUnconfirmedBefore,
    listActiveConnectionsWithoutSubscription: mockListActiveConnectionsWithoutSubscription,
  },
}));

// Mocked so importing this module does not pull in `./calendar-subscription-monitor.js`'s own
// transitive chain (bullmq, redis, queue, the notification publisher) — this suite is about
// the FINDER's own logic, and `calendar-subscription-monitor.test.ts` already covers that
// module. Only the two coupled threshold constants are needed here.
vi.mock('./calendar-subscription-monitor.js', () => ({
  SUBSCRIPTION_EXPIRY_ALERT_MS: 48 * 60 * 60 * 1000,
  SUBSCRIPTION_UNCONFIRMED_GRACE_MS: 2 * 60 * 60 * 1000,
}));

// BAL-581 — a fixed timer set, so this suite's cutoff maths does not depend on env/default
// drift; `resolveMeetingTimers` itself is covered by `meeting-timers.test.ts`.
vi.mock('../config/meeting-timers.js', () => ({
  resolveMeetingTimers: () => ({
    expertAbsentAlertMs: 5 * 60_000,
    missedCallTerminationMs: 10 * 60_000,
    clientAbsentNudgeMs: 5 * 60_000,
    noShowFloorMs: 15 * 60_000,
    idleEndEmptyMs: 5 * 60_000,
    overrunStopGraceMs: 30 * 60_000,
  }),
}));

import {
  ADMIN_ALERT_FINDERS,
  EXPERT_APPLICATION_PENDING_CUTOFF_MS,
  RECEIVABLE_OPEN_CUTOFF_MS,
  SESSION_SETTLED_NO_LEDGER_CREDIT_CUTOFF_MS,
  RECORDING_FAILED_CUTOFF_MS,
  TRANSCRIPT_FAILED_CUTOFF_MS,
  TRANSCRIPT_CAPTURE_WITHHELD_SOURCE_CUTOFF_MS,
  MEETING_UNPROVISIONED_GRACE_MS,
  MEETING_STRANDED_AFTER_END_MS,
  MEETING_STRANDED_PAST_STOP_MS,
  PRESENCE_OVERRUN_MARGIN_MINUTES,
  PRESENCE_SETTLEMENT_EXHAUSTED_RUNBOOK,
} from './admin-alert-finders.js';
import { PRESENCE_UNSETTLED_ALERT_MS } from './presence-settlement-timing.js';

const NOW = new Date('2026-09-08T12:00:00.000Z');
const LIMIT = 200;

beforeEach(() => {
  vi.clearAllMocks();
  mockListPendingApplicationsForAlerts.mockResolvedValue([]);
  mockListOpen.mockResolvedValue([]);
  mockFindSettledMissingLedgerCredit.mockResolvedValue([]);
  mockListFailedSinceRecordings.mockResolvedValue([]);
  mockListWithheldTranscriptSourceSince.mockResolvedValue([]);
  mockListFailedSinceTranscripts.mockResolvedValue([]);
  mockListExpiringBefore.mockResolvedValue([]);
  mockListUnconfirmedBefore.mockResolvedValue([]);
  mockListActiveConnectionsWithoutSubscription.mockResolvedValue([]);
  mockListConnectionAlertLabels.mockResolvedValue(new Map());
  mockListUnprovisionedScheduled.mockResolvedValue([]);
  mockListAwaitingExpertReplyForAlerts.mockResolvedValue([]);
  mockListOpenMissedCallsForAlerts.mockResolvedValue([]);
  mockListStrandedLive.mockResolvedValue([]);
  mockListPresenceOverrunning.mockResolvedValue([]);
  mockFindPresenceUnsettled.mockResolvedValue([]);
  mockListPresenceAlertLabels.mockResolvedValue(new Map());
  delete process.env.APIROC_WEBHOOK_BASE_URL;
});

describe('expertApplicationPending', () => {
  it('passes the documented cutoff and reports batchFilled when the read fills its limit', async () => {
    mockListPendingApplicationsForAlerts.mockResolvedValue(
      Array.from({ length: LIMIT }, (_, i) => ({
        expertProfileId: `expert_${i}`,
        userFirstName: 'Priya',
        userLastName: 'Nair',
        agencyName: 'CloudPeak',
        submittedAt: NOW,
        applicationStatus: 'submitted',
      }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.expertApplicationPending({ now: NOW, limit: LIMIT });

    expect(mockListPendingApplicationsForAlerts).toHaveBeenCalledWith(
      new Date(NOW.getTime() - EXPERT_APPLICATION_PENDING_CUTOFF_MS),
      LIMIT
    );
    expect(outcome.batchFilled).toBe(true);
    expect(outcome.findings).toHaveLength(LIMIT);
  });

  it('produces an expert-grained finding with a non-empty title/evidence', async () => {
    mockListPendingApplicationsForAlerts.mockResolvedValue([
      {
        expertProfileId: 'expert_1',
        userFirstName: 'Priya',
        userLastName: 'Nair',
        agencyName: 'CloudPeak',
        submittedAt: NOW,
        applicationStatus: 'under_review',
      },
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.expertApplicationPending({ now: NOW, limit: LIMIT });

    expect(outcome.findings).toHaveLength(1);
    const [finding] = outcome.findings;
    expect(finding?.entityType).toBe('expert');
    expect(finding?.entityId).toBe('expert_1');
    expect(finding?.detail.title.length).toBeGreaterThan(0);
    expect(finding?.detail.evidence.length).toBeGreaterThan(0);
    expect(finding?.detail.entityLabel).toContain('CloudPeak');
  });
});

describe('receivableOpen', () => {
  it('passes the documented cutoff', async () => {
    await ADMIN_ALERT_FINDERS.receivableOpen({ now: NOW, limit: LIMIT });
    expect(mockListOpen).toHaveBeenCalledWith(
      new Date(NOW.getTime() - RECEIVABLE_OPEN_CUTOFF_MS),
      LIMIT
    );
  });

  it('folds multiple receivables for the same company into ONE company-grained finding', async () => {
    mockListOpen.mockResolvedValue([
      {
        receivableId: 'r1',
        companyId: 'company_1',
        companyName: 'Northwind Industrial',
        amountMinor: 5000,
        reason: 'settlement_declined',
        openedAt: new Date('2026-09-01T00:00:00.000Z'),
        lastDunningAt: null,
        stripePaymentIntentId: null,
      },
      {
        receivableId: 'r2',
        companyId: 'company_1',
        companyName: 'Northwind Industrial',
        amountMinor: 1240,
        reason: 'settlement_declined',
        openedAt: new Date('2026-09-03T00:00:00.000Z'),
        lastDunningAt: null,
        stripePaymentIntentId: null,
      },
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.receivableOpen({ now: NOW, limit: LIMIT });

    expect(outcome.findings).toHaveLength(1);
    const [finding] = outcome.findings;
    expect(finding?.entityType).toBe('company');
    expect(finding?.entityId).toBe('company_1');
    expect(finding?.detail.evidence).toContain('A$62.40');
  });

  it('reports batchFilled when the read fills its limit', async () => {
    mockListOpen.mockResolvedValue(
      Array.from({ length: LIMIT }, (_, i) => ({
        receivableId: `r${i}`,
        companyId: `company_${i}`,
        companyName: 'Co',
        amountMinor: 100,
        reason: 'settlement_declined',
        openedAt: NOW,
        lastDunningAt: null,
        stripePaymentIntentId: null,
      }))
    );
    const outcome = await ADMIN_ALERT_FINDERS.receivableOpen({ now: NOW, limit: LIMIT });
    expect(outcome.batchFilled).toBe(true);
  });

  it('A-F8: marks the count and total as a LOWER BOUND ("+") when the batch filled — even for a company with one row', async () => {
    mockListOpen.mockResolvedValue(
      Array.from({ length: LIMIT }, (_, i) => ({
        receivableId: `r${i}`,
        companyId: `company_${i}`,
        companyName: 'Co',
        amountMinor: 100,
        reason: 'settlement_declined',
        openedAt: NOW,
        lastDunningAt: null,
        stripePaymentIntentId: null,
      }))
    );
    const outcome = await ADMIN_ALERT_FINDERS.receivableOpen({ now: NOW, limit: LIMIT });
    const [finding] = outcome.findings;
    // Each company here has exactly ONE receivable, which would normally render the
    // singular "has an open receivable" — batchFilled overrides that to the "1+" form,
    // because a truncated read cannot vouch that this company's set is complete either.
    expect(finding?.detail.title).toContain('1+ open receivables');
    expect(finding?.detail.evidence).toContain('A$1.00+ owed across 1+ receivable');
    const countFact = finding?.detail.facts.find(([label]) => label === 'Receivable count');
    expect(countFact?.[1]).toBe('1+');
  });

  it('does NOT mark the count as a lower bound when the batch did not fill', async () => {
    mockListOpen.mockResolvedValue([
      {
        receivableId: 'r1',
        companyId: 'company_1',
        companyName: 'Northwind Industrial',
        amountMinor: 5000,
        reason: 'settlement_declined',
        openedAt: NOW,
        lastDunningAt: null,
        stripePaymentIntentId: null,
      },
    ]);
    const outcome = await ADMIN_ALERT_FINDERS.receivableOpen({ now: NOW, limit: LIMIT });
    const [finding] = outcome.findings;
    expect(finding?.detail.title).toBe('Northwind Industrial has an open receivable');
    expect(finding?.detail.title).not.toContain('+');
    const countFact = finding?.detail.facts.find(([label]) => label === 'Receivable count');
    expect(countFact?.[1]).toBe('1');
  });
});

describe('sessionSettledNoLedgerCredit', () => {
  it('passes the documented cutoff — MUST match credit-session-meter-sweep.ts (60 minutes)', async () => {
    await ADMIN_ALERT_FINDERS.sessionSettledNoLedgerCredit({ now: NOW, limit: LIMIT });
    expect(SESSION_SETTLED_NO_LEDGER_CREDIT_CUTOFF_MS).toBe(60 * 60 * 1000);
    expect(mockFindSettledMissingLedgerCredit).toHaveBeenCalledWith(
      new Date(NOW.getTime() - SESSION_SETTLED_NO_LEDGER_CREDIT_CUTOFF_MS),
      LIMIT
    );
  });

  it('produces a session-grained finding carrying the meeting id as targetId', async () => {
    mockFindSettledMissingLedgerCredit.mockResolvedValue([
      {
        id: 'session_1',
        walletId: 'wallet_1',
        companyId: 'company_1',
        settledAt: NOW,
        overdraftSettledMinor: 1200,
        stripePaymentIntentId: 'pi_1',
        meetingId: 'meeting_1',
      },
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.sessionSettledNoLedgerCredit({
      now: NOW,
      limit: LIMIT,
    });

    const [finding] = outcome.findings;
    expect(finding?.entityType).toBe('session');
    expect(finding?.entityId).toBe('session_1');
    expect(finding?.detail.targetId).toBe('meeting_1');
  });
});

describe('recordingFailed', () => {
  it('passes the documented cutoff and carries the meeting id as targetId', async () => {
    mockListFailedSinceRecordings.mockResolvedValue([
      {
        recordingId: 'rec_1',
        meetingId: 'meeting_1',
        meetingScheduledStart: NOW,
        failedStage: 'ingest',
        failureReason: 'timeout',
        dailyRecordingId: null,
        muxAssetId: null,
        createdAt: NOW,
        captureEndedAt: null,
      },
    ]);
    const outcome = await ADMIN_ALERT_FINDERS.recordingFailed({ now: NOW, limit: LIMIT });
    expect(mockListFailedSinceRecordings).toHaveBeenCalledWith(
      new Date(NOW.getTime() - RECORDING_FAILED_CUTOFF_MS),
      LIMIT
    );
    const [finding] = outcome.findings;
    expect(finding?.entityType).toBe('recording');
    expect(finding?.entityId).toBe('rec_1');
    expect(finding?.detail.targetId).toBe('meeting_1');
  });

  it('A-F5: sanitizes a URL-shaped failureReason before it reaches evidence/facts', async () => {
    mockListFailedSinceRecordings.mockResolvedValue([
      {
        recordingId: 'rec_2',
        meetingId: 'meeting_2',
        meetingScheduledStart: NOW,
        failedStage: 'ingest',
        failureReason: '400 {"invalid_parameters":["https://daily.co/secret-token?x=1"]}',
        dailyRecordingId: null,
        muxAssetId: null,
        createdAt: NOW,
        captureEndedAt: null,
      },
    ]);
    const outcome = await ADMIN_ALERT_FINDERS.recordingFailed({ now: NOW, limit: LIMIT });
    const [finding] = outcome.findings;
    expect(finding?.detail.evidence).not.toContain('https://daily.co/secret-token');
    expect(finding?.detail.evidence).toContain('[redacted-url]');
    const failureReasonFact = finding?.detail.facts.find(([label]) => label === 'Failure reason');
    expect(failureReasonFact?.[1]).not.toContain('https://daily.co/secret-token');
    expect(failureReasonFact?.[1]).toContain('[redacted-url]');
  });
});

describe('transcriptFailed', () => {
  it('passes the documented cutoff and carries the meeting id as targetId', async () => {
    mockListFailedSinceTranscripts.mockResolvedValue([
      {
        transcriptId: 'transcript_1',
        meetingId: 'meeting_1',
        meetingScheduledStart: NOW,
        failedStage: 'diarize',
        failureReason: 'vendor 500',
        createdAt: NOW,
      },
    ]);
    const outcome = await ADMIN_ALERT_FINDERS.transcriptFailed({ now: NOW, limit: LIMIT });
    expect(mockListFailedSinceTranscripts).toHaveBeenCalledWith(
      new Date(NOW.getTime() - TRANSCRIPT_FAILED_CUTOFF_MS),
      LIMIT
    );
    const [finding] = outcome.findings;
    expect(finding?.entityType).toBe('transcript');
    expect(finding?.entityId).toBe('transcript_1');
    expect(finding?.detail.targetId).toBe('meeting_1');
  });

  it('A-F5: sanitizes a URL-shaped failureReason before it reaches evidence/facts', async () => {
    mockListFailedSinceTranscripts.mockResolvedValue([
      {
        transcriptId: 'transcript_2',
        meetingId: 'meeting_2',
        meetingScheduledStart: NOW,
        failedStage: 'diarize',
        failureReason: '400 {"invalid_parameters":["https://daily.co/secret-token?x=1"]}',
        createdAt: NOW,
      },
    ]);
    const outcome = await ADMIN_ALERT_FINDERS.transcriptFailed({ now: NOW, limit: LIMIT });
    const [finding] = outcome.findings;
    expect(finding?.detail.evidence).not.toContain('https://daily.co/secret-token');
    expect(finding?.detail.evidence).toContain('[redacted-url]');
    const failureReasonFact = finding?.detail.facts.find(([label]) => label === 'Failure reason');
    expect(failureReasonFact?.[1]).not.toContain('https://daily.co/secret-token');
    expect(failureReasonFact?.[1]).toContain('[redacted-url]');
  });
});

describe('transcriptCaptureWithheldSource', () => {
  it('passes the documented 24h cutoff and carries the meeting id as targetId', async () => {
    mockListWithheldTranscriptSourceSince.mockResolvedValue([
      {
        recordingId: 'rec_1',
        meetingId: 'meeting_1',
        meetingScheduledStart: NOW,
        transcriptJobId: 'job_1',
        transcriptJobSubmittedAt: NOW,
        dailyRecordingId: null,
        readyAt: null,
      },
    ]);
    const outcome = await ADMIN_ALERT_FINDERS.transcriptCaptureWithheldSource({
      now: NOW,
      limit: LIMIT,
    });
    expect(mockListWithheldTranscriptSourceSince).toHaveBeenCalledWith(
      new Date(NOW.getTime() - TRANSCRIPT_CAPTURE_WITHHELD_SOURCE_CUTOFF_MS),
      LIMIT
    );
    const [finding] = outcome.findings;
    expect(finding?.entityType).toBe('recording');
    expect(finding?.detail.targetId).toBe('meeting_1');
  });
});

describe('calendarSubscriptionLapse', () => {
  it('is skipped with zero repository calls when APIROC_WEBHOOK_BASE_URL is unset', async () => {
    const outcome = await ADMIN_ALERT_FINDERS.calendarSubscriptionLapse({ now: NOW, limit: LIMIT });
    expect(outcome.skipped).toBe('feature_disabled');
    expect(outcome.findings).toEqual([]);
    expect(mockListExpiringBefore).not.toHaveBeenCalled();
    expect(mockListUnconfirmedBefore).not.toHaveBeenCalled();
    expect(mockListActiveConnectionsWithoutSubscription).not.toHaveBeenCalled();
    expect(mockListConnectionAlertLabels).not.toHaveBeenCalled();
  });

  it('dedups a connection hit by multiple arms into ONE finding', async () => {
    process.env.APIROC_WEBHOOK_BASE_URL = 'https://api.balo.expert';
    mockListExpiringBefore.mockResolvedValue([{ connectionId: 'conn_1' }]);
    mockListUnconfirmedBefore.mockResolvedValue([{ connectionId: 'conn_1' }]);
    mockListActiveConnectionsWithoutSubscription.mockResolvedValue([]);
    mockListConnectionAlertLabels.mockResolvedValue(
      new Map([
        [
          'conn_1',
          {
            connectionId: 'conn_1',
            expertProfileId: 'expert_1',
            userFirstName: 'Marcus',
            userLastName: 'Lee',
            agencyName: null,
            provider: 'google',
            connectionCreatedAt: NOW,
          },
        ],
      ])
    );

    const outcome = await ADMIN_ALERT_FINDERS.calendarSubscriptionLapse({ now: NOW, limit: LIMIT });

    expect(outcome.findings).toHaveLength(1);
    const [finding] = outcome.findings;
    expect(finding?.entityType).toBe('calendar');
    expect(finding?.entityId).toBe('conn_1');
    expect(finding?.detail.evidence).toContain('expiring');
    expect(finding?.detail.evidence).toContain('never confirmed');
  });

  it('drops a connection missing from the hydration Map without throwing', async () => {
    process.env.APIROC_WEBHOOK_BASE_URL = 'https://api.balo.expert';
    mockListExpiringBefore.mockResolvedValue([{ connectionId: 'conn_gone' }]);
    mockListConnectionAlertLabels.mockResolvedValue(new Map());

    const outcome = await ADMIN_ALERT_FINDERS.calendarSubscriptionLapse({ now: NOW, limit: LIMIT });
    expect(outcome.findings).toEqual([]);
  });

  it('reports batchFilled when any arm fills its limit', async () => {
    process.env.APIROC_WEBHOOK_BASE_URL = 'https://api.balo.expert';
    mockListExpiringBefore.mockResolvedValue(
      Array.from({ length: LIMIT }, (_, i) => ({ connectionId: `conn_${i}` }))
    );
    const outcome = await ADMIN_ALERT_FINDERS.calendarSubscriptionLapse({ now: NOW, limit: LIMIT });
    expect(outcome.batchFilled).toBe(true);
  });
});

/**
 * BAL-581 — the SAME bounded read the venue repair producer uses, called INDEPENDENTLY (a
 * finder never enqueues, ADR-1055 — the `calendarSubscriptionLapse` precedent above).
 */
describe('meetingUnprovisioned', () => {
  it('passes scheduledStartAfter = now − missedCallTerminationMs, createdBefore = now − the grace, and the limit', async () => {
    await ADMIN_ALERT_FINDERS.meetingUnprovisioned({ now: NOW, limit: LIMIT });

    expect(mockListUnprovisionedScheduled).toHaveBeenCalledWith({
      scheduledStartAfter: new Date(NOW.getTime() - 10 * 60_000),
      createdBefore: new Date(NOW.getTime() - MEETING_UNPROVISIONED_GRACE_MS),
      limit: LIMIT,
    });
  });

  it('maps a room that was never created', async () => {
    mockListUnprovisionedScheduled.mockResolvedValue([
      { meetingId: 'meeting_1', scheduledStart: NOW, createdAt: NOW, roomNameStamped: false },
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.meetingUnprovisioned({ now: NOW, limit: LIMIT });

    expect(outcome.findings).toHaveLength(1);
    const [finding] = outcome.findings;
    expect(finding?.entityType).toBe('meeting');
    expect(finding?.entityId).toBe('meeting_1');
    expect(finding?.detail.evidence).toContain('never created');
    expect(finding?.detail.facts).toHaveLength(4);
    expect(finding?.detail.facts.find(([label]) => label === 'Room')?.[1]).toBe('never created');
  });

  it('maps a stamped-but-MISMATCHED room name distinctly from a never-created one', async () => {
    mockListUnprovisionedScheduled.mockResolvedValue([
      { meetingId: 'meeting_2', scheduledStart: NOW, createdAt: NOW, roomNameStamped: true },
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.meetingUnprovisioned({ now: NOW, limit: LIMIT });

    const [finding] = outcome.findings;
    expect(finding?.detail.evidence).toContain('name does not match');
    expect(finding?.detail.facts.find(([label]) => label === 'Room')?.[1]).toBe('name mismatch');
  });

  it('reports batchFilled at the limit', async () => {
    mockListUnprovisionedScheduled.mockResolvedValue(
      Array.from({ length: LIMIT }, (_, i) => ({
        meetingId: `meeting_${i}`,
        scheduledStart: NOW,
        createdAt: NOW,
        roomNameStamped: false,
      }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.meetingUnprovisioned({ now: NOW, limit: LIMIT });

    expect(outcome.batchFilled).toBe(true);
  });

  it('carries no join URL and no room name — not in the row by construction', async () => {
    mockListUnprovisionedScheduled.mockResolvedValue([
      { meetingId: 'meeting_1', scheduledStart: NOW, createdAt: NOW, roomNameStamped: false },
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.meetingUnprovisioned({ now: NOW, limit: LIMIT });

    const [finding] = outcome.findings;
    const values = finding?.detail.facts.map(([, value]) => value).join(' ') ?? '';
    expect(values).not.toContain('daily.co');
    expect(values).not.toContain('balo-');
  });
});

describe('meetingStranded', () => {
  const strandedRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    meetingId: 'm1',
    status: 'in_progress',
    scheduledStart: new Date('2026-09-08T09:00:00.000Z'),
    scheduledEnd: new Date('2026-09-08T10:00:00.000Z'),
    openIntervalCount: 2,
    openBillableIntervalCount: 2,
    oldestOpenJoinedAt: new Date('2026-09-08T09:05:00.000Z'),
    ...overrides,
  });
  const emptyRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
    strandedRow({
      openIntervalCount: 0,
      openBillableIntervalCount: 0,
      oldestOpenJoinedAt: null,
      ...overrides,
    });

  async function evidenceOf(row: Record<string, unknown>): Promise<string | undefined> {
    mockListStrandedLive.mockResolvedValue([row]);
    const { findings } = await ADMIN_ALERT_FINDERS.meetingStranded({ now: NOW, limit: LIMIT });
    return findings[0]?.detail.evidence;
  }

  it('passes the end cutoff and the forced-stop ceiling cutoff, and reports batchFilled at the limit', async () => {
    mockListStrandedLive.mockResolvedValue(
      Array.from({ length: LIMIT }, (_, i) => strandedRow({ meetingId: `m${i}` }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.meetingStranded({ now: NOW, limit: LIMIT });

    // The mocked timers carry overrunStopGraceMs = 30 min.
    expect(mockListStrandedLive).toHaveBeenCalledWith({
      scheduledEndBefore: new Date(NOW.getTime() - MEETING_STRANDED_AFTER_END_MS),
      liveCeilingBefore: new Date(NOW.getTime() - 30 * 60_000 - MEETING_STRANDED_PAST_STOP_MS),
      limit: LIMIT,
    });
    expect(MEETING_STRANDED_AFTER_END_MS).toBe(60 * 60_000);
    expect(MEETING_STRANDED_PAST_STOP_MS).toBe(10 * 60_000);
    expect(PRESENCE_OVERRUN_MARGIN_MINUTES).toBe(30);
    expect(PRESENCE_UNSETTLED_ALERT_MS).toBe(30 * 60_000);
    expect(outcome.batchFilled).toBe(true);
    expect(outcome.findings).toHaveLength(LIMIT);
  });

  it('produces no findings for an empty read', async () => {
    const outcome = await ADMIN_ALERT_FINDERS.meetingStranded({ now: NOW, limit: LIMIT });
    expect(outcome.findings).toEqual([]);
    expect(outcome.batchFilled).toBe(false);
  });

  it('an occupied in_progress meeting is a forced-stop overrun that is still drawing credit', async () => {
    mockListStrandedLive.mockResolvedValue([strandedRow()]);
    const [finding] = (await ADMIN_ALERT_FINDERS.meetingStranded({ now: NOW, limit: LIMIT }))
      .findings;

    expect(finding).toMatchObject({ entityType: 'meeting', entityId: 'm1' });
    expect(finding?.detail.title).toBe('Live meeting ran past its forced stop');
    expect(finding?.detail.evidence).toContain('Still in progress 2 h after its scheduled end');
    expect(finding?.detail.evidence).toContain('2 participants still show as connected');
    expect(finding?.detail.evidence).toContain('still drawing credit every minute');
    expect(finding?.detail.evidence).toContain('Until an admin end action exists');
    expect(finding?.detail.facts).toContainEqual(['Open presence intervals', '2']);
    expect(finding?.detail.facts).toContainEqual(['Past sweep lookback', 'no']);
  });

  it('words each status by what it is, with a humanized overdue duration', async () => {
    expect(await evidenceOf(emptyRow({ status: 'scheduled' }))).toContain(
      'Never started and is still marked scheduled 2 h after its scheduled end; nobody is connected'
    );
    expect(await evidenceOf(emptyRow({ status: 'waiting_for_participants' }))).toContain(
      'Still waiting for participants 2 h after its scheduled end'
    );
    expect(
      await evidenceOf(
        emptyRow({
          scheduledStart: new Date('2026-09-05T09:00:00.000Z'),
          scheduledEnd: new Date('2026-09-05T10:00:00.000Z'),
        })
      )
    ).toContain('Still in progress 3 days after its scheduled end');
    expect(
      await evidenceOf(emptyRow({ scheduledEnd: new Date('2026-09-08T10:55:00.000Z') }))
    ).toContain('Still in progress 1 h 5 min after its scheduled end');
  });

  it('an unoccupied meeting keeps the never-ended title and says nobody is connected', async () => {
    mockListStrandedLive.mockResolvedValue([emptyRow()]);
    const [finding] = (await ADMIN_ALERT_FINDERS.meetingStranded({ now: NOW, limit: LIMIT }))
      .findings;
    expect(finding?.detail.title).toBe('Live meeting was never ended');
    expect(finding?.detail.evidence).toContain('nobody is connected');
    expect(finding?.detail.evidence).not.toContain('drawing credit');
    expect(finding?.detail.evidence).toContain('Until an admin end action exists');
  });

  it('a past-lookback start is flagged', async () => {
    mockListStrandedLive.mockResolvedValue([
      emptyRow({
        scheduledStart: new Date('2026-09-05T09:00:00.000Z'),
        scheduledEnd: new Date('2026-09-05T10:00:00.000Z'),
      }),
    ]);
    const { findings } = await ADMIN_ALERT_FINDERS.meetingStranded({ now: NOW, limit: LIMIT });
    expect(findings[0]?.detail.facts).toContainEqual(['Past sweep lookback', 'yes']);
  });

  it('agrees singular subject and verb', async () => {
    const evidence = await evidenceOf(
      strandedRow({ openIntervalCount: 1, openBillableIntervalCount: 1 })
    );
    expect(evidence).toContain('1 participant still shows as connected');
  });

  it('names observers and drops the credit claim when only observers are connected', async () => {
    const mixed = await evidenceOf(
      strandedRow({ openIntervalCount: 3, openBillableIntervalCount: 1 })
    );
    expect(mixed).toContain('3 participants (incl. 2 observers) still show as connected');
    expect(mixed).toContain('still drawing credit every minute');

    const observersOnly = await evidenceOf(
      strandedRow({ openIntervalCount: 1, openBillableIntervalCount: 0 })
    );
    expect(observersOnly).toContain('1 participant (incl. 1 observer) still shows as connected');
    expect(observersOnly).not.toContain('drawing credit');
  });
});

describe('sessionPresenceStuck', () => {
  const label = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    sessionId: 's1',
    meetingId: 'm1',
    companyName: 'Northwind',
    connectedMinutes: 100,
    estimatedMinutes: 60,
    meetingScheduledStart: new Date('2026-09-08T09:00:00.000Z'),
    meetingStatus: 'in_progress',
    meetingEndedAt: null,
    creditDrawnMinor: 12_000,
    settlementExhausted: false,
    exhaustionGuard: null,
    ...overrides,
  });
  const overrunRow = {
    sessionId: 's1',
    meetingId: 'm1',
    connectedMinutes: 100,
    estimatedMinutes: 60,
  };
  const unsettledRow = { id: 's1' };

  it('passes the margin and the unsettled cutoff, and reports batchFilled when either arm fills', async () => {
    mockListPresenceOverrunning.mockResolvedValue([]);
    mockFindPresenceUnsettled.mockResolvedValue(
      Array.from({ length: LIMIT }, (_, i) => ({ id: `s${i}` }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.sessionPresenceStuck({ now: NOW, limit: LIMIT });

    expect(mockListPresenceOverrunning).toHaveBeenCalledWith({
      marginMinutes: PRESENCE_OVERRUN_MARGIN_MINUTES,
      limit: LIMIT,
    });
    expect(mockFindPresenceUnsettled).toHaveBeenCalledWith(
      new Date(NOW.getTime() - PRESENCE_UNSETTLED_ALERT_MS),
      LIMIT
    );
    expect(outcome.batchFilled).toBe(true);

    mockFindPresenceUnsettled.mockResolvedValue([]);
    mockListPresenceOverrunning.mockResolvedValue(
      Array.from({ length: LIMIT }, (_, i) => ({ ...overrunRow, sessionId: `s${i}` }))
    );
    expect(
      (await ADMIN_ALERT_FINDERS.sessionPresenceStuck({ now: NOW, limit: LIMIT })).batchFilled
    ).toBe(true);

    mockListPresenceOverrunning.mockResolvedValue([overrunRow]);
    expect(
      (await ADMIN_ALERT_FINDERS.sessionPresenceStuck({ now: NOW, limit: LIMIT })).batchFilled
    ).toBe(false);
  });

  it('produces one finding with the same entityId for the overrunning arm alone and for both arms', async () => {
    mockListPresenceOverrunning.mockResolvedValue([overrunRow]);
    mockListPresenceAlertLabels.mockResolvedValue(new Map([['s1', label()]]));
    const overrunOnly = await ADMIN_ALERT_FINDERS.sessionPresenceStuck({ now: NOW, limit: LIMIT });

    mockFindPresenceUnsettled.mockResolvedValue([unsettledRow]);
    mockListPresenceAlertLabels.mockResolvedValue(
      new Map([
        [
          's1',
          label({ meetingStatus: 'ended', meetingEndedAt: new Date('2026-09-08T10:00:00.000Z') }),
        ],
      ])
    );
    const both = await ADMIN_ALERT_FINDERS.sessionPresenceStuck({ now: NOW, limit: LIMIT });

    expect(overrunOnly.findings).toHaveLength(1);
    expect(both.findings).toHaveLength(1);
    expect(both.findings[0]?.entityId).toBe(overrunOnly.findings[0]?.entityId);
    expect(mockListPresenceAlertLabels).toHaveBeenLastCalledWith(['s1']);
    expect(overrunOnly.findings[0]?.detail.title).toBe(
      "Northwind's consultation is still drawing credit past its estimate"
    );
    expect(overrunOnly.findings[0]?.detail.evidence).toBe(
      '100 connected minutes against an estimate of 60'
    );
    expect(both.findings[0]?.detail.title).toBe("Northwind's consultation ended but never settled");
    expect(both.findings[0]?.detail.evidence).toContain(
      '100 connected minutes against an estimate of 60; the meeting ended'
    );
    expect(both.findings[0]).toMatchObject({ entityType: 'session', targetId: 'm1' });
    expect(both.findings[0]?.detail.facts).toContainEqual(['Arms', 'overrunning, unsettled']);
    expect(both.findings[0]?.detail.facts).toContainEqual(['Credit drawn', 'A$120.00']);
  });

  it('drops a session missing from the label hydration', async () => {
    mockListPresenceOverrunning.mockResolvedValue([overrunRow]);
    const outcome = await ADMIN_ALERT_FINDERS.sessionPresenceStuck({ now: NOW, limit: LIMIT });
    expect(outcome.findings).toEqual([]);
  });

  it('a refused session carries the guard and the runbook path', async () => {
    mockFindPresenceUnsettled.mockResolvedValue([unsettledRow]);
    mockListPresenceAlertLabels.mockResolvedValue(
      new Map([
        [
          's1',
          label({
            settlementExhausted: true,
            exhaustionGuard: 'figure_exceeds_bound',
            meetingStatus: 'ended',
            meetingEndedAt: new Date('2026-09-08T10:00:00.000Z'),
          }),
        ],
      ])
    );
    const [finding] = (await ADMIN_ALERT_FINDERS.sessionPresenceStuck({ now: NOW, limit: LIMIT }))
      .findings;

    expect(finding?.detail.title).toBe("Settlement refused for Northwind's consultation");
    expect(finding?.detail.evidence).toContain('refused this session permanently');
    expect(finding?.detail.evidence).toContain('figure_exceeds_bound');
    expect(finding?.detail.evidence).toContain(PRESENCE_SETTLEMENT_EXHAUSTED_RUNBOOK);
    expect(finding?.detail.facts).toContainEqual(['Settlement refused', 'figure_exceeds_bound']);
  });

  it('an unmarked session mentions neither refusal nor the runbook', async () => {
    mockListPresenceOverrunning.mockResolvedValue([overrunRow]);
    mockListPresenceAlertLabels.mockResolvedValue(new Map([['s1', label()]]));
    const [finding] = (await ADMIN_ALERT_FINDERS.sessionPresenceStuck({ now: NOW, limit: LIMIT }))
      .findings;

    expect(finding?.detail.evidence).not.toContain('refused');
    expect(finding?.detail.evidence).not.toContain(PRESENCE_SETTLEMENT_EXHAUSTED_RUNBOOK);
    expect(finding?.detail.facts.map(([key]) => key)).not.toContain('Settlement refused');
  });

  it('falls back to an unknown guard when the marker carries none', async () => {
    mockFindPresenceUnsettled.mockResolvedValue([unsettledRow]);
    mockListPresenceAlertLabels.mockResolvedValue(
      new Map([['s1', label({ settlementExhausted: true, exhaustionGuard: null })]])
    );
    const [finding] = (await ADMIN_ALERT_FINDERS.sessionPresenceStuck({ now: NOW, limit: LIMIT }))
      .findings;
    expect(finding?.detail.evidence).toContain('unknown guard');
    expect(finding?.detail.facts).toContainEqual(['Settlement refused', 'unknown guard']);
  });
});

describe('projectChangeOrderStale', () => {
  const STALE_NOW = new Date('2026-09-09T12:00:00.000Z'); // Wednesday
  const row = {
    engagementId: 'eng_1',
    changeOrderId: 'co_1',
    sentAt: new Date('2026-09-02T09:00:00.000Z'), // Wednesday, 5 business days earlier
    projectTitle: 'CPQ implementation',
    clientCompanyName: 'Northwind',
    expertFirstName: 'Priya',
    expertLastName: 'Nair',
    agencyName: 'CloudPeak',
  };

  it('reads with the five-business-day cutoff and reports batchFilled at the limit', async () => {
    mockListStaleSentForAlerts.mockResolvedValue(
      Array.from({ length: LIMIT }, (_, i) => ({ ...row, engagementId: `eng_${i}` }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.projectChangeOrderStale({
      now: STALE_NOW,
      limit: LIMIT,
    });

    expect(mockListStaleSentForAlerts).toHaveBeenCalledWith(
      new Date('2026-09-02T12:00:00.000Z'),
      LIMIT
    );
    expect(outcome.batchFilled).toBe(true);
    expect(outcome.findings).toHaveLength(LIMIT);
  });

  it.each([
    ['Saturday', '2026-09-12T12:00:00.000Z'],
    ['Sunday', '2026-09-13T12:00:00.000Z'],
  ])('anchors a %s now to the prior Friday so 4 days is never stale', async (_label, nowIso) => {
    mockListStaleSentForAlerts.mockResolvedValue([]);
    const now = new Date(nowIso);

    await ADMIN_ALERT_FINDERS.projectChangeOrderStale({ now, limit: LIMIT });

    const cutoff: unknown = mockListStaleSentForAlerts.mock.calls[0]?.[0];
    if (!(cutoff instanceof Date)) throw new Error('cutoff was not passed');
    expect(cutoff).toEqual(new Date('2026-09-04T12:00:00.000Z'));
    const fourDaysAgo = new Date('2026-09-07T09:00:00.000Z'); // Monday
    const fiveDaysAgo = new Date('2026-09-04T09:00:00.000Z'); // Friday
    expect(fourDaysAgo.getTime()).toBeGreaterThan(cutoff.getTime());
    expect(fiveDaysAgo.getTime()).toBeLessThanOrEqual(cutoff.getTime());
    expect(businessDaysBetween(fiveDaysAgo, now)).toBe(5);
    expect(businessDaysBetween(fourDaysAgo, now)).toBe(4);
  });

  it('produces an engagement-grained finding with party names and no amounts', async () => {
    mockListStaleSentForAlerts.mockResolvedValue([row]);

    const outcome = await ADMIN_ALERT_FINDERS.projectChangeOrderStale({
      now: STALE_NOW,
      limit: LIMIT,
    });

    expect(outcome.batchFilled).toBe(false);
    expect(outcome.findings).toEqual([
      {
        entityType: 'engagement',
        entityId: 'eng_1',
        detail: {
          title: 'A change is waiting on Northwind',
          entityLabel: 'CPQ implementation · Northwind',
          evidence:
            'Priya Nair @ CloudPeak sent it on 2 Sept 2026 — 5 business days without a decision.',
          facts: [
            ['Client', 'Northwind'],
            ['Expert', 'Priya Nair @ CloudPeak'],
            ['Sent', '2 Sept 2026'],
            ['Business days waiting', '5'],
          ],
        },
      },
    ]);
  });

  it('falls back for an independent expert, a deleted expert and a missing title', async () => {
    mockListStaleSentForAlerts.mockResolvedValue([
      {
        ...row,
        agencyName: null,
        expertFirstName: null,
        expertLastName: null,
        projectTitle: null,
      },
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.projectChangeOrderStale({
      now: STALE_NOW,
      limit: LIMIT,
    });

    const [finding] = outcome.findings;
    expect(finding?.detail.entityLabel).toBe('Project · Northwind');
    expect(finding?.detail.facts).toContainEqual(['Expert', 'An expert']);
  });
});

describe('projectOverEstimate', () => {
  const row = {
    engagementId: 'eng_1',
    projectTitle: 'CPQ implementation',
    clientCompanyName: 'Northwind',
    expertFirstName: 'Priya',
    expertLastName: 'Nair',
    agencyName: 'CloudPeak',
    loggedMinutes: 510,
    estimatedMinutes: 480,
  };

  it('reads with the limit and reports batchFilled at the limit', async () => {
    mockListOverEstimateForAlerts.mockResolvedValue(
      Array.from({ length: LIMIT }, (_, i) => ({ ...row, engagementId: `eng_${i}` }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.projectOverEstimate({ now: NOW, limit: LIMIT });

    expect(mockListOverEstimateForAlerts).toHaveBeenCalledWith(LIMIT);
    expect(outcome.batchFilled).toBe(true);
  });

  it('produces an engagement-grained finding with hours only', async () => {
    mockListOverEstimateForAlerts.mockResolvedValue([row]);

    const outcome = await ADMIN_ALERT_FINDERS.projectOverEstimate({ now: NOW, limit: LIMIT });

    expect(outcome.batchFilled).toBe(false);
    expect(outcome.findings).toEqual([
      {
        entityType: 'engagement',
        entityId: 'eng_1',
        detail: {
          title: 'A project has gone over its estimate',
          entityLabel: 'CPQ implementation · Northwind',
          evidence: 'Priya Nair @ CloudPeak has logged 8.5 hrs; the estimate is 8 hrs.',
          facts: [
            ['Client', 'Northwind'],
            ['Expert', 'Priya Nair @ CloudPeak'],
            ['Logged', '8.5 hrs'],
            ['Estimate', '8 hrs'],
          ],
        },
      },
    ]);
    expect(JSON.stringify(outcome.findings)).not.toMatch(/\$|A\$|AUD/);
  });

  it('falls back for an independent expert and a missing title', async () => {
    mockListOverEstimateForAlerts.mockResolvedValue([
      { ...row, agencyName: null, projectTitle: null },
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.projectOverEstimate({ now: NOW, limit: LIMIT });

    expect(outcome.findings[0]?.detail.entityLabel).toBe('Project · Northwind');
    expect(outcome.findings[0]?.detail.facts).toContainEqual(['Expert', 'Priya Nair']);
  });
});

describe('projectProposalReviewStalled', () => {
  const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
  const USER_ID = '22222222-2222-4222-8222-222222222222';
  const ANCHOR = new Date('2026-08-24T00:00:00.000Z');
  const STEPS = ['day_2', 'day_5', 'day_9'] as const;
  const DAY_MS = 86_400_000;

  function candidate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      projectRequestId: REQUEST_ID,
      companyId: 'co-1',
      createdByUserId: USER_ID,
      title: 'CRM rollout',
      relationshipId: 'rel-1',
      relationshipStatus: 'proposal_submitted',
      proposalStatus: 'submitted',
      submittedAt: ANCHOR,
      ...overrides,
    };
  }

  function reminderRow(
    step: string,
    overrides: Record<string, unknown> = {}
  ): Record<string, unknown> {
    return {
      id: `row-${step}`,
      dedupeKey: reminderSequenceKey({
        sequenceId: 'proposal_review',
        entityId: REQUEST_ID,
        stepKey: step,
        userId: USER_ID,
        anchorIso: ANCHOR.toISOString(),
      }),
      event: 'project.proposal_review_reminder',
      status: 'published',
      scheduledFor: ANCHOR,
      publishedAt: new Date(NOW.getTime() - 3 * DAY_MS),
      skipReason: null,
      lastError: null,
      attempts: 1,
      createdAt: ANCHOR,
      updatedAt: ANCHOR,
      payload: {},
      recipient: { firstName: 'Dana', lastName: 'Lee', timezone: null },
      entity: { title: 'CRM rollout', companyName: 'Northwind', agencyName: null },
      ...overrides,
    };
  }

  const allPublished = (): Record<string, unknown>[] => STEPS.map((step) => reminderRow(step));

  beforeEach(() => {
    mockListReviewCandidates.mockResolvedValue([candidate()]);
    mockListReminderWaitRows.mockResolvedValue(allPublished());
  });

  it('raises one finding on the request when every follow-up went out more than two days ago', async () => {
    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.batchFilled).toBe(false);
    expect(outcome.findings).toEqual([
      {
        entityType: 'project_request',
        entityId: REQUEST_ID,
        detail: {
          title: 'Proposals are still waiting on Northwind',
          entityLabel: 'CRM rollout · Northwind',
          evidence:
            'No more follow-ups will go to Dana Lee @ Northwind. 3 of 3 were sent; the last was due 5 Sept 2026.',
          facts: [
            ['Client', 'Northwind'],
            ['Waiting on', 'Dana Lee @ Northwind'],
            ['Proposals awaiting', '1'],
            ['Waiting since', '24 Aug 2026'],
            ['Last follow-up due', '5 Sept 2026'],
          ],
        },
      },
    ]);
    expect(outcome.findings[0]?.detail).not.toHaveProperty('money');
  });

  it('raises the finding when every follow-up was skipped and none was sent', async () => {
    const dueAt = new Date(NOW.getTime() - 3 * DAY_MS);
    mockListReminderWaitRows.mockResolvedValue(
      STEPS.map((step) =>
        reminderRow(step, {
          status: 'skipped',
          skipReason: 'over_daily_limit',
          publishedAt: null,
          scheduledFor: dueAt,
        })
      )
    );

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.findings[0]?.detail.evidence).toBe(
      'No more follow-ups will go to Dana Lee @ Northwind. 0 of 3 were sent; the last was due 5 Sept 2026.'
    );
    expect(outcome.findings[0]?.detail.facts).toContainEqual([
      'Waiting on',
      'Dana Lee @ Northwind',
    ]);
    expect(outcome.findings[0]?.detail.facts).toContainEqual(['Last follow-up due', '5 Sept 2026']);
  });

  it('counts a mix of sent and skipped steps against every step', async () => {
    const dueAt = new Date(NOW.getTime() - 3 * DAY_MS);
    mockListReminderWaitRows.mockResolvedValue([
      reminderRow('day_2', { publishedAt: new Date(NOW.getTime() - 9 * DAY_MS) }),
      reminderRow('day_5', {
        status: 'skipped',
        skipReason: 'anchor_moved',
        publishedAt: null,
        scheduledFor: dueAt,
      }),
      reminderRow('day_9', {
        status: 'skipped',
        skipReason: 'over_daily_limit',
        publishedAt: null,
        scheduledFor: dueAt,
      }),
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.findings[0]?.detail.evidence).toBe(
      'No more follow-ups will go to Dana Lee @ Northwind. 1 of 3 were sent; the last was due 5 Sept 2026.'
    );
  });

  it('reads one key prefix per request, back to the earliest anchor', async () => {
    await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({ now: NOW, limit: LIMIT });

    expect(mockListReminderWaitRows).toHaveBeenCalledWith({
      keyPrefixes: [`seq:proposal_review:${REQUEST_ID}:`],
      createdSince: ANCHOR,
      limit: 2000,
    });
  });

  it('reads nothing when no request awaits review', async () => {
    mockListReviewCandidates.mockResolvedValue([]);

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome).toEqual({ findings: [], batchFilled: false });
    expect(mockListReminderWaitRows).not.toHaveBeenCalled();
  });

  it('raises nothing for a request whose only proposal has had changes requested', async () => {
    mockListReviewCandidates.mockResolvedValue([
      candidate({ proposalStatus: 'changes_requested' }),
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.findings).toEqual([]);
    expect(mockListReminderWaitRows).not.toHaveBeenCalled();
  });

  it('is not stalled at exactly two days', async () => {
    const at = new Date(NOW.getTime() - 2 * DAY_MS);
    mockListReminderWaitRows.mockResolvedValue(
      STEPS.map((step) => reminderRow(step, { publishedAt: at }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.findings).toEqual([]);
  });

  it('raises the finding when the last step was never armed and its window has passed', async () => {
    mockListReminderWaitRows.mockResolvedValue([reminderRow('day_2'), reminderRow('day_5')]);

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.findings).toHaveLength(1);
    expect(outcome.findings[0]?.entityId).toBe(REQUEST_ID);
  });

  it('is not stalled while a rowless step is still inside its armable window', async () => {
    const wentAt = new Date('2026-08-30T00:00:00.000Z');
    mockListReminderWaitRows.mockResolvedValue([
      reminderRow('day_2', { publishedAt: wentAt }),
      reminderRow('day_5', { publishedAt: wentAt }),
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: new Date('2026-09-03T12:00:00.000Z'),
      limit: LIMIT,
    });

    expect(outcome.findings).toEqual([]);
  });

  it('is not stalled while a step is still pending', async () => {
    mockListReminderWaitRows.mockResolvedValue([
      reminderRow('day_2'),
      reminderRow('day_5'),
      reminderRow('day_9', { status: 'pending', publishedAt: null }),
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.findings).toEqual([]);
  });

  it('is not stalled when every step failed within the last two days', async () => {
    mockListReminderWaitRows.mockResolvedValue(
      STEPS.map((step) =>
        reminderRow(step, {
          status: 'failed',
          publishedAt: null,
          scheduledFor: new Date(NOW.getTime() - DAY_MS),
        })
      )
    );

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.findings).toEqual([]);
  });

  it('ignores a wait left over from an older anchor', async () => {
    const oldAnchor = new Date('2026-08-10T00:00:00.000Z');
    mockListReminderWaitRows.mockResolvedValue(
      STEPS.map((step) =>
        reminderRow(step, {
          dedupeKey: reminderSequenceKey({
            sequenceId: 'proposal_review',
            entityId: REQUEST_ID,
            stepKey: step,
            userId: USER_ID,
            anchorIso: oldAnchor.toISOString(),
          }),
        })
      )
    );

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.findings).toEqual([]);
  });

  it('falls back to neutral names when the joins find nobody', async () => {
    mockListReminderWaitRows.mockResolvedValue(
      STEPS.map((step) => reminderRow(step, { recipient: null, entity: null }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.findings[0]?.detail.title).toBe('Proposals are still waiting on the client');
    expect(outcome.findings[0]?.detail.facts).toContainEqual(['Waiting on', 'The client']);
  });

  it('slices to the limit and reports the batch as filled', async () => {
    const ids = ['a', 'b', 'c'].map((c) => `${c.repeat(8)}-1111-4111-8111-111111111111`);
    mockListReviewCandidates.mockResolvedValue(
      ids.map((id) => candidate({ projectRequestId: id }))
    );
    mockListReminderWaitRows.mockResolvedValue(
      ids.flatMap((id) =>
        STEPS.map((step) =>
          reminderRow(step, {
            id: `${id}-${step}`,
            dedupeKey: reminderSequenceKey({
              sequenceId: 'proposal_review',
              entityId: id,
              stepKey: step,
              userId: USER_ID,
              anchorIso: ANCHOR.toISOString(),
            }),
          })
        )
      )
    );

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({ now: NOW, limit: 2 });

    expect(outcome.findings).toHaveLength(2);
    expect(outcome.batchFilled).toBe(true);
  });

  it('reports the batch as filled when the row read hits its bound', async () => {
    mockListReminderWaitRows.mockResolvedValue(
      Array.from({ length: 2000 }, (_, i) => reminderRow('day_2', { id: `row-${i}` }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.projectProposalReviewStalled({
      now: NOW,
      limit: LIMIT,
    });

    expect(outcome.batchFilled).toBe(true);
  });
});

describe('caseAwaitingExpertReply', () => {
  const awaitingRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    engagementId: 'eng_1',
    caseTitle: 'Flow migration',
    companyId: 'co_1',
    companyName: 'Northwind',
    companyIsPersonal: false,
    expertProfileId: 'ep_1',
    expertFirstName: 'Priya',
    expertLastName: 'Nair',
    agencyName: null,
    expertLegacyBubbleId: null,
    expertLastActiveAt: null,
    expertHasActiveCalendar: true,
    firstClientMessageAt: new Date('2026-09-08T09:30:00.000Z'),
    clientSenderFirstName: 'Dana',
    clientSenderLastName: 'Lee',
    ...overrides,
  });

  it('reads one row past the limit so a full batch is detectable', async () => {
    await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({ now: NOW, limit: LIMIT });

    expect(mockListAwaitingExpertReplyForAlerts).toHaveBeenCalledWith(LIMIT + 1);
  });

  it('maps a row to an engagement-grain finding with no tags when nothing is wrong', async () => {
    mockListAwaitingExpertReplyForAlerts.mockResolvedValue([awaitingRow()]);

    const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({ now: NOW, limit: LIMIT });

    expect(outcome.batchFilled).toBe(false);
    const [finding] = outcome.findings;
    expect(finding?.entityType).toBe('engagement');
    expect(finding?.entityId).toBe('eng_1');
    expect(finding?.detail.title).toBe('Dana Lee @ Northwind messaged Priya Nair');
    expect(finding?.detail.entityLabel).toBe('Flow migration');
    expect(finding?.detail.evidence).toBe('Opened a case with a message');
    expect(finding?.detail.facts.map(([label]) => label)).toEqual([
      'Case',
      'Expert',
      'First message',
    ]);
    expect(finding?.detail.tags).toEqual([]);
  });

  it('appends the delivering agency to the title', async () => {
    mockListAwaitingExpertReplyForAlerts.mockResolvedValue([
      awaitingRow({ agencyName: 'CloudPeak' }),
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({ now: NOW, limit: LIMIT });

    expect(outcome.findings[0]?.detail.title).toBe(
      'Dana Lee @ Northwind messaged Priya Nair @ CloudPeak'
    );
  });

  it('names a personal-workspace client by name alone', async () => {
    mockListAwaitingExpertReplyForAlerts.mockResolvedValue([
      awaitingRow({ companyName: 'Dana Lee', companyIsPersonal: true }),
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({ now: NOW, limit: LIMIT });

    expect(outcome.findings[0]?.detail.title).toBe('Dana Lee messaged Priya Nair');
  });

  it("drops the agency when it carries the expert's own name", async () => {
    mockListAwaitingExpertReplyForAlerts.mockResolvedValue([
      awaitingRow({ agencyName: 'Priya Nair' }),
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({ now: NOW, limit: LIMIT });

    expect(outcome.findings[0]?.detail.title).toBe('Dana Lee @ Northwind messaged Priya Nair');
  });

  it('tags a migrated expert who never signed in, and one with no calendar', async () => {
    mockListAwaitingExpertReplyForAlerts.mockResolvedValue([
      awaitingRow({ expertLegacyBubbleId: 'bubble_1', expertHasActiveCalendar: false }),
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({ now: NOW, limit: LIMIT });

    expect(outcome.findings[0]?.detail.tags).toEqual(['Not signed in to new Balo', 'No calendar']);
  });

  it('treats a migrated expert with a recorded sign-in as signed in', async () => {
    mockListAwaitingExpertReplyForAlerts.mockResolvedValue([
      awaitingRow({ expertLegacyBubbleId: 'bubble_1', expertLastActiveAt: NOW }),
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({ now: NOW, limit: LIMIT });

    expect(outcome.findings[0]?.detail.tags).toEqual([]);
  });

  it('falls back to neutral names when the sender or expert has none', async () => {
    mockListAwaitingExpertReplyForAlerts.mockResolvedValue([
      awaitingRow({
        expertFirstName: null,
        expertLastName: null,
        clientSenderFirstName: null,
        clientSenderLastName: null,
      }),
    ]);

    const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({ now: NOW, limit: LIMIT });

    expect(outcome.findings[0]?.detail.title).toBe('A client @ Northwind messaged An expert');
  });

  it('trims to the limit and reports batchFilled when the read overflows', async () => {
    mockListAwaitingExpertReplyForAlerts.mockResolvedValue(
      Array.from({ length: LIMIT + 1 }, (_, i) => awaitingRow({ engagementId: `eng_${i}` }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({ now: NOW, limit: LIMIT });

    expect(outcome.findings).toHaveLength(LIMIT);
    expect(outcome.batchFilled).toBe(true);
  });

  describe('call arm', () => {
    const callRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
      engagementId: 'eng_1',
      ringId: 'ring_1',
      attemptId: null,
      ringCreatedAt: new Date('2026-09-08T10:00:00.000Z'),
      callerUserId: 'user_1',
      callerFirstName: 'Dana',
      callerLastName: 'Lee',
      companyName: 'Northwind',
      companyIsPersonal: false,
      caseTitle: 'Flow migration',
      expertFirstName: 'Priya',
      expertLastName: 'Nair',
      agencyName: null,
      expertLegacyBubbleId: null,
      expertLastActiveAt: null,
      expertPhoneVerified: true,
      expertHasActiveCalendar: true,
      clientLeftMessage: false,
      ...overrides,
    });

    it('reads one row past the limit on the call arm too', async () => {
      await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({ now: NOW, limit: LIMIT });

      expect(mockListOpenMissedCallsForAlerts).toHaveBeenCalledWith(LIMIT + 1);
    });

    it('maps a call row to a "tried to call" finding', async () => {
      mockListOpenMissedCallsForAlerts.mockResolvedValue([callRow()]);

      const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({
        now: NOW,
        limit: LIMIT,
      });

      const [finding] = outcome.findings;
      expect(finding?.entityType).toBe('engagement');
      expect(finding?.entityId).toBe('eng_1');
      expect(finding?.detail.title).toBe('Dana Lee @ Northwind tried to call Priya Nair');
      expect(finding?.detail.entityLabel).toBe('Flow migration');
      expect(finding?.detail.evidence).toMatch(/^No answer at /);
      expect(finding?.detail.evidence).not.toContain('left a message');
      expect(finding?.detail.facts.map(([label]) => label)).toEqual([
        'Case',
        'Expert',
        'Tried to call',
      ]);
      expect(finding?.detail.tags).toEqual(['Tried to call']);
    });

    it('notes a left message and adds the reach tags in order', async () => {
      mockListOpenMissedCallsForAlerts.mockResolvedValue([
        callRow({
          clientLeftMessage: true,
          expertLegacyBubbleId: 'bubble_1',
          expertPhoneVerified: false,
          expertHasActiveCalendar: false,
          agencyName: 'CloudPeak',
        }),
      ]);

      const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({
        now: NOW,
        limit: LIMIT,
      });

      const [finding] = outcome.findings;
      expect(finding?.detail.title).toBe(
        'Dana Lee @ Northwind tried to call Priya Nair @ CloudPeak'
      );
      expect(finding?.detail.evidence).toMatch(/ · left a message$/);
      expect(finding?.detail.tags).toEqual([
        'Tried to call',
        'Not signed in to new Balo',
        'No verified mobile',
        'No calendar',
      ]);
    });

    it('reports a case in both arms once, as the call', async () => {
      mockListAwaitingExpertReplyForAlerts.mockResolvedValue([
        awaitingRow({ engagementId: 'eng_1' }),
        awaitingRow({ engagementId: 'eng_2' }),
      ]);
      mockListOpenMissedCallsForAlerts.mockResolvedValue([callRow({ engagementId: 'eng_1' })]);

      const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({
        now: NOW,
        limit: LIMIT,
      });

      expect(outcome.findings.map((f) => f.entityId).sort()).toEqual(['eng_1', 'eng_2']);
      const eng1 = outcome.findings.find((f) => f.entityId === 'eng_1');
      expect(eng1?.detail.title).toContain('tried to call');
    });

    it('orders both arms oldest first', async () => {
      mockListAwaitingExpertReplyForAlerts.mockResolvedValue([
        awaitingRow({
          engagementId: 'eng_msg',
          firstClientMessageAt: new Date('2026-09-08T09:30:00.000Z'),
        }),
      ]);
      mockListOpenMissedCallsForAlerts.mockResolvedValue([
        callRow({ engagementId: 'eng_early', ringCreatedAt: new Date('2026-09-08T08:00:00.000Z') }),
        callRow({ engagementId: 'eng_late', ringCreatedAt: new Date('2026-09-08T11:00:00.000Z') }),
      ]);

      const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({
        now: NOW,
        limit: LIMIT,
      });

      expect(outcome.findings.map((f) => f.entityId)).toEqual(['eng_early', 'eng_msg', 'eng_late']);
    });

    it('trims the merge to the limit and reports batchFilled when only the call arm overflows', async () => {
      mockListOpenMissedCallsForAlerts.mockResolvedValue(
        Array.from({ length: LIMIT + 1 }, (_, i) => callRow({ engagementId: `eng_${i}` }))
      );

      const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({
        now: NOW,
        limit: LIMIT,
      });

      expect(outcome.findings).toHaveLength(LIMIT);
      expect(outcome.batchFilled).toBe(true);
    });

    it('falls back to a neutral caller name', async () => {
      mockListOpenMissedCallsForAlerts.mockResolvedValue([
        callRow({ callerFirstName: null, callerLastName: null }),
      ]);

      const outcome = await ADMIN_ALERT_FINDERS.caseAwaitingExpertReply({
        now: NOW,
        limit: LIMIT,
      });

      expect(outcome.findings[0]?.detail.title).toBe(
        'A client @ Northwind tried to call Priya Nair'
      );
    });
  });
});

describe('billingNoTaxRule', () => {
  const REQUEST_ID = '33333333-3333-4333-8333-333333333333';
  const CONFIRMED_AT = new Date('2026-09-01T03:00:00.000Z');

  function blocked(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      requestId: REQUEST_ID,
      title: 'CRM rollout',
      companyName: 'Northwind',
      billingCountryCode: 'NZ',
      clientBillingConfirmedAt: CONFIRMED_AT,
      ...overrides,
    };
  }

  it('reads the blocked requests with the batch limit', async () => {
    mockListTaxLockBlockedForAlerts.mockResolvedValue([]);

    const outcome = await ADMIN_ALERT_FINDERS.billingNoTaxRule({ now: NOW, limit: LIMIT });

    expect(mockListTaxLockBlockedForAlerts).toHaveBeenCalledWith(LIMIT);
    expect(outcome).toEqual({ findings: [], batchFilled: false });
  });

  it('produces one project_request finding per blocked request', async () => {
    mockListTaxLockBlockedForAlerts.mockResolvedValue([blocked()]);

    const outcome = await ADMIN_ALERT_FINDERS.billingNoTaxRule({ now: NOW, limit: LIMIT });

    expect(outcome.findings).toEqual([
      {
        entityType: 'project_request',
        entityId: REQUEST_ID,
        detail: {
          title: 'Upfront invoice held: no tax rule applies',
          entityLabel: 'CRM rollout · Northwind',
          evidence:
            "Billing details confirmed 1 Sept 2026 so the tax can't lock. Check the tax rules and the client's billing details, then use Try again on the request.",
          facts: [
            ['Client', 'Northwind'],
            ['Billing country', 'NZ'],
            ['Billing confirmed', '1 Sept 2026'],
          ],
        },
      },
    ]);
  });

  it('reads "Not on file" when no billing row exists', async () => {
    mockListTaxLockBlockedForAlerts.mockResolvedValue([blocked({ billingCountryCode: null })]);

    const outcome = await ADMIN_ALERT_FINDERS.billingNoTaxRule({ now: NOW, limit: LIMIT });

    expect(outcome.findings[0]?.detail.facts).toContainEqual(['Billing country', 'Not on file']);
  });

  it('reports batchFilled when the read fills its limit', async () => {
    mockListTaxLockBlockedForAlerts.mockResolvedValue(
      Array.from({ length: 2 }, (_, i) => blocked({ requestId: `req_${i}` }))
    );

    const outcome = await ADMIN_ALERT_FINDERS.billingNoTaxRule({ now: NOW, limit: 2 });

    expect(outcome.batchFilled).toBe(true);
  });
});
