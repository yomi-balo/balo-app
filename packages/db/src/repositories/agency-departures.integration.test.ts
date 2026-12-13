import { describe, it, expect } from 'vitest';
import { and, count, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { deriveExpertChecklist } from '@balo/shared/experts';
import { db } from '../client';
import {
  agencies,
  agencyMembers,
  auditEvents,
  engagements,
  expertProfiles,
  partyInvites,
  reviews,
  users,
} from '../schema';
import {
  agencyFactory,
  agencyMemberFactory,
  engagementFactory,
  expertDraftFactory,
  expertFactory,
  reviewFactory,
  userFactory,
} from '../test/factories';
import { seedApirocConnection } from '../test/helpers/seed-apiroc-connection';
import { deliveringExpertStandsInPinnedAgency } from './_shared/delivering-expert-standing';
import { expertProfileIsPublic } from './_shared/expert-profile-public';
import {
  agencyDeparturesRepository,
  PARTY_MEMBERSHIP_RESTORED_ACTION,
  type EndAgencyMembershipInput,
  type EndAgencyMembershipResult,
  type RestoreAgencyMembershipResult,
} from './agency-departures';
import { availabilityRulesRepository } from './availability-rules';
import {
  EXPERT_SEARCHABILITY_REVOKED_ACTION,
  expertSearchabilityRepository,
} from './expert-searchability';
import { expertsRepository } from './experts';
import { partyDomainsRepository } from './party-domains';
import { partyInvitesRepository } from './party-invites';
import { partyMembershipsRepository } from './party-memberships';
import { payoutsRepository } from './payouts';

/**
 * `agencyDeparturesRepository.endAgencyMembership` against real Postgres: every outcome, both
 * login fates (retire vs keep), the departed marker, searchability, audit attribution and the
 * one-transaction guarantee.
 */

// ── Fixtures ──────────────────────────────────────────────────────

type AgencyRole = 'owner' | 'admin' | 'expert';

interface SeededAgency {
  agencyId: string;
  domain: string;
  adminUserId: string;
}

/** An agency with one live domain and a live admin (the remover). */
async function seedAgency(): Promise<SeededAgency> {
  const agency = await agencyFactory();
  const admin = await userFactory();
  await agencyMemberFactory({ agencyId: agency.id, userId: admin.id, role: 'admin' });
  const domain = `cp-${randomUUID().slice(0, 8)}.io`;
  const captured = await partyDomainsRepository.capture(
    { partyType: 'agency', partyId: agency.id, domain, actorUserId: admin.id },
    db
  );
  expect(captured.outcome).toBe('captured');
  return { agencyId: agency.id, domain, adminUserId: admin.id };
}

/** A user with a live membership of the agency, on the given email. */
async function seedMember(
  agency: SeededAgency,
  opts: {
    email: string;
    role?: AgencyRole;
    joinMethod?: 'domain_match' | 'invite' | 'personal_workspace';
  }
): Promise<{ userId: string }> {
  const user = await userFactory({ email: opts.email, firstName: 'Dana', lastName: 'Okoro' });
  await agencyMemberFactory({
    agencyId: agency.agencyId,
    userId: user.id,
    role: opts.role ?? 'expert',
    joinMethod: opts.joinMethod ?? 'domain_match',
  });
  return { userId: user.id };
}

/** An approved, searchable, bookable profile for `userId`, linked to `agencyId`. */
async function seedPublicProfile(userId: string, agencyId: string): Promise<string> {
  const profile = await expertFactory({ userId });
  await expertsRepository.linkAgency(profile.id, agencyId);
  await db
    .update(expertProfiles)
    .set({ searchable: true, bookable: true, ratingAverage: '4.8', ratingCount: 3 })
    .where(eq(expertProfiles.id, profile.id));
  return profile.id;
}

function agencyEmail(agency: SeededAgency): string {
  return `dana-${randomUUID().slice(0, 8)}@${agency.domain}`;
}

function personalEmail(): string {
  return `dana-${randomUUID().slice(0, 8)}@personal-${randomUUID().slice(0, 8)}.dev`;
}

type RemovalInput = Extract<EndAgencyMembershipInput, { reason: 'removed' }>;
type LeaveInput = Extract<EndAgencyMembershipInput, { reason: 'left' }>;

/** A removal by the seeded admin, gated on the admin's own `admin` role. */
function removal(
  agency: SeededAgency,
  userId: string,
  overrides: Partial<Omit<RemovalInput, 'reason'>> = {}
): RemovalInput {
  return {
    agencyId: agency.agencyId,
    userId,
    actorUserId: agency.adminUserId,
    reason: 'removed',
    expectedRole: 'expert',
    actorExpectedRole: 'admin',
    ...overrides,
  };
}

/** The member leaving on their own. */
function leaving(
  agency: SeededAgency,
  userId: string,
  overrides: Partial<Omit<LeaveInput, 'reason'>> = {}
): LeaveInput {
  return {
    agencyId: agency.agencyId,
    userId,
    actorUserId: userId,
    reason: 'left',
    expectedRole: 'expert',
    ...overrides,
  };
}

async function readDepartedProfileId(membershipId: string): Promise<string | null> {
  const [row] = await db
    .select({ departedExpertProfileId: agencyMembers.departedExpertProfileId })
    .from(agencyMembers)
    .where(eq(agencyMembers.id, membershipId));
  if (row === undefined) throw new Error(`no agency_members row for ${membershipId}`);
  return row.departedExpertProfileId;
}

function expectEnded(
  result: EndAgencyMembershipResult
): Extract<EndAgencyMembershipResult, { outcome: 'ended' }> {
  if (result.outcome !== 'ended') throw new Error(`expected ended, got ${result.outcome}`);
  return result;
}

async function readUserStatus(userId: string): Promise<string> {
  const [row] = await db.select({ status: users.status }).from(users).where(eq(users.id, userId));
  if (row === undefined) throw new Error(`no users row for ${userId}`);
  return row.status;
}

async function readProfile(profileId: string) {
  const [row] = await db
    .select({
      agencyId: expertProfiles.agencyId,
      agencyDepartedAt: expertProfiles.agencyDepartedAt,
      searchable: expertProfiles.searchable,
      bookable: expertProfiles.bookable,
      applicationStatus: expertProfiles.applicationStatus,
      approvedAt: expertProfiles.approvedAt,
      ratingAverage: expertProfiles.ratingAverage,
      ratingCount: expertProfiles.ratingCount,
      updatedAt: expertProfiles.updatedAt,
    })
    .from(expertProfiles)
    .where(eq(expertProfiles.id, profileId));
  if (row === undefined) throw new Error(`no expert_profiles row for ${profileId}`);
  return row;
}

async function isPublic(profileId: string): Promise<boolean> {
  const rows = await db
    .select({ id: expertProfiles.id })
    .from(expertProfiles)
    .where(and(eq(expertProfiles.id, profileId), expertProfileIsPublic));
  return rows.length > 0;
}

async function departureAudits(membershipId: string) {
  return db
    .select({
      action: auditEvents.action,
      actorUserId: auditEvents.actorUserId,
      metadata: auditEvents.metadata,
    })
    .from(auditEvents)
    .where(
      and(eq(auditEvents.entityType, 'agency_member'), eq(auditEvents.entityId, membershipId))
    );
}

async function liveMembershipCount(agencyId: string, userId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, agencyId),
        eq(agencyMembers.userId, userId),
        isNull(agencyMembers.deletedAt)
      )
    );
  return row?.total ?? 0;
}

