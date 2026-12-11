import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../client';
import {
  creditSessions,
  expertPayoutDetails,
  expertPayoutRecords,
  expertProfiles,
  type ExpertPayoutDetails,
  type ExpertPayoutRecord,
  type ExpertProfile,
  type NewExpertPayoutDetails,
} from '../schema';
import {
  agencyFactory,
  agencyMemberFactory,
  creditWalletFactory,
  engagementFactory,
  expertDraftFactory,
  userFactory,
} from '../test/factories';
import { expertsRepository } from './experts';
import { usersRepository } from './users';

/**
 * Migration 0135's four backfill statements: details losers, details winners, records from the
 * engagement pin, records from the delivering profile. The harness migrates an empty database,
 * so each statement is lifted from the migration file by its tag and run, in migration order,
 * against rows seeded in the pre-0135 shape (`agency_id` NULL). There is no payout-details or
 * payout-record factory, and the old shape is the subject here, so those rows are inserted
 * directly.
 */
const MIGRATION = readFileSync(
  new URL('../../drizzle/0135_bal688_payouts_belong_to_agency.sql', import.meta.url),
  'utf8'
);

const STATEMENTS = MIGRATION.split('--> statement-breakpoint');

async function runTagged(tag: string): Promise<number> {
  const matches = STATEMENTS.filter((statement) => statement.includes(`[0135 backfill ${tag}:`));
  const [statement] = matches;
  if (statement === undefined || matches.length !== 1) {
    throw new Error(`0135 must carry exactly one statement tagged "backfill ${tag}"`);
  }
  const result = await db.execute(sql.raw(statement));
  return result.count;
}

/** Runs the backfill in migration order. Returns the number of rows each statement wrote. */
async function runBackfill(): Promise<number[]> {
  const losers = await runTagged('1');
  const winners = await runTagged('2');
  const fromPin = await runTagged('3');
  const fromProfile = await runTagged('4');
  return [losers, winners, fromPin, fromProfile];
}

const LONG_AGO = new Date('2025-01-01T00:00:00Z');

/** A pre-0135 details row: keyed by profile, `agency_id` NULL unless `values` says otherwise. */
async function legacyDetails(
  expertProfileId: string | null,
  values: Partial<NewExpertPayoutDetails> = {}
): Promise<ExpertPayoutDetails> {
  const [row] = await db
    .insert(expertPayoutDetails)
    .values({
      expertProfileId,
      countryCode: 'AU',
      currency: 'AUD',
      formValues: { account_name: 'Test Payee' },
      createdAt: LONG_AGO,
      updatedAt: LONG_AGO,
      ...values,
    })
    .returning();
  if (row === undefined) throw new Error('payout details insert failed');
  return row;
}

/** An expert whose profile links `agencyId`, holding a live membership with `role`. */
async function agencyExpert(
  agencyId: string,
  role: 'owner' | 'admin' | 'expert'
): Promise<ExpertProfile> {
  const expert = await expertDraftFactory();
  await expertsRepository.linkAgency(expert.id, agencyId);
  await agencyMemberFactory({ agencyId, userId: expert.userId, role });
  return expert;
}

async function detailsById(ids: string[]): Promise<Map<string, ExpertPayoutDetails>> {
  const rows = await db
    .select()
    .from(expertPayoutDetails)
    .where(inArray(expertPayoutDetails.id, ids));
  return new Map(rows.map((row) => [row.id, row]));
}

function rowOf<T>(rows: Map<string, T>, id: string): T {
  const row = rows.get(id);
  if (row === undefined) throw new Error(`row ${id} is missing`);
  return row;
}

/** The fields the backfill must never touch on a winner (AC7: no re-registration). */
function untouchedFields(row: ExpertPayoutDetails) {
  return {
    expertProfileId: row.expertProfileId,
    updatedAt: row.updatedAt.getTime(),
    airwallexBeneficiaryId: row.airwallexBeneficiaryId,
    beneficiaryStatus: row.beneficiaryStatus,
    beneficiaryRegisteredAt: row.beneficiaryRegisteredAt?.getTime() ?? null,
    verifiedAt: row.verifiedAt?.getTime() ?? null,
    formValues: row.formValues,
  };
}

