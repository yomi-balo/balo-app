import { describe, it, expect } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../client';
import {
  auditEvents,
  expertPayoutDetails,
  expertProfiles,
  CALENDAR_CREDENTIAL_STATUSES,
  type CalendarCredentialStatus,
} from '../schema';
import { hasLiveCalendarConnection, deriveExpertChecklist } from '@balo/shared/experts';
import { agencyFactory, expertDraftFactory, userFactory } from '../test/factories';
import { seedApirocConnection } from '../test/helpers/seed-apiroc-connection';
import { availabilityRulesRepository } from './availability-rules';
import { expertsRepository } from './experts';
import { calendarRepository } from './calendar';
import { payoutsRepository } from './payouts';
import { usersRepository } from './users';
import {
  expertSearchabilityRepository,
  EXPERT_SEARCHABILITY_AUDIT_ENTITY_TYPE,
  EXPERT_SEARCHABILITY_GRANTED_ACTION,
  EXPERT_SEARCHABILITY_REVOKED_ACTION,
  type ExpertSearchabilitySnapshot,
} from './expert-searchability';

/**
 * BAL-414 — `expertSearchabilityRepository` against REAL Postgres.
 *
 * ⚠⚠ THIS SUITE IS NOT A COVERAGE CHECKBOX. It is the ONLY gate in the repository that can
 * catch these failure modes, every one of which leaves typecheck, lint AND a mocked unit test
 * green:
 *
 *   · **D4 ANY-ACTIVE collapsing back to one row.** Connections are per-(expert, provider)
 *     since BAL-467. If the read ever narrows to "the expert's connection", an expert holding
 *     an EXPIRED Google and a healthy Microsoft reads `calendar: false` — and under symmetric
 *     revocation that is a WRONGFUL DE-LISTING that also 404s their public profile page. Only
 *     real rows in a real table can prove the array is the whole live set.
 *
 *   · **A soft-deleted connection resurrecting.** "Disconnected" has TWO representations — a
 *     soft-deleted row AND an EXPIRED/REVOKED row — and they are handled in two different
 *     places (SQL filter vs. the shared rule). A dropped `deleted_at IS NULL` keeps a
 *     disconnected expert listed and bookable.
 *
 *   · **The conditional compare-and-set degrading into an unconditional write.** `searchable`
 *     and `bookable` have several writers. Lose the compare and `changed` is true on every
 *     call, which means a duplicate `audit_events` row, a duplicate notification and a
 *     duplicate analytics event on every retried job and every dashboard render.
 *
 *   · **A `bookable` flip read as a searchability transition.** A calendar break flips only
 *     `bookable`; reporting it as `searchable` would audit it and email a listed expert that
 *     they left search.
 *
 *   · **The audit row escaping the transaction.** A crash between the boolean flip and the
 *     audit append leaves an unexplainable de-listing.
 *
 *   · **PII over-hydration.** A relational `with:` would pull `users.workos_id` / `email` into
 *     a value that flows into an RSC render tree.
 *
 * ⚠ WHAT THIS HARNESS CANNOT PROVE: genuine concurrency. Every test runs inside ONE
 * transaction on a `max: 1` pool, so two racing writers are inexpressible here. The
 * compare-and-set RACE argument is documented in the repository docblock; what is asserted
 * below is its single-writer consequence — a redundant write is a no-op with no audit row.
 *
 * ⚠ Docker-down does NOT silently pass: `global-setup.ts` throws and the process exits 1.
 * Still check the test COUNT, not just the exit code — a 0-exit with 0 tests run is the shape
 * a regression in the HARNESS itself would take.
 */

// ── Fixtures ──────────────────────────────────────────────────────

/** Seed one live connection for `(expert, provider)` at the given credential status. */
async function connect(
  expertProfileId: string,
  provider: string,
  credentialStatus: CalendarCredentialStatus = 'ACTIVE'
): Promise<{ id: string }> {
  const row = await seedApirocConnection({
    expertProfileId,
    provider,
    endUserAccountId: `eua_${provider}_${expertProfileId}`,
    providerEmail: `expert@${provider}.example`,
    credentialStatus,
  });
  return { id: row.id };
}

/** Give `agencyId` live payout details. */
async function addAgencyPayoutDetails(agencyId: string): Promise<void> {
  await payoutsRepository.upsertPayoutDetails(agencyId, {
    countryCode: 'AU',
    currency: 'AUD',
    transferMethod: 'LOCAL',
    entityType: 'PERSONAL',
    formValues: { account_name: 'Test Expert' },
  });
}

/**
 * Satisfy the `payouts` checklist item: link the expert to a fresh agency (their agency of one)
 * and give that agency payout details. Returns the agency id.
 */
async function addPayoutDetails(expertProfileId: string): Promise<string> {
  const agency = await agencyFactory();
  await expertsRepository.linkAgency(expertProfileId, agency.id);
  await addAgencyPayoutDetails(agency.id);
  return agency.id;
}

/** Satisfy the `availability` checklist item. */
async function addWeeklyRule(expertProfileId: string): Promise<void> {
  await availabilityRulesRepository.replaceForExpert(expertProfileId, [
    { dayOfWeek: 1, startTime: '09:00', endTime: '17:00' },
  ]);
}

/** `loadInputs`, with the `undefined` arm narrowed away so tests read cleanly. */
async function loadOrFail(expertProfileId: string): Promise<ExpertSearchabilitySnapshot> {
  const snapshot = await expertSearchabilityRepository.loadInputs(expertProfileId);
  if (snapshot === undefined) throw new Error(`no snapshot for ${expertProfileId}`);
  return snapshot;
}

