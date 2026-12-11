import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../client';
import {
  expertPayoutDetails,
  type ExpertPayoutDetails,
  type ExpertProfile,
  type NewExpertPayoutDetails,
} from '../schema';
import { agencyFactory, agencyMemberFactory, expertDraftFactory } from '../test/factories';
import { expertsRepository } from './experts';
import { payoutsRepository } from './payouts';

/**
 * Integration tests for `payoutsRepository`, keyed by agency (BAL-688 / ADR-1034). Covers the
 * partial-unique upsert arbiter (a second save is one row; a soft-deleted row never conflicts),
 * agency isolation, the beneficiary-status write, `hasPayoutDetails`, and every
 * `adoptLegacyProfileDetails` outcome under the tie rule (`pickPayoutDetailsWinner`). Pre-BAL-688 profile-keyed rows have no factory and no
 * repository writer, so they are inserted directly.
 */

const DETAILS = {
  countryCode: 'AU',
  currency: 'AUD',
  transferMethod: 'LOCAL',
  entityType: 'COMPANY',
  tradingName: 'Northwind Consulting',
  formValues: { account_name: 'Northwind Consulting', bsb: '062000' },
  encryptedAccountNumber: 'enc:acct',
};

const LONG_AGO = new Date('2025-01-01T00:00:00Z');

async function liveRowsFor(agencyId: string): Promise<ExpertPayoutDetails[]> {
  return db
    .select()
    .from(expertPayoutDetails)
    .where(and(eq(expertPayoutDetails.agencyId, agencyId), isNull(expertPayoutDetails.deletedAt)));
}

async function readRow(id: string): Promise<ExpertPayoutDetails> {
  const [row] = await db.select().from(expertPayoutDetails).where(eq(expertPayoutDetails.id, id));
  if (row === undefined) throw new Error(`no payout details row ${id}`);
  return row;
}

async function softDelete(id: string): Promise<void> {
  await db
    .update(expertPayoutDetails)
    .set({ deletedAt: new Date() })
    .where(eq(expertPayoutDetails.id, id));
}

