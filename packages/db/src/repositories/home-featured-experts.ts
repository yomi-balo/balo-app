import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../client';
import { expertProfiles, users } from '../schema';
import { expertProfileIsPublic } from './_shared/expert-profile-public';

/** One expert in the pool the marketing home picks its featured experts from. */
export interface HomeFeaturedPoolEntry {
  username: string;
  /** ISO 3166-1 alpha-2 from `users.country_code`, upper-cased; `null` when the expert set none. */
  countryCode: string | null;
}

/** One approved, public expert as the staff featuring page lists them. */
export interface HomeFeaturingCandidate {
  expertProfileId: string;
  username: string;
  firstName: string | null;
  lastName: string | null;
  headline: string | null;
  countryCode: string | null;
  featuredOnHomeAt: Date | null;
}

export type SetFeaturedOnHomeResult = 'updated' | 'unchanged' | 'not_eligible';

/**
 * Who the marketing home may feature. Featuring is an OPT-IN made by Balo staff
 * (`expert_profiles.featured_on_home_at`, NULL by default), so the pool is empty until a person
 * decides otherwise.
 *
 * ⚠ THE FLAG NARROWS VISIBILITY, IT NEVER GRANTS IT. Every read here also applies
 * `expertProfileIsPublic`, the one rule behind `/experts/[username]`, so an expert who loses
 * approval, turns off search, or whose login is suspended leaves the pool with no further step.
 * Their flag stays set and they come back on their own if they become public again.
 */
export const homeFeaturedExpertsRepository = {
  /**
   * The pool: flagged AND public experts with a claimed username, most recently featured first.
   * Bounded by `limit` so one cache fill never scans more than a handful of profiles.
   */
  async listPool(limit: number): Promise<HomeFeaturedPoolEntry[]> {
    const rows = await db
      .select({
        username: expertProfiles.username,
        countryCode: users.countryCode,
      })
      .from(expertProfiles)
      .innerJoin(users, eq(users.id, expertProfiles.userId))
      .where(
        and(
          isNotNull(expertProfiles.featuredOnHomeAt),
          isNotNull(expertProfiles.username),
          expertProfileIsPublic
        )
      )
      .orderBy(desc(expertProfiles.featuredOnHomeAt), asc(expertProfiles.id))
      .limit(limit);

    const pool: HomeFeaturedPoolEntry[] = [];
    for (const row of rows) {
      if (row.username === null) continue;
      pool.push({
        username: row.username,
        countryCode: row.countryCode === null ? null : row.countryCode.toUpperCase(),
      });
    }
    return pool;
  },

  /**
   * Every approved, public expert with a username, for the staff featuring page: featured ones
   * first (most recent first), then the rest by name.
   */
  async listCandidates(): Promise<HomeFeaturingCandidate[]> {
    const rows = await db
      .select({
        expertProfileId: expertProfiles.id,
        username: expertProfiles.username,
        firstName: users.firstName,
        lastName: users.lastName,
        headline: expertProfiles.headline,
        countryCode: users.countryCode,
        featuredOnHomeAt: expertProfiles.featuredOnHomeAt,
      })
      .from(expertProfiles)
      .innerJoin(users, eq(users.id, expertProfiles.userId))
      .where(and(isNotNull(expertProfiles.username), expertProfileIsPublic))
      .orderBy(
        sql`${expertProfiles.featuredOnHomeAt} desc nulls last`,
        asc(users.firstName),
        asc(users.lastName),
        asc(expertProfiles.id)
      );

    const candidates: HomeFeaturingCandidate[] = [];
    for (const row of rows) {
      if (row.username === null) continue;
      candidates.push({
        expertProfileId: row.expertProfileId,
        username: row.username,
        firstName: row.firstName,
        lastName: row.lastName,
        headline: row.headline,
        countryCode: row.countryCode === null ? null : row.countryCode.toUpperCase(),
        featuredOnHomeAt: row.featuredOnHomeAt,
      });
    }
    return candidates;
  },

  /**
   * Put an expert in the pool or take them out, recording who did it.
   *
   * Featuring requires the expert to be public right now (`not_eligible` otherwise); removing
   * is always allowed, so staff can clear someone who has since left search. Setting a state the
   * expert is already in is `unchanged` and keeps the original timestamp and actor.
   */
  async setFeatured(input: {
    expertProfileId: string;
    featured: boolean;
    actorUserId: string;
  }): Promise<SetFeaturedOnHomeResult> {
    const { expertProfileId, featured, actorUserId } = input;

    if (featured) {
      const rows = await db
        .update(expertProfiles)
        .set({ featuredOnHomeAt: new Date(), featuredOnHomeBy: actorUserId })
        .where(
          and(
            eq(expertProfiles.id, expertProfileId),
            isNull(expertProfiles.featuredOnHomeAt),
            expertProfileIsPublic
          )
        )
        .returning({ id: expertProfiles.id });
      if (rows.length > 0) return 'updated';

      const [existing] = await db
        .select({ featuredOnHomeAt: expertProfiles.featuredOnHomeAt })
        .from(expertProfiles)
        .where(and(eq(expertProfiles.id, expertProfileId), expertProfileIsPublic))
        .limit(1);
      return existing === undefined ? 'not_eligible' : 'unchanged';
    }

    const rows = await db
      .update(expertProfiles)
      .set({ featuredOnHomeAt: null, featuredOnHomeBy: actorUserId })
      .where(
        and(eq(expertProfiles.id, expertProfileId), isNotNull(expertProfiles.featuredOnHomeAt))
      )
      .returning({ id: expertProfiles.id });
    return rows.length > 0 ? 'updated' : 'unchanged';
  },
};
