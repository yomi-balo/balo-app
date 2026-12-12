import 'server-only';

import { internalApiFetch } from '@/lib/api/internal-api';

/**
 * Disconnect every calendar connection an expert profile holds. No `provider` is sent, so the
 * API takes its whole-account arm. Throws when the call fails; the caller logs and carries on.
 */
export async function disconnectAllCalendars(expertProfileId: string): Promise<void> {
  await internalApiFetch<{ success: boolean }>(
    '/api/calendar/disconnect',
    { method: 'POST', body: JSON.stringify({ expertProfileId }) },
    'calendar-api'
  );
}
