'use server';
import 'server-only';

import { z } from 'zod';
import { homeFeaturedExpertsRepository } from '@balo/db';
import { log } from '@/lib/logging';
import { toSearchResultDto } from '../_lib/featured-experts-dto';
import type { FeaturingSearchActionResult } from '../_lib/featured-experts-types';
import { requireHomeFeaturingManager } from './_shared/require-home-featuring-manager';

const SEARCH_RESULT_LIMIT = 8;

const inputSchema = z
  .object({
    query: z.string().trim().min(1).max(80),
  })
  .strict();

const INVALID_REQUEST = "That request wasn't valid. Refresh and try again.";
const SEARCH_FAILED = "Search isn't working right now. Try again in a moment.";

/**
 * Balo staff search the approved, public experts to add to the home page. Same capability gate
 * as the mutation, so a revoked permission cannot enumerate experts. Searches are not tracked,
 * and the query text is never logged: only its length.
 */
export async function searchHomeFeaturingCandidatesAction(
  input: z.infer<typeof inputSchema>
): Promise<FeaturingSearchActionResult> {
  const auth = await requireHomeFeaturingManager();
  if (!auth.ok) return { success: false, error: auth.error };

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: INVALID_REQUEST };
  const { query } = parsed.data;

  try {
    const rows = await homeFeaturedExpertsRepository.searchCandidates(query, SEARCH_RESULT_LIMIT);
    return { success: true, results: rows.map(toSearchResultDto) };
  } catch (error) {
    log.error('Failed to search home featuring candidates', {
      actorUserId: auth.user.id,
      queryLength: query.length,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: SEARCH_FAILED };
  }
}