/** A pre-BAL-688 details row: keyed by profile, `agency_id` NULL. */
async function legacyProfileRow(
  expertProfileId: string,
  values: Partial<NewExpertPayoutDetails> = {}
): Promise<ExpertPayoutDetails> {
  const [row] = await db
    .insert(expertPayoutDetails)
    .values({
      expertProfileId,
      countryCode: 'AU',
      currency: 'AUD',
      formValues: { account_name: 'Legacy' },
      airwallexBeneficiaryId: 'bene_legacy',
      beneficiaryStatus: 'verified',
      beneficiaryRegisteredAt: LONG_AGO,
      createdAt: LONG_AGO,
      updatedAt: LONG_AGO,
      ...values,
    })
    .returning();
  if (row === undefined) throw new Error('legacy payout details insert failed');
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

/** Never verified, never registered: only `created_at` dates it. */
const UNVERIFIED = {
  airwallexBeneficiaryId: null,
  beneficiaryStatus: null,
  beneficiaryRegisteredAt: null,
  verifiedAt: null,
} as const;

/** A legacy row already adopted by its agency (the agency's live row), as adopt leaves it. */
async function adoptedRow(
  expertProfileId: string,
  values: Partial<NewExpertPayoutDetails>
): Promise<ExpertPayoutDetails> {
  const row = await legacyProfileRow(expertProfileId, values);
  expect(await payoutsRepository.adoptLegacyProfileDetails(expertProfileId)).toBe('adopted');
  return readRow(row.id);
}

describe('payoutsRepository.upsertPayoutDetails', () => {
  it('inserts the agency row with no profile key', async () => {
    const agency = await agencyFactory();

    const row = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);

    expect(row.agencyId).toBe(agency.id);
    expect(row.expertProfileId).toBeNull();
    expect(row.countryCode).toBe('AU');
    expect(row.tradingName).toBe('Northwind Consulting');
    expect(row.formValues).toEqual(DETAILS.formValues);
    expect(row.encryptedAccountNumber).toBe('enc:acct');
    expect(row.encryptedIban).toBeNull();
    expect(row.deletedAt).toBeNull();
  });

  it('a second save updates the one live row and resets verification and the beneficiary', async () => {
    const agency = await agencyFactory();
    const first = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);
    await payoutsRepository.updateBeneficiaryStatus(agency.id, {
      airwallexBeneficiaryId: 'bene_1',
      beneficiaryStatus: 'verified',
      beneficiaryRegisteredAt: new Date(),
    });
    await db
      .update(expertPayoutDetails)
      .set({ verifiedAt: new Date() })
      .where(eq(expertPayoutDetails.id, first.id));

    const second = await payoutsRepository.upsertPayoutDetails(agency.id, {
      ...DETAILS,
      countryCode: 'NZ',
      currency: 'NZD',
      tradingName: null,
    });

    expect(second.id).toBe(first.id);
    expect(second.countryCode).toBe('NZ');
    expect(second.currency).toBe('NZD');
    expect(second.tradingName).toBeNull();
    expect(second.verifiedAt).toBeNull();
    expect(second.airwallexBeneficiaryId).toBeNull();
    expect(second.beneficiaryStatus).toBeNull();
    expect(second.beneficiaryRegisteredAt).toBeNull();
    expect(second.updatedAt.getTime()).toBeGreaterThanOrEqual(first.updatedAt.getTime());
    expect(await liveRowsFor(agency.id)).toHaveLength(1);
  });

  it('keeps agencies isolated', async () => {
    const agencyA = await agencyFactory();
    const agencyB = await agencyFactory();

    const a = await payoutsRepository.upsertPayoutDetails(agencyA.id, DETAILS);
    const b = await payoutsRepository.upsertPayoutDetails(agencyB.id, {
      ...DETAILS,
      countryCode: 'GB',
    });

    expect(b.id).not.toBe(a.id);
    expect((await payoutsRepository.findByAgencyId(agencyA.id))?.countryCode).toBe('AU');
    expect((await payoutsRepository.findByAgencyId(agencyB.id))?.countryCode).toBe('GB');
  });

  it('inserts a fresh row after the live one is soft-deleted, instead of reviving it', async () => {
    const agency = await agencyFactory();
    const first = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);
    await softDelete(first.id);

    const second = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);

    expect(second.id).not.toBe(first.id);
    expect((await readRow(first.id)).deletedAt).toBeInstanceOf(Date);
    expect((await liveRowsFor(agency.id)).map((row) => row.id)).toEqual([second.id]);
  });
});

describe('payoutsRepository.findByAgencyId', () => {
  it('returns the live row, and undefined for an unknown agency or a soft-deleted row', async () => {
    const agency = await agencyFactory();
    expect(await payoutsRepository.findByAgencyId(agency.id)).toBeUndefined();

    const row = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);
    expect((await payoutsRepository.findByAgencyId(agency.id))?.id).toBe(row.id);
    expect(await payoutsRepository.findByAgencyId(randomUUID())).toBeUndefined();

    await softDelete(row.id);
    expect(await payoutsRepository.findByAgencyId(agency.id)).toBeUndefined();
  });

  it('does not return a legacy row keyed only by a member profile', async () => {
    const agency = await agencyFactory();
    const expert = await expertDraftFactory();
    await expertsRepository.linkAgency(expert.id, agency.id);
    await legacyProfileRow(expert.id);

    expect(await payoutsRepository.findByAgencyId(agency.id)).toBeUndefined();
  });
});