// ── Retire path ───────────────────────────────────────────────────

describe('endAgencyMembership — retire path (email on an agency domain)', () => {
  it('ends the membership, retires the login, detaches and marks the profile, and drops it from search', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency) });
    const profileId = await seedPublicProfile(userId, agency.agencyId);
    expect(await isPublic(profileId)).toBe(true);
    const before = await readProfile(profileId);

    const result = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId))
    );

    expect(result).toMatchObject({
      endedRole: 'expert',
      joinMethod: 'domain_match',
      loginRetired: true,
      hadExpertProfile: true,
      departedExpertProfileId: profileId,
      soloAgencyId: null,
      cancelledInviteIds: [],
    });
    expect(await liveMembershipCount(agency.agencyId, userId)).toBe(0);
    expect(await readDepartedProfileId(result.membershipId)).toBe(profileId);
    expect(await readUserStatus(userId)).toBe('inactive');

    const after = await readProfile(profileId);
    expect(after.agencyId).toBeNull();
    expect(after.agencyDepartedAt).toBeInstanceOf(Date);
    expect(after.searchable).toBe(false);
    expect(after.bookable).toBe(false);
    expect(await isPublic(profileId)).toBe(false);
    // Standing survives the departure.
    expect(after.applicationStatus).toBe(before.applicationStatus);
    expect(after.approvedAt?.toISOString()).toBe(before.approvedAt?.toISOString());
    expect(after.ratingAverage).toBe(before.ratingAverage);
    expect(after.ratingCount).toBe(before.ratingCount);

    const [revoked] = await db
      .select({ actorUserId: auditEvents.actorUserId, metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, profileId),
          eq(auditEvents.action, EXPERT_SEARCHABILITY_REVOKED_ACTION)
        )
      );
    expect(revoked?.actorUserId).toBe(agency.adminUserId);
    expect(revoked?.metadata).toMatchObject({ source: 'agency_membership_ended' });
  });

  it('leaves the reviews on the profile untouched', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency) });
    const profileId = await seedPublicProfile(userId, agency.agencyId);
    await reviewFactory({ engagement: await engagementFactory({ expertProfileId: profileId }) });
    const reviewCount = async (): Promise<number> => {
      const [row] = await db
        .select({ total: count() })
        .from(reviews)
        .where(eq(reviews.expertProfileId, profileId));
      return row?.total ?? 0;
    };
    expect(await reviewCount()).toBe(1);

    expectEnded(await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId)));

    expect(await reviewCount()).toBe(1);
  });

  it('retires the login of a member with no expert profile and writes no profile', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency), role: 'admin' });

    const result = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(
        removal(agency, userId, { expectedRole: 'admin' })
      )
    );

    expect(result.loginRetired).toBe(true);
    expect(result.hadExpertProfile).toBe(false);
    expect(result.departedExpertProfileId).toBeNull();
    expect(result.soloAgencyId).toBeNull();
    expect(await readDepartedProfileId(result.membershipId)).toBeNull();
    expect(await readUserStatus(userId)).toBe('inactive');
    const profiles = await db
      .select({ id: expertProfiles.id })
      .from(expertProfiles)
      .where(eq(expertProfiles.userId, userId));
    expect(profiles).toEqual([]);
  });

  it('keeps a suspended login suspended', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency) });
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, userId));

    const result = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId))
    );

    expect(result.loginRetired).toBe(true);
    expect(await readUserStatus(userId)).toBe('suspended');
  });

  it('never touches a profile linked to a different agency, though the login still retires', async () => {
    const agency = await seedAgency();
    const elsewhere = await agencyFactory();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency) });
    const profileId = await seedPublicProfile(userId, elsewhere.id);
    const before = await readProfile(profileId);

    const result = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId))
    );

    expect(result.loginRetired).toBe(true);
    // The person has a profile, so the follow-up copy mentions it, though this agency never
    // had it and the membership records no departed profile.
    expect(result.hadExpertProfile).toBe(true);
    expect(result.departedExpertProfileId).toBeNull();
    expect(await readDepartedProfileId(result.membershipId)).toBeNull();
    expect(await readUserStatus(userId)).toBe('inactive');
    expect(await readProfile(profileId)).toEqual(before);
  });

  it('keeps a departed profile out of search even once every checklist item is satisfied', async () => {
    const agency = await seedAgency();
    const user = await userFactory({
      email: agencyEmail(agency),
      avatarUrl: 'https://cdn.test/dana.png',
      phoneVerifiedAt: new Date(),
    });
    await agencyMemberFactory({
      agencyId: agency.agencyId,
      userId: user.id,
      joinMethod: 'domain_match',
    });
    const profileId = await seedPublicProfile(user.id, agency.agencyId);
    expectEnded(await agencyDeparturesRepository.endAgencyMembership(removal(agency, user.id)));

    // Satisfy all six items on the departed profile, including payouts through a new agency.
    await db
      .update(expertProfiles)
      .set({ headline: 'Architect', bio: 'CPQ.', rateCents: 250 })
      .where(eq(expertProfiles.id, profileId));
    await seedApirocConnection({
      expertProfileId: profileId,
      provider: 'google',
      endUserAccountId: `eua_${profileId}`,
      providerEmail: 'dana@google.example',
      credentialStatus: 'ACTIVE',
    });
    await availabilityRulesRepository.replaceForExpert(profileId, [
      { dayOfWeek: 1, startTime: '09:00', endTime: '17:00' },
    ]);
    const next = await agencyFactory();
    await expertsRepository.linkAgency(profileId, next.id);
    await payoutsRepository.upsertPayoutDetails(next.id, {
      countryCode: 'AU',
      currency: 'AUD',
      transferMethod: 'LOCAL',
      entityType: 'PERSONAL',
      formValues: { account_name: 'Dana Okoro' },
    });

    const snapshot = await expertSearchabilityRepository.loadInputs(profileId);
    if (snapshot === undefined) throw new Error('no snapshot');
    const derived = deriveExpertChecklist(snapshot.inputs);
    expect(derived.failingItems).toEqual([]);
    expect(derived.allComplete).toBe(false);
    expect(derived.searchable).toBe(false);
    expect(derived.bookable).toBe(false);

    const write = await expertSearchabilityRepository.applySearchable({
      expertProfileId: profileId,
      searchable: derived.searchable,
      bookable: derived.bookable,
      actorUserId: null,
      source: 'dashboard_read',
      failingItems: derived.failingItems,
    });
    expect(write).toEqual({ changed: false });
    expect(await readProfile(profileId)).toMatchObject({ searchable: false, bookable: false });
  });
});

