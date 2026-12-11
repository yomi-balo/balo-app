import 'server-only';

import { expertAgencyLinkRepository } from '@balo/db';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import type { LinkExpertAgencyOutcome } from './types';

/**
 * BAL-356 / ADR-1034 — the authoritative expert→agency WRITE orchestrator. It delegates to
 * `expertAgencyLinkRepository.link` (BAL-688 moved the resolution and the agency transactions
 * into `@balo/db`, so the one-off API backfill script links a profile the same way) and returns
 * a structured result; the caller (`linkExpertAgencyAction`) maps that result to analytics and
 * notifications AFTER the transaction commits (`@balo/db` emits neither).
 *
 * The outcome is RE-RESOLVED server-side from the session email: the client-supplied `kind` is
 * never trusted. An idempotency guard makes resume / double-click a no-op.
 */

export interface LinkExpertAgencyInput {
  userId: string;
  email: string;
  /**
   * Authoritative (DB-sourced) verification state of `email`. ADR-1034: an unverified
   * email re-resolves to SOLO — it can never provision or join a domain.
   */
  emailVerified: boolean;
  /** For the SOLO internal payout-entity name (never surfaced to the solo expert). */
  firstName: string | null;
  lastName: string | null;
  expertProfileId: string;
}

export interface LinkResult {
  outcome: LinkExpertAgencyOutcome;
  agencyId: string;
  /** True only on a fresh create/join — gates the post-commit notification publish. */
  fresh: boolean;
  membershipId?: string;
}

export async function runLinkExpertAgency(input: LinkExpertAgencyInput): Promise<LinkResult> {
  return expertAgencyLinkRepository.link(input);
}

/**
 * Post-commit notifications for a resolution result (§10). Best-effort — swallows +
 * logs so a notification hiccup can NEVER turn a committed write into a user-facing
 * failure. Published only on the freshly-created branch:
 *   - JOIN     → reuse the existing `party.member_joined_via_domain` (partyType agency)
 *   - PROVISION→ the new `agency.provisioned` event (rule/template deferred to BAL-348)
 *   - SOLO / already_linked → nothing (never say "agency" to a solo expert).
 * Idempotent on retries via the stable `correlationId` (membershipId / agencyId) →
 * BullMQ jobId dedup.
 */
export async function publishAgencyResolutionNotifications(
  result: LinkResult,
  userId: string
): Promise<void> {
  try {
    if (result.outcome === 'join' && result.membershipId !== undefined) {
      await publishNotificationEvent('party.member_joined_via_domain', {
        correlationId: result.membershipId,
        partyType: 'agency',
        partyId: result.agencyId,
        userId,
      });
      return;
    }
    if (result.outcome === 'provision') {
      await publishNotificationEvent('agency.provisioned', {
        correlationId: result.agencyId,
        agencyId: result.agencyId,
        ownerUserId: userId,
      });
    }
  } catch (error) {
    log.error('Agency resolution notification publish failed (write unaffected)', {
      userId,
      outcome: result.outcome,
      agencyId: result.agencyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    // Swallow — a notification failure must never fail the committed write.
  }
}