describe('payoutsRepository.updateBeneficiaryStatus', () => {
  it('writes the outcome to the live row only', async () => {
    const agency = await agencyFactory();
    const other = await agencyFactory();
    const dead = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);
    await softDelete(dead.id);
    const live = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);
    const otherRow = await payoutsRepository.upsertPayoutDetails(other.id, DETAILS);
    const registeredAt = new Date('2026-11-01T00:00:00Z');

    await payoutsRepository.updateBeneficiaryStatus(agency.id, {
      airwallexBeneficiaryId: 'bene_live',
      beneficiaryStatus: 'pending_verification',
      beneficiaryRegisteredAt: registeredAt,
    });

    const after = await readRow(live.id);
    expect(after.airwallexBeneficiaryId).toBe('bene_live');
    expect(after.beneficiaryStatus).toBe('pending_verification');
    expect(after.beneficiaryRegisteredAt?.getTime()).toBe(registeredAt.getTime());
    expect((await readRow(dead.id)).airwallexBeneficiaryId).toBeNull();
    expect((await readRow(otherRow.id)).beneficiaryStatus).toBeNull();
  });

  it('changes only the status when no beneficiary id or registration time is given', async () => {
    const agency = await agencyFactory();
    const row = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);
    const registeredAt = new Date('2026-11-01T00:00:00Z');
    await payoutsRepository.updateBeneficiaryStatus(agency.id, {
      airwallexBeneficiaryId: 'bene_kept',
      beneficiaryStatus: 'pending_verification',
      beneficiaryRegisteredAt: registeredAt,
    });

    await payoutsRepository.updateBeneficiaryStatus(agency.id, { beneficiaryStatus: 'verified' });

    const after = await readRow(row.id);
    expect(after.beneficiaryStatus).toBe('verified');
    expect(after.airwallexBeneficiaryId).toBe('bene_kept');
    expect(after.beneficiaryRegisteredAt?.getTime()).toBe(registeredAt.getTime());
  });
});

describe('payoutsRepository.hasPayoutDetails', () => {
  it('is false with no row, true with a live row, and false once it is soft-deleted', async () => {
    const agency = await agencyFactory();
    expect(await payoutsRepository.hasPayoutDetails(agency.id)).toBe(false);

    const row = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);
    expect(await payoutsRepository.hasPayoutDetails(agency.id)).toBe(true);
    expect(await payoutsRepository.hasPayoutDetails((await agencyFactory()).id)).toBe(false);

    await softDelete(row.id);
    expect(await payoutsRepository.hasPayoutDetails(agency.id)).toBe(false);
  });
});

