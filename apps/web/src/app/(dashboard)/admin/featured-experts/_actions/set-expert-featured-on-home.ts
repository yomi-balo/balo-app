'use server';
import 'server-only';

import { revalidatePath, revalidateTag } from 'next/cache';
import { z } from 'zod';
import { homeFeaturedExpertsRepository } from '@balo/db';
import { log } from '@/lib/logging';
import { trackServerAndFlush, ADMIN_HOME_FEATURING_SERVER_EVENTS } from '@/lib/analytics/server';
import type { FeaturingActionResult } from '../_lib/featured-experts-types';
import { requireHomeFeaturingManager } from './_shared/require-home-featuring-manager';

const inputSchema = z
  .object({
    expertProfileId: z.uuid(),
    featured: z.boolean(),
  })
  .strict();

const INVALID_REQUEST = "That request wasn't valid. Refresh and try again.";
const SAVE_FAILED = "Couldn't save that change. Nothing was changed — try again.";
const NOT_ELIGIBLE =
  "That expert isn't publicly visible right now, so they can't be featured. Refresh the list.";

/**
 * Cache tag of the featured pool (`load-featured-experts.ts`). Revalidating it makes a staff
 * change show on the home within one render instead of waiting out the 300s cache.
 */
const FEATURED_POOL_TAG = 'marketing-featured-experts';

/**
 * Everything that follows a COMMITTED write: business log, analytics, cache and page
 * revalidation. Never throws — the write already happened, so a failure here must not be
 * reported back as "nothing was changed".
 */
function afterFeaturingChange(input: { actorUserId: string; featured: boolean }): void {
  const steps: Array<[string, () => void]> = [
    [
      'log',
      () =>
        log.info('Home featuring changed by staff', {
          actorUserId: input.actorUserId,
          featured: input.featured,
        }),
    ],
    [
      'analytics',
      () =>
        trackServerAndFlush(ADMIN_HOME_FEATURING_SERVER_EVENTS.EXPERT_FEATURING_CHANGED, {
          featured: input.featured,
          distinct_id: input.actorUserId,
        }),
    ],
    ['revalidate pool', () => revalidateTag(FEATURED_POOL_TAG, 'max')],
    // The anonymous home is prerendered once per country bucket (ISR, 300s); this drops every
    // variant so the change shows on the next visit rather than after the revalidate window.
    ['revalidate anonymous home', () => revalidatePath('/anon/[bucket]', 'page')],
    ['revalidate page', () => revalidatePath('/admin/featured-experts')],
  ];
  for (const [step, run] of steps) {
    try {
      run();
    } catch (error) {
      log.error('A post-commit step failed after a staff home-featuring change', {
        step,
        actorUserId: input.actorUserId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }
}

/**
 * Balo staff put an approved expert in, or take them out of, the pool the marketing home picks
 * its featured experts from. Featuring needs the expert to be publicly visible now; removing is
 * always allowed. Setting a state the expert is already in changes nothing.
 */
export async function setExpertFeaturedOnHomeAction(
  input: z.infer<typeof inputSchema>
): Promise<FeaturingActionResult> {
  const auth = await requireHomeFeaturingManager();
  if (!auth.ok) return { success: false, error: auth.error, code: 'denied' };

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: INVALID_REQUEST };
  const { expertProfileId, featured } = parsed.data;

  let outcome: Awaited<ReturnType<typeof homeFeaturedExpertsRepository.setFeatured>>;
  try {
    outcome = await homeFeaturedExpertsRepository.setFeatured({
      expertProfileId,
      featured,
      actorUserId: auth.user.id,
    });
  } catch (error) {
    log.error('Failed to change home featuring', {
      expertProfileId,
      featured,
      actorUserId: auth.user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: SAVE_FAILED };
  }

  switch (outcome) {
    case 'not_eligible':
      return { success: false, error: NOT_ELIGIBLE, code: 'not_eligible' };
    case 'unchanged':
      return {
        success: true,
        message: featured
          ? 'That expert is already featured, so nothing changed.'
          : 'That expert was not featured, so nothing changed.',
      };
    case 'updated':
      afterFeaturingChange({ actorUserId: auth.user.id, featured });
      return {
        success: true,
        message: featured
          ? 'Featured. They can now appear on the home page.'
          : 'Removed. They will no longer appear on the home page.',
      };
    default:
      return outcome satisfies never;
  }
}
