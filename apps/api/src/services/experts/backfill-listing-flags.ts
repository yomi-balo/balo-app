/**
 * backfill-listing-flags (BAL-704 / ADR-1065) — the core of the one-off script that reconciles
 * both listing flags (`searchable` and `bookable`) for every expert profile.
 *
 * It goes through the same plan, commit and emit seam as every other reconcile path
 * (`searchability.ts`), so the rule stays defined once. The commit is the repository's
 * compare-and-set, so a re-run is idempotent: a profile already at its targets writes nothing.
 * It publishes NO notifications: the experts did nothing, so a `searchable` flip made by the
 * backfill must not email them, and a backfill that mails people is not one an operator can
 * safely dry-run and re-run.
 *
 * Dry-run by default: a dry run reads and derives, and never calls commit.
 */
import { expertSearchabilityRepository } from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { mapWithConcurrency } from '../../lib/map-with-concurrency.js';
import {
  commitSearchabilityPlan,
  emitSearchabilityChange,
  planSearchabilityReconciliation,
} from './searchability.js';

const log = createLogger('backfill-listing-flags');

/** Profiles reconciled at once; small enough not to starve the DB pool of other work. */
const BACKFILL_CONCURRENCY = 4;

/** Each flag's committed value and the value the derivation targets. */
export interface ListingFlagsDelta {
  expertProfileId: string;
  currentSearchable: boolean;
  targetSearchable: boolean;
  currentBookable: boolean;
  targetBookable: boolean;
}

export type ListingFlagsBackfillRow =
  | ({ mode: 'dry_run' } & ListingFlagsDelta)
  | ({ mode: 'applied'; changed: boolean } & ListingFlagsDelta)
  | { mode: 'failed'; expertProfileId: string; error: string };

export interface ListingFlagsBackfillResult {
  rows: ListingFlagsBackfillRow[];
  /** Rows with `mode: 'failed'`. */
  failed: number;
}

async function reconcileOne(
  expertProfileId: string,
  apply: boolean
): Promise<ListingFlagsBackfillRow> {
  try {
    const plan = await planSearchabilityReconciliation({
      expertProfileId,
      source: 'listing_flags_backfill',
    });
    if (plan === null) {
      throw new Error('expert profile or its user row not found');
    }

    const delta: ListingFlagsDelta = {
      expertProfileId,
      currentSearchable: plan.currentSearchable,
      targetSearchable: plan.targetSearchable,
      currentBookable: plan.currentBookable,
      targetBookable: plan.targetBookable,
    };
    if (!apply) return { mode: 'dry_run', ...delta };

    const result = plan.needsWrite
      ? await commitSearchabilityPlan(plan, {
          source: 'listing_flags_backfill',
          actorUserId: null,
        })
      : ({ changed: false } as const);
    await emitSearchabilityChange({
      expertProfileId,
      plan,
      result,
      source: 'listing_flags_backfill',
      publishNotification: false,
    });
    return { mode: 'applied', changed: result.changed, ...delta };
  } catch (error_: unknown) {
    const error = error_ instanceof Error ? error_.message : String(error_);
    log.error(
      { expertProfileId, error, stack: error_ instanceof Error ? error_.stack : undefined },
      'listing_flags_backfill_failed'
    );
    return { mode: 'failed', expertProfileId, error };
  }
}

/**
 * Reconciles every expert profile. One failing profile is recorded and counted; the rest still
 * run.
 */
export async function runListingFlagsBackfill(input: {
  apply: boolean;
}): Promise<ListingFlagsBackfillResult> {
  const ids = await expertSearchabilityRepository.listAllProfileIds();
  const rows = await mapWithConcurrency(ids, BACKFILL_CONCURRENCY, (id) =>
    reconcileOne(id, input.apply)
  );
  return { rows, failed: rows.filter((row) => row.mode === 'failed').length };
}