// ── Own-email path ────────────────────────────────────────────────

describe('endAgencyMembership — own-email path (email outside the agency domains)', () => {
  it('keeps the login, moves the profile to a new agency-of-one and re-derives searchability', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: personalEmail() });
    const profileId = await seedPublicProfile(userId, agency.agencyId);

    const result = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(leaving(agency, userId))
    );

    expect(result.loginRetired).toBe(false);
    expect(result.hadExpertProfile).toBe(true);
    expect(result.departedExpertProfileId).toBeNull();
    // The membership still records the profile it had, for the "Needs an expert" band.
    expect(await readDepartedProfileId(result.membershipId)).toBe(profileId);
    const soloAgencyId = result.soloAgencyId;
    if (soloAgencyId === null) throw new Error('expected an agency-of-one');
    expect(soloAgencyId).not.toBe(agency.agencyId);
    expect(await readUserStatus(userId)).toBe('active');

    const after = await readProfile(profileId);
    expect(after.agencyId).toBe(soloAgencyId);
    expect(after.agencyDepartedAt).toBeNull();
    // The fixture profile has no headline, bio or rate, so the re-derivation clears both flags.
    expect(after.searchable).toBe(false);
    expect(after.bookable).toBe(false);

    const [solo] = await db
      .select({ name: agencies.name })
      .from(agencies)
      .where(eq(agencies.id, soloAgencyId));
    expect(solo?.name).toBe('Dana Okoro');
    await expect(
      partyMembershipsRepository.getMemberRole('agency', soloAgencyId, userId)
    ).resolves.toBe('owner');
  });

  it('keeps a profile with a profile and rate in search, and clears bookable it no longer meets', async () => {
    const agency = await seedAgency();
    const user = await userFactory({
      email: personalEmail(),
      avatarUrl: 'https://cdn.test/dana.png',
    });
    await agencyMemberFactory({
      agencyId: agency.agencyId,
      userId: user.id,
      joinMethod: 'domain_match',
    });
    const profileId = await seedPublicProfile(user.id, agency.agencyId);
    await db
      .update(expertProfiles)
      .set({ headline: 'Architect', bio: 'CPQ.', rateCents: 250 })
      .where(eq(expertProfiles.id, profileId));

    const result = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(leaving(agency, user.id))
    );

    expect(result.loginRetired).toBe(false);
    // Payouts gate neither flag, so the agency-of-one's missing payout details leave the
    // profile in search; no calendar, schedule or verified mobile means it is not bookable.
    expect(await readProfile(profileId)).toMatchObject({ searchable: true, bookable: false });
    const revoked = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, profileId),
          eq(auditEvents.action, EXPERT_SEARCHABILITY_REVOKED_ACTION)
        )
      );
    expect(revoked).toEqual([]);
  });

  it('ends a member with no profile and creates nothing', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: personalEmail() });

    const result = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId))
    );

    expect(result).toMatchObject({
      loginRetired: false,
      hadExpertProfile: false,
      soloAgencyId: null,
      departedExpertProfileId: null,
    });
    expect(await readUserStatus(userId)).toBe('active');
  });

  it('ends a legacy personal_workspace membership (no join-method filter)', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, {
      email: personalEmail(),
      joinMethod: 'personal_workspace',
    });

    const result = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId))
    );

    expect(result.joinMethod).toBe('personal_workspace');
    expect(await liveMembershipCount(agency.agencyId, userId)).toBe(0);
  });
});