/**
 * The D4 rule, expressed here as an ASSERTION over what the read returned — never as a second
 * definition of it (BLOCKER 5, fix round 1). This calls the SAME shared rule production code
 * uses (`hasLiveCalendarConnection` in `@balo/shared/experts`) rather than re-implementing the
 * `'ACTIVE'` comparison locally: a local re-implementation would drift in lockstep with the
 * production bug this test exists to catch (a DB vocabulary rename), so a rename would make
 * BOTH sides evaluate false and this test would still pass while the real rule silently
 * de-lists every expert on the platform. Importing the rule closes that hole; the anchor test
 * below (`CALENDAR_CREDENTIAL_STATUSES` contains `'ACTIVE'`) pins the OTHER half — that the
 * literal itself still exists in the vocabulary.
 */
function anyConnectionActive(snapshot: ExpertSearchabilitySnapshot): boolean {
  return hasLiveCalendarConnection(snapshot.inputs.calendarConnections);
}

async function auditRowsFor(expertProfileId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, EXPERT_SEARCHABILITY_AUDIT_ENTITY_TYPE),
        eq(auditEvents.entityId, expertProfileId)
      )
    );
}

async function readFlags(
  expertProfileId: string
): Promise<{ searchable: boolean; bookable: boolean }> {
  const rows = await db
    .select({ searchable: expertProfiles.searchable, bookable: expertProfiles.bookable })
    .from(expertProfiles)
    .where(eq(expertProfiles.id, expertProfileId));
  const [row] = rows;
  if (row === undefined) throw new Error(`no expert_profiles row for ${expertProfileId}`);
  return row;
}

async function readSearchable(expertProfileId: string): Promise<boolean> {
  return (await readFlags(expertProfileId)).searchable;
}

/** Set both flags directly, bypassing the writer, to stage a starting state. */
async function setFlags(
  expertProfileId: string,
  flags: { searchable: boolean; bookable: boolean }
): Promise<void> {
  await db.update(expertProfiles).set(flags).where(eq(expertProfiles.id, expertProfileId));
}

/** An expert who meets all six checklist items, with live payout details. */
async function completeExpert(): Promise<{ id: string; userId: string; googleId: string }> {
  const user = await userFactory({
    avatarUrl: 'https://cdn.test/a.png',
    phoneVerifiedAt: new Date('2026-08-01T00:00:00.000Z'),
  });
  const expert = await expertDraftFactory({ userId: user.id });
  await db
    .update(expertProfiles)
    .set({ headline: 'Architect', bio: 'CPQ.', rateCents: 20_000 })
    .where(eq(expertProfiles.id, expert.id));
  const google = await connect(expert.id, 'google', 'ACTIVE');
  await addWeeklyRule(expert.id);
  await addPayoutDetails(expert.id);
  return { id: expert.id, userId: user.id, googleId: google.id };
}

/** Derive both targets from a fresh read and write them, as every production trigger does. */
async function reconcile(
  expertProfileId: string,
  source: Parameters<typeof expertSearchabilityRepository.applySearchable>[0]['source']
): Promise<Awaited<ReturnType<typeof expertSearchabilityRepository.applySearchable>>> {
  const derived = deriveExpertChecklist((await loadOrFail(expertProfileId)).inputs);
  return expertSearchabilityRepository.applySearchable({
    expertProfileId,
    searchable: derived.searchable,
    bookable: derived.bookable,
    actorUserId: null,
    source,
    failingItems: derived.failingItems,
  });
}

// ── loadInputs: not-found ─────────────────────────────────────────

describe('expertSearchabilityRepository.loadInputs — not found', () => {
  it('returns undefined for an unknown expert profile id', async () => {
    await expect(expertSearchabilityRepository.loadInputs(randomUUID())).resolves.toBeUndefined();
  });

  /**
   * ⚠⚠ S1 (fix round 1) — REVERSED from the pre-fix-round behaviour. `expert_profiles` has no
   * `deleted_at` column, so there is nothing to guard on the profile itself; the `users` join
   * is where soft-delete used to enter (`isNull(users.deletedAt)`), which meant a soft-deleted
   * user matched ZERO rows and this returned `undefined` — indistinguishable from "profile does
   * not exist" and, worse, unreachable by `deriveExpertChecklist`, which is exactly the
   * structural hole S1 closes: the reconciler could never de-list the one class of expert that
   * most obviously must be de-listed. The join no longer filters `deleted_at`, so a soft-deleted
   * user's row now comes back DEFINED, with `userDeletedAt` populated for the derivation to act
   * on (see the S1 describe block below for the full de-list assertion).
   */
  it('returns a DEFINED snapshot, with userDeletedAt populated, when the user row is soft-deleted', async () => {
    const user = await userFactory({ avatarUrl: 'https://cdn.test/a.png' });
    const expert = await expertDraftFactory({ userId: user.id });
    await expect(expertSearchabilityRepository.loadInputs(expert.id)).resolves.toBeDefined();

    await usersRepository.softDelete(user.id);

    const snapshot = await loadOrFail(expert.id);
    expect(snapshot.inputs.userDeletedAt).toBeInstanceOf(Date);
  });
});

// ── S1: a soft-deleted user is de-listed end-to-end ───────────────

describe('S1 (fix round 1) — a soft-deleted user is de-listed, not skipped', () => {
  it('clears both flags on an otherwise-complete expert once their user row is soft-deleted', async () => {
    const expert = await completeExpert();

    const beforeDelete = deriveExpertChecklist((await loadOrFail(expert.id)).inputs);
    expect(beforeDelete.allComplete).toBe(true);
    await reconcile(expert.id, 'dashboard_read');
    expect(await readFlags(expert.id)).toEqual({ searchable: true, bookable: true });

    await usersRepository.softDelete(expert.userId);

    const afterDelete = deriveExpertChecklist((await loadOrFail(expert.id)).inputs);
    expect(afterDelete.allComplete).toBe(false);
    // The six-item vocabulary itself is untouched by the account-deletion state — only
    // the derived flags move, per S1's docblock in `checklist.ts`.
    expect(afterDelete.failingItems).toEqual([]);

    const result = await reconcile(expert.id, 'dashboard_read');
    expect(result).toMatchObject({
      changed: true,
      searchableTransition: { previousSearchable: true },
      bookableTransition: { previousBookable: true },
    });
    expect(await readFlags(expert.id)).toEqual({ searchable: false, bookable: false });
  });
});

