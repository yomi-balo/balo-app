/**
 * The marketing home's featured experts.
 *
 * ⚠⚠ THE POOL IS A STAFF DECISION, NOT A DERIVATION. An expert is in the pool only while
 * `expert_profiles.featured_on_home_at` is set, which a Balo staff member does on
 * `/admin/featured-experts` (the `manage_home_featured_experts` capability). The column is NULL
 * for everyone by default, so no real person reaches the public front page until somebody has
 * decided they should. That decision is the consent record. Do NOT generate, backfill, or derive
 * pool members (a "top rated" or "everyone approved" fallback would put people on the front page
 * without anyone having decided to).
 *
 * ⚠ NOT A VISIBILITY BYPASS. The pool read also applies the public-profile rule
 * (`expertProfileIsPublic`), so an expert who leaves search, loses approval or is suspended
 * drops out on the next cache fill without anyone touching the flag.
 *
 * ⚠ ZERO IMPORTS, DELIBERATELY (see @balo/shared/availability for the Turbopack rationale).
 * No `.js` extensions on any relative import in packages/shared.
 */

/**
 * How many featured cards a surface DISPLAYS. The home draws this many from the pool
 * (`pickFeaturedForCountry`); `/v3` shows the first this-many pool entries in order.
 */
export const FEATURED_EXPERT_LIMIT = 3;

/**
 * The pool may be larger than what is displayed, so the home can vary its picks. It is still a
 * STAFF-CHOSEN list (see the consent warning at the top of this file), never "all experts", and
 * is bounded so one cache fill costs a handful of profile reads, not a scan.
 */
export const FEATURED_EXPERT_POOL_MAX = 12;

/**
 * An unbiased random sample of `count` items from `items` (Fisher–Yates over a copy; `items` is
 * never mutated). Returns every item, shuffled, when `count` exceeds the length; `[]` for an
 * empty list or a non-positive count. `rng` returns a value in `[0, 1)` and defaults to
 * `Math.random` — inject a stub to test it deterministically.
 */
export function pickFeatured<T>(
  items: readonly T[],
  count: number,
  rng: () => number = Math.random
): T[] {
  const pool = [...items];
  const take = Math.min(Math.max(Math.floor(count), 0), pool.length);
  for (let i = 0; i < take; i += 1) {
    const j = i + Math.floor(rng() * (pool.length - i));
    const picked = pool[j];
    const current = pool[i];
    if (picked === undefined || current === undefined) continue;
    pool[i] = picked;
    pool[j] = current;
  }
  return pool.slice(0, take);
}

/**
 * The request header Vercel sets to the visitor's ISO 3166-1 alpha-2 country, from their IP
 * address. It is an IP guess, not the browser's language or a stated preference, and it is
 * absent off Vercel (local dev, tests), which resolves to the default bucket.
 */
export const VISITOR_COUNTRY_HEADER = 'x-vercel-ip-country';

/**
 * The visitor countries the static anonymous home is prerendered for, as the lower-case path
 * segment `/anon/[bucket]` carries. Each entry is one ISR variant, so the list is short on
 * purpose and costs one regeneration per entry every five minutes. Every other country, and a
 * visitor whose country is unknown, shares {@link HOME_DEFAULT_BUCKET}.
 *
 * ⚠ ADDING A COUNTRY ADDS A PRERENDERED PAGE. Add one only where the pool has experts to put
 * first; for a country with none the pick is the same as the default bucket's.
 */
export const HOME_COUNTRY_BUCKETS = ['au', 'nz', 'us', 'gb', 'ca', 'in', 'sg'] as const;

/** The bucket for every country not in {@link HOME_COUNTRY_BUCKETS} and for an unknown country. */
export const HOME_DEFAULT_BUCKET = 'xx';

export const HOME_BUCKETS = [...HOME_COUNTRY_BUCKETS, HOME_DEFAULT_BUCKET] as const;

export type HomeBucket = (typeof HOME_BUCKETS)[number];

/** True when `value` is one of {@link HOME_BUCKETS}. Exact, lower-case match only. */
export function isHomeBucket(value: string): value is HomeBucket {
  return (HOME_BUCKETS as readonly string[]).includes(value);
}

/**
 * The bucket for a visitor's country: their ISO 3166-1 alpha-2 code (any case, surrounding
 * whitespace ignored) when it is one of {@link HOME_COUNTRY_BUCKETS}, otherwise
 * {@link HOME_DEFAULT_BUCKET}. Never throws; a missing or malformed value is the default bucket.
 */
export function homeBucketForCountry(countryCode: string | null | undefined): HomeBucket {
  if (typeof countryCode !== 'string') return HOME_DEFAULT_BUCKET;
  const normalised = countryCode.trim().toLowerCase();
  return isHomeBucket(normalised) ? normalised : HOME_DEFAULT_BUCKET;
}

/**
 * The upper-case country code a bucket stands for, or `null` for {@link HOME_DEFAULT_BUCKET}
 * (which has no country to put first).
 */
export function homeBucketCountry(bucket: HomeBucket): string | null {
  return bucket === HOME_DEFAULT_BUCKET ? null : bucket.toUpperCase();
}

/**
 * `count` items from `items`, those whose country matches `country` first, then the rest. Both
 * groups are sampled at random (`pickFeatured`), so the local experts are put first without the
 * same few always winning. With no country, or no local expert, this is a plain random pick; with
 * fewer local experts than `count`, the remaining places are filled from the others.
 *
 * `country` and each item's `countryCode` are compared as given: callers pass upper-case ISO
 * alpha-2 on both sides. An item with a `null` country is never "local".
 */
export function pickFeaturedForCountry<T extends { readonly countryCode: string | null }>(
  items: readonly T[],
  count: number,
  country: string | null,
  rng: () => number = Math.random
): T[] {
  if (country === null) return pickFeatured(items, count, rng);

  const local = items.filter((item) => item.countryCode === country);
  const others = items.filter((item) => item.countryCode !== country);
  const picked = pickFeatured(local, count, rng);
  if (picked.length >= count) return picked;
  return [...picked, ...pickFeatured(others, count - picked.length, rng)];
}