describe('migration 0135 — expert_payout_details backfill', () => {
  it("stamps the owner's row over a more recently verified member's row, and soft-deletes the member's", async () => {
    const agency = await agencyFactory();
    const owner = await agencyExpert(agency.id, 'owner');
    const member = await agencyExpert(agency.id, 'expert');
    const ownerRow = await legacyDetails(owner.id, {
      verifiedAt: new Date('2026-01-01T00:00:00Z'),
      beneficiaryRegisteredAt: new Date('2025-12-01T00:00:00Z'),
      airwallexBeneficiaryId: 'bene_owner',
      beneficiaryStatus: 'verified',
    });
    const memberRow = await legacyDetails(member.id, {
      verifiedAt: new Date('2026-06-01T00:00:00Z'),
      airwallexBeneficiaryId: 'bene_member',
      beneficiaryStatus: 'verified',
    });

    await runBackfill();
    const after = await detailsById([ownerRow.id, memberRow.id]);

    const winner = rowOf(after, ownerRow.id);
    expect(winner.agencyId).toBe(agency.id);
    expect(winner.deletedAt).toBeNull();
    expect(untouchedFields(winner)).toEqual(untouchedFields(ownerRow));

    const loser = rowOf(after, memberRow.id);
    expect(loser.agencyId).toBeNull();
    expect(loser.deletedAt).toBeInstanceOf(Date);
    expect(loser.airwallexBeneficiaryId).toBe('bene_member');
  });

  it('without an owner row, the latest of verified or registered wins over a never-verified row; an admin gets no priority', async () => {
    const agency = await agencyFactory();
    await agencyExpert(agency.id, 'owner');
    const admin = await agencyExpert(agency.id, 'admin');
    const registered = await agencyExpert(agency.id, 'expert');
    const createdOnly = await agencyExpert(agency.id, 'expert');

    const adminRow = await legacyDetails(admin.id, {
      verifiedAt: new Date('2026-02-01T00:00:00Z'),
    });
    const registeredRow = await legacyDetails(registered.id, {
      beneficiaryRegisteredAt: new Date('2026-03-01T00:00:00Z'),
      airwallexBeneficiaryId: 'bene_registered',
      beneficiaryStatus: 'pending_verification',
    });
    const createdOnlyRow = await legacyDetails(createdOnly.id, {
      createdAt: new Date('2026-02-15T00:00:00Z'),
    });

    await runBackfill();
    const after = await detailsById([adminRow.id, registeredRow.id, createdOnlyRow.id]);

    const winner = rowOf(after, registeredRow.id);
    expect(winner.agencyId).toBe(agency.id);
    expect(winner.deletedAt).toBeNull();
    expect(untouchedFields(winner)).toEqual(untouchedFields(registeredRow));

    for (const loserId of [adminRow.id, createdOnlyRow.id]) {
      const loser = rowOf(after, loserId);
      expect(loser.agencyId).toBeNull();
      expect(loser.deletedAt).toBeInstanceOf(Date);
    }
  });

  it('a verified old row beats an unverified recent one', async () => {
    const agency = await agencyFactory();
    await agencyExpert(agency.id, 'owner');
    const verifiedOld = await agencyExpert(agency.id, 'expert');
    const unverifiedNew = await agencyExpert(agency.id, 'expert');
    const verifiedRow = await legacyDetails(verifiedOld.id, {
      verifiedAt: new Date('2025-02-01T00:00:00Z'),
    });
    const unverifiedRow = await legacyDetails(unverifiedNew.id, {
      createdAt: new Date('2026-11-01T00:00:00Z'),
      updatedAt: new Date('2026-11-01T00:00:00Z'),
    });

    await runBackfill();
    const after = await detailsById([verifiedRow.id, unverifiedRow.id]);

    expect(rowOf(after, verifiedRow.id).agencyId).toBe(agency.id);
    expect(rowOf(after, verifiedRow.id).deletedAt).toBeNull();
    expect(rowOf(after, unverifiedRow.id).agencyId).toBeNull();
    expect(rowOf(after, unverifiedRow.id).deletedAt).toBeInstanceOf(Date);
  });

  it('breaks a tie between two never-verified rows by the later created_at', async () => {
    const agency = await agencyFactory();
    const older = await agencyExpert(agency.id, 'expert');
    const newer = await agencyExpert(agency.id, 'expert');
    const olderRow = await legacyDetails(older.id);
    const newerRow = await legacyDetails(newer.id, {
      createdAt: new Date('2026-11-01T00:00:00Z'),
    });

    await runBackfill();
    const after = await detailsById([olderRow.id, newerRow.id]);

    expect(rowOf(after, newerRow.id).agencyId).toBe(agency.id);
    expect(rowOf(after, olderRow.id).deletedAt).toBeInstanceOf(Date);
  });

  it("ranks a soft-deleted user's row below a live user's, even the owner's and a more recent one", async () => {
    const agency = await agencyFactory();
    const departedOwner = await agencyExpert(agency.id, 'owner');
    const liveMember = await agencyExpert(agency.id, 'expert');
    const departedRow = await legacyDetails(departedOwner.id, {
      verifiedAt: new Date('2026-06-01T00:00:00Z'),
    });
    const liveRow = await legacyDetails(liveMember.id, {
      verifiedAt: new Date('2026-01-01T00:00:00Z'),
    });
    await usersRepository.softDelete(departedOwner.userId);

    await runBackfill();
    const after = await detailsById([departedRow.id, liveRow.id]);

    expect(rowOf(after, liveRow.id).agencyId).toBe(agency.id);
    expect(rowOf(after, liveRow.id).deletedAt).toBeNull();
    expect(rowOf(after, departedRow.id).agencyId).toBeNull();
    expect(rowOf(after, departedRow.id).deletedAt).toBeInstanceOf(Date);
  });

  it("soft-deletes an unstamped row, even the owner's, when its agency already has a live stamped row", async () => {
    const agency = await agencyFactory();
    const owner = await agencyExpert(agency.id, 'owner');
    const stamped = await legacyDetails(null, { agencyId: agency.id });
    const ownerRow = await legacyDetails(owner.id, {
      verifiedAt: new Date('2026-06-01T00:00:00Z'),
    });

    await runBackfill();
    const after = await detailsById([stamped.id, ownerRow.id]);

    expect(rowOf(after, stamped.id).agencyId).toBe(agency.id);
    expect(rowOf(after, stamped.id).deletedAt).toBeNull();
    expect(rowOf(after, stamped.id).updatedAt.getTime()).toBe(stamped.updatedAt.getTime());
    expect(rowOf(after, ownerRow.id).agencyId).toBeNull();
    expect(rowOf(after, ownerRow.id).deletedAt).toBeInstanceOf(Date);
  });

  it('leaves a row whose profile has no agency untouched, and ranks no soft-deleted row', async () => {
    const unlinked = await expertDraftFactory();
    const unlinkedRow = await legacyDetails(unlinked.id);

    const agency = await agencyFactory();
    const owner = await agencyExpert(agency.id, 'owner');
    const member = await agencyExpert(agency.id, 'expert');
    const deletedAt = new Date('2026-05-01T00:00:00Z');
    const deadOwnerRow = await legacyDetails(owner.id, { deletedAt });
    const memberRow = await legacyDetails(member.id);

    await runBackfill();
    const after = await detailsById([unlinkedRow.id, deadOwnerRow.id, memberRow.id]);

    expect(rowOf(after, unlinkedRow.id)).toEqual(unlinkedRow);

    expect(rowOf(after, deadOwnerRow.id).agencyId).toBeNull();
    expect(rowOf(after, deadOwnerRow.id).deletedAt?.getTime()).toBe(deletedAt.getTime());

    expect(rowOf(after, memberRow.id).agencyId).toBe(agency.id);
    expect(rowOf(after, memberRow.id).deletedAt).toBeNull();
  });

  it('isolates agencies: each agency gets its own winner', async () => {
    const agencyA = await agencyFactory();
    const agencyB = await agencyFactory();
    const a = await agencyExpert(agencyA.id, 'expert');
    const b = await agencyExpert(agencyB.id, 'expert');
    const aRow = await legacyDetails(a.id);
    const bRow = await legacyDetails(b.id);

    await runBackfill();
    const after = await detailsById([aRow.id, bRow.id]);

    expect(rowOf(after, aRow.id).agencyId).toBe(agencyA.id);
    expect(rowOf(after, bRow.id).agencyId).toBe(agencyB.id);
    expect(rowOf(after, aRow.id).deletedAt).toBeNull();
    expect(rowOf(after, bRow.id).deletedAt).toBeNull();
  });

  it('a second run writes nothing', async () => {
    const agency = await agencyFactory();
    const owner = await agencyExpert(agency.id, 'owner');
    const member = await agencyExpert(agency.id, 'expert');
    const ownerRow = await legacyDetails(owner.id);
    const memberRow = await legacyDetails(member.id);

    await runBackfill();
    const first = await detailsById([ownerRow.id, memberRow.id]);
    const written = await runBackfill();
    const second = await detailsById([ownerRow.id, memberRow.id]);

    expect(written).toEqual([0, 0, 0, 0]);
    expect(second).toEqual(first);
  });
});

