'use server';
import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { isValidTimezone } from '@balo/shared/timezone';
import { withAuth } from '@/lib/auth/with-auth';
import { resolveApprovedExpert, APPROVED_EXPERT_REQUIRED_ERROR } from '@/lib/auth/approved-expert';
import { log, errorMessage } from '@/lib/logging';
import { internalApiFetch } from '@/lib/api/internal-api';

const timezoneSchema = z.string().refine(isValidTimezone, 'Invalid timezone');

export interface UpdateScheduleTimezoneResult {
  success: boolean;
  error?: string;
}

/**
 * Updates the signed-in expert's timezone. The PATCH route writes BOTH
 * expert_profiles.timezone (resolver) and users.timezone in one transaction so
 * the two stay in sync (BAL-234). Country is left to the explicit country picker.
 * IDOR gate: the expertProfileId is derived from the session, never the client.
 */
export const updateScheduleTimezoneAction = withAuth(
  async (session, timezone: string): Promise<UpdateScheduleTimezoneResult> => {
    try {
      const gate = await resolveApprovedExpert(session.user);
      if (!gate.ok) {
        return { success: false, error: APPROVED_EXPERT_REQUIRED_ERROR };
      }
      const { expertProfileId } = gate;
      const validTimezone = timezoneSchema.parse(timezone);

      await internalApiFetch<{ success: boolean }>(
        `/api/experts/${expertProfileId}/timezone`,
        {
          method: 'PATCH',
          body: JSON.stringify({ timezone: validTimezone, actorUserId: session.user.id }),
        },
        'schedule-api'
      );

      log.info('Expert schedule timezone updated', {
        userId: session.user.id,
        expertProfileId,
        timezone: validTimezone,
      });

      revalidatePath('/expert/settings');

      return { success: true };
    } catch (error: unknown) {
      log.error('Failed to update expert schedule timezone', {
        userId: session.user.id,
        expertProfileId: session.user.expertProfileId,
        error: errorMessage(error),
        stack: error instanceof Error ? error.stack : undefined,
      });

      if (error instanceof z.ZodError) {
        return { success: false, error: error.issues[0]?.message ?? 'Invalid timezone' };
      }
      return { success: false, error: 'Failed to update timezone. Please try again.' };
    }
  }
);