// ── Refusals and repeats ──────────────────────────────────────────

describe('endAgencyMembership — refusals and repeats', () => {
  it('refuses the owner and writes nothing', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency), role: 'owner' });

    const result = await agencyDeparturesRepository.endAgencyMembership(
      removal(agency, userId, { expectedRole: 'owner' })
    );

    expect(result).toEqual({ outcome: 'refused_owner' });
    expect(await liveMembershipCount(agency.agencyId, userId)).toBe(1);
    expect(await readUserStatus(userId)).toBe('active');
  });

  it('reports stale when the live role is not the one the caller gated on', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency), role: 'admin' });

    const result = await agencyDeparturesRepository.endAgencyMembership(
      removal(agency, userId, { expectedRole: 'expert' })
    );

    expect(result).toEqual({ outcome: 'stale' });
    expect(await liveMembershipCount(agency.agencyId, userId)).toBe(1);
    expect(await readUserStatus(userId)).toBe('active');
  });

  it('reports not_found for someone who is not a live member', async () => {
    const agency = await seedAgency();
    const stranger = await userFactory();

    await expect(
      agencyDeparturesRepository.endAgencyMembership(removal(agency, stranger.id))
    ).resolves.toEqual({ outcome: 'not_found' });
  });

  it('a removal is audited once, by the remover; a repeat is not_found and writes no second row', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: personalEmail() });

    const first = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId))
    );
    const second = await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId));

    expect(second).toEqual({ outcome: 'not_found' });
    const audits = await departureAudits(first.membershipId);
    expect(audits).toEqual([
      {
        action: 'party_membership.removed',
        actorUserId: agency.adminUserId,
        metadata: {
          partyType: 'agency',
          partyId: agency.agencyId,
          userId,
          endedRole: 'expert',
          joinMethod: 'domain_match',
          loginRetired: false,
        },
      },
    ]);
    const [row] = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(eq(auditEvents.id, first.auditEventId));
    expect(row).toBeDefined();
  });

  it('a leave is audited as party_membership.left with the leaver as actor', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency) });

    const result = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(leaving(agency, userId))
    );

    const audits = await departureAudits(result.membershipId);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: 'party_membership.left', actorUserId: userId });
    const [membership] = await db
      .select({ deletedByUserId: agencyMembers.deletedByUserId })
      .from(agencyMembers)
      .where(eq(agencyMembers.id, result.membershipId));
    expect(membership?.deletedByUserId).toBe(userId);
  });
});

