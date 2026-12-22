import 'server-only';

import type { KickoffTaxLockOutcome, KickoffTaxLockSource } from '@balo/db';
import { PROJECT_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { log } from '@/lib/logging';

/**
 * BAL-713 — log and track what one tax-lock attempt did. The repository returns the outcome
 * (`@balo/db` emits no analytics), and each caller that confirmed the billing gate or retried the
 * lock hands it here once the write has committed.
 *
 * `locked` → an info log and PROJECT_TAX_LOCKED. `no_rule` → a warning and
 * PROJECT_TAX_LOCK_BLOCKED (with the real reason), since staff must fix the rule before the
 * invoice can be raised. Both events carry `source`: the client's billing confirmation or a staff
 * retry. A
 * missing outcome (the gate was a no-op) and `already_locked` (nothing was written) report nothing.
 *
 * Never throws: the lock is already committed, and a logging or analytics fault must not turn a
 * successful confirm into a failure for the person who triggered it.
 */
export function reportKickoffTaxLock(
  requestId: string,
  outcome: KickoffTaxLockOutcome | null | undefined,
  distinctId: string,
  source: KickoffTaxLockSource
): void {
  if (!outcome || outcome.outcome === 'already_locked') {
    return;
  }

  try {
    if (outcome.outcome === 'locked') {
      log.info('Project tax locked', {
        requestId,
        billingEntity: outcome.billingEntityCode,
        ruleId: outcome.ruleId,
        rateBps: outcome.rateBps,
        label: outcome.label,
        previewDiffered: outcome.previewDiffered,
        deliveredToAustralia: outcome.deliveredToAustralia,
        deliveredToAustraliaSource: outcome.deliveredToAustraliaSource,
        source,
      });
      trackServerAndFlush(PROJECT_SERVER_EVENTS.PROJECT_TAX_LOCKED, {
        request_id: requestId,
        billing_entity: outcome.billingEntityCode,
        rate_bps: outcome.rateBps,
        preview_differed: outcome.previewDiffered,
        delivered_to_australia: outcome.deliveredToAustralia,
        delivered_to_australia_source: outcome.deliveredToAustraliaSource,
        source,
        distinct_id: distinctId,
      });
      return;
    }

    log.warn('Project tax lock blocked', { requestId, reason: outcome.reason, source });
    trackServerAndFlush(PROJECT_SERVER_EVENTS.PROJECT_TAX_LOCK_BLOCKED, {
      request_id: requestId,
      reason: outcome.reason,
      source,
      distinct_id: distinctId,
    });
  } catch (error) {
    log.warn('Tax lock reporting failed', {
      requestId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
