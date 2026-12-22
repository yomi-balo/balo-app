import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../client';
import { seedReference } from '../reference-data/seed-reference';
import {
  agencyMembers,
  auditEvents,
  availabilityRules,
  expertProfiles,
  expertCompetency,
  expertLanguages,
  expertCertifications,
  expertIndustries,
  workHistory,
  users,
} from '../schema';
import { userFactory } from '../test/factories/user.factory';
import { bubbleMigrationAccountsRepository, idMap } from './bubble-migration-accounts';
import {
  bubbleMigrationExpertsRepository as repo,
  type MigratedExpertInput,
} from './bubble-migration-experts';

const input: MigratedExpertInput = {
  bubbleId: 'profile-1',
  userBubbleId: 'user-1',
  agencyBubbleId: null,
  createdAt: new Date('2020-01-01T00:00:00Z'),
  headline: 'Synthetic headline',
  bio: 'Synthetic bio',
  avatarUrl: 'https://example.org/photo.webp',
  phone: '+12025550123',
  timezone: 'Australia/Sydney',
  rateCents: 230,
  yearStartedSalesforce: null,
  projectCountMin: 10,
  projectLeadCountMin: 1,
  history: [
    {
      bubbleId: 'job',
      role: 'Advisor',
      company: 'Synthetic',
      startedAt: new Date('2020-01-01T00:00:00Z'),
      endedAt: null,
      isCurrent: true,
      responsibilities: null,
    },
  ],
  linkedinUrl: null,
  trailheadUrl: null,
  isCertifiedTrainer: false,
  isSalesforceCta: false,
  isSalesforceMvp: false,
  taxonomy: {
    competencies: [
      'technical-fix-support',
      'architecture-integrations',
      'strategy-best-practices',
      'platform-training',
    ].map((supportSlug, i) => ({ productSlug: 'sales-cloud', supportSlug, proficiency: i + 6 })),
    certificationSlugs: ['administrator'],
    languages: [{ code: 'en', proficiency: 'advanced' }],
    industrySlugs: ['technology'],
  },
  slots: [{ bubbleId: 'slot-1', dayOfWeek: 0, startTime: '21:00:00', endTime: '00:00:00' }],
};
async function setup() {
  // Global setup creates only the Salesforce vertical. Seed the fixture's taxonomy
  // inside this test's rollback transaction so missing-reference checks are meaningful.
  await seedReference(db);
  await bubbleMigrationAccountsRepository.ensureIdMap();
  const owner = await userFactory({ legacyBubbleId: input.userBubbleId });
  const actor = await userFactory();
  return { owner, actor };
}
describe('expert migration transaction', () => {
  it('leaves a replay unchanged, attributes the listing once and heals drift', async () => {
    const { owner, actor } = await setup();
    expect(await repo.loadOne(input, actor.id)).toBe('reconciled');
    const profiles = () =>
      db.select().from(expertProfiles).where(eq(expertProfiles.userId, owner.id));
    const [first] = await profiles();
    if (!first) throw new Error('missing profile');
    expect(first).toMatchObject({
      searchable: true,
      bookable: false,
      rateCents: 230,
      applicationStatus: 'approved',
    });
    expect((await db.select().from(users).where(eq(users.id, owner.id)))[0]).toMatchObject({
      phone: input.phone,
      phoneVerifiedAt: null,
      avatarUrl: input.avatarUrl,
    });
    expect(await repo.loadOne(input, actor.id)).toBe('reconciled');
    expect(await profiles()).toEqual([first]);
    expect(
      await db
        .select()
        .from(availabilityRules)
        .where(eq(availabilityRules.expertProfileId, first.id))
    ).toHaveLength(1);
    expect(
      await db.select().from(agencyMembers).where(eq(agencyMembers.userId, owner.id))
    ).toHaveLength(1);
    expect(
      await db
        .select({ actor: auditEvents.actorUserId })
        .from(auditEvents)
        .where(eq(auditEvents.entityId, first.id))
    ).toEqual([{ actor: actor.id }]);
    await db
      .update(expertProfiles)
      .set({ searchable: false })
      .where(eq(expertProfiles.id, first.id));
    expect(await repo.loadOne(input, actor.id)).toBe('reconciled');
    expect((await profiles())[0]?.searchable).toBe(true);
    expect(
      await db.select().from(workHistory).where(eq(workHistory.expertProfileId, first.id))
    ).toHaveLength(1);
    expect(await repo.loadOne({ ...input, slots: [] }, actor.id)).toBe('schedule_conflict');
  });
  it('retains taxonomy row IDs, original assessment and staff adjustments across replay', async () => {
    const { owner, actor } = await setup();
    expect(await repo.loadOne(input, actor.id)).toBe('reconciled');
    const [profile] = await db
      .select()
      .from(expertProfiles)
      .where(eq(expertProfiles.userId, owner.id));
    if (!profile) throw new Error('missing profile');
    const snapshot = async () => ({
      skills: await db
        .select()
        .from(expertCompetency)
        .where(eq(expertCompetency.expertProfileId, profile.id))
        .orderBy(expertCompetency.id),
      languages: await db
        .select()
        .from(expertLanguages)
        .where(eq(expertLanguages.expertProfileId, profile.id)),
      credentials: await db
        .select()
        .from(expertCertifications)
        .where(eq(expertCertifications.expertProfileId, profile.id)),
      industries: await db
        .select()
        .from(expertIndustries)
        .where(eq(expertIndustries.expertProfileId, profile.id)),
    });
    const before = await snapshot();
    expect(before.skills).toHaveLength(4);
    expect(before.skills.every((r) => r.proficiency === r.selfProficiency)).toBe(true);
    expect(before.languages).toMatchObject([{ proficiency: 'advanced' }]);
    expect(before.credentials).toMatchObject([
      { earnedAt: null, expiresAt: null, credentialUrl: null },
    ]);
    expect(before.industries).toHaveLength(1);
    expect(await repo.loadOne(input, actor.id)).toBe('reconciled');
    expect(await snapshot()).toEqual(before);
    const [skill] = before.skills;
    if (!skill) throw new Error('missing competency');
    await db
      .update(expertCompetency)
      .set({ proficiency: 1 })
      .where(eq(expertCompetency.id, skill.id));
    const edited = await snapshot();
    expect(await repo.loadOne(input, actor.id)).toBe('taxonomy_conflict');
    expect(await snapshot()).toEqual(edited);
  });
  it('rolls back the profile when a planned credential has no active target', async () => {
    const { owner, actor } = await setup();
    const data = {
      ...input,
      taxonomy: { ...input.taxonomy, certificationSlugs: ['no-such-slug'] },
    };
    expect(await repo.loadOne(data, actor.id)).toBe('taxonomy_reference_missing');
    expect(
      await db.select().from(expertProfiles).where(eq(expertProfiles.userId, owner.id))
    ).toHaveLength(0);
    expect(await db.select().from(idMap)).toHaveLength(0);
  });
  it('rolls back owner, schedule and mappings on a listing refusal', async () => {
    const { owner, actor } = await setup();
    expect(await repo.loadOne({ ...input, bio: '' }, actor.id)).toBe('listing_mismatch');
    expect(await db.select().from(idMap)).toHaveLength(0);
    expect((await db.select().from(users).where(eq(users.id, owner.id)))[0]?.phone).toBeNull();
    expect(
      await db.select().from(expertProfiles).where(eq(expertProfiles.userId, owner.id))
    ).toHaveLength(0);
  });
  it('will not impersonate an imported user, infer a shared agency or reset verification', async () => {
    const { owner, actor } = await setup();
    expect(await repo.loadOne(input, owner.id)).toBe('migration_actor_unavailable');
    expect(await repo.loadOne({ ...input, agencyBubbleId: 'unmapped' }, actor.id)).toBe(
      'agency_unresolved'
    );
    await db.update(users).set({ phoneVerifiedAt: new Date() }).where(eq(users.id, owner.id));
    expect(await repo.loadOne(input, actor.id)).toBe('owner_already_verified');
  });
});
