import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mocks ────────────────────────────────────────────────────────────────────

const mockStartVerifyBeneficiary = vi.fn();
const mockStartNotificationEvent = vi.fn();
const mockStartEmail = vi.fn();
const mockStartSms = vi.fn();
const mockStartInApp = vi.fn();
const mockStartAvailabilityCache = vi.fn();
const mockStartStalenessCheck = vi.fn();
const mockRegisterStalenessCron = vi.fn().mockResolvedValue(undefined);
const mockStartDeliveryReviewSweep = vi.fn();
const mockRegisterDeliveryReviewSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartReminderSequenceSweep = vi.fn();
const mockRegisterReminderSequenceSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartOnboardingReminderSweep = vi.fn();
const mockRegisterOnboardingReminderSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartWalletDormancySweep = vi.fn();
const mockRegisterWalletDormancySweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartProjectDocumentRetentionSweep = vi.fn();
const mockRegisterProjectDocumentRetentionSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartFxDisplayRateSweep = vi.fn();
const mockRegisterFxDisplayRateSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartTaxDocumentIssue = vi.fn();
const mockRegisterTaxDocumentIssueSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartCreditSessionMeterSweep = vi.fn();
const mockRegisterCreditSessionMeterSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartAutoTopupReconcileSweep = vi.fn();
const mockRegisterAutoTopupReconcileSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartReceivableDunningSweep = vi.fn();
const mockRegisterReceivableDunningSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartTranscriptPipeline = vi.fn();
const mockStartScheduledNotificationDispatch = vi.fn();
const mockRegisterScheduledNotificationDispatchCron = vi.fn().mockResolvedValue(undefined);
const mockStartReviewNudgeSweep = vi.fn();
const mockRegisterReviewNudgeSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartCaseInactivitySweep = vi.fn();
const mockRegisterCaseInactivitySweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartMeetingLifecycleSweep = vi.fn();
const mockRegisterMeetingLifecycleSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartCalendarHealthProbe = vi.fn();
const mockRegisterCalendarHealthProbeCron = vi.fn().mockResolvedValue(undefined);
const mockStartCalendarSubscriptionReconcile = vi.fn();
const mockStartCalendarSubscriptionMonitor = vi.fn();
const mockRegisterCalendarSubscriptionMonitorCron = vi.fn().mockResolvedValue(undefined);
const mockStartMeetingCalendarAmend = vi.fn();
const mockStartCalendarDriftCheck = vi.fn();
const mockStartBookingCalendarProjection = vi.fn();
const mockStartMeetingCalendarHandover = vi.fn();
const mockStartCalendarDisconnectAll = vi.fn();
const mockStartRecordingCapture = vi.fn();
const mockStartRecordingIngest = vi.fn();
const mockStartRecordingCleanupSource = vi.fn();
const mockStartInboundEmailAttachments = vi.fn();
const mockStartTranscriptCapture = vi.fn();
const mockStartAdminAlertSweep = vi.fn();
const mockRegisterAdminAlertSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartProjectBriefParse = vi.fn();
const mockStartProposalDraftGenerate = vi.fn();
const mockStartCallNowRingExpiry = vi.fn();
const mockStartCallNowRingReping = vi.fn();
const mockStartMeetingVenueRepairSweep = vi.fn();
const mockRegisterMeetingVenueRepairSweepCron = vi.fn().mockResolvedValue(undefined);
const mockStartMeetingVenueProvision = vi.fn();

