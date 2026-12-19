import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { db } from '../client';
import { expertProfiles, users } from '../schema';
import { expertProfileIsPublic } from './_shared/expert-profile-public';
import { escapeLikePattern, normalizeLookupQuery, toContainsPattern } from './platform-lookup';

/** One expert in the pool the marketing home picks its featured experts from. */
export interface HomeFeaturedPoolEntry {
  username: string;
  /** ISO 3166-1 alpha-2 from `users.country_code`, upper-cased; `null` when the expert set none. */
  countryCode: string | null;
}

/**
 * One flagged expert as the staff featuring page lists them. `isPublic` says whether the
 * expert's page resolves right now; a flagged expert who is not public still counts toward the cap.
 */
export interface HomeFeaturedExpert {
  expertProfileId: string;
  username: string;
  firstName: string | null;
  lastName: string | null;
  headline: string | null;
  countryCode: string | null;
  /** `users.avatar_url` as stored: an absolute URL or a storage key, resolved by the caller. */
  avatarUrl: string | null;
  isPublic: boolean;
}

/** One approved, public expert returned by the staff search. */
export type HomeFeaturingSearchResult = Omit<HomeFeaturedExpert, 'isPublic'>;

export type SetFeaturedOnHomeResult = 'updated' | 'unchanged' | 'not_eligible' | 'pool_full';

/**
 * The one definition of "flagged": flag set, username claimed, owner not soft-deleted. The list,
 * the count and the cap subquery in `setFeatured` all use it, so "N of 12" on the page, the cap
 * the server enforces and the analytics pool size can never disagree. Suspended or non-searchable
 * owners still count: their flag survives until staff remove it.
 */
function flaggedConditions(): SQL[] {
  return [
    isNotNull(expertProfiles.featuredOnHomeAt),
    isNotNull(expertProfiles.username),
    isNull(users.deletedAt),
  ];
}

function flaggedCountQuery() {
  return db
    .select({ value: count() })
    .from(expertProfiles)
    .innerJoin(users, eq(users.id, expertProfiles.userId))
    .where(and(...flaggedConditions()));
}

