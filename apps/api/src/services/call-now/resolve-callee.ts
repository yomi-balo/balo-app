/**
 * BAL-649 (decisions 7 & 10) — WHO GETS RUNG.
 *
 * · A CLIENT caller rings the delivering expert: `expertSettings.userId`, in the expert's own
 *   time zone. A delivering expert who no longer holds a live membership of the case's pinned
 *   agency (BAL-687) is `departed`: NO callee, with no fallback to the agency's admins.
 * · An EXPERT caller rings the client-side booker. A case has no "booker" column, so that person
 *   is the actor of the case's `engagement.created` audit row (written by the booking itself).
 *   A `NULL` actor (a seeded case) or a booker who no longer holds `participate` on the company
 *   resolves to NO callee — there is deliberately no fallback to another member (decision 10).
 *
 * ⚠ THE RESULT IS STORED ON THE RING (`callee_user_id`), so a later membership change cannot
 * re-point a ring that is already sounding.
 */
import {
  auditEventsRepository,
  partyMembershipsRepository,
  usersRepository,
  type CaseEngagementRow,
} from '@balo/db';
import { CAPABILITIES, DELIVERING_EXPERT_REFUSED_LOG, roleHasCapability } from '@balo/shared/authz';
import { createLogger } from '@balo/shared/logging';
import type { CallSide } from '@balo/shared/meetings';

import { deliveringExpertStandingIn } from '../meetings/delivering-party.js';

const log = createLogger('call-now-callee');

/** Why no callee could be resolved. A LOG field, never a wire value. */
export type CalleeUnresolvedReason = 'no_actor' | 'departed' | 'self';

export type ResolveCalleeResult =
  | { ok: true; userId: string; timeZone: string }
  | { ok: false; reason: CalleeUnresolvedReason };

interface ResolveCalleeBase {
  caseRow: CaseEngagementRow;
  callerUserId: string;
}

/**
 * A client caller rings the delivering expert, named by the expert's settings. An expert caller
 * rings the booker, who is read from the case alone — so the gates can resolve the booker
 * alongside the expert's settings instead of after them.
 */
export type ResolveCalleeInput =
  | (ResolveCalleeBase & {
      side: Extract<CallSide, 'client'>;
      /** The delivering expert's settings, from `expertsRepository.findResolverSettings`. */
      expertSettings: { userId: string; timezone: string };
    })
  | (ResolveCalleeBase & { side: Extract<CallSide, 'expert'> });

function unresolved(
  input: ResolveCalleeInput,
  reason: CalleeUnresolvedReason
): ResolveCalleeResult {
  log.warn(
    { engagementId: input.caseRow.id, callerUserId: input.callerUserId, side: input.side, reason },
    'Call now callee could not be resolved'
  );
  return { ok: false, reason };
}

async function resolveBooker(input: ResolveCalleeInput): Promise<ResolveCalleeResult> {
  const created = await auditEventsRepository.findLatestByEntityAndAction({
    entityType: 'engagement',
    entityId: input.caseRow.id,
    action: 'engagement.created',
  });
  const bookerUserId = created?.actorUserId ?? null;
  if (bookerUserId === null) {
    return unresolved(input, 'no_actor');
  }

  // The zone is read alongside the role rather than after it: a departed booker wastes one read,
  // and every other caller saves a round trip.
  const [role, context] = await Promise.all([
    partyMembershipsRepository.getMemberRole('company', input.caseRow.companyId, bookerUserId),
    usersRepository.findTimezoneContext(bookerUserId, undefined),
  ]);
  if (role === undefined || !roleHasCapability(role, CAPABILITIES.PARTICIPATE)) {
    return unresolved(input, 'departed');
  }

  return { ok: true, userId: bookerUserId, timeZone: context?.savedTimezone ?? 'UTC' };
}

/**
 * The delivering expert, unless their membership of the case's pinned agency ended. The
 * standing is `deliveringExpertStandingIn`, the single definition read as a recipient fact;
 * a departed expert logs the shared refused warning (once, instead of the generic one).
 */
async function resolveDeliveringExpert(
  input: Extract<ResolveCalleeInput, { side: 'client' }>
): Promise<ResolveCalleeResult> {
  const { userId, timezone } = input.expertSettings;
  const standing = await deliveringExpertStandingIn(input.caseRow.deliveringAgencyId, userId);
  if (standing === 'membership_ended') {
    log.warn(
      { userId, engagementId: input.caseRow.id, surface: 'call_now' },
      DELIVERING_EXPERT_REFUSED_LOG
    );
    return { ok: false, reason: 'departed' };
  }
  return { ok: true, userId, timeZone: timezone };
}

export async function resolveCallee(input: ResolveCalleeInput): Promise<ResolveCalleeResult> {
  const resolved: ResolveCalleeResult =
    input.side === 'client' ? await resolveDeliveringExpert(input) : await resolveBooker(input);

  if (resolved.ok && resolved.userId === input.callerUserId) {
    return unresolved(input, 'self');
  }
  return resolved;
}