interface SeededRecordInput {
  expertProfileId: string;
  engagementId?: string | null;
  agencyId?: string | null;
  deletedAt?: Date | null;
}

/** A pre-0135 payout record on a fresh credit session, optionally linked to an engagement. */
async function legacyRecord(input: SeededRecordInput): Promise<ExpertPayoutRecord> {
  const { wallet, companyId } = await creditWalletFactory();
  const member = await userFactory();
  const [session] = await db
    .insert(creditSessions)
    .values({
      walletId: wallet.id,
      companyId,
      expertProfileId: input.expertProfileId,
      initiatingMemberId: member.id,
      estimatedMinutes: 10,
      expertRateMinorPerHour: 12_000,
      clientRateMinorPerMinute: 250,
      expertRateMinorPerMinute: 200,
      effectiveCeilingMinor: 15_000,
      engagementId: input.engagementId ?? null,
    })
    .returning();
  if (session === undefined) throw new Error('credit session seed failed');

  const [record] = await db
    .insert(expertPayoutRecords)
    .values({
      sessionId: session.id,
      expertProfileId: input.expertProfileId,
      companyId,
      amountMinor: 2000,
      durationMinutes: 10,
      finalizationPath: 'live_capture',
      idempotencyKey: `payout:${session.id}`,
      agencyId: input.agencyId ?? null,
      deletedAt: input.deletedAt ?? null,
      createdAt: LONG_AGO,
      updatedAt: LONG_AGO,
    })
    .returning();
  if (record === undefined) throw new Error('payout record seed failed');
  return record;
}

