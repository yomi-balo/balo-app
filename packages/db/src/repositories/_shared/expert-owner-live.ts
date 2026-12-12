import { eq, sql, type SQL } from 'drizzle-orm';
import { userRowIsLive } from '@balo/shared/authz';
import { expertProfiles, users } from '../../schema';
import type { DbTx } from './engagement-supertype';

/**
 * "The user who owns this expert profile is live", as a correlated `EXISTS` over `users`.
 *
 * ⚠ THE CANONICAL DEFINITION OF "LIVE" IS `userRowIsLive` in `@balo/shared/authz`
 * (`deleted_at IS NULL AND status = 'active'`). This is its SQL twin, for the reads that must
 * filter in the query rather than test a fetched row. `expert-owner-live.integration.test.ts`
 * pins the two together over every `users.status` × `deleted_at` combination, so a change to
 * either side fails there. The `'active'` literal is inlined because an enum literal at query
 * time is always safe and a bound parameter would only obscure the twin.
 *
 * `expert_profiles` has no `deleted_at`, so an expert's soft delete and suspension both live on
 * the owning `users` row, and every public expert read and every expert-targeting filter uses
 * this one fragment: the public profile, the public slot route's visibility read and the gated
 * profile usernames (all through `expertProfileIsPublic`, `expert-profile-public.ts`), and
 * search (results, the zero-results recount and facet totals).
 *
 * ⚠ IT IS A RAW `sql` EXISTS, NOT `exists(db.select()…)`. The relational query builder
 * aliases the top-level table as `"expertProfiles"`; a Column embedded in a raw `sql` template
 * renders WITH whatever alias is in scope, whereas a nested `db.select()` compiles as an
 * independent query and emits the bare `"expert_profiles"`, which is not in the relational
 * query's FROM (Postgres 42P01). `consultationCountExpression` correlates the same way. The
 * inner alias `live_owner` is distinct from the `users u` join the search query carries.
 */
export const expertOwnerIsLive: SQL = sql`EXISTS (
  SELECT 1 FROM users live_owner
  WHERE live_owner.id = ${expertProfiles.userId}
    AND live_owner.deleted_at IS NULL
    AND live_owner.status = 'active'
)`;

/**
 * The expert a proposal or engagement names can no longer take on work: the owning user is
 * suspended, retired (`inactive`, ADR-1062) or soft-deleted. Thrown by the writers that commit
 * a client to that expert, so a retired login never gains new work it cannot sign in to deliver.
 */
export class ExpertNoLongerAvailableError extends Error {
  constructor(expertProfileId: string) {
    super(`The user who owns expert profile ${expertProfileId} is not live`);
    this.name = 'ExpertNoLongerAvailableError';
  }
}

/**
 * Inside `tx`, take the owning `users` row of `expertProfileId` `FOR SHARE` and throw
 * `ExpertNoLongerAvailableError` unless it is live (`userRowIsLive`, the canonical rule). The
 * share lock holds until `tx` ends, so an agency departure that retires the login
 * (`agencyDeparturesRepository.endAgencyMembership`, which updates `users.status`) waits for
 * this transaction, or this one sees the committed `inactive`. No caller holds a `users` lock
 * when it calls this, and the departure takes no lock any caller holds, so no cycle can form.
 */
export async function assertExpertOwnerLiveTx(tx: DbTx, expertProfileId: string): Promise<void> {
  const [owner] = await tx
    .select({ status: users.status, deletedAt: users.deletedAt })
    .from(expertProfiles)
    .innerJoin(users, eq(users.id, expertProfiles.userId))
    .where(eq(expertProfiles.id, expertProfileId))
    .for('share', { of: users });
  if (owner === undefined || !userRowIsLive(owner)) {
    throw new ExpertNoLongerAvailableError(expertProfileId);
  }
}