// ── The departed marker reaches the derivation ────────────────────

describe('expertSearchabilityRepository.loadInputs — the agency departure marker', () => {
  it('reads agencyDepartedAt as null for a profile that never departed', async () => {
    const expert = await expertDraftFactory();

    const snapshot = await loadOrFail(expert.id);

    expect(snapshot.inputs.agencyDepartedAt).toBeNull();
  });

  it('surfaces agencyDepartedAt as a Date once the profile has departed', async () => {
    const expert = await expertDraftFactory();
    const departedAt = new Date();
    await db
      .update(expertProfiles)
      .set({ agencyDepartedAt: departedAt })
      .where(eq(expertProfiles.id, expert.id));

    const snapshot = await loadOrFail(expert.id);

    expect(snapshot.inputs.agencyDepartedAt).toBeInstanceOf(Date);
    expect(snapshot.inputs.agencyDepartedAt?.toISOString()).toBe(departedAt.toISOString());
  });
});

// ── loadInputs: the projection ────────────────────────────────────

describe('expertSearchabilityRepository.loadInputs — projection', () => {
  it('returns every checklist input in one read, with the profile/user columns joined', async () => {
    const verifiedAt = new Date('2026-08-01T00:00:00.000Z');
    const user = await userFactory({
      avatarUrl: 'https://cdn.test/avatar.png',
      phoneVerifiedAt: verifiedAt,
    });
    const expert = await expertDraftFactory({ userId: user.id });
    await db
      .update(expertProfiles)
      .set({ headline: 'Salesforce architect', bio: 'Ten years of CPQ.', rateCents: 25_000 })
      .where(eq(expertProfiles.id, expert.id));
    await connect(expert.id, 'google');
    await addWeeklyRule(expert.id);
    await addPayoutDetails(expert.id);

    const snapshot = await loadOrFail(expert.id);

    expect(snapshot.inputs.headline).toBe('Salesforce architect');
    expect(snapshot.inputs.bio).toBe('Ten years of CPQ.');
    expect(snapshot.inputs.avatarUrl).toBe('https://cdn.test/avatar.png');
    expect(snapshot.inputs.phoneVerifiedAt?.toISOString()).toBe(verifiedAt.toISOString());
    expect(snapshot.inputs.rateCents).toBe(25_000);
    expect(snapshot.inputs.hasActiveAvailabilityRules).toBe(true);
    expect(snapshot.inputs.hasPayoutDetails).toBe(true);
    expect(anyConnectionActive(snapshot)).toBe(true);
    expect(snapshot.currentSearchable).toBe(false);
    expect(snapshot.currentBookable).toBe(false);
    expect(snapshot.rateCents).toBe(25_000);
    expect(snapshot.availableForWork).toBe(true);
  });

  it('reads currentBookable false for a fresh profile (the column default), and the committed value after', async () => {
    const expert = await expertDraftFactory();
    expect((await loadOrFail(expert.id)).currentBookable).toBe(false);

    await setFlags(expert.id, { searchable: true, bookable: true });

    const snapshot = await loadOrFail(expert.id);
    expect(snapshot.currentBookable).toBe(true);
    expect(snapshot.currentSearchable).toBe(true);
    expect(Object.keys(snapshot.inputs)).not.toContain('bookable');
  });

  /**
   * BAL-591 — `availableForWork` rides on the snapshot for the settings tabs, but is NOT a
   * checklist input: pausing new work must never de-list an expert from search.
   */
  it('reports a paused expert as availableForWork=false without touching the checklist inputs', async () => {
    const expert = await expertDraftFactory();
    const before = await loadOrFail(expert.id);

    await expertsRepository.setAvailableForWork({
      expertProfileId: expert.id,
      availableForWork: false,
      actorUserId: expert.userId,
    });
    const after = await loadOrFail(expert.id);

    expect(before.availableForWork).toBe(true);
    expect(after.availableForWork).toBe(false);
    expect(after.inputs).toEqual(before.inputs);
    expect(deriveExpertChecklist(after.inputs)).toEqual(deriveExpertChecklist(before.inputs));
  });

  /**
   * BAL-603 — `username` and `liveCelebrationSeenAt` ride on the snapshot for the live-status
   * badge and the one-time go-live card, as top-level siblings of `availableForWork`. NOT
   * checklist inputs: stamping the card must never move the checklist.
   */
  it('returns username and liveCelebrationSeenAt, NULL and then set, outside the checklist inputs', async () => {
    const expert = await expertDraftFactory();
    await db.update(expertProfiles).set({ username: null }).where(eq(expertProfiles.id, expert.id));
    const before = await loadOrFail(expert.id);

    expect(before.username).toBeNull();
    expect(before.liveCelebrationSeenAt).toBeNull();

    await db
      .update(expertProfiles)
      .set({ username: 'live-status-slug' })
      .where(eq(expertProfiles.id, expert.id));
    const stamped = await expertsRepository.markLiveCelebrationSeen({
      expertProfileId: expert.id,
      userId: expert.userId,
    });
    expect(stamped).toBe(true);
    const after = await loadOrFail(expert.id);

    expect(after.username).toBe('live-status-slug');
    expect(after.liveCelebrationSeenAt).toBeInstanceOf(Date);
    expect(after.inputs).toEqual(before.inputs);
    expect(Object.keys(after.inputs)).not.toContain('username');
    expect(Object.keys(after.inputs)).not.toContain('liveCelebrationSeenAt');
  });

  it('returns the empty-checklist shape for a bare expert (no nulls-as-crashes)', async () => {
    const expert = await expertDraftFactory();

    const snapshot = await loadOrFail(expert.id);

    expect(snapshot.inputs.headline).toBeNull();
    expect(snapshot.inputs.bio).toBeNull();
    expect(snapshot.inputs.avatarUrl).toBeNull();
    expect(snapshot.inputs.phoneVerifiedAt).toBeNull();
    expect(snapshot.inputs.rateCents).toBeNull();
    // COALESCE, not NULL — the rule takes an array and must never null-check.
    expect(snapshot.inputs.calendarConnections).toEqual([]);
    expect(snapshot.inputs.hasActiveAvailabilityRules).toBe(false);
    expect(snapshot.inputs.hasPayoutDetails).toBe(false);
  });

  /**
   * ⚠ GUARDS `reference_drizzle_with_hydration_leaks_secrets`. A relational `with:` would
   * hydrate the FULL `users` row into a value that flows into an RSC render tree. Asserted on
   * the serialised snapshot so a nested leak anywhere in the object fails too.
   */
  it('over-hydrates nothing — no workosId, email or phone reaches the caller', async () => {
    const user = await userFactory({ avatarUrl: 'https://cdn.test/a.png' });
    const expert = await expertDraftFactory({ userId: user.id });

    const snapshot = await loadOrFail(expert.id);

    const serialised = JSON.stringify(snapshot);
    expect(serialised).not.toContain('workosId');
    expect(serialised).not.toContain('email');
    expect(serialised).not.toContain(user.email);
    expect(serialised).not.toContain(user.workosId);
    expect(Object.keys(snapshot.inputs).sort()).toEqual([
      'agencyDepartedAt',
      'avatarUrl',
      'bio',
      'calendarConnections',
      'hasActiveAvailabilityRules',
      'hasPayoutDetails',
      'headline',
      'phoneVerifiedAt',
      'rateCents',
      'userDeletedAt',
    ]);
  });

  it('scopes every correlated subquery to the expert under read', async () => {
    const mine = await expertDraftFactory();
    const theirs = await expertDraftFactory();
    await connect(theirs.id, 'google');
    await addWeeklyRule(theirs.id);
    await addPayoutDetails(theirs.id);

    const snapshot = await loadOrFail(mine.id);

    expect(snapshot.inputs.calendarConnections).toEqual([]);
    expect(snapshot.inputs.hasActiveAvailabilityRules).toBe(false);
    expect(snapshot.inputs.hasPayoutDetails).toBe(false);
  });

  it('ignores soft-deleted availability rules and soft-deleted payout details', async () => {
    const expert = await expertDraftFactory();
    await addWeeklyRule(expert.id);
    const agencyId = await addPayoutDetails(expert.id);
    expect((await loadOrFail(expert.id)).inputs.hasActiveAvailabilityRules).toBe(true);
    expect((await loadOrFail(expert.id)).inputs.hasPayoutDetails).toBe(true);

    await availabilityRulesRepository.deleteAllForExpert(expert.id);
    // `payoutsRepository` exposes no soft-delete today, so stamp the column directly — the
    // point under test is the repository's `deleted_at IS NULL` filter, not how a row got
    // stamped.
    await db
      .update(expertPayoutDetails)
      .set({ deletedAt: new Date() })
      .where(eq(expertPayoutDetails.agencyId, agencyId));

    const snapshot = await loadOrFail(expert.id);
    expect(snapshot.inputs.hasActiveAvailabilityRules).toBe(false);
    expect(snapshot.inputs.hasPayoutDetails).toBe(false);
  });
});

