import 'server-only';

import { auditEventsRepository } from '@balo/db';
import { log } from '@/lib/logging';

/**
 * The per-user hourly cap on creating cases, mirroring `apps/api`'s `BOOKING_USER_RATE_LIMIT`
 * (30/hour) so the two hops are bounded alike. Counted over `engagement.created` audit rows,
 * because `apps/web` has no Redis. See `auditEventsRepository.countByActorAndActionSince` for
 * why a counter (not a reservation) is the right trade here.
 *
 * ⚠ SCOPED TO CASES ONLY. `engagement.created` is emitted by every engagement-creation path
 * (case bookings AND project kickoffs — `_shared/delivery-audit.ts`), so counting the bare
 * action would let a burst of approved project kickoffs consume a client's case budget with no
 * case involved. {@link enforceCaseCreateRateLimit} passes `engagementType: 'case'`, which
 * filters on `metadata.engagement_type`.
 */
const CASE_CREATE_MAX_PER_WINDOW = 30;
const CASE_CREATE_WINDOW_MS = 3_600_000;

export type CaseCreateRateLimitResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: 'rate_limited' | 'booking_failed' };

/**
 * Bounds every path that creates a case row for a user: booking a consultation and opening a case
 * by message share this one budget. Each does its most expensive work (engagement, case, audit
 * and conversation rows) before any downstream limiter can see it.
 *
 * ⚠ ONLY THE CREATE PATH IS COUNTED. A replay or an attach writes no engagement, so neither
 * consumes budget and neither can be blocked by it: a user at their cap can still retry a
 * submit they have already started, which is what the idempotency key exists for.
 *
 * ⚠ FAILS CLOSED on a read error, matching `apps/api`'s limiter (which answers `503` rather
 * than "carry on unlimited"). A create whose budget cannot be checked is refused.
 */
export async function enforceCaseCreateRateLimit(
  userId: string
): Promise<CaseCreateRateLimitResult> {
  try {
    const recent = await auditEventsRepository.countByActorAndActionSince({
      actorUserId: userId,
      action: 'engagement.created',
      engagementType: 'case',
      since: new Date(Date.now() - CASE_CREATE_WINDOW_MS),
    });
    if (recent >= CASE_CREATE_MAX_PER_WINDOW) {
      log.warn('Case creation rate-limited at the case hop', { userId, recent });
      return { ok: false, code: 'rate_limited' };
    }
    return { ok: true };
  } catch (error) {
    log.error('Case-creation rate-limit read failed — failing CLOSED', {
      userId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, code: 'booking_failed' };
  }
}
