import 'server-only';
import { cache } from 'react';
import { expertsRepository } from '@balo/db';
import { log } from '@/lib/logging';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { mapProfileToView } from '@/lib/expert-profile/profile-view';
import { getAvatarUrl } from '@/lib/storage/avatar-url';
import { mapPublicProfileToCardData } from './spotlight-mapper';

export function logLoaderError(message: string, error: unknown): void {
  log.error(message, {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
}

/**
 * Request-scoped memo — same read `experts/[username]/page.tsx` already uses, so a featured
 * username that also happens to be viewed directly this request costs one query, not two.
 */
const loadFeaturedExpert = cache((username: string) =>
  expertsRepository.findPublicProfileByUsername(username)
);

export interface SpotlightResult {
  cards: ExpertCardData[];
  /**
   * True only for a rejected lookup or a synchronous mapper throw. A `null` row (profile not
   * public) is a quiet, logged omission and never sets this — an expected, steady-state outcome
   * of the visibility gate, not a failure the cache should treat as degraded.
   */
  hadFailure: boolean;
}

export const EMPTY_SPOTLIGHT: SpotlightResult = { cards: [], hadFailure: false };

/**
 * §8.2 — curated usernames → publicly-visible `ExpertCardData[]`, in parallel, in declared
 * order, never throwing. A username that 404s, or whose profile has since gone
 * unsearchable/unapproved, is silently omitted from the result (and logged).
 *
 * ⚠ THE VISIBILITY GATE IS RE-CHECKED ON EVERY CACHE FILL, NOT EVERY READ. Both callers
 * (`getCachedHomeData` in `load-home-data.ts` and `getCachedFeaturedPool` in
 * `load-featured-experts.ts`) serve this result from `unstable_cache` for up to 300s, and the `/anon` route layers a
 * further 300s of ISR on top, with no `revalidateTag`/`revalidatePath` wired to expert-
 * visibility changes — a revoked expert can stay on the public home for up to that combined
 * window.
 */
export async function loadSpotlightCards(usernames: readonly string[]): Promise<SpotlightResult> {
  const settled = await Promise.allSettled(
    usernames.map((username) => loadFeaturedExpert(username))
  );

  const cards: ExpertCardData[] = [];
  let hadFailure = false;
  for (let i = 0; i < settled.length; i++) {
    const username = usernames[i];
    const outcome = settled[i];
    if (username === undefined || outcome === undefined) continue;

    if (outcome.status === 'rejected') {
      logLoaderError(`Featured expert lookup failed for "${username}"`, outcome.reason);
      hadFailure = true;
      continue;
    }

    const row = outcome.value;
    if (!row) {
      log.warn('Featured expert not publicly visible', { username });
      continue;
    }

    // ⚠ THE MAPPER BLOCK IS INSIDE THE GUARD, NOT NEXT TO IT. `mapProfileToView` /
    // `getAvatarUrl` / `mapPublicProfileToCardData` are pure, but they read a real DB row —
    // a null where the view-model expects a value, or an unparseable `ratingAverage`, throws
    // synchronously. `Promise.allSettled` above only catches the LOOKUP; without this try the
    // throw escapes `loadSpotlight` and 500s the whole marketing front door. One bad curated
    // profile must cost exactly one card.
    try {
      const view = mapProfileToView(row);
      const avatarUrl = getAvatarUrl(view.avatarKey, 'thumbnail');
      cards.push(mapPublicProfileToCardData(row, view, username, avatarUrl));
    } catch (error) {
      log.warn('Featured expert card mapping failed', {
        username,
        error: error instanceof Error ? error.message : String(error),
      });
      hadFailure = true;
    }
  }
  return { cards, hadFailure };
}
