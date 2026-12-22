import 'server-only';

import { expertSearchabilityRepository, type ExpertSearchabilityWriteResult } from '@balo/db';
import {
  buildBookabilityAnalyticsProperties,
  buildSearchabilityAnalyticsProperties,
  type ExpertChecklistDerivation,
} from '@balo/shared/experts';
import { log } from '@/lib/logging';
import { trackServerAndFlush, EXPERT_SETUP_SERVER_EVENTS } from '@/lib/analytics/server';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { notifyClientsExpertBookableAfterResponse } from '@/lib/expert/bookable-notice';

/**
 * BAL-414 (D3.2) — the web-side read-path reconciliation. `getChecklistStatus()` calls this
 * on EVERY render (`cache()`-wrapped, so once per request even though three routes call it),
 * as the backstop for the five non-calendar items — the server-side API triggers (§B/§C of
 * the plan) own the calendar-credential half. Now writes BOTH directions (D1), where the
 * pre-BAL-414 code only ever set `searchable: true`. Since ADR-1065 it reconciles both listing
 * flags: `searchable` (profile + rate) and `bookable` (searchable + calendar + weekly schedule +
 * verified mobile).
 *
 * Self-wraps in a transaction — `apps/web` has no caller-supplied executor to join, unlike
 * `apps/api`'s credential-break path, which must join the credential-status transaction. The
 * write is the SAME conditional compare-and-set as every other trigger
 * (`expertSearchabilityRepository.applySearchable`), so a stable state (the overwhelmingly
 * common case — most renders change nothing) writes no row, logs nothing, tracks nothing, and
 * publishes nothing. That idempotence is what makes it safe to call on every page load.
 *
 * ⚠ CHEAP-4 (fix round 1) — `currentSearchable` (already in hand from
 * `expertSearchabilityRepository.loadInputs`, no second query) skips the repository round trip
 * — a BEGIN/UPDATE/COMMIT — when both flags already equal the derivation's, mirroring the
 * `needsWrite` advisory fast path `apps/api`'s `reconcileExpertSearchability` already uses.
 * ADVISORY ONLY: the conditional compare-and-set inside `applySearchable` remains the
 * correctness guarantee (see that repository's docblock) — this is purely a fast path over the
 * overwhelmingly common no-change case, never a substitute for the CAS itself.
 */
export interface ReconcileFromReadInput {
  readonly expertProfileId: string;
  /** The session user viewing their own dashboard — D6's `dashboard_read` source is the one
   *  case with a genuine human actor; every other source is a system actor (`null`). */
  readonly actorUserId: string;
  readonly derivation: ExpertChecklistDerivation;
  /** The committed value of `expert_profiles.searchable` at read time — CHEAP-4's advisory
   *  fast-path input. */
  readonly currentSearchable: boolean;
  /** The committed value of `expert_profiles.bookable` at read time — the other fast-path input. */
  readonly currentBookable: boolean;
  /** S2 — recorded into `audit_events.metadata` (never used to gate authorization) when the
   *  session viewing this dashboard is a staff member's impersonated session. */
  readonly actorImpersonating?: boolean;
  /** BAL-553 — the impersonating staff member's own user id, alongside `actorImpersonating`. */
  readonly actorImpersonatorUserId?: string;
}

type ChangedWriteResult = Extract<ExpertSearchabilityWriteResult, { changed: true }>;

function emitBookabilityChange(
  input: ReconcileFromReadInput,
  transition: NonNullable<ChangedWriteResult['bookableTransition']>
): void {
  const { derivation } = input;
  log.info('Expert bookability changed', {
    expertProfileId: input.expertProfileId,
    bookable: derivation.bookable,
    previousBookable: transition.previousBookable,
    source: 'dashboard_read',
    failingItems: derivation.bookableFailingItems,
  });

  trackServerAndFlush(
    EXPERT_SETUP_SERVER_EVENTS.BOOKABILITY_CHANGED,
    buildBookabilityAnalyticsProperties({
      expertProfileId: input.expertProfileId,
      bookable: derivation.bookable,
      previousBookable: transition.previousBookable,
      failingItems: derivation.bookableFailingItems,
      source: 'dashboard_read',
    })
  );

  if (!transition.previousBookable && derivation.bookable) {
    notifyClientsExpertBookableAfterResponse(input.expertProfileId);
  }
}

async function emitSearchableChange(
  input: ReconcileFromReadInput,
  transition: NonNullable<ChangedWriteResult['searchableTransition']>
): Promise<void> {
  const { derivation } = input;
  log.info('Expert searchability changed', {
    expertProfileId: input.expertProfileId,
    searchable: derivation.searchable,
    previousSearchable: transition.previousSearchable,
    source: 'dashboard_read',
    failingItems: derivation.searchableFailingItems,
    auditEventId: transition.auditEventId,
  });

  trackServerAndFlush(
    EXPERT_SETUP_SERVER_EVENTS.SEARCHABILITY_CHANGED,
    buildSearchabilityAnalyticsProperties({
      expertProfileId: input.expertProfileId,
      searchable: derivation.searchable,
      previousSearchable: transition.previousSearchable,
      failingItems: derivation.searchableFailingItems,
    })
  );

  try {
    if (derivation.searchable) {
      await publishNotificationEvent('expert.searchability_restored', {
        correlationId: transition.auditEventId,
        expertProfileId: input.expertProfileId,
      });
    } else {
      await publishNotificationEvent('expert.searchability_lost', {
        correlationId: transition.auditEventId,
        expertProfileId: input.expertProfileId,
        failingItems: [...derivation.searchableFailingItems],
      });
    }
  } catch (error: unknown) {
    // `publishNotificationEvent` is documented never to throw (it swallows internally), but
    // guarding here costs nothing and keeps this function's contract honest independent of
    // that implementation detail.
    log.error('Failed to publish expert searchability notification', {
      event: derivation.searchable ? 'expert.searchability_restored' : 'expert.searchability_lost',
      expertProfileId: input.expertProfileId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
}

export async function reconcileFromRead(
  input: ReconcileFromReadInput
): Promise<ExpertSearchabilityWriteResult> {
  // CHEAP-4 — advisory fast path only. `applySearchable`'s own compare-and-set would no-op
  // anyway; skipping the round trip on the common no-change case just avoids the extra
  // BEGIN/UPDATE/COMMIT on every dashboard render. Whether anything actually "changed" always
  // comes from the repository, never from this comparison.
  if (
    input.currentSearchable === input.derivation.searchable &&
    input.currentBookable === input.derivation.bookable
  ) {
    return { changed: false };
  }

  const result = await expertSearchabilityRepository.applySearchable({
    expertProfileId: input.expertProfileId,
    searchable: input.derivation.searchable,
    bookable: input.derivation.bookable,
    actorUserId: input.actorUserId,
    source: 'dashboard_read',
    failingItems: input.derivation.failingItems,
    actorImpersonating: input.actorImpersonating,
    actorImpersonatorUserId: input.actorImpersonatorUserId,
  });

  if (!result.changed) return result;

  if (result.bookableTransition !== null) {
    emitBookabilityChange(input, result.bookableTransition);
  }
  if (result.searchableTransition !== null) {
    await emitSearchableChange(input, result.searchableTransition);
  }

  return result;
}