describe('payoutsRepository.adoptLegacyProfileDetails', () => {
  it("adopts the profile's legacy row onto its agency, keeping updated_at and the beneficiary", async () => {
    const agency = await agencyFactory();
    const expert = await expertDraftFactory();
    const legacy = await legacyProfileRow(expert.id);
    await expertsRepository.linkAgency(expert.id, agency.id);

    expect(await payoutsRepository.adoptLegacyProfileDetails(expert.id)).toBe('adopted');

    const after = await readRow(legacy.id);
    expect(after.agencyId).toBe(agency.id);
    expect(after.expertProfileId).toBe(expert.id);
    expect(after.deletedAt).toBeNull();
    expect(after.updatedAt.getTime()).toBe(legacy.updatedAt.getTime());
    expect(after.airwallexBeneficiaryId).toBe('bene_legacy');
    expect(after.beneficiaryStatus).toBe('verified');
    expect(await payoutsRepository.hasPayoutDetails(agency.id)).toBe(true);
  });

  it('supersedes the legacy row when the agency already has live details', async () => {
    const agency = await agencyFactory();
    const current = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);
    const expert = await expertDraftFactory();
    const legacy = await legacyProfileRow(expert.id);
    await expertsRepository.linkAgency(expert.id, agency.id);

    expect(await payoutsRepository.adoptLegacyProfileDetails(expert.id)).toBe('superseded');

    const after = await readRow(legacy.id);
    expect(after.agencyId).toBeNull();
    expect(after.deletedAt).toBeInstanceOf(Date);
    expect(after.updatedAt.getTime()).toBe(legacy.updatedAt.getTime());
    expect((await liveRowsFor(agency.id)).map((row) => row.id)).toEqual([current.id]);
  });

  it("keeps a row saved through the agency path against even the owner's verified legacy row", async () => {
    const agency = await agencyFactory();
    const current = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);
    const owner = await agencyExpert(agency.id, 'owner');
    const legacy = await legacyProfileRow(owner.id, { verifiedAt: new Date() });

    expect(await payoutsRepository.adoptLegacyProfileDetails(owner.id)).toBe('superseded');

    expect((await readRow(legacy.id)).deletedAt).toBeInstanceOf(Date);
    expect((await liveRowsFor(agency.id)).map((row) => row.id)).toEqual([current.id]);
  });

  it('a verified old row beats an unverified recent one', async () => {
    const agency = await agencyFactory();
    await agencyExpert(agency.id, 'owner');
    const first = await agencyExpert(agency.id, 'expert');
    const second = await agencyExpert(agency.id, 'expert');
    const current = await adoptedRow(first.id, { verifiedAt: LONG_AGO });
    const legacy = await legacyProfileRow(second.id, {
      ...UNVERIFIED,
      createdAt: new Date('2026-11-01T00:00:00Z'),
    });

    expect(await payoutsRepository.adoptLegacyProfileDetails(second.id)).toBe('superseded');

    expect((await readRow(legacy.id)).deletedAt).toBeInstanceOf(Date);
    expect((await readRow(legacy.id)).agencyId).toBeNull();
    expect((await liveRowsFor(agency.id)).map((row) => row.id)).toEqual([current.id]);
  });

  it('replaces an older adopted member row with a newer verified member row, keeping both updated_at', async () => {
    const agency = await agencyFactory();
    await agencyExpert(agency.id, 'owner');
    const first = await agencyExpert(agency.id, 'expert');
    const second = await agencyExpert(agency.id, 'expert');
    const current = await adoptedRow(first.id, { verifiedAt: LONG_AGO });
    const legacy = await legacyProfileRow(second.id, {
      verifiedAt: new Date('2026-06-01T00:00:00Z'),
      airwallexBeneficiaryId: 'bene_newer',
    });

    expect(await payoutsRepository.adoptLegacyProfileDetails(second.id)).toBe('replaced');

    const winner = await readRow(legacy.id);
    expect(winner.agencyId).toBe(agency.id);
    expect(winner.deletedAt).toBeNull();
    expect(winner.updatedAt.getTime()).toBe(legacy.updatedAt.getTime());
    expect(winner.airwallexBeneficiaryId).toBe('bene_newer');

    const loser = await readRow(current.id);
    expect(loser.deletedAt).toBeInstanceOf(Date);
    expect(loser.agencyId).toBe(agency.id);
    expect(loser.updatedAt.getTime()).toBe(current.updatedAt.getTime());
    expect((await liveRowsFor(agency.id)).map((row) => row.id)).toEqual([legacy.id]);
  });

  it("lets the owner's legacy row replace a newer verified member row", async () => {
    const agency = await agencyFactory();
    const owner = await agencyExpert(agency.id, 'owner');
    const member = await agencyExpert(agency.id, 'expert');
    const current = await adoptedRow(member.id, {
      verifiedAt: new Date('2026-06-01T00:00:00Z'),
      createdAt: new Date('2026-06-01T00:00:00Z'),
    });
    const legacy = await legacyProfileRow(owner.id, UNVERIFIED);

    expect(await payoutsRepository.adoptLegacyProfileDetails(owner.id)).toBe('replaced');

    expect((await readRow(current.id)).deletedAt).toBeInstanceOf(Date);
    expect((await liveRowsFor(agency.id)).map((row) => row.id)).toEqual([legacy.id]);
  });

  it("keeps the owner's adopted row against a newer verified member row", async () => {
    const agency = await agencyFactory();
    const owner = await agencyExpert(agency.id, 'owner');
    const member = await agencyExpert(agency.id, 'expert');
    const current = await adoptedRow(owner.id, UNVERIFIED);
    const legacy = await legacyProfileRow(member.id, {
      verifiedAt: new Date('2026-06-01T00:00:00Z'),
      createdAt: new Date('2026-06-01T00:00:00Z'),
    });

    expect(await payoutsRepository.adoptLegacyProfileDetails(member.id)).toBe('superseded');

    expect((await readRow(legacy.id)).deletedAt).toBeInstanceOf(Date);
    expect((await liveRowsFor(agency.id)).map((row) => row.id)).toEqual([current.id]);
  });

  it('does nothing for a profile with no agency', async () => {
    const expert = await expertDraftFactory();
    const legacy = await legacyProfileRow(expert.id);

    expect(await payoutsRepository.adoptLegacyProfileDetails(expert.id)).toBe('none');
    expect(await readRow(legacy.id)).toEqual(legacy);
  });

  it('does nothing for a profile with no live legacy row, or one already adopted', async () => {
    const agency = await agencyFactory();
    const bare = await expertDraftFactory();
    await expertsRepository.linkAgency(bare.id, agency.id);
    expect(await payoutsRepository.adoptLegacyProfileDetails(bare.id)).toBe('none');

    const other = await agencyFactory();
    const expert = await expertDraftFactory();
    const legacy = await legacyProfileRow(expert.id);
    await expertsRepository.linkAgency(expert.id, other.id);
    expect(await payoutsRepository.adoptLegacyProfileDetails(expert.id)).toBe('adopted');
    const adopted = await readRow(legacy.id);

    expect(await payoutsRepository.adoptLegacyProfileDetails(expert.id)).toBe('none');
    expect(await readRow(legacy.id)).toEqual(adopted);
  });

  it('does nothing for a soft-deleted legacy row or an unknown profile', async () => {
    const agency = await agencyFactory();
    const expert = await expertDraftFactory();
    const legacy = await legacyProfileRow(expert.id);
    await softDelete(legacy.id);
    await expertsRepository.linkAgency(expert.id, agency.id);

    expect(await payoutsRepository.adoptLegacyProfileDetails(expert.id)).toBe('none');
    expect((await readRow(legacy.id)).agencyId).toBeNull();
    expect(await payoutsRepository.adoptLegacyProfileDetails(randomUUID())).toBe('none');
  });
});