// ── loadInputs: payouts belong to the agency (BAL-688) ────────────

describe("expertSearchabilityRepository.loadInputs — payouts read the profile's agency", () => {
  it('marks every member of an agency done once the agency has live payout details, and returns the agency', async () => {
    const agency = await agencyFactory();
    const owner = await expertDraftFactory();
    const member = await expertDraftFactory();
    await expertsRepository.linkAgency(owner.id, agency.id);
    await expertsRepository.linkAgency(member.id, agency.id);

    expect((await loadOrFail(member.id)).inputs.hasPayoutDetails).toBe(false);

    await addAgencyPayoutDetails(agency.id);

    const ownerSnapshot = await loadOrFail(owner.id);
    const memberSnapshot = await loadOrFail(member.id);
    expect(ownerSnapshot.inputs.hasPayoutDetails).toBe(true);
    expect(memberSnapshot.inputs.hasPayoutDetails).toBe(true);
    expect(memberSnapshot.agencyId).toBe(agency.id);
    expect(Object.keys(memberSnapshot.inputs)).not.toContain('agencyId');
  });

  it("does not count another agency's payout details", async () => {
    const mine = await agencyFactory();
    const theirs = await agencyFactory();
    const expert = await expertDraftFactory();
    await expertsRepository.linkAgency(expert.id, mine.id);
    await addAgencyPayoutDetails(theirs.id);

    expect((await loadOrFail(expert.id)).inputs.hasPayoutDetails).toBe(false);
  });

  it('reads false, with a null agency, for a profile with no agency, even with a legacy profile-keyed row', async () => {
    const expert = await expertDraftFactory();
    await db.insert(expertPayoutDetails).values({
      expertProfileId: expert.id,
      countryCode: 'AU',
      currency: 'AUD',
      formValues: { account_name: 'Legacy Row' },
    });
    // A live agency-keyed row elsewhere must not match the NULL agency either.
    await addAgencyPayoutDetails((await agencyFactory()).id);

    const snapshot = await loadOrFail(expert.id);
    expect(snapshot.agencyId).toBeNull();
    expect(snapshot.inputs.hasPayoutDetails).toBe(false);
  });
});