async function pinnedEngagementId(
  expertProfileId: string,
  deliveringAgencyId: string | null
): Promise<string> {
  const { engagement } = await engagementFactory({
    expertProfileId,
    values: { deliveringAgencyId },
  });
  return engagement.id;
}

async function recordsById(ids: string[]): Promise<Map<string, ExpertPayoutRecord>> {
  const rows = await db
    .select()
    .from(expertPayoutRecords)
    .where(inArray(expertPayoutRecords.id, ids));
  return new Map(rows.map((row) => [row.id, row]));
}

async function seedRecords() {
  const pinnedAgency = await agencyFactory();
  const profileAgency = await agencyFactory();
  const stampedAgency = await agencyFactory();
  // The profile links `profileAgency` now; the engagements pinned an agency at creation.
  const moved = await agencyExpert(profileAgency.id, 'expert');
  const unlinked = await expertDraftFactory();

  const pinned = await legacyRecord({
    expertProfileId: moved.id,
    engagementId: await pinnedEngagementId(moved.id, pinnedAgency.id),
  });
  const noEngagement = await legacyRecord({ expertProfileId: moved.id });
  const nullPin = await legacyRecord({
    expertProfileId: moved.id,
    engagementId: await pinnedEngagementId(moved.id, null),
  });
  const unlinkedNoEngagement = await legacyRecord({ expertProfileId: unlinked.id });
  const softDeleted = await legacyRecord({
    expertProfileId: moved.id,
    engagementId: await pinnedEngagementId(moved.id, pinnedAgency.id),
    deletedAt: new Date('2026-06-01T00:00:00Z'),
  });
  const alreadyStamped = await legacyRecord({
    expertProfileId: moved.id,
    engagementId: await pinnedEngagementId(moved.id, pinnedAgency.id),
    agencyId: stampedAgency.id,
  });

  return {
    agencies: { pinnedAgency, profileAgency, stampedAgency },
    records: { pinned, noEngagement, nullPin, unlinkedNoEngagement, softDeleted, alreadyStamped },
  };
}