// ── The remover's own standing ────────────────────────────────────

describe("endAgencyMembership — the remover's own standing", () => {
  it('reports stale when the remover no longer holds the role the caller gated on', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency) });

    const result = await agencyDeparturesRepository.endAgencyMembership(
      removal(agency, userId, { actorExpectedRole: 'owner' })
    );

    expect(result).toEqual({ outcome: 'stale' });
    expect(await liveMembershipCount(agency.agencyId, userId)).toBe(1);
    expect(await readUserStatus(userId)).toBe('active');
  });

  it('reports stale when the remover is no longer a live member', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency) });
    const profileId = await seedPublicProfile(userId, agency.agencyId);
    await db
      .update(agencyMembers)
      .set({ deletedAt: new Date(), deletedByUserId: agency.adminUserId })
      .where(
        and(
          eq(agencyMembers.agencyId, agency.agencyId),
          eq(agencyMembers.userId, agency.adminUserId)
        )
      );

    const result = await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId));

    expect(result).toEqual({ outcome: 'stale' });
    expect(await liveMembershipCount(agency.agencyId, userId)).toBe(1);
    expect(await readUserStatus(userId)).toBe('active');
    expect((await readProfile(profileId)).agencyId).toBe(agency.agencyId);
  });

  it("ends the membership whichever way the remover's and member's ids sort", async () => {
    const agency = await seedAgency();
    const seedAdmin = async (): Promise<string> =>
      (await seedMember(agency, { email: personalEmail(), role: 'admin' })).userId;
    const first = await seedAdmin();
    const second = await seedAdmin();
    const third = await seedAdmin();
    // Code-unit order, the order the repository compares ids in.
    const [low, remover, high] = [first, second, third].sort((a, b) => (a < b ? -1 : 1));
    if (low === undefined || remover === undefined || high === undefined) {
      throw new Error('expected three seeded admins');
    }
    const asAdmin = { actorUserId: remover, expectedRole: 'admin', actorExpectedRole: 'admin' };

    // remover > member, then remover < member: the two lock orders.
    expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(removal(agency, low, asAdmin))
    );
    expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(removal(agency, high, asAdmin))
    );

    expect(await liveMembershipCount(agency.agencyId, low)).toBe(0);
    expect(await liveMembershipCount(agency.agencyId, high)).toBe(0);
    expect(await liveMembershipCount(agency.agencyId, remover)).toBe(1);
  });
});