// ── loadInputs: D4, the calendar half ─────────────────────────────

describe('expertSearchabilityRepository.loadInputs — D4 ANY-ACTIVE over the connection SET', () => {
  /**
   * ⚠⚠ THE TEST BAL-414 EXISTS FOR. A single-connection read that took the OLDEST live
   * connection would answer EXPIRED for this expert and de-list someone whose Microsoft
   * calendar is perfectly healthy — removing them from search AND
   * 404ing their public profile URL.
   */
  it('returns BOTH providers when Google is EXPIRED and Microsoft is ACTIVE', async () => {
    const expert = await expertDraftFactory();
    const google = await connect(expert.id, 'google', 'ACTIVE');
    const microsoft = await connect(expert.id, 'microsoft', 'ACTIVE');
    // Break the OLDER one — the row a single-connection read would have picked.
    await calendarRepository.setCredentialStatus(google.id, 'EXPIRED');

    const snapshot = await loadOrFail(expert.id);

    expect(snapshot.inputs.calendarConnections).toHaveLength(2);
    expect(
      snapshot.inputs.calendarConnections.find((c) => c.id === google.id)?.credentialStatus
    ).toBe('EXPIRED');
    expect(
      snapshot.inputs.calendarConnections.find((c) => c.id === microsoft.id)?.credentialStatus
    ).toBe('ACTIVE');
    expect(anyConnectionActive(snapshot)).toBe(true);
  });

  it('has no ACTIVE connection when every live connection is broken', async () => {
    const expert = await expertDraftFactory();
    const google = await connect(expert.id, 'google');
    const microsoft = await connect(expert.id, 'microsoft');
    await calendarRepository.setCredentialStatus(google.id, 'EXPIRED');
    await calendarRepository.setCredentialStatus(microsoft.id, 'REVOKED');

    const snapshot = await loadOrFail(expert.id);

    expect(snapshot.inputs.calendarConnections).toHaveLength(2);
    expect(anyConnectionActive(snapshot)).toBe(false);
  });

  /**
   * The SECOND representation of "disconnected". A self-disconnect soft-deletes the row rather
   * than moving its status, so a dropped `deleted_at IS NULL` filter keeps the expert listed
   * and bookable on a calendar they unhooked.
   */
  it('excludes a soft-deleted connection even though its credential is still ACTIVE', async () => {
    const expert = await expertDraftFactory();
    const google = await connect(expert.id, 'google', 'ACTIVE');
    expect(anyConnectionActive(await loadOrFail(expert.id))).toBe(true);

    await calendarRepository.softDeleteConnectionForProvider(expert.id, 'google');

    const snapshot = await loadOrFail(expert.id);
    expect(snapshot.inputs.calendarConnections).toEqual([]);
    expect(snapshot.inputs.calendarConnections.map((c) => c.id)).not.toContain(google.id);
    expect(anyConnectionActive(snapshot)).toBe(false);
  });

  it('a soft-deleted ACTIVE row cannot rescue a live EXPIRED one', async () => {
    const expert = await expertDraftFactory();
    await connect(expert.id, 'google', 'ACTIVE');
    await calendarRepository.softDeleteConnectionForProvider(expert.id, 'google');
    const microsoft = await connect(expert.id, 'microsoft', 'ACTIVE');
    await calendarRepository.setCredentialStatus(microsoft.id, 'EXPIRED');

    const snapshot = await loadOrFail(expert.id);

    expect(snapshot.inputs.calendarConnections).toHaveLength(1);
    expect(anyConnectionActive(snapshot)).toBe(false);
  });

  /**
   * ⚠ THE CROSS-PACKAGE VOCABULARY PIN (plan T1.5). `@balo/shared` cannot import the column's
   * `$type<>` union, so the rule compares against the string `'ACTIVE'`. This loop is what
   * fails the moment the DB vocabulary renames or drops that value — without it, a rename
   * would leave the rule matching zero rows forever, silently, and de-list every expert.
   */
  it.each(CALENDAR_CREDENTIAL_STATUSES)(
    'round-trips credential status %s, and only ACTIVE satisfies the rule',
    async (status) => {
      const expert = await expertDraftFactory();
      const connection = await connect(expert.id, 'google', status);

      const snapshot = await loadOrFail(expert.id);

      expect(snapshot.inputs.calendarConnections).toEqual([
        { id: connection.id, credentialStatus: status },
      ]);
      expect(anyConnectionActive(snapshot)).toBe(status === 'ACTIVE');
    }
  );

  // BLOCKER 5, fix round 1 — the NON-SYMMETRIC anchor. `it.each` above proves the rule agrees
  // with itself on every status; it says nothing about whether `'ACTIVE'` is still a real
  // member of the DB vocabulary. Without this, a rename that dropped `'ACTIVE'` from
  // `CALENDAR_CREDENTIAL_STATUSES` entirely would still pass every assertion above (both sides
  // would simply never iterate the renamed value) while silently de-listing every expert on the
  // platform in production.
  it('pins that the vocabulary still contains the literal the rule compares against', () => {
    expect(CALENDAR_CREDENTIAL_STATUSES).toContain('ACTIVE');
  });
});

// ── applySearchable: the conditional compare-and-set ──────────────

