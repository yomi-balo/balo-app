import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../client';
import { expertProfiles, users } from '../schema';
import { searchExpertFactory } from '../test/factories/search-expert.factory';
import { userFactory } from '../test/factories/user.factory';
import { homeFeaturedExpertsRepository } from './home-featured-experts';

const NO_CAP = 1_000_000;

let usernameSeq = 0;

async function publicExpert(
  overrides: {
    countryCode?: string | null;
    searchable?: boolean;
    firstName?: string;
    lastName?: string;
    headline?: string;
    username?: string | null;
    avatarUrl?: string | null;
  } = {}
): Promise<{ profileId: string; userId: string; username: string }> {
  usernameSeq += 1;
  const username =
    overrides.username === undefined
      ? `home-featured-${usernameSeq}-${Date.now()}`
      : overrides.username;
  const user = await userFactory({
    countryCode: overrides.countryCode === undefined ? 'AU' : overrides.countryCode,
    ...(overrides.firstName === undefined ? {} : { firstName: overrides.firstName }),
    ...(overrides.lastName === undefined ? {} : { lastName: overrides.lastName }),
    ...(overrides.avatarUrl === undefined ? {} : { avatarUrl: overrides.avatarUrl }),
  });
  const profile = await searchExpertFactory({
    userId: user.id,
    username,
    searchable: overrides.searchable,
    ...(overrides.headline === undefined ? {} : { headline: overrides.headline }),
  });
  return { profileId: profile.id, userId: user.id, username: username ?? '' };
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
      poolMax: NO_CAP,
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
      poolMax: NO_CAP,
    });
    const [before] = await db
      .select({ at: expertProfiles.featuredOnHomeAt })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expert.profileId));

    const result = await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: expert.profileId,
      featured: true,
      actorUserId: second,
      poolMax: NO_CAP,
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
      poolMax: NO_CAP,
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
      poolMax: NO_CAP,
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
      poolMax: NO_CAP,
    });
    await db
      .update(expertProfiles)
      .set({ searchable: false })
      .where(eq(expertProfiles.id, expert.profileId));

    const result = await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: expert.profileId,
      featured: false,
      actorUserId,
      poolMax: NO_CAP,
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
      poolMax: NO_CAP,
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
      poolMax: NO_CAP,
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

async function feature(profileId: string, poolMax = NO_CAP): Promise<string> {
  return homeFeaturedExpertsRepository.setFeatured({
    expertProfileId: profileId,
    featured: true,
    actorUserId: await staffUserId(),
    poolMax,
  });
}

/** Sets the flag directly, so a fixture can be flagged while not eligible to be featured. */
async function flagDirectly(profileId: string, at: Date = new Date()): Promise<void> {
  await db
    .update(expertProfiles)
    .set({ featuredOnHomeAt: at })
    .where(eq(expertProfiles.id, profileId));
}