// ── Invites and atomicity ─────────────────────────────────────────

describe('endAgencyMembership — invites and atomicity', () => {
  it.each([
    ['removed', removal, 'member_removed'],
    ['leaves', leaving, 'member_left'],
  ] as const)(
    "cancels the person's open invites when they are %s, audited %s",
    async (_label, input, reason) => {
      const agency = await seedAgency();
      const email = personalEmail();
      const { userId } = await seedMember(agency, { email });
      const sent = await partyInvitesRepository.createMany({
        partyType: 'agency',
        partyId: agency.agencyId,
        emails: [email],
        invitedByUserId: agency.adminUserId,
      });
      if (sent.outcome !== 'created') throw new Error('invite seed failed');
      const inviteIds = sent.invites.map((invite) => invite.id);

      const result = expectEnded(
        await agencyDeparturesRepository.endAgencyMembership(input(agency, userId))
      );

      expect(result.cancelledInviteIds).toEqual(inviteIds);
      const cancelAudits = await db
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.action, 'party_invite.cancelled'),
            eq(auditEvents.entityId, inviteIds[0] ?? '')
          )
        );
      expect(cancelAudits).toEqual([{ metadata: expect.objectContaining({ reason }) }]);
      const live = await db
        .select({ id: partyInvites.id })
        .from(partyInvites)
        .where(and(eq(partyInvites.partyId, agency.agencyId), isNull(partyInvites.deletedAt)));
      expect(live).toEqual([]);
    }
  );

  it('rolls every write back when the surrounding transaction fails', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: agencyEmail(agency) });
    const profileId = await seedPublicProfile(userId, agency.agencyId);

    await expect(
      db.transaction(async (tx) => {
        expectEnded(
          await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId), tx)
        );
        throw new Error('force rollback');
      })
    ).rejects.toThrow('force rollback');

    expect(await liveMembershipCount(agency.agencyId, userId)).toBe(1);
    expect(await readUserStatus(userId)).toBe('active');
    const profile = await readProfile(profileId);
    expect(profile.agencyId).toBe(agency.agencyId);
    expect(profile.agencyDepartedAt).toBeNull();
    expect(profile.searchable).toBe(true);
    expect(profile.bookable).toBe(true);
  });
});

// ── Put back (BAL-692) ────────────────────────────────────────────

interface RemovedExpert {
  agency: SeededAgency;
  userId: string;
  profileId: string;
  endedMembershipId: string;
}

/** An expert removed on the retire path, so the profile is dormant and the login inactive. */
async function seedRemovedExpert(
  opts: {
    approved?: boolean;
    joinMethod?: 'domain_match' | 'invite';
    beforeRemoval?: (profileId: string, userId: string) => Promise<void>;
  } = {}
): Promise<RemovedExpert> {
  const agency = await seedAgency();
  const { userId } = await seedMember(agency, {
    email: agencyEmail(agency),
    joinMethod: opts.joinMethod,
  });
  let profileId: string;
  if (opts.approved === false) {
    profileId = (await expertDraftFactory({ userId })).id;
    await expertsRepository.linkAgency(profileId, agency.agencyId);
  } else {
    profileId = await seedPublicProfile(userId, agency.agencyId);
  }
  await opts.beforeRemoval?.(profileId, userId);
  const ended = expectEnded(
    await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId))
  );
  return { agency, userId, profileId, endedMembershipId: ended.membershipId };
}

function putBack(removed: RemovedExpert): Promise<RestoreAgencyMembershipResult> {
  return agencyDeparturesRepository.restoreAgencyMembership({
    expertProfileId: removed.profileId,
    actorUserId: removed.agency.adminUserId,
    reason: 'Removed by mistake',
  });
}

function expectRestored(
  result: RestoreAgencyMembershipResult
): Extract<RestoreAgencyMembershipResult, { ok: true }> {
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
  return result;
}