describe('expertSearchabilityRepository.applySearchable — the write', () => {
  it('flips searchable false → true, reports the change, and appends exactly one audit row', async () => {
    const expert = await expertDraftFactory();

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: true,
      bookable: false,
      actorUserId: null,
      source: 'calendar_credential_repair',
      failingItems: [],
    });

    expect(result.changed).toBe(true);
    if (!result.changed) throw new Error('expected a change');
    expect(result.bookableTransition).toBeNull();
    const transition = result.searchableTransition;
    if (transition === null) throw new Error('expected a searchable transition');
    expect(transition.previousSearchable).toBe(false);
    expect(await readFlags(expert.id)).toEqual({ searchable: true, bookable: false });

    const rows = await auditRowsFor(expert.id);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    if (row === undefined) throw new Error('expected an audit row');
    expect(row.id).toBe(transition.auditEventId);
    expect(row.action).toBe(EXPERT_SEARCHABILITY_GRANTED_ACTION);
    expect(row.entityType).toBe('expert_profile');
    expect(row.entityId).toBe(expert.id);
    // ADR-1030's system-actor exemption: a probe heal has no human actor.
    expect(row.actorUserId).toBeNull();
    expect(row.metadata).toEqual({
      source: 'calendar_credential_repair',
      failingItems: [],
      previousSearchable: false,
    });
  });

  it('flips true → false, records the revoke action, the human actor and the failing items', async () => {
    const actor = await userFactory();
    const expert = await expertDraftFactory();
    await db
      .update(expertProfiles)
      .set({ searchable: true })
      .where(eq(expertProfiles.id, expert.id));

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: false,
      bookable: false,
      actorUserId: actor.id,
      source: 'dashboard_read',
      failingItems: ['calendar', 'payouts'],
    });

    expect(result).toMatchObject({
      changed: true,
      searchableTransition: { previousSearchable: true },
      bookableTransition: null,
    });
    expect(await readSearchable(expert.id)).toBe(false);

    const rows = await auditRowsFor(expert.id);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.action).toBe(EXPERT_SEARCHABILITY_REVOKED_ACTION);
    expect(row?.actorUserId).toBe(actor.id);
    expect(row?.metadata).toEqual({
      source: 'dashboard_read',
      failingItems: ['calendar', 'payouts'],
      previousSearchable: true,
    });
  });

  // BAL-553 — the impersonating staff member's own id, alongside the S2 `actorImpersonating`
  // boolean. Omitted entirely (not the S2 case above) when absent, so the exact `toEqual` above
  // stays untouched.
  it('records actorImpersonatorUserId in metadata when the write happened under an impersonated session', async () => {
    const actor = await userFactory();
    const staffMember = await userFactory();
    const expert = await expertDraftFactory();

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: true,
      bookable: false,
      actorUserId: actor.id,
      source: 'dashboard_read',
      failingItems: [],
      actorImpersonating: true,
      actorImpersonatorUserId: staffMember.id,
    });

    expect(result.changed).toBe(true);
    const rows = await auditRowsFor(expert.id);
    const [row] = rows;
    expect(row?.metadata).toEqual({
      source: 'dashboard_read',
      failingItems: [],
      previousSearchable: false,
      actorImpersonating: true,
      actorImpersonatorUserId: staffMember.id,
    });
  });

  /**
   * ⚠⚠ IDEMPOTENCE, THE `true` DIRECTION. This is what makes a re-rendered dashboard and a
   * retried BullMQ job silent: no row moved, so no audit row, and every downstream effect
   * (notification, analytics) is gated on exactly this flag.
   */
  it('is a no-op when the row already holds both target values (true, true)', async () => {
    const expert = await expertDraftFactory();
    await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: true,
      bookable: true,
      actorUserId: null,
      source: 'calendar_connected',
      failingItems: [],
    });
    expect(await auditRowsFor(expert.id)).toHaveLength(1);

    const second = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: true,
      bookable: true,
      actorUserId: null,
      source: 'dashboard_read',
      failingItems: [],
    });

    expect(second).toEqual({ changed: false });
    expect(await readFlags(expert.id)).toEqual({ searchable: true, bookable: true });
    expect(await auditRowsFor(expert.id)).toHaveLength(1);
  });

  it('is a no-op when the row already holds both target values (false, false)', async () => {
    const expert = await expertDraftFactory();

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: false,
      bookable: false,
      actorUserId: null,
      source: 'calendar_disconnected',
      failingItems: ['calendar'],
    });

    expect(result).toEqual({ changed: false });
    expect(await readFlags(expert.id)).toEqual({ searchable: false, bookable: false });
    expect(await auditRowsFor(expert.id)).toHaveLength(0);
  });

  it('reports no change for an expert profile that does not exist', async () => {
    const missing = randomUUID();

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: missing,
      searchable: true,
      bookable: true,
      actorUserId: null,
      source: 'calendar_credential_break',
      failingItems: [],
    });

    expect(result).toEqual({ changed: false });
    expect(await auditRowsFor(missing)).toHaveLength(0);
  });

  it('writes only the targeted expert', async () => {
    const mine = await expertDraftFactory();
    const theirs = await expertDraftFactory();

    await expertSearchabilityRepository.applySearchable({
      expertProfileId: mine.id,
      searchable: true,
      bookable: true,
      actorUserId: null,
      source: 'calendar_connected',
      failingItems: [],
    });

    expect(await readFlags(theirs.id)).toEqual({ searchable: false, bookable: false });
    expect(await auditRowsFor(theirs.id)).toHaveLength(0);
  });
});

// ── applySearchable: the two flags (ADR-1065) ─────────────────────

