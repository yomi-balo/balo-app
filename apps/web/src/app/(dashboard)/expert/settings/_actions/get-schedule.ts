'use server';
import 'server-only';

import { expertsRepository } from '@balo/db';
import { withAuth } from '@/lib/auth/with-auth';
import { resolveApprovedExpert } from '@/lib/auth/approved-expert';
import { log, errorMessage } from '@/lib/logging';
import { internalApiFetch } from '@/lib/api/internal-api';
import type { ScheduleApiResponse, WorkInFlight } from '../_types/schedule';

/**
 * GET response: the wire-contract schedule plus the session-derived expertProfileId,
 * which the client tab uses only as the `expert_id` analytics dimension.
 */
export interface ScheduleLoadResult extends ScheduleApiResponse {
  expertProfileId: string;
  workInFlight: WorkInFlight;
  /** Whether the public availability endpoint would serve this profile (approved, searchable, live). */
  publiclyVisible: boolean;
}

const NO_WORK_IN_FLIGHT: WorkInFlight = { upcomingConsultations: 0, activeProjects: 0 };

/**
 * The pause dialog's "carries on as normal" counts are informational, so a failed count must
 * not fail the schedule tab: it falls back to zeros, which the dialog words as the both-zero copy.
 */
async function loadWorkInFlight(expertProfileId: string, userId: string): Promise<WorkInFlight> {
  try {
    return await expertsRepository.countWorkInFlight(expertProfileId, new Date());
  } catch (error: unknown) {
    log.warn('Failed to count work in flight; falling back to zeros', {
      userId,
      expertProfileId,
      error: errorMessage(error),
    });
    return NO_WORK_IN_FLIGHT;
  }
}

/**
 * Whether the public availability endpoint would serve this profile. It only lets the preview
 * skip a request that could not succeed, so a failed read falls back to `true` (fetch as before)
 * rather than failing the schedule tab.
 */
async function loadPubliclyVisible(expertProfileId: string, userId: string): Promise<boolean> {
  try {
    return (await expertsRepository.findPublicVisibility(expertProfileId)) !== null;
  } catch (error: unknown) {
    log.warn('Failed to read public visibility; falling back to fetching the preview', {
      userId,
      expertProfileId,
      error: errorMessage(error),
    });
    return true;
  }
}

/**
 * Loads the signed-in expert's weekly schedule. Returns null when the schedule
 * can't be loaded (no expert profile or API error) — the caller renders the error
 * state. A loaded-but-unset schedule comes back with `rules: []`.
 *
 * IDOR gate: the expertProfileId is derived from the session, never the client.
 */
export const getScheduleAction = withAuth(async (session): Promise<ScheduleLoadResult | null> => {
  try {
    const gate = await resolveApprovedExpert(session.user);
    if (!gate.ok) {
      return null;
    }
    const { expertProfileId } = gate;

    const [schedule, workInFlight, publiclyVisible] = await Promise.all([
      internalApiFetch<ScheduleApiResponse>(
        `/api/experts/${expertProfileId}/schedule`,
        {},
        'schedule-api'
      ),
      loadWorkInFlight(expertProfileId, session.user.id),
      loadPubliclyVisible(expertProfileId, session.user.id),
    ]);
    return { ...schedule, expertProfileId, workInFlight, publiclyVisible };
  } catch (error: unknown) {
    log.error('Failed to fetch expert schedule', {
      userId: session.user.id,
      expertProfileId: session.user.expertProfileId,
      error: errorMessage(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return null;
  }
});
