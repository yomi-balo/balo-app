import { db } from '../client';
import type { PartyType } from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { partyJoinRequestsRepository } from './party-join-requests';
import { partyMembershipsRepository } from './party-memberships';
import { partyJoinOptoutsRepository } from './party-join-optouts';
import { agencyDeparturesRepository } from './agency-departures';

/**
 * party-join (BAL-345 §2.6) — the escape-hatch orchestrator. Mutates up to three
 * tables (request/membership + opt-out) and MUST be atomic: a crash between the
 * soft-remove/withdraw and the opt-out would leave the two out of sync. So it
 * opens ONE `db.transaction` and threads `tx` into every write (it CANNOT be
 * three sequential self-wrapping repo calls). It also owns auto-vs-request branch
 * selection and idempotency.
 *
 * `requestId` is NEVER client-supplied — the live pending request is resolved
 * server-side via `findPendingByUserAndParty(..., userId)` inside the same tx.
 *
 * Leaving an AGENCY ends the membership through `agencyDeparturesRepository.endAgencyMembership`
 * (reason `left`), whatever its join method, in the same tx. That operation decides the login and
 * the linked expert profile: on an email outside the agency's domains the profile moves to a new
 * agency-of-one, so engagements created afterwards are not pinned to the agency they left.
 */

export interface LeaveDomainPartyInput {
  partyType: PartyType;
  partyId: string;
  userId: string;
}

export type LeaveDomainPartyResult = {
  path: 'auto' | 'request';
  /** false on a no-op double-submit (nothing was withdrawn/removed). */
  changed: boolean;
  /** The agency-of-one the leaver's expert profile now links, or null when none was created. */
  soloAgencyId: string | null;
};

export const partyJoinRepository = {
  /**
   * Leave a domain-driven party and record the durable opt-out, atomically:
   *  - a LIVE pending request exists → withdraw it + opt-out (`path: 'request'`)
   *  - else, for a company → soft-remove the live `domain_match` membership + opt-out
   *  - else, for an agency → end ANY non-owner live membership via `endAgencyMembership`
   *    (reason `left`, actor = the leaver) + opt-out
   * The last two report `path: 'auto'`, with `changed` reflecting whether a membership actually
   * ended. All writes commit or roll back together. Idempotent: a double-submit finds no pending
   * request and no live membership → opt-out DO-NOTHINGs → `changed: false` (the caller skips
   * duplicate analytics on `!changed`). An agency owner cannot leave: `changed: false`, and the
   * opt-out is still recorded.
   *
   * An APPROVED request is terminal (not pending) with a live domain_match
   * membership → the auto path runs and reports `path: 'auto'`. Acceptable in v1.
   *
   * `soloAgencyId` is the agency-of-one `endAgencyMembership` created when the leaver's login is
   * their own and their expert profile linked the agency; null otherwise.
   */
  leaveDomainParty: async (
    party: LeaveDomainPartyInput,
    exec?: DbExecutor
  ): Promise<LeaveDomainPartyResult> => {
    const actor = { ...party, actorUserId: party.userId };
    const run = async (tx: DbExecutor): Promise<LeaveDomainPartyResult> => {
      // 1. Prefer the request path: a LIVE pending request for this (user, party)?
      const pending = await partyJoinRequestsRepository.findPendingByUserAndParty(
        party.partyType,
        party.partyId,
        party.userId,
        tx
      );
      if (pending !== undefined) {
        await partyJoinRequestsRepository.withdraw(
          { requestId: pending.id, actorUserId: party.userId },
          tx
        );
        await partyJoinOptoutsRepository.optOut(actor, tx);
        return { path: 'request', changed: true, soloAgencyId: null };
      }

      // 2. An agency: end the live membership (no-op if none), then record the opt-out.
      if (party.partyType === 'agency') {
        const left = await leaveAgencyInTx(tx, party.partyId, party.userId);
        await partyJoinOptoutsRepository.optOut(actor, tx);
        return { path: 'auto', ...left };
      }

      // 3. A company: soft-remove the live domain_match membership (no-op if none), then
      //    record the opt-out (idempotent).
      const removed = await partyMembershipsRepository.softRemoveDomainMembership(actor, tx);
      await partyJoinOptoutsRepository.optOut(actor, tx);
      return { path: 'auto', changed: removed.outcome === 'removed', soloAgencyId: null };
    };
    return exec ? run(exec) : db.transaction(run);
  },
};

/**
 * End the leaver's live agency membership, gated on the role read on the same transaction. No
 * live membership, the owner's, or a role changed concurrently (`stale`) ends nothing.
 */
async function leaveAgencyInTx(
  tx: DbExecutor,
  agencyId: string,
  userId: string
): Promise<{ changed: boolean; soloAgencyId: string | null }> {
  const role = await partyMembershipsRepository.getMemberRole('agency', agencyId, userId, tx);
  if (role === undefined) return { changed: false, soloAgencyId: null };
  const ended = await agencyDeparturesRepository.endAgencyMembership(
    { agencyId, userId, actorUserId: userId, reason: 'left', expectedRole: role },
    tx
  );
  return ended.outcome === 'ended'
    ? { changed: true, soloAgencyId: ended.soloAgencyId }
    : { changed: false, soloAgencyId: null };
}