async function restoredAudits(profileId: string) {
  return db
    .select({ actorUserId: auditEvents.actorUserId, metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, 'expert_profile'),
        eq(auditEvents.entityId, profileId),
        eq(auditEvents.action, PARTY_MEMBERSHIP_RESTORED_ACTION)
      )
    );
}

/** Whether the engagement passes the delivering-expert standing filter. */
async function stands(engagementId: string): Promise<boolean> {
  const rows = await db
    .select({ id: engagements.id })
    .from(engagements)
    .where(
      and(eq(engagements.id, engagementId), deliveringExpertStandsInPinnedAgency(engagements))
    );
  return rows.length > 0;
}

describe('restoreAgencyMembership — Put back', () => {
  it('puts the expert back on the same login: active, a fresh expert membership with the ended join method, the profile linked and no longer departed', async () => {
    const removed = await seedRemovedExpert({ joinMethod: 'invite' });
    const departedAt = (await readProfile(removed.profileId)).agencyDepartedAt;

    const result = expectRestored(await putBack(removed));

    expect(result).toMatchObject({
      agencyId: removed.agency.agencyId,
      agencyName: expect.stringMatching(/^Test Agency /),
      userId: removed.userId,
    });
    expect(result.departedAt.toISOString()).toBe(departedAt?.toISOString());
    expect(await readUserStatus(removed.userId)).toBe('active');
    expect(await liveMembershipCount(removed.agency.agencyId, removed.userId)).toBe(1);
    const [fresh] = await db
      .select({
        id: agencyMembers.id,
        role: agencyMembers.role,
        joinMethod: agencyMembers.joinMethod,
        deletedAt: agencyMembers.deletedAt,
      })
      .from(agencyMembers)
      .where(eq(agencyMembers.id, result.membershipId));
    expect(fresh).toEqual({
      id: result.membershipId,
      role: 'expert',
      joinMethod: 'invite',
      deletedAt: null,
    });
    expect(result.membershipId).not.toBe(removed.endedMembershipId);
    expect(await readDepartedProfileId(removed.endedMembershipId)).toBe(removed.profileId);
    const profile = await readProfile(removed.profileId);
    expect(profile.agencyId).toBe(removed.agency.agencyId);
    expect(profile.agencyDepartedAt).toBeNull();
    expect(profile.searchable).toBe(false);
    expect(profile.bookable).toBe(false);
  });

  it('records exactly one party_membership.restored row on the expert profile', async () => {
    const removed = await seedRemovedExpert();

    const result = expectRestored(await putBack(removed));

    const audits = await restoredAudits(removed.profileId);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(removed.agency.adminUserId);
    expect(audits[0]?.metadata).toEqual({
      partyType: 'agency',
      partyId: removed.agency.agencyId,
      userId: removed.userId,
      membershipId: result.membershipId,
      endedMembershipId: removed.endedMembershipId,
      joinMethod: 'domain_match',
      reason: 'Removed by mistake',
      departedAt: result.departedAt.toISOString(),
    });
  });

  it('restores standing on engagements the profile still delivers, and only those', async () => {
    let ownEngagementId = '';
    const removed = await seedRemovedExpert({
      beforeRemoval: async (profileId) => {
        ownEngagementId = (await engagementFactory({ expertProfileId: profileId })).engagement.id;
      },
    });
    const other = await expertFactory();
    const repointed = await engagementFactory({
      expertProfileId: other.id,
      values: { deliveringAgencyId: removed.agency.agencyId },
    });
    expect(await stands(ownEngagementId)).toBe(false);

    expectRestored(await putBack(removed));

    expect(await stands(ownEngagementId)).toBe(true);
    expect(await stands(repointed.engagement.id)).toBe(false);
  });

  it('puts back a never-approved expert too', async () => {
    const removed = await seedRemovedExpert({ approved: false });

    expectRestored(await putBack(removed));

    const profile = await readProfile(removed.profileId);
    expect(profile.applicationStatus).toBe('draft');
    expect(profile.agencyId).toBe(removed.agency.agencyId);
  });

  it('a second Put back is refused as not dormant and writes nothing more', async () => {
    const removed = await seedRemovedExpert();
    expectRestored(await putBack(removed));

    expect(await putBack(removed)).toEqual({ ok: false, reason: 'not_dormant' });
    expect(await restoredAudits(removed.profileId)).toHaveLength(1);
    expect(await liveMembershipCount(removed.agency.agencyId, removed.userId)).toBe(1);
  });
});