describe('expertSearchabilityRepository.applySearchable — searchable and bookable', () => {
  /**
   * ⚠⚠ A `bookable` flip is not an audited searchability transition. A calendar break flips
   * only `bookable`; an audit row (and the notification the caller gates on it) here would
   * email an expert who is still in search that they were removed from it.
   */
  it('flips bookable alone with no audit row and a null searchableTransition', async () => {
    const expert = await expertDraftFactory();
    await setFlags(expert.id, { searchable: true, bookable: false });

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: true,
      bookable: true,
      actorUserId: null,
      source: 'calendar_connected',
      failingItems: ['payouts'],
    });

    expect(result).toEqual({
      changed: true,
      searchableTransition: null,
      bookableTransition: { previousBookable: false },
    });
    expect(await readFlags(expert.id)).toEqual({ searchable: true, bookable: true });
    expect(await auditRowsFor(expert.id)).toHaveLength(0);
  });

  it('reports bookable true → false from the committed value, with searchable held', async () => {
    const expert = await expertDraftFactory();
    await setFlags(expert.id, { searchable: true, bookable: true });

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: true,
      bookable: false,
      actorUserId: null,
      source: 'calendar_credential_break',
      failingItems: ['calendar'],
    });

    expect(result).toEqual({
      changed: true,
      searchableTransition: null,
      bookableTransition: { previousBookable: true },
    });
    expect(await readFlags(expert.id)).toEqual({ searchable: true, bookable: false });
    expect(await auditRowsFor(expert.id)).toHaveLength(0);
  });

  it('clamps bookable to false when the input is not searchable', async () => {
    const expert = await expertDraftFactory();
    await setFlags(expert.id, { searchable: false, bookable: false });

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: false,
      bookable: true,
      actorUserId: null,
      source: 'listing_flags_backfill',
      failingItems: ['profile'],
    });

    expect(result).toEqual({ changed: false });
    expect(await readFlags(expert.id)).toEqual({ searchable: false, bookable: false });
  });

  it('writes bookable false when delisting a bookable expert even if the input says bookable', async () => {
    const expert = await expertDraftFactory();
    await setFlags(expert.id, { searchable: true, bookable: true });

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: false,
      bookable: true,
      actorUserId: null,
      source: 'listing_flags_backfill',
      failingItems: ['profile'],
    });

    expect(result).toMatchObject({
      changed: true,
      searchableTransition: { previousSearchable: true },
      bookableTransition: { previousBookable: true },
    });
    expect(await readFlags(expert.id)).toEqual({ searchable: false, bookable: false });
  });

  it('reports both transitions from one write and appends exactly one audit row', async () => {
    const expert = await expertDraftFactory();

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: true,
      bookable: true,
      actorUserId: null,
      source: 'listing_flags_backfill',
      failingItems: ['payouts'],
    });

    expect(result).toMatchObject({
      changed: true,
      searchableTransition: { previousSearchable: false },
      bookableTransition: { previousBookable: false },
    });
    const rows = await auditRowsFor(expert.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.action).toBe(EXPERT_SEARCHABILITY_GRANTED_ACTION);
    expect(rows[0]?.metadata).toEqual({
      source: 'listing_flags_backfill',
      failingItems: ['payouts'],
      previousSearchable: false,
    });
  });

  it('reports a searchable flip with a null bookableTransition when bookable already matches', async () => {
    const expert = await expertDraftFactory();
    await setFlags(expert.id, { searchable: true, bookable: false });

    const result = await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: false,
      bookable: false,
      actorUserId: null,
      source: 'dashboard_read',
      failingItems: ['rate'],
    });

    expect(result).toMatchObject({
      changed: true,
      searchableTransition: { previousSearchable: true },
      bookableTransition: null,
    });
    const rows = await auditRowsFor(expert.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.action).toBe(EXPERT_SEARCHABILITY_REVOKED_ACTION);
  });

  it('stamps updated_at on a bookable-only flip', async () => {
    const expert = await expertDraftFactory();
    const past = new Date('2026-01-01T00:00:00.000Z');
    await db
      .update(expertProfiles)
      .set({ searchable: true, updatedAt: past })
      .where(eq(expertProfiles.id, expert.id));

    await expertSearchabilityRepository.applySearchable({
      expertProfileId: expert.id,
      searchable: true,
      bookable: true,
      actorUserId: null,
      source: 'calendar_connected',
      failingItems: [],
    });

    const [row] = await db
      .select({ updatedAt: expertProfiles.updatedAt })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expert.id));
    expect(row?.updatedAt.getTime()).toBeGreaterThan(past.getTime());
  });
});

// ── listAllProfileIds ─────────────────────────────────────────────

describe('expertSearchabilityRepository.listAllProfileIds', () => {
  it('returns every profile id in id order, including one whose user is soft-deleted', async () => {
    const first = await expertDraftFactory();
    const second = await expertDraftFactory();
    const deletedOwner = await expertDraftFactory();
    await usersRepository.softDelete(deletedOwner.userId);

    const ids = await expertSearchabilityRepository.listAllProfileIds();

    const mine = [first.id, second.id, deletedOwner.id];
    expect(ids).toEqual(expect.arrayContaining(mine));
    expect(ids.filter((id) => mine.includes(id))).toEqual([...mine].sort());
    expect(ids).toEqual([...ids].sort());
  });

  it('reads through a supplied executor', async () => {
    let seen: string[] = [];
    let createdId = '';
    await db.transaction(async (tx) => {
      const expert = await expertDraftFactory();
      createdId = expert.id;
      seen = await expertSearchabilityRepository.listAllProfileIds(tx);
    });

    expect(seen).toContain(createdId);
  });
});

// ── applySearchable: the transaction boundary ─────────────────────