describe('payoutsRepository tie-rule reads (backfill dry run)', () => {
  it("findAgencyTieCandidate reads the agency's live row and whether it is the owner's", async () => {
    const agency = await agencyFactory();
    expect(await payoutsRepository.findAgencyTieCandidate(agency.id)).toBeUndefined();

    const owner = await agencyExpert(agency.id, 'owner');
    const verifiedAt = new Date('2026-03-01T00:00:00Z');
    const row = await adoptedRow(owner.id, { verifiedAt });

    expect(await payoutsRepository.findAgencyTieCandidate(agency.id)).toEqual({
      id: row.id,
      expertProfileId: owner.id,
      isOwnerRow: true,
      verifiedAt,
      beneficiaryRegisteredAt: LONG_AGO,
      createdAt: LONG_AGO,
    });
  });

  it('findAgencyTieCandidate reads an agency-path row as no one’s', async () => {
    const agency = await agencyFactory();
    const row = await payoutsRepository.upsertPayoutDetails(agency.id, DETAILS);

    expect(await payoutsRepository.findAgencyTieCandidate(agency.id)).toMatchObject({
      id: row.id,
      expertProfileId: null,
      isOwnerRow: false,
    });
  });

  it("findLegacyTieCandidate reads the profile's live unstamped row, owner-checked against the given agency", async () => {
    const agency = await agencyFactory();
    const member = await agencyExpert(agency.id, 'expert');
    const owner = await agencyExpert(agency.id, 'owner');
    const memberRow = await legacyProfileRow(member.id);
    const ownerRow = await legacyProfileRow(owner.id);

    expect(await payoutsRepository.findLegacyTieCandidate(member.id, agency.id)).toMatchObject({
      id: memberRow.id,
      isOwnerRow: false,
    });
    expect(await payoutsRepository.findLegacyTieCandidate(owner.id, agency.id)).toMatchObject({
      id: ownerRow.id,
      expertProfileId: owner.id,
      isOwnerRow: true,
    });
    expect(await payoutsRepository.findLegacyTieCandidate(owner.id, null)).toMatchObject({
      id: ownerRow.id,
      isOwnerRow: false,
    });

    await softDelete(memberRow.id);
    expect(await payoutsRepository.findLegacyTieCandidate(member.id, agency.id)).toBeUndefined();
  });
});
