import { and, isNull, type SQL } from 'drizzle-orm';
import { requestExpertRelationships } from '../../schema';

/**
 * THE "LIVE RELATIONSHIP" PREDICATE (BAL-702): not soft-deleted AND not handed over.
 *
 * A handed-over track (`handed_over_at` set by `proposalHandoversRepository`) keeps
 * `deleted_at` NULL so its history stays readable, but it is closed for everything else: no new
 * call, no hosting, no listing, no rollup, no new share. Every read that means "the live
 * relationship" uses this predicate rather than `deleted_at IS NULL` alone, so a handed-over
 * track is invisible to it exactly as a soft-deleted one is.
 *
 * The reads that DO see a handed-over track are named "retained" and filter `deleted_at IS NULL`
 * only (`requestExpertRelationshipsRepository.findRetainedById` and
 * `listHandedOverByRequest`, plus the owner lookup behind past `request_interaction` recaps).
 *
 * ⚠ NOT FOR AN `onConflict` ARBITER. `request_expert_relationship_unique_idx` is partial on
 * `deleted_at IS NULL` alone, and an arbiter must restate that predicate exactly (42P10), so a
 * handed-over row keeps its (request, expert) slot.
 */
export function relationshipIsLive(): SQL | undefined {
  return and(
    isNull(requestExpertRelationships.deletedAt),
    isNull(requestExpertRelationships.handedOverAt)
  );
}
