/**
 * Start all BullMQ workers.
 * Guards on REDIS_URL — if not set, workers are skipped (local dev without Redis).
 * Uses dynamic imports to avoid ESM/CJS interop issues with @balo/shared at module load.
 */
export async function startWorkers(logger?: { info: (msg: string) => void }): Promise<void> {
  if (!process.env.REDIS_URL) {
    logger?.info('REDIS_URL not set — BullMQ workers not started');
    return;
  }

  const [
    { startVerifyBeneficiaryWorker },
    { startNotificationEventWorker },
    { startEmailWorker },
    { startSmsWorker },
    { startInAppWorker },
    { startAvailabilityCacheWorker, startStalenessCheckWorker, registerStalenessCheckCron },
    { startDeliveryReviewSweepWorker, registerDeliveryReviewSweepCron },
    { startOnboardingReminderSweepWorker, registerOnboardingReminderSweepCron },
    { startWalletDormancySweepWorker, registerWalletDormancySweepCron },
    { startFxDisplayRateSweepWorker, registerFxDisplayRateSweepCron },
    { startProjectDocumentRetentionSweepWorker, registerProjectDocumentRetentionSweepCron },
    { startCreditSessionMeterSweepWorker, registerCreditSessionMeterSweepCron },
    { startAutoTopupReconcileSweepWorker, registerAutoTopupReconcileSweepCron },
    { startReceivableDunningSweepWorker, registerReceivableDunningSweepCron },
    { startTranscriptPipelineWorker },
    { startScheduledNotificationDispatchWorker, registerScheduledNotificationDispatchCron },
    { startReviewNudgeSweepWorker, registerReviewNudgeSweepCron },
    { startCaseInactivitySweepWorker, registerCaseInactivitySweepCron },
    { startMeetingLifecycleSweepWorker, registerMeetingLifecycleSweepCron },
    { startCalendarHealthProbeWorker, registerCalendarHealthProbeCron },
    { startCalendarSubscriptionReconcileWorker },
    { startCalendarSubscriptionMonitorWorker, registerCalendarSubscriptionMonitorCron },
    { startMeetingCalendarAmendWorker },
    { startBookingCalendarProjectionWorker },
    { startMeetingCalendarHandoverWorker },
    { startCalendarDisconnectAllWorker },
    { startRecordingCaptureWorker },
    { startRecordingIngestWorker },
    { startRecordingCleanupSourceWorker },
    { startInboundEmailAttachmentsWorker },
    { startTranscriptCaptureWorker },
    { startAdminAlertSweepWorker, registerAdminAlertSweepCron },
    { startProjectBriefParseWorker },
    { startProposalDraftGenerateWorker },
    { startRequestStarterMatchWorker },
    {
      startMeetingVenueRepairSweepWorker,
      registerMeetingVenueRepairSweepCron,
      startMeetingVenueProvisionWorker,
    },
    { startCallNowRingExpiryWorker },
    { startCallNowRingRepingWorker },
    { startReminderSequenceSweepWorker, registerReminderSequenceSweepCron },
    { startTaxDocumentIssueWorker, registerTaxDocumentIssueSweepCron },
  ] = await Promise.all([
    import('./verify-beneficiary.js'),
    import('../notifications/engine/worker.js'),
    import('../notifications/channels/email.adapter.js'),
    import('../notifications/channels/sms.adapter.js'),
    import('../notifications/channels/in-app.adapter.js'),
    import('./availability-cache.js'),
    import('./auto-accept-sweep.js'),
    import('./onboarding-reminder-sweep.js'),
    import('./wallet-dormancy-sweep.js'),
    import('./fx-display-rate-sweep.js'),
    import('./project-document-retention-sweep.js'),
    import('./credit-session-meter-sweep.js'),
    import('./auto-topup-reconcile-sweep.js'),
    import('./receivable-dunning-sweep.js'),
    import('./transcript-pipeline.js'),
    import('./scheduled-notification-dispatch.js'),
    import('./review-nudge-sweep.js'),
    import('./case-inactivity-sweep.js'),
    import('./meeting-lifecycle-sweep.js'),
    import('./calendar-health-probe.js'),
    import('./calendar-subscription-reconcile.js'),
    import('./calendar-subscription-monitor.js'),
    import('./meeting-calendar-amend.js'),
    import('./booking-calendar-projection-job.js'),
    import('./meeting-calendar-handover.js'),
    import('./calendar-disconnect-all.js'),
    import('./recording-capture.js'),
    import('./recording-ingest.js'),
    import('./recording-cleanup-source.js'),
    import('./inbound-email-attachments.js'),
    import('./transcript-capture.js'),
    import('./admin-alert-sweep.js'),
    import('./project-brief-parse.js'),
    import('./proposal-draft-generate.js'),
    import('./request-starter-match.js'),
    import('./meeting-venue-repair.js'),
    import('./call-now-ring-expiry.js'),
    import('./call-now-ring-reping.js'),
    import('./reminder-sequence-sweep.js'),
    import('./tax-document-issue.js'),
  ]);

  startVerifyBeneficiaryWorker();
  startNotificationEventWorker();
  startEmailWorker();
  startSmsWorker();
  startInAppWorker();
  startAvailabilityCacheWorker();
  startStalenessCheckWorker();
  await registerStalenessCheckCron();
  // BAL-338 (D7): the hourly auto-accept sweep. The T-2 review reminder is the
  // `delivery_review` reminder sequence, armed by the reminder-sequence sweep.
  startDeliveryReviewSweepWorker();
  await registerDeliveryReviewSweepCron();
  // BAL-374: onboarding-completion reminder sweep (+24h / +72h / +7d).
  startOnboardingReminderSweepWorker();
  await registerOnboardingReminderSweepCron();
  // BAL-380 (ADR-1040 Lane 3): daily wallet dormancy/expiry sweep + display-FX sweep.
  startWalletDormancySweepWorker();
  await registerWalletDormancySweepCron();
  startFxDisplayRateSweepWorker();
  await registerFxDisplayRateSweepCron();
  // BAL-714: tax-document issuance — a one-off job per pending invoice or adjustment note, plus a
  // 10-minute sweep that retries every pending one (and logs one error while the seller details
  // are missing). ⚠ Its `vi.mock` in `worker.test.ts` must land in THIS commit.
  startTaxDocumentIssueWorker();
  await registerTaxDocumentIssueSweepCron();
  // BAL-709: daily 60-day retention sweep for unsubmitted project uploads and brief-parse rows.
  startProjectDocumentRetentionSweepWorker();
  await registerProjectDocumentRetentionSweepCron();
  // BAL-378 (ADR-1040 Lane 2): per-minute credit-session meter reaper + daily receivable dunning.
  startCreditSessionMeterSweepWorker();
  await registerCreditSessionMeterSweepCron();
  // BAL-515: the per-minute auto-top-up reconcile — repairs a reload that was charged at Stripe
  // but whose `payment_intent.succeeded` webhook never applied the credit.
  // ⚠ PER-MINUTE IS NOT A FREE KNOB: `TOPUP_RECONCILE_AFTER_MS` (5 min) leaves only a 10-minute
  // budget before `TOPUP_IN_FLIGHT_TTL_MS` lets a later crossing re-arm the marker and erase the
  // evidence this pass repairs from. See the job's docblock.
  startAutoTopupReconcileSweepWorker();
  await registerAutoTopupReconcileSweepCron();
  startReceivableDunningSweepWorker();
  await registerReceivableDunningSweepCron();
  // BAL-387 (ADR-1013): the transcript pipeline worker (event-triggered — no cron).
  startTranscriptPipelineWorker();
  // BAL-420 (ADR-1047): the per-minute scheduled-notification dispatch tick. Postgres is
  // the clock — this cron is only the ticker, and there are no delayed BullMQ jobs anywhere.
  startScheduledNotificationDispatchWorker();
  await registerScheduledNotificationDispatchCron();
  // BAL-390: the star-rating nudge sweep (+24h / +7d off accepted_at | closed_at).
  // ⚠ HOURLY, AND NOT A FREE KNOB — the candidate band width in `@balo/shared/reviews`
  // (REVIEW_NUDGE_WINDOW_MS) is COUPLED to this cadence, and a unit test asserts they
  // agree. Read that constant's warning before changing either.
  startReviewNudgeSweepWorker();
  await registerReviewNudgeSweepCron();
  // BAL-572: the hourly case-inactivity sweep — closes dormant cases (auto_inactive), fanning
  // out to the client owner and the delivering expert. Offset to `:30` so it never coincides
  // with the three `:00` sweeps.
  startCaseInactivitySweepWorker();
  await registerCaseInactivitySweepCron();
  // BAL-134 (ADR-1049): the per-minute meeting lifecycle sweep — Daily presence reconciliation,
  // the five system terminal rules, and the two absence promises.
  // ⚠ PER-MINUTE IS NOT A FREE KNOB: it is what bounds the dropped-`participant.left` over-bill
  // to ONE TICK. Slowing this cadence widens a MONEY error. See the job's docblock.
  startMeetingLifecycleSweepWorker();
  await registerMeetingLifecycleSweepCron();
  // BAL-581: the venue repair — a per-minute producer that enqueues provision jobs for live
  // scheduled meetings whose call room is not ready, onto its own Daily-rate-limited queue.
  // ⚠ Its `vi.mock` in `worker.test.ts` must land in THIS commit.
  startMeetingVenueProvisionWorker();
  startMeetingVenueRepairSweepWorker();
  await registerMeetingVenueRepairSweepCron();
  // BAL-396 (§9, ADR-1021 amendment 18 Aug 2026): the 15-minute Apiroc calendar credential
  // health probe — the platform's only PROACTIVE breakage signal (a dead credential is
  // detected here, before any booking attempt touches it).
  startCalendarHealthProbeWorker();
  await registerCalendarHealthProbeCron();
  // BAL-468 — the subscription-reconcile worker (trigger-driven, no cron of its own) and the
  // daily 07:00 UTC expiry monitor.
  startCalendarSubscriptionReconcileWorker();
  startCalendarSubscriptionMonitorWorker();
  await registerCalendarSubscriptionMonitorCron();
  // BAL-409 — the retrying, converging Apiroc calendar amend for a client-initiated reschedule.
  // Trigger-driven (enqueued from `rescheduleMeeting`'s post-commit block), no cron of its own.
  startMeetingCalendarAmendWorker();
  // BAL-607: the booking calendar projection, moved off the `POST /meetings` request path.
  // Enqueued from `bookAndProvisionMeeting` on a fresh create only, no cron.
  startBookingCalendarProjectionWorker();
  // BAL-686: the retried calendar re-delivery after an expert handover, and the retried
  // all-providers disconnect after a member's departure. Both are trigger-driven, no cron.
  // ⚠ Their `vi.mock`s in `worker.test.ts` must land in THIS commit.
  startMeetingCalendarHandoverWorker();
  startCalendarDisconnectAllWorker();
  // BAL-473 (ADR-1013 amendment): the recording pipeline workers — event-triggered, no cron.
  startRecordingCaptureWorker();
  startRecordingIngestWorker();
  startRecordingCleanupSourceWorker();
  // BAL-697 (ADR-1064): copies a filed client email reply's attachments into private R2.
  // Enqueued post-commit by the inbound webhook, no cron. ⚠ Its `vi.mock` in `worker.test.ts`
  // must land in THIS commit.
  startInboundEmailAttachmentsWorker();
  // BAL-483: the Daily Batch Processor transcription producer (submit + ingest). Event-driven,
  // no cron. ⚠ Its `vi.mock` in `worker.test.ts` must land in THIS commit.
  startTranscriptCaptureWorker();
  // BAL-548 (ADR-1055): the pending-actions queue sweep — three repeatables (1m / 5m / 15m) on
  // one queue. ⚠ THE CADENCE IS THE CLOSE LATENCY a person sees as "swept Ns ago"; it is not a
  // free knob.
  startAdminAlertSweepWorker();
  await registerAdminAlertSweepCron();
  // BAL-254 (ADR-1022 amendment): the AI-assisted project-brief parse worker — event-triggered
  // (no cron), enqueued from `POST /project-briefs/parse` right after the web action writes the
  // row.
  startProjectBriefParseWorker();
  // BAL-611: the AI proposal-draft generation worker — event-triggered (no cron), enqueued from
  // `POST /proposal-drafts/generate` right after the web action writes the row.
  startProposalDraftGenerateWorker();
  // BAL-726: the request-starter matching worker — event-triggered (no cron), serial
  // (`concurrency: 1`), enqueued from `POST /request-starters/match`. ⚠ Its `vi.mock` in
  // `worker.test.ts` must land in THIS commit.
  startRequestStarterMatchWorker();
  // BAL-649 (ADR-1058): the Call now ring expiry — event-triggered (a delayed job per ring), no
  // cron; the meeting lifecycle sweep is its backstop. ⚠ Its `vi.mock` in `worker.test.ts` must
  // land in THIS commit.
  startCallNowRingExpiryWorker();
  // The Call now ring re-ping: delayed jobs scheduled per ring at start, no cron. A lost
  // `notification.created` ping otherwise leaves the callee's tab silent for the whole ring.
  startCallNowRingRepingWorker();
  // BAL-663: the hourly reminder-sequence sweep, which arms due steps as scheduled-notification
  // promises (the per-minute dispatch tick fires them). `worker.test.ts` must mock this module:
  // the real one opens a Redis connection, and the test hangs without the mock.
  startReminderSequenceSweepWorker();
  await registerReminderSequenceSweepCron();
  logger?.info('BullMQ workers started');
}
