import 'server-only';

import { internalApiFetch } from '@/lib/api/internal-api';

/**
 * Ask the API to disconnect every calendar connection an expert profile holds. No `provider` is
 * sent, so the API takes its whole-account arm: it queues a retried job and answers at once.
 * `requestKey` names the request (the ended membership id), so the same departure posted twice
 * queues one job. Throws when the hand-off fails; the caller logs and carries on.
 */
export async function disconnectAllCalendars(
  expertProfileId: string,
  requestKey: string
): Promise<void> {
  await internalApiFetch<{ success: boolean; queued?: boolean }>(
    '/api/calendar/disconnect',
    { method: 'POST', body: JSON.stringify({ expertProfileId, requestKey }) },
    'calendar-api'
  );
}

/**
 * Disconnect every calendar connection an expert profile holds, and return once they're gone.
 * The API runs the whole-account disconnect inline (`wait`) rather than queueing it, for a caller
 * that acts on the result straight away: the staff carry-over retries its move after this.
 * Throws when the disconnect fails.
 */
export async function disconnectAllCalendarsNow(expertProfileId: string): Promise<void> {
  await internalApiFetch<{ success: boolean }>(
    '/api/calendar/disconnect',
    { method: 'POST', body: JSON.stringify({ expertProfileId, wait: true }) },
    'calendar-api'
  );
}