describe('homeFeaturedExpertsRepository.setFeatured cap', () => {
  it('refuses a new flag once poolMax experts are flagged, and writes nothing', async () => {
    const flagged = await publicExpert();
    await feature(flagged.profileId);
    const candidate = await publicExpert();
    const poolMax = await homeFeaturedExpertsRepository.countFlagged();

    const result = await feature(candidate.profileId, poolMax);

    expect(result).toBe('pool_full');
    const [row] = await db
      .select({ at: expertProfiles.featuredOnHomeAt })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, candidate.profileId));
    expect(row?.at).toBeNull();
  });

  it('allows the flag that fills the pool', async () => {
    const candidate = await publicExpert();
    const poolMax = (await homeFeaturedExpertsRepository.countFlagged()) + 1;

    expect(await feature(candidate.profileId, poolMax)).toBe('updated');
    expect(await homeFeaturedExpertsRepository.countFlagged()).toBe(poolMax);
  });

  it('counts a flagged non-public expert toward the cap', async () => {
    const hidden = await publicExpert();
    await flagDirectly(hidden.profileId);
    await db
      .update(expertProfiles)
      .set({ searchable: false })
      .where(eq(expertProfiles.id, hidden.profileId));
    const candidate = await publicExpert();
    const poolMax = await homeFeaturedExpertsRepository.countFlagged();

    expect(await feature(candidate.profileId, poolMax)).toBe('pool_full');
  });

  it('is unchanged, not pool_full, for an already flagged expert when the pool is full', async () => {
    const expert = await publicExpert();
    await feature(expert.profileId);
    const poolMax = await homeFeaturedExpertsRepository.countFlagged();

    expect(await feature(expert.profileId, poolMax)).toBe('unchanged');
  });

  it('is not_eligible, not pool_full, for a non-public expert when the pool is full', async () => {
    const expert = await publicExpert({ searchable: false });
    const poolMax = await homeFeaturedExpertsRepository.countFlagged();

    expect(await feature(expert.profileId, poolMax)).toBe('not_eligible');
  });

  it('refuses to feature an expert with no username', async () => {
    const expert = await publicExpert({ username: null });

    expect(await feature(expert.profileId)).toBe('not_eligible');
  });

  it('still removes an expert when the pool is full', async () => {
    const expert = await publicExpert();
    await feature(expert.profileId);
    const actorUserId = await staffUserId();

    const result = await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId: expert.profileId,
      featured: false,
      actorUserId,
      poolMax: await homeFeaturedExpertsRepository.countFlagged(),
    });

    expect(result).toBe('updated');
  });
});

describe('homeFeaturedExpertsRepository.listFeatured', () => {
  it('lists flagged experts newest first, including one who is not public', async () => {
    const older = await publicExpert({ avatarUrl: 'https://example.com/a.png' });
    const newer = await publicExpert({ countryCode: 'nz' });
    const hidden = await publicExpert();
    await flagDirectly(older.profileId, new Date('2020-01-01T00:00:00Z'));
    await flagDirectly(newer.profileId, new Date('2030-01-01T00:00:00Z'));
    await flagDirectly(hidden.profileId, new Date('2029-01-01T00:00:00Z'));
    await db
      .update(expertProfiles)
      .set({ searchable: false })
      .where(eq(expertProfiles.id, hidden.profileId));

    const featured = await homeFeaturedExpertsRepository.listFeatured();

    const usernames = featured.map((row) => row.username);
    expect(usernames.indexOf(newer.username)).toBeLessThan(usernames.indexOf(hidden.username));
    expect(usernames.indexOf(hidden.username)).toBeLessThan(usernames.indexOf(older.username));
    expect(featured.find((row) => row.username === hidden.username)?.isPublic).toBe(false);
    const newerRow = featured.find((row) => row.username === newer.username);
    expect(newerRow?.isPublic).toBe(true);
    expect(newerRow?.countryCode).toBe('NZ');
    expect(featured.find((row) => row.username === older.username)?.avatarUrl).toBe(
      'https://example.com/a.png'
    );
  });

  it('excludes unflagged, username-less and soft-deleted-owner experts', async () => {
    const unflagged = await publicExpert();
    const noUsername = await publicExpert({ username: null });
    await flagDirectly(noUsername.profileId);
    const deleted = await publicExpert();
    await flagDirectly(deleted.profileId);
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, deleted.userId));

    const usernames = (await homeFeaturedExpertsRepository.listFeatured()).map(
      (row) => row.username
    );

    expect(usernames).not.toContain(unflagged.username);
    expect(usernames).not.toContain(deleted.username);
    expect(usernames).not.toContain('');
  });

  it('keeps a flagged expert whose login is suspended, marked not public', async () => {
    const expert = await publicExpert();
    await flagDirectly(expert.profileId);
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, expert.userId));

    const row = (await homeFeaturedExpertsRepository.listFeatured()).find(
      (entry) => entry.username === expert.username
    );

    expect(row?.isPublic).toBe(false);
  });

  it('has as many rows as countFlagged', async () => {
    const expert = await publicExpert();
    await flagDirectly(expert.profileId);
    const gone = await publicExpert();
    await flagDirectly(gone.profileId);
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, gone.userId));

    const featured = await homeFeaturedExpertsRepository.listFeatured();

    expect(featured).toHaveLength(await homeFeaturedExpertsRepository.countFlagged());
  });
});

