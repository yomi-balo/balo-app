import 'server-only';

import { referenceDataRepository, requestStartersRepository } from '@balo/db';
import { REQUEST_STARTER_RECENT_DAYS, pinZoneDay } from '@balo/shared/project-requests';
import { buildStartersAdminView } from './starters-admin-projection';
import type { StartersAdminView } from './starters-admin-types';

const DAY_MS = 86_400_000;

/**
 * Everything the staff Starter suggestions page shows, in one read: the starters of the single
 * Salesforce vertical, their own match counts (all time and the last 90 days) and the recent
 * requests behind each suggestion. Throws on a read failure; the page turns that into its error
 * card.
 */
export async function loadStartersAdmin(now: Date = new Date()): Promise<StartersAdminView> {
  const vertical = await referenceDataRepository.getSalesforceVertical();
  const rows = await requestStartersRepository.listForVertical(vertical.id);
  const since = new Date(now.getTime() - REQUEST_STARTER_RECENT_DAYS * DAY_MS);
  const suggestedIds = rows.filter((row) => row.status === 'suggested').map((row) => row.id);

  const [counts, requests] = await Promise.all([
    requestStartersRepository.countOwnMatches(vertical.id, since),
    requestStartersRepository.listRecentMatchedRequests(suggestedIds),
  ]);

  return buildStartersAdminView({ rows, counts, requests, today: pinZoneDay(now) });
}