describe('expertSearchabilityRepository.applySearchable — one transaction', () => {
  /**
   * ⚠⚠ THE BOOLEAN AND ITS AUDIT ROW COMMIT OR ROLL BACK TOGETHER. Without this, a crash
   * between them leaves an unexplainable de-listing — the harm BAL-414 exists to remove,
   * inverted. Nested `db.transaction` is a SAVEPOINT under the harness, so the rollback is
   * contained and the outer per-test transaction survives.
   */
  it('rolls the boolean AND the audit row back together when the caller transaction fails', async () => {
    const expert = await expertDraftFactory();

    await expect(
      db.transaction(async (tx) => {
        const result = await expertSearchabilityRepository.applySearchable(
          {
            expertProfileId: expert.id,
            searchable: true,
            bookable: true,
            actorUserId: null,
            source: 'calendar_credential_repair',
            failingItems: [],
          },
          tx
        );
        expect(result.changed).toBe(true);
        throw new Error('force rollback');
      })
    ).rejects.toThrow('force rollback');

    expect(await readFlags(expert.id)).toEqual({ searchable: false, bookable: false });
    expect(await auditRowsFor(expert.id)).toHaveLength(0);
  });

  it('composes under a caller transaction — both writes are visible on commit', async () => {
    const expert = await expertDraftFactory();

    await db.transaction(async (tx) => {
      await expertSearchabilityRepository.applySearchable(
        {
          expertProfileId: expert.id,
          searchable: true,
          bookable: true,
          actorUserId: null,
          source: 'calendar_connected',
          failingItems: [],
        },
        tx
      );
    });

    expect(await readFlags(expert.id)).toEqual({ searchable: true, bookable: true });
    expect(await auditRowsFor(expert.id)).toHaveLength(1);
  });

  /**
   * The §B.4 shape end-to-end: the credential flip and the bookable flip share ONE executor, so
   * a failure after the flip cannot leave an EXPIRED credential on a still-bookable expert.
   */
  it('shares a transaction with the credential flip — neither survives a rollback', async () => {
    const expert = await expertDraftFactory();
    const google = await connect(expert.id, 'google', 'ACTIVE');
    await setFlags(expert.id, { searchable: true, bookable: true });

    await expect(
      db.transaction(async (tx) => {
        await calendarRepository.setCredentialStatus(google.id, 'EXPIRED', tx);
        const result = await expertSearchabilityRepository.applySearchable(
          {
            expertProfileId: expert.id,
            searchable: true,
            bookable: false,
            actorUserId: null,
            source: 'calendar_credential_break',
            failingItems: ['calendar'],
          },
          tx
        );
        expect(result).toMatchObject({
          changed: true,
          bookableTransition: { previousBookable: true },
        });
        throw new Error('force rollback');
      })
    ).rejects.toThrow('force rollback');

    const snapshot = await loadOrFail(expert.id);
    expect(anyConnectionActive(snapshot)).toBe(true);
    expect(snapshot.currentSearchable).toBe(true);
    expect(snapshot.currentBookable).toBe(true);
    expect(await auditRowsFor(expert.id)).toHaveLength(0);
  });

  it('loadInputs reads through a supplied executor and sees that transaction’s writes', async () => {
    const expert = await expertDraftFactory();
    const google = await connect(expert.id, 'google', 'ACTIVE');

    await db.transaction(async (tx) => {
      await calendarRepository.setCredentialStatus(google.id, 'REVOKED', tx);

      const inTx = await expertSearchabilityRepository.loadInputs(expert.id, tx);
      if (inTx === undefined) throw new Error('expected a snapshot');
      expect(inTx.inputs.calendarConnections).toEqual([
        { id: google.id, credentialStatus: 'REVOKED' },
      ]);
    });
  });
});

// ── The connection between the two halves ─────────────────────────

describe('expertSearchabilityRepository — read then write', () => {
  /**
   * The full arc on one expert under ADR-1065: complete → listed and bookable → calendar breaks
   * → still listed, not bookable → calendar heals → bookable again. A calendar can no longer
   * remove anyone from search, so the only audit row is the first grant.
   */
  it('keeps the expert in search across a calendar break/heal cycle, flipping only bookable', async () => {
    const expert = await completeExpert();

    // Complete → listed and bookable.
    const listed = await reconcile(expert.id, 'calendar_connected');
    expect(listed).toMatchObject({
      changed: true,
      searchableTransition: { previousSearchable: false },
      bookableTransition: { previousBookable: false },
    });

    // A second reconcile on an unchanged state writes nothing.
    expect(await reconcile(expert.id, 'dashboard_read')).toEqual({ changed: false });
    expect(await auditRowsFor(expert.id)).toHaveLength(1);

    // The credential breaks → not bookable, still searchable.
    await calendarRepository.setCredentialStatus(expert.googleId, 'EXPIRED');
    expect(await reconcile(expert.id, 'calendar_credential_break')).toEqual({
      changed: true,
      searchableTransition: null,
      bookableTransition: { previousBookable: true },
    });
    expect(await readFlags(expert.id)).toEqual({ searchable: true, bookable: false });

    // It heals → bookable again.
    await calendarRepository.setCredentialStatus(expert.googleId, 'ACTIVE');
    expect(await reconcile(expert.id, 'calendar_credential_repair')).toEqual({
      changed: true,
      searchableTransition: null,
      bookableTransition: { previousBookable: false },
    });

    expect(await readFlags(expert.id)).toEqual({ searchable: true, bookable: true });
    const actions = (await auditRowsFor(expert.id)).map((r) => r.action);
    expect(actions).toEqual([EXPERT_SEARCHABILITY_GRANTED_ACTION]);
  });

  it('lists an expert with only profile and rate as searchable but not bookable', async () => {
    const user = await userFactory({ avatarUrl: 'https://cdn.test/a.png' });
    const expert = await expertDraftFactory({ userId: user.id });
    await db
      .update(expertProfiles)
      .set({ headline: 'Architect', bio: 'CPQ.', rateCents: 20_000 })
      .where(eq(expertProfiles.id, expert.id));

    const result = await reconcile(expert.id, 'dashboard_read');

    expect(result).toMatchObject({
      changed: true,
      searchableTransition: { previousSearchable: false },
      bookableTransition: null,
    });
    expect(await readFlags(expert.id)).toEqual({ searchable: true, bookable: false });
    const [row] = await auditRowsFor(expert.id);
    // The audit row keeps every failing checklist item, not only the searchable subset.
    expect(row?.metadata).toMatchObject({
      failingItems: ['phone', 'calendar', 'availability', 'payouts'],
    });
  });
});