describe('migration 0135 — expert_payout_records backfill', () => {
  it('takes the engagement pin, else (no engagement) the profile agency; a NULL pin stays NULL', async () => {
    const { agencies, records } = await seedRecords();
    const ids = Object.values(records).map((record) => record.id);

    await runBackfill();
    const after = await recordsById(ids);

    expect(rowOf(after, records.pinned.id).agencyId).toBe(agencies.pinnedAgency.id);
    expect(rowOf(after, records.noEngagement.id).agencyId).toBe(agencies.profileAgency.id);
    expect(rowOf(after, records.nullPin.id).agencyId).toBeNull();
    expect(rowOf(after, records.unlinkedNoEngagement.id).agencyId).toBeNull();
    expect(rowOf(after, records.softDeleted.id).agencyId).toBe(agencies.pinnedAgency.id);
    expect(rowOf(after, records.alreadyStamped.id).agencyId).toBe(agencies.stampedAgency.id);

    for (const record of Object.values(records)) {
      expect(rowOf(after, record.id).updatedAt.getTime()).toBe(record.updatedAt.getTime());
    }
  });

  it('a second run writes nothing', async () => {
    const { records } = await seedRecords();
    const ids = Object.values(records).map((record) => record.id);

    await runBackfill();
    const first = await recordsById(ids);
    const written = await runBackfill();
    const second = await recordsById(ids);

    expect(written).toEqual([0, 0, 0, 0]);
    expect(second).toEqual(first);
  });
});

/**
 * The build 0135 replaces, verbatim from `payoutsRepository.upsertPayoutDetails` before BAL-688:
 * it inserts by profile and arbitrates on the plain `expert_profile_id` UNIQUE.
 */
async function oldBuildUpsert(
  expertProfileId: string,
  countryCode: string
): Promise<ExpertPayoutDetails> {
  const fields = {
    countryCode,
    currency: 'AUD',
    transferMethod: 'LOCAL',
    entityType: 'COMPANY',
    tradingName: null,
    formValues: { account_name: 'Old Build' },
    encryptedAccountNumber: null,
    encryptedIban: null,
    encryptedRoutingNumber: null,
    verifiedAt: null,
    verifiedBy: null,
    airwallexBeneficiaryId: null,
    beneficiaryRegisteredAt: null,
    beneficiaryStatus: null,
  };
  const [row] = await db
    .insert(expertPayoutDetails)
    .values({ expertProfileId, ...fields })
    .onConflictDoUpdate({
      target: [expertPayoutDetails.expertProfileId],
      set: { ...fields, updatedAt: new Date(), deletedAt: null },
    })
    .returning();
  if (row === undefined) throw new Error('old-build upsert returned no row');
  return row;
}

describe('migration 0135 — the build it replaces still works', () => {
  it("the old build's ON CONFLICT (expert_profile_id) upsert still inserts, and updates a backfilled row in place", async () => {
    const agency = await agencyFactory();
    const owner = await agencyExpert(agency.id, 'owner');
    const legacy = await legacyDetails(owner.id, { airwallexBeneficiaryId: 'bene_owner' });
    await runBackfill();

    const updated = await oldBuildUpsert(owner.id, 'NZ');
    expect(updated.id).toBe(legacy.id);
    expect(updated.agencyId).toBe(agency.id);
    expect(updated.countryCode).toBe('NZ');

    const fresh = await expertDraftFactory();
    const inserted = await oldBuildUpsert(fresh.id, 'AU');
    expect(inserted.expertProfileId).toBe(fresh.id);
    expect(inserted.agencyId).toBeNull();
  });

  it('deleting a profile keeps its payout details, with expert_profile_id set NULL', async () => {
    const agency = await agencyFactory();
    const owner = await agencyExpert(agency.id, 'owner');
    const row = await legacyDetails(owner.id);
    await runBackfill();

    await db.delete(expertProfiles).where(eq(expertProfiles.id, owner.id));
    const after = rowOf(await detailsById([row.id]), row.id);

    expect(after.expertProfileId).toBeNull();
    expect(after.agencyId).toBe(agency.id);
    expect(after.deletedAt).toBeNull();
  });
});