describe('restoreAgencyMembership — refusals write nothing', () => {
  async function expectNothingRestored(removed: RemovedExpert): Promise<void> {
    expect(await restoredAudits(removed.profileId)).toHaveLength(0);
    expect((await readProfile(removed.profileId)).agencyId).toBeNull();
  }

  it('refuses a suspended login and leaves it suspended', async () => {
    const removed = await seedRemovedExpert({
      beforeRemoval: async (_profileId, userId) => {
        await db.update(users).set({ status: 'suspended' }).where(eq(users.id, userId));
      },
    });

    expect(await putBack(removed)).toEqual({ ok: false, reason: 'suspended' });
    expect(await readUserStatus(removed.userId)).toBe('suspended');
    expect(await liveMembershipCount(removed.agency.agencyId, removed.userId)).toBe(0);
    await expectNothingRestored(removed);
  });

  it('refuses a departure that did not retire the login', async () => {
    const agency = await seedAgency();
    const { userId } = await seedMember(agency, { email: personalEmail() });
    const profileId = await seedPublicProfile(userId, agency.agencyId);
    const ended = expectEnded(
      await agencyDeparturesRepository.endAgencyMembership(removal(agency, userId))
    );
    expect(ended.loginRetired).toBe(false);
    // Shape the profile and login as dormant by hand, so only the retired-login check can refuse.
    await db
      .update(expertProfiles)
      .set({ agencyId: null, agencyDepartedAt: new Date() })
      .where(eq(expertProfiles.id, profileId));
    await db.update(users).set({ status: 'inactive' }).where(eq(users.id, userId));
    const removed = { agency, userId, profileId, endedMembershipId: ended.membershipId };

    expect(await putBack(removed)).toEqual({ ok: false, reason: 'login_not_retired' });
    await expectNothingRestored(removed);
  });

  it('refuses when a live membership of the agency already exists', async () => {
    const removed = await seedRemovedExpert();
    await agencyMemberFactory({ agencyId: removed.agency.agencyId, userId: removed.userId });

    expect(await putBack(removed)).toEqual({ ok: false, reason: 'already_member' });
    expect(await readUserStatus(removed.userId)).toBe('inactive');
    await expectNothingRestored(removed);
  });

  it('refuses a dormant profile with no recorded departure', async () => {
    const user = await userFactory({ status: 'inactive' });
    const profile = await expertFactory({ userId: user.id });
    await db
      .update(expertProfiles)
      .set({ agencyDepartedAt: new Date() })
      .where(eq(expertProfiles.id, profile.id));

    expect(
      await agencyDeparturesRepository.restoreAgencyMembership({
        expertProfileId: profile.id,
        actorUserId: user.id,
        reason: 'test',
      })
    ).toEqual({ ok: false, reason: 'no_departure' });
  });

  it('refuses a linked profile, one carried to another account, and one whose owner is live again', async () => {
    const linked = await seedRemovedExpert();
    expectRestored(await putBack(linked));
    const carried = await seedRemovedExpert();
    const elsewhere = await userFactory({ status: 'inactive' });
    await db
      .update(expertProfiles)
      .set({ userId: elsewhere.id })
      .where(eq(expertProfiles.id, carried.profileId));
    const live = await seedRemovedExpert();
    await db.update(users).set({ status: 'active' }).where(eq(users.id, live.userId));

    expect(await putBack(linked)).toEqual({ ok: false, reason: 'not_dormant' });
    expect(await putBack(carried)).toEqual({ ok: false, reason: 'not_dormant' });
    expect(await putBack(live)).toEqual({ ok: false, reason: 'not_dormant' });
    await expectNothingRestored(carried);
    await expectNothingRestored(live);
  });

  it('refuses an unknown profile, and one whose owner is soft-deleted', async () => {
    const gone = await seedRemovedExpert();
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, gone.userId));

    expect(
      await agencyDeparturesRepository.restoreAgencyMembership({
        expertProfileId: randomUUID(),
        actorUserId: gone.agency.adminUserId,
        reason: 'test',
      })
    ).toEqual({ ok: false, reason: 'not_found' });
    expect(await putBack(gone)).toEqual({ ok: false, reason: 'not_found' });
    await expectNothingRestored(gone);
  });
});