vi.mock('./verify-beneficiary.js', () => ({
  startVerifyBeneficiaryWorker: () => mockStartVerifyBeneficiary(),
}));
vi.mock('./availability-cache.js', () => ({
  startAvailabilityCacheWorker: () => mockStartAvailabilityCache(),
  startStalenessCheckWorker: () => mockStartStalenessCheck(),
  registerStalenessCheckCron: () => mockRegisterStalenessCron(),
}));
vi.mock('./auto-accept-sweep.js', () => ({
  startDeliveryReviewSweepWorker: () => mockStartDeliveryReviewSweep(),
  registerDeliveryReviewSweepCron: () => mockRegisterDeliveryReviewSweepCron(),
}));
// BAL-663: mandatory — the real module constructs a Worker on a live Redis connection and hangs CI.
vi.mock('./reminder-sequence-sweep.js', () => ({
  startReminderSequenceSweepWorker: () => mockStartReminderSequenceSweep(),
  registerReminderSequenceSweepCron: () => mockRegisterReminderSequenceSweepCron(),
}));
vi.mock('./onboarding-reminder-sweep.js', () => ({
  startOnboardingReminderSweepWorker: () => mockStartOnboardingReminderSweep(),
  registerOnboardingReminderSweepCron: () => mockRegisterOnboardingReminderSweepCron(),
}));
// BAL-380: mocking these is MANDATORY — otherwise the REDIS_URL-set test loads the real
// modules, which construct a Worker on a live Redis connection and hang (5s CI timeout).
vi.mock('./wallet-dormancy-sweep.js', () => ({
  startWalletDormancySweepWorker: () => mockStartWalletDormancySweep(),
  registerWalletDormancySweepCron: () => mockRegisterWalletDormancySweepCron(),
}));
vi.mock('./project-document-retention-sweep.js', () => ({
  startProjectDocumentRetentionSweepWorker: () => mockStartProjectDocumentRetentionSweep(),
  registerProjectDocumentRetentionSweepCron: () => mockRegisterProjectDocumentRetentionSweepCron(),
}));
vi.mock('./fx-display-rate-sweep.js', () => ({
  startFxDisplayRateSweepWorker: () => mockStartFxDisplayRateSweep(),
  registerFxDisplayRateSweepCron: () => mockRegisterFxDisplayRateSweepCron(),
}));
// BAL-714: mandatory — the real module constructs Workers on a live Redis connection and hangs CI.
vi.mock('./tax-document-issue.js', () => ({
  startTaxDocumentIssueWorker: () => mockStartTaxDocumentIssue(),
  registerTaxDocumentIssueSweepCron: () => mockRegisterTaxDocumentIssueSweepCron(),
}));
// BAL-378: mocking these is MANDATORY — otherwise the REDIS_URL-set test loads the real
// modules, which construct a Worker on a live Redis connection and hang (5s CI timeout).
vi.mock('./credit-session-meter-sweep.js', () => ({
  startCreditSessionMeterSweepWorker: () => mockStartCreditSessionMeterSweep(),
  registerCreditSessionMeterSweepCron: () => mockRegisterCreditSessionMeterSweepCron(),
}));
// BAL-515: mocking these is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. It stays
// GREEN LOCALLY whenever a dev Redis happens to be running, which is exactly how it slipped
// through in every ticket named in the comments above (now ten tickets running). Must land in the
// SAME COMMIT as the `worker.ts` registration.
vi.mock('./auto-topup-reconcile-sweep.js', () => ({
  startAutoTopupReconcileSweepWorker: () => mockStartAutoTopupReconcileSweep(),
  registerAutoTopupReconcileSweepCron: () => mockRegisterAutoTopupReconcileSweepCron(),
}));
vi.mock('./receivable-dunning-sweep.js', () => ({
  startReceivableDunningSweepWorker: () => mockStartReceivableDunningSweep(),
  registerReceivableDunningSweepCron: () => mockRegisterReceivableDunningSweepCron(),
}));
// BAL-387: mocking this is MANDATORY — otherwise the REDIS_URL-set test loads the real
// module, which constructs a Worker on a live Redis connection and hangs (5s CI timeout).
vi.mock('./transcript-pipeline.js', () => ({
  startTranscriptPipelineWorker: () => mockStartTranscriptPipeline(),
}));
// BAL-420: mocking this is MANDATORY — otherwise the REDIS_URL-set test loads the real
// module, which constructs a Worker on a live Redis connection and hangs (5s CI timeout).
// Green LOCALLY whenever a dev Redis happens to be running, which is exactly how it slipped
// through in BAL-378, BAL-380 and BAL-387.
vi.mock('./scheduled-notification-dispatch.js', () => ({
  startScheduledNotificationDispatchWorker: () => mockStartScheduledNotificationDispatch(),
  registerScheduledNotificationDispatchCron: () => mockRegisterScheduledNotificationDispatchCron(),
}));
// BAL-390: mocking these is MANDATORY — otherwise the REDIS_URL-set test loads the real
// module, which constructs a Worker on a live Redis connection and hangs (5s CI timeout).
// It stays GREEN LOCALLY if a dev Redis happens to be running, so it must land in the
// same commit as the `worker.ts` registration.
vi.mock('./review-nudge-sweep.js', () => ({
  startReviewNudgeSweepWorker: () => mockStartReviewNudgeSweep(),
  registerReviewNudgeSweepCron: () => mockRegisterReviewNudgeSweepCron(),
}));
// BAL-572: mocking these is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. A dev
// Redis happening to be running locally would mask that hang and pass green, so this mock must
// land in the SAME COMMIT as the `worker.ts` registration.
vi.mock('./case-inactivity-sweep.js', () => ({
  startCaseInactivitySweepWorker: () => mockStartCaseInactivitySweep(),
  registerCaseInactivitySweepCron: () => mockRegisterCaseInactivitySweepCron(),
}));
// BAL-134: mocking these is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. It stays
// GREEN LOCALLY whenever a dev Redis happens to be running, which is exactly how it slipped
// through in BAL-378, BAL-380, BAL-387, BAL-420 and BAL-390 — five tickets in a row. It must
// land in the SAME COMMIT as the `worker.ts` registration.
vi.mock('./meeting-lifecycle-sweep.js', () => ({
  startMeetingLifecycleSweepWorker: () => mockStartMeetingLifecycleSweep(),
  registerMeetingLifecycleSweepCron: () => mockRegisterMeetingLifecycleSweepCron(),
}));
// BAL-396: mocking these is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. It stays
// GREEN LOCALLY whenever a dev Redis happens to be running, which is exactly how it slipped
// through in BAL-378, BAL-380, BAL-387, BAL-420, BAL-390 and BAL-134 — six tickets in a row. It
// must land in the SAME COMMIT as the `worker.ts` registration.
vi.mock('./calendar-health-probe.js', () => ({
  startCalendarHealthProbeWorker: () => mockStartCalendarHealthProbe(),
  registerCalendarHealthProbeCron: () => mockRegisterCalendarHealthProbeCron(),
}));
// BAL-468: mocking these is MANDATORY — otherwise the REDIS_URL-set test loads the real
// modules, which construct a Worker on a live Redis connection and HANGS at the 5s CI timeout.
// It stays GREEN LOCALLY whenever a dev Redis happens to be running, which is exactly how it
// slipped through in every ticket named in the comments above. Must land in the SAME COMMIT as
// the `worker.ts` registration.
vi.mock('./calendar-subscription-reconcile.js', () => ({
  startCalendarSubscriptionReconcileWorker: () => mockStartCalendarSubscriptionReconcile(),
}));
vi.mock('./calendar-subscription-monitor.js', () => ({
  startCalendarSubscriptionMonitorWorker: () => mockStartCalendarSubscriptionMonitor(),
  registerCalendarSubscriptionMonitorCron: () => mockRegisterCalendarSubscriptionMonitorCron(),
}));
// BAL-409: mocking this is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. It stays
// GREEN LOCALLY whenever a dev Redis happens to be running, which is exactly how it slipped
// through in every ticket named in the comments above. Must land in the SAME COMMIT as the
// `worker.ts` registration.
vi.mock('./meeting-calendar-amend.js', () => ({
  startMeetingCalendarAmendWorker: () => mockStartMeetingCalendarAmend(),
}));
// BAL-656: mocking this is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. Must land
// in the SAME COMMIT as the `worker.ts` registration.
vi.mock('./calendar-drift-check.js', () => ({
  startCalendarDriftCheckWorker: () => mockStartCalendarDriftCheck(),
}));
// BAL-607: mocking this is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. It stays
// GREEN LOCALLY whenever a dev Redis happens to be running. Must land in the SAME COMMIT as the
// `worker.ts` registration.
vi.mock('./booking-calendar-projection-job.js', () => ({
  startBookingCalendarProjectionWorker: () => mockStartBookingCalendarProjection(),
}));
// BAL-686: mocking these TWO is MANDATORY — otherwise the REDIS_URL-set test loads the real
// modules, which construct a Worker on a live Redis connection and HANGS at the 5s CI timeout.
// Must land in the SAME COMMIT as the `worker.ts` registration.
vi.mock('./meeting-calendar-handover.js', () => ({
  startMeetingCalendarHandoverWorker: () => mockStartMeetingCalendarHandover(),
}));
vi.mock('./calendar-disconnect-all.js', () => ({
  startCalendarDisconnectAllWorker: () => mockStartCalendarDisconnectAll(),
}));
// BAL-473: mocking these THREE is MANDATORY — otherwise the REDIS_URL-set test loads the real
// modules, which construct a Worker on a live Redis connection and HANGS at the 5s CI timeout.
// It stays GREEN LOCALLY whenever a dev Redis happens to be running, which is exactly how it
// slipped through in every ticket named in the comments above (now eight tickets running).
// Must land in the SAME COMMIT as the `worker.ts` registration.
vi.mock('./recording-capture.js', () => ({
  startRecordingCaptureWorker: () => mockStartRecordingCapture(),
}));
vi.mock('./recording-ingest.js', () => ({
  startRecordingIngestWorker: () => mockStartRecordingIngest(),
}));
vi.mock('./recording-cleanup-source.js', () => ({
  startRecordingCleanupSourceWorker: () => mockStartRecordingCleanupSource(),
}));
// BAL-697: mocking this is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and hangs (5s CI timeout). It stays green
// locally whenever a dev Redis happens to be running. Must land in the SAME commit as the
// `worker.ts` registration.
vi.mock('./inbound-email-attachments.js', () => ({
  startInboundEmailAttachmentsWorker: () => mockStartInboundEmailAttachments(),
}));
// BAL-483: mocking this is MANDATORY — otherwise the REDIS_URL-set test loads the real
// module, which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout.
// It stays GREEN LOCALLY whenever a dev Redis happens to be running, which is exactly how it
// slipped through in every ticket named above (now nine running). Must land in the SAME
// COMMIT as the `worker.ts` registration.
vi.mock('./transcript-capture.js', () => ({
  startTranscriptCaptureWorker: () => mockStartTranscriptCapture(),
}));
// BAL-548: mocking this is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. It stays
// GREEN LOCALLY whenever a dev Redis happens to be running, which is exactly how it slipped
// through in every ticket named above (now eleven tickets running). Must land in the SAME
// COMMIT as the `worker.ts` registration.
vi.mock('./admin-alert-sweep.js', () => ({
  startAdminAlertSweepWorker: () => mockStartAdminAlertSweep(),
  registerAdminAlertSweepCron: () => mockRegisterAdminAlertSweepCron(),
}));
// BAL-254: mocking this is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. It stays
// GREEN LOCALLY whenever a dev Redis happens to be running, which is exactly how it slipped
// through in every ticket named above. Must land in the SAME COMMIT as the `worker.ts`
// registration.
vi.mock('./project-brief-parse.js', () => ({
  startProjectBriefParseWorker: () => mockStartProjectBriefParse(),
}));
// BAL-611: mocking this is MANDATORY for the same reason — the real module constructs a Worker on
// a live Redis connection and hangs the REDIS_URL-set test. Must land in the SAME COMMIT as the
// `worker.ts` registration.
vi.mock('./proposal-draft-generate.js', () => ({
  startProposalDraftGenerateWorker: () => mockStartProposalDraftGenerate(),
}));
// BAL-649: mocking this is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. Must land
// in the SAME COMMIT as the `worker.ts` registration.
vi.mock('./call-now-ring-expiry.js', () => ({
  startCallNowRingExpiryWorker: () => mockStartCallNowRingExpiry(),
}));
// Mandatory for the same reason as the ring expiry mock above: the real module opens a Redis
// connection and hangs CI.
vi.mock('./call-now-ring-reping.js', () => ({
  startCallNowRingRepingWorker: () => mockStartCallNowRingReping(),
}));
// BAL-581: mocking these is MANDATORY — otherwise the REDIS_URL-set test loads the real module,
// which constructs a Worker on a live Redis connection and HANGS at the 5s CI timeout. It stays
// GREEN LOCALLY whenever a dev Redis happens to be running, which is exactly how it slipped
// through in every ticket named above. Must land in the SAME COMMIT as the `worker.ts`
// registration.
vi.mock('./meeting-venue-repair.js', () => ({
  startMeetingVenueRepairSweepWorker: () => mockStartMeetingVenueRepairSweep(),
  registerMeetingVenueRepairSweepCron: () => mockRegisterMeetingVenueRepairSweepCron(),
  startMeetingVenueProvisionWorker: () => mockStartMeetingVenueProvision(),
}));
vi.mock('../notifications/engine/worker.js', () => ({
  startNotificationEventWorker: () => mockStartNotificationEvent(),
}));
vi.mock('../notifications/channels/email.adapter.js', () => ({
  startEmailWorker: () => mockStartEmail(),
}));
vi.mock('../notifications/channels/sms.adapter.js', () => ({
  startSmsWorker: () => mockStartSms(),
}));
vi.mock('../notifications/channels/in-app.adapter.js', () => ({
  startInAppWorker: () => mockStartInApp(),
}));