describe('homeFeaturedExpertsRepository.countFlagged', () => {
  it('counts a non-public flagged expert and excludes a soft-deleted owner', async () => {
    const before = await homeFeaturedExpertsRepository.countFlagged();
    const hidden = await publicExpert({ searchable: false });
    await flagDirectly(hidden.profileId);
    const gone = await publicExpert();
    await flagDirectly(gone.profileId);
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, gone.userId));

    expect(await homeFeaturedExpertsRepository.countFlagged()).toBe(before + 1);
  });
});

describe('homeFeaturedExpertsRepository.searchCandidates', () => {
  let tokenSeq = 0;
  function token(): string {
    tokenSeq += 1;
    return `zq${tokenSeq}x${Date.now().toString(36)}`;
  }

  it('matches first name, last name, full name across the space, username and headline', async () => {
    const t = token();
    const byFirst = await publicExpert({ firstName: `${t}first`, lastName: 'Aaa' });
    const byLast = await publicExpert({ firstName: 'Bbb', lastName: `${t}last` });
    const byFull = await publicExpert({ firstName: `${t}ann`, lastName: 'Smith' });
    const byUsername = await publicExpert({ username: `${t}-handle` });
    const byHeadline = await publicExpert({ headline: `Specialist in ${t} things` });

    const results = await homeFeaturedExpertsRepository.searchCandidates(t, 50);
    const usernames = results.map((row) => row.username);
    expect(usernames).toEqual(
      expect.arrayContaining(
        [byFirst, byLast, byFull, byUsername, byHeadline].map((e) => e.username)
      )
    );

    const spaced = await homeFeaturedExpertsRepository.searchCandidates(`${t}ann smith`, 50);
    expect(spaced.map((row) => row.username)).toEqual([byFull.username]);
  });

  it('treats % and _ as literals', async () => {
    const t = token();
    const literal = await publicExpert({ headline: `${t}100%_done` });
    await publicExpert({ headline: `${t}100xxdone` });

    const results = await homeFeaturedExpertsRepository.searchCandidates(`${t}100%_done`, 50);

    expect(results.map((row) => row.username)).toEqual([literal.username]);
  });

  it('respects the limit', async () => {
    const t = token();
    await publicExpert({ firstName: `${t}a` });
    await publicExpert({ firstName: `${t}b` });
    await publicExpert({ firstName: `${t}c` });

    expect(await homeFeaturedExpertsRepository.searchCandidates(t, 2)).toHaveLength(2);
  });

  it('excludes non-public and username-less experts', async () => {
    const t = token();
    await publicExpert({ firstName: `${t}hidden`, searchable: false });
    await publicExpert({ firstName: `${t}nouser`, username: null });
    const visible = await publicExpert({ firstName: `${t}visible` });

    const results = await homeFeaturedExpertsRepository.searchCandidates(t, 50);

    expect(results.map((row) => row.username)).toEqual([visible.username]);
  });

  it('ranks a name-prefix match above a headline-only match', async () => {
    const t = token();
    const headlineOnly = await publicExpert({
      firstName: 'Aaaa',
      lastName: 'Aaaa',
      headline: `Works with ${t}`,
    });
    const prefix = await publicExpert({ firstName: `${t}zed`, lastName: 'Zzzz' });

    const usernames = (await homeFeaturedExpertsRepository.searchCandidates(t, 50)).map(
      (row) => row.username
    );

    expect(usernames.indexOf(prefix.username)).toBeLessThan(
      usernames.indexOf(headlineOnly.username)
    );
  });

  it('returns nothing for a whitespace-only query', async () => {
    expect(await homeFeaturedExpertsRepository.searchCandidates('   ', 8)).toEqual([]);
  });

  it('returns the avatar and upper-cased country', async () => {
    const t = token();
    await publicExpert({ firstName: t, countryCode: 'nz', avatarUrl: 'https://example.com/p.png' });

    const [row] = await homeFeaturedExpertsRepository.searchCandidates(t, 5);

    expect(row?.countryCode).toBe('NZ');
    expect(row?.avatarUrl).toBe('https://example.com/p.png');
  });
});