/**
 * Who the marketing home may feature. Featuring is an OPT-IN made by Balo staff
 * (`expert_profiles.featured_on_home_at`, NULL by default), so the pool is empty until a person
 * decides otherwise. The flag is capped: `setFeatured` refuses to flag past `poolMax` experts.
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
   * Every flagged expert, public or not, most recently featured first. The staff page shows the
   * whole list because it is capped, so there is nothing to page.
   */
  async listFeatured(): Promise<HomeFeaturedExpert[]> {
    const rows = await db
      .select({
        expertProfileId: expertProfiles.id,
        username: expertProfiles.username,
        firstName: users.firstName,
        lastName: users.lastName,
        headline: expertProfiles.headline,
        countryCode: users.countryCode,
        avatarUrl: users.avatarUrl,
        isPublic: sql<boolean>`${expertProfileIsPublic}`.mapWith(Boolean),
      })
      .from(expertProfiles)
      .innerJoin(users, eq(users.id, expertProfiles.userId))
      .where(and(...flaggedConditions()))
      .orderBy(desc(expertProfiles.featuredOnHomeAt), asc(expertProfiles.id));

    const featured: HomeFeaturedExpert[] = [];
    for (const row of rows) {
      if (row.username === null) continue;
      featured.push({
        expertProfileId: row.expertProfileId,
        username: row.username,
        firstName: row.firstName,
        lastName: row.lastName,
        headline: row.headline,
        countryCode: row.countryCode === null ? null : row.countryCode.toUpperCase(),
        avatarUrl: row.avatarUrl,
        isPublic: row.isPublic,
      });
    }
    return featured;
  },

  /** How many experts are flagged, by the same definition `listFeatured` and the cap use. */
  async countFlagged(): Promise<number> {
    const [row] = await flaggedCountQuery();
    return Number(row?.value ?? 0);
  },

  /**
   * Approved, public experts with a claimed username whose name, username or headline contains
   * `query`, name-prefix matches first. An empty query matches nothing.
   */
  async searchCandidates(query: string, limit: number): Promise<HomeFeaturingSearchResult[]> {
    const q = normalizeLookupQuery(query);
    if (q === '') return [];
    const contains = toContainsPattern(q);
    const prefix = `${escapeLikePattern(q)}%`;
    const fullName = sql`concat_ws(' ', ${users.firstName}, ${users.lastName})`;

    const rows = await db
      .select({
        expertProfileId: expertProfiles.id,
        username: expertProfiles.username,
        firstName: users.firstName,
        lastName: users.lastName,
        headline: expertProfiles.headline,
        countryCode: users.countryCode,
        avatarUrl: users.avatarUrl,
      })
      .from(expertProfiles)
      .innerJoin(users, eq(users.id, expertProfiles.userId))
      .where(
        and(
          isNotNull(expertProfiles.username),
          expertProfileIsPublic,
          or(
            ilike(users.firstName, contains),
            ilike(users.lastName, contains),
            ilike(fullName, contains),
            ilike(expertProfiles.username, contains),
            ilike(expertProfiles.headline, contains)
          )
        )
      )
      .orderBy(
        sql`case when ${fullName} ilike ${prefix} or ${users.lastName} ilike ${prefix} then 0 else 1 end`,
        sql`${users.firstName} asc nulls last`,
        sql`${users.lastName} asc nulls last`,
        asc(expertProfiles.id)
      )
      .limit(limit);

    const results: HomeFeaturingSearchResult[] = [];
    for (const row of rows) {
      if (row.username === null) continue;
      results.push({
        expertProfileId: row.expertProfileId,
        username: row.username,
        firstName: row.firstName,
        lastName: row.lastName,
        headline: row.headline,
        countryCode: row.countryCode === null ? null : row.countryCode.toUpperCase(),
        avatarUrl: row.avatarUrl,
      });
    }
    return results;
  },

  /**
   * Put an expert in the pool or take them out, recording who did it.
   *
   * Featuring requires the expert to be public right now with a claimed username
   * (`not_eligible` otherwise) and a free slot: the UPDATE itself refuses to write when
   * `poolMax` experts are already flagged (`pool_full`), so the cap is checked in the statement
   * that writes the flag, not in a read before it. Removing is always allowed, so staff can clear
   * someone who has since left search. Setting a state the expert is already in is `unchanged`,
   * keeps the original timestamp and actor, and is never refused for a full pool.
   *
   * Two concurrent adds at `poolMax - 1` can both pass under READ COMMITTED; the gap is accepted
   * for a staff-only action.
   */
  async setFeatured(input: {
    expertProfileId: string;
    featured: boolean;
    actorUserId: string;
    poolMax: number;
  }): Promise<SetFeaturedOnHomeResult> {
    const { expertProfileId, featured, actorUserId, poolMax } = input;

    if (featured) {
      const rows = await db
        .update(expertProfiles)
        .set({ featuredOnHomeAt: new Date(), featuredOnHomeBy: actorUserId })
        .where(
          and(
            eq(expertProfiles.id, expertProfileId),
            isNull(expertProfiles.featuredOnHomeAt),
            isNotNull(expertProfiles.username),
            expertProfileIsPublic,
            sql`(${flaggedCountQuery()}) < ${poolMax}`
          )
        )
        .returning({ id: expertProfiles.id });
      if (rows.length > 0) return 'updated';

      const [existing] = await db
        .select({ featuredOnHomeAt: expertProfiles.featuredOnHomeAt })
        .from(expertProfiles)
        .where(
          and(
            eq(expertProfiles.id, expertProfileId),
            isNotNull(expertProfiles.username),
            expertProfileIsPublic
          )
        )
        .limit(1);
      if (existing === undefined) return 'not_eligible';
      return existing.featuredOnHomeAt === null ? 'pool_full' : 'unchanged';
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