import { startWorkers } from './worker.js';

// ── Tests ────────────────────────────────────────────────────────────────────

describe('startWorkers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('skips workers when REDIS_URL is not set', async () => {
    delete process.env.REDIS_URL;
    const logger = { info: vi.fn() };

    await startWorkers(logger);

    expect(mockStartVerifyBeneficiary).not.toHaveBeenCalled();
    expect(mockStartInApp).not.toHaveBeenCalled();
    expect(mockStartAvailabilityCache).not.toHaveBeenCalled();
    expect(mockStartScheduledNotificationDispatch).not.toHaveBeenCalled();
    expect(mockRegisterScheduledNotificationDispatchCron).not.toHaveBeenCalled();
    expect(mockStartAutoTopupReconcileSweep).not.toHaveBeenCalled();
    expect(mockRegisterAutoTopupReconcileSweepCron).not.toHaveBeenCalled();
    expect(mockStartCalendarHealthProbe).not.toHaveBeenCalled();
    expect(mockRegisterCalendarHealthProbeCron).not.toHaveBeenCalled();
    expect(mockStartCalendarSubscriptionReconcile).not.toHaveBeenCalled();
    expect(mockStartCalendarSubscriptionMonitor).not.toHaveBeenCalled();
    expect(mockRegisterCalendarSubscriptionMonitorCron).not.toHaveBeenCalled();
    expect(mockStartMeetingCalendarAmend).not.toHaveBeenCalled();
    expect(mockStartCalendarDriftCheck).not.toHaveBeenCalled();
    expect(mockStartBookingCalendarProjection).not.toHaveBeenCalled();
    expect(mockStartMeetingCalendarHandover).not.toHaveBeenCalled();
    expect(mockStartCalendarDisconnectAll).not.toHaveBeenCalled();
    expect(mockStartRecordingCapture).not.toHaveBeenCalled();
    expect(mockStartRecordingIngest).not.toHaveBeenCalled();
    expect(mockStartRecordingCleanupSource).not.toHaveBeenCalled();
    expect(mockStartInboundEmailAttachments).not.toHaveBeenCalled();
    expect(mockStartTranscriptCapture).not.toHaveBeenCalled();
    expect(mockStartAdminAlertSweep).not.toHaveBeenCalled();
    expect(mockRegisterAdminAlertSweepCron).not.toHaveBeenCalled();
    expect(mockStartProjectBriefParse).not.toHaveBeenCalled();
    expect(mockStartProposalDraftGenerate).not.toHaveBeenCalled();
    expect(mockStartCallNowRingExpiry).not.toHaveBeenCalled();
    expect(mockStartCallNowRingReping).not.toHaveBeenCalled();
    expect(mockStartReminderSequenceSweep).not.toHaveBeenCalled();
    expect(mockRegisterReminderSequenceSweepCron).not.toHaveBeenCalled();
    expect(mockStartMeetingVenueRepairSweep).not.toHaveBeenCalled();
    expect(mockRegisterMeetingVenueRepairSweepCron).not.toHaveBeenCalled();
    expect(mockStartMeetingVenueProvision).not.toHaveBeenCalled();
    expect(mockStartCaseInactivitySweep).not.toHaveBeenCalled();
    expect(mockRegisterCaseInactivitySweepCron).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith('REDIS_URL not set — BullMQ workers not started');
  });

  it('starts all workers when REDIS_URL is set', async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    const logger = { info: vi.fn() };

    await startWorkers(logger);

    expect(mockStartVerifyBeneficiary).toHaveBeenCalled();
    expect(mockStartNotificationEvent).toHaveBeenCalled();
    expect(mockStartEmail).toHaveBeenCalled();
    expect(mockStartSms).toHaveBeenCalled();
    expect(mockStartInApp).toHaveBeenCalled();
    expect(mockStartAvailabilityCache).toHaveBeenCalled();
    expect(mockStartStalenessCheck).toHaveBeenCalled();
    expect(mockRegisterStalenessCron).toHaveBeenCalled();
    expect(mockStartDeliveryReviewSweep).toHaveBeenCalled();
    expect(mockRegisterDeliveryReviewSweepCron).toHaveBeenCalled();
    expect(mockStartOnboardingReminderSweep).toHaveBeenCalled();
    expect(mockRegisterOnboardingReminderSweepCron).toHaveBeenCalled();
    expect(mockStartReminderSequenceSweep).toHaveBeenCalled();
    expect(mockRegisterReminderSequenceSweepCron).toHaveBeenCalled();
    expect(mockStartWalletDormancySweep).toHaveBeenCalled();
    expect(mockRegisterWalletDormancySweepCron).toHaveBeenCalled();
    expect(mockStartProjectDocumentRetentionSweep).toHaveBeenCalled();
    expect(mockRegisterProjectDocumentRetentionSweepCron).toHaveBeenCalled();
    expect(mockStartFxDisplayRateSweep).toHaveBeenCalled();
    expect(mockRegisterFxDisplayRateSweepCron).toHaveBeenCalled();
    expect(mockStartTaxDocumentIssue).toHaveBeenCalled();
    expect(mockRegisterTaxDocumentIssueSweepCron).toHaveBeenCalled();
    expect(mockStartCreditSessionMeterSweep).toHaveBeenCalled();
    expect(mockRegisterCreditSessionMeterSweepCron).toHaveBeenCalled();
    expect(mockStartAutoTopupReconcileSweep).toHaveBeenCalled();
    expect(mockRegisterAutoTopupReconcileSweepCron).toHaveBeenCalled();
    expect(mockStartReceivableDunningSweep).toHaveBeenCalled();
    expect(mockRegisterReceivableDunningSweepCron).toHaveBeenCalled();
    expect(mockStartTranscriptPipeline).toHaveBeenCalled();
    expect(mockStartScheduledNotificationDispatch).toHaveBeenCalled();
    expect(mockRegisterScheduledNotificationDispatchCron).toHaveBeenCalled();
    expect(mockStartReviewNudgeSweep).toHaveBeenCalled();
    expect(mockRegisterReviewNudgeSweepCron).toHaveBeenCalled();
    expect(mockStartCaseInactivitySweep).toHaveBeenCalled();
    expect(mockRegisterCaseInactivitySweepCron).toHaveBeenCalled();
    expect(mockStartMeetingLifecycleSweep).toHaveBeenCalled();
    expect(mockRegisterMeetingLifecycleSweepCron).toHaveBeenCalled();
    expect(mockStartCalendarHealthProbe).toHaveBeenCalled();
    expect(mockRegisterCalendarHealthProbeCron).toHaveBeenCalled();
    expect(mockStartCalendarSubscriptionReconcile).toHaveBeenCalled();
    expect(mockStartCalendarSubscriptionMonitor).toHaveBeenCalled();
    expect(mockRegisterCalendarSubscriptionMonitorCron).toHaveBeenCalled();
    expect(mockStartMeetingCalendarAmend).toHaveBeenCalled();
    expect(mockStartCalendarDriftCheck).toHaveBeenCalled();
    expect(mockStartBookingCalendarProjection).toHaveBeenCalled();
    expect(mockStartMeetingCalendarHandover).toHaveBeenCalled();
    expect(mockStartCalendarDisconnectAll).toHaveBeenCalled();
    expect(mockStartRecordingCapture).toHaveBeenCalled();
    expect(mockStartRecordingIngest).toHaveBeenCalled();
    expect(mockStartRecordingCleanupSource).toHaveBeenCalled();
    expect(mockStartInboundEmailAttachments).toHaveBeenCalled();
    expect(mockStartTranscriptCapture).toHaveBeenCalled();
    expect(mockStartAdminAlertSweep).toHaveBeenCalled();
    expect(mockRegisterAdminAlertSweepCron).toHaveBeenCalled();
    expect(mockStartProjectBriefParse).toHaveBeenCalled();
    expect(mockStartProposalDraftGenerate).toHaveBeenCalled();
    expect(mockStartCallNowRingExpiry).toHaveBeenCalled();
    expect(mockStartCallNowRingReping).toHaveBeenCalled();
    expect(mockStartMeetingVenueRepairSweep).toHaveBeenCalled();
    expect(mockRegisterMeetingVenueRepairSweepCron).toHaveBeenCalled();
    expect(mockStartMeetingVenueProvision).toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith('BullMQ workers started');

    delete process.env.REDIS_URL;
  });

  it('works without a logger', async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';

    await expect(startWorkers()).resolves.not.toThrow();

    expect(mockStartInApp).toHaveBeenCalled();

    delete process.env.REDIS_URL;
  });
});
