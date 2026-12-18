import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../client';
import { expertProfiles, users } from '../schema';
import { searchExpertFactory } from '../test/factories/search-expert.factory';
import { userFactory } from '../test/factories/user.factory';
import { homeFeaturedExpertsRepository } from './home-featured-experts';

let usernameSeq = 0;

async function publicExpert(
  overrides: { countryCode?: string | null; searchable?: boolean } = {}
): Promise<{ profileId: string; userId: string; username: string }> {
  usernameSeq += 1;
  const username = `home-featured-${usernameSeq}-${Date.now()}`;
  const user = await userFactory({
    countryCode: overrides.countryCode === undefined ? 'AU' : overrides.countryCode,
  });
  const profile = await searchExpertFactory({
    userId: user.id,
    username,
    searchable: overrides.searchable,
  });
  return { profileId: profile.id, userId: user.id, username };
}

async function staffUserId(): Promise<string> {
  return (await userFactory()).id;
}

describe('homeFeaturedExpertsRepository.setFeatured', () => {
  it('features a public expert and records who did it', async () => {
    const expert = await publicExpert();
    const actorUserId = await staffUserId();

    const result = await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: expert.profileId,
      featured: true,
      actorUserId,
    });

    expect(result).toBe('updated');
    const [row] = await db
      .select({
        featuredOnHomeAt: expertProfiles.featuredOnHomeAt,
        featuredOnHomeBy: expertProfiles.featuredOnHomeBy,
      })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expert.profileId));
    expect(row?.featuredOnHomeAt).toBeInstanceOf(Date);
    expect(row?.featuredOnHomeBy).toBe(actorUserId);
  });

  it('is unchanged, keeping the first timestamp and actor, when featured twice', async () => {
    const expert = await publicExpert();
    const first = await staffUserId();
    const second = await staffUserId();
    await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: expert.profileId,
      featured: true,
      actorUserId: first,
    });
    const [before] = await db
      .select({ at: expertProfiles.featuredOnHomeAt })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expert.profileId));

    const result = await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: expert.profileId,
      featured: true,
      actorUserId: second,
    });

    expect(result).toBe('unchanged');
    const [after] = await db
      .select({ at: expertProfiles.featuredOnHomeAt, by: expertProfiles.featuredOnHomeBy })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expert.profileId));
    expect(after?.at?.getTime()).toBe(before?.at?.getTime());
    expect(after?.by).toBe(first);
  });

  it('refuses to feature an expert who is not public', async () => {
    const expert = await publicExpert({ searchable: false });

    const result = await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: expert.profileId,
      featured: true,
      actorUserId: await staffUserId(),
    });

    expect(result).toBe('not_eligible');
    const [row] = await db
      .select({ at: expertProfiles.featuredOnHomeAt })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expert.profileId));
    expect(row?.at).toBeNull();
  });

  it('refuses to feature a profile that does not exist', async () => {
    const result = await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: '00000000-0000-4000-8000-000000000000',
      featured: true,
      actorUserId: await staffUserId(),
    });

    expect(result).toBe('not_eligible');
  });

  it('removes a featured expert, even one who has since left search', async () => {
    const expert = await publicExpert();
    const actorUserId = await staffUserId();
    await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: expert.profileId,
      featured: true,
      actorUserId,
    });
    await db
      .update(expertProfiles)
      .set({ searchable: false })
      .where(eq(expertProfiles.id, expert.profileId));

    const result = await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: expert.profileId,
      featured: false,
      actorUserId,
    });

    expect(result).toBe('updated');
    const [row] = await db
      .select({ at: expertProfiles.featuredOnHomeAt })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expert.profileId));
    expect(row?.at).toBeNull();
  });

  it('is unchanged when removing an expert who was never featured', async () => {
    const expert = await publicExpert();

    const result = await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: expert.profileId,
      featured: false,
      actorUserId: await staffUserId(),
    });

    expect(result).toBe('unchanged');
  });
});

describe('homeFeaturedExpertsRepository.listPool', () => {
  async function feature(profileId: string): Promise<void> {
    await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: profileId,
      featured: true,
      actorUserId: await staffUserId(),
    });
  }

  it('lists only featured, public experts, upper-casing the country code', async () => {
    const featured = await publicExpert({ countryCode: 'au' });
    const notFeatured = await publicExpert();
    await feature(featured.profileId);

    const pool = await homeFeaturedExpertsRepository.listPool(50);

    expect(pool).toContainEqual({ username: featured.username, countryCode: 'AU' });
    expect(pool.map((entry) => entry.username)).not.toContain(notFeatured.username);
  });

  it('carries a null country for an expert who set none', async () => {
    const expert = await publicExpert({ countryCode: null });
    await feature(expert.profileId);

    const pool = await homeFeaturedExpertsRepository.listPool(50);

    expect(pool).toContainEqual({ username: expert.username, countryCode: null });
  });

  it('drops a featured expert who is no longer searchable, and brings them back with search', async () => {
    const expert = await publicExpert();
    await feature(expert.profileId);
    await db
      .update(expertProfiles)
      .set({ searchable: false })
      .where(eq(expertProfiles.id, expert.profileId));

    expect((await homeFeaturedExpertsRepository.listPool(50)).map((e) => e.username)).not.toContain(
      expert.username
    );

    await db
      .update(expertProfiles)
      .set({ searchable: true })
      .where(eq(expertProfiles.id, expert.profileId));

    expect((await homeFeaturedExpertsRepository.listPool(50)).map((e) => e.username)).toContain(
      expert.username
    );
  });

  it('drops a featured expert whose login is suspended', async () => {
    const expert = await publicExpert();
    await feature(expert.profileId);
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, expert.userId));

    const pool = await homeFeaturedExpertsRepository.listPool(50);

    expect(pool.map((entry) => entry.username)).not.toContain(expert.username);
  });

  it('honours the limit, most recently featured first', async () => {
    const older = await publicExpert();
    const newer = await publicExpert();
    await feature(older.profileId);
    await db
      .update(expertProfiles)
      .set({ featuredOnHomeAt: new Date('2020-01-01T00:00:00Z') })
      .where(eq(expertProfiles.id, older.profileId));
    await feature(newer.profileId);

    const pool = await homeFeaturedExpertsRepository.listPool(1);

    expect(pool).toHaveLength(1);
    expect(pool[0]?.username).toBe(newer.username);
  });
});

describe('homeFeaturedExpertsRepository.listCandidates', () => {
  it('lists public experts with their featured state, featured first', async () => {
    const plain = await publicExpert();
    const featured = await publicExpert();
    const hidden = await publicExpert({ searchable: false });
    await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: featured.profileId,
      featured: true,
      actorUserId: await staffUserId(),
    });

    const candidates = await homeFeaturedExpertsRepository.listCandidates();

    const usernames = candidates.map((candidate) => candidate.username);
    expect(usernames).toContain(plain.username);
    expect(usernames).not.toContain(hidden.username);
    expect(usernames.indexOf(featured.username)).toBeLessThan(usernames.indexOf(plain.username));
    const featuredRow = candidates.find((candidate) => candidate.username === featured.username);
    expect(featuredRow?.featuredOnHomeAt).toBeInstanceOf(Date);
    const plainRow = candidates.find((candidate) => candidate.username === plain.username);
    expect(plainRow?.featuredOnHomeAt).toBeNull();
  });
});
