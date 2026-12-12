import 'server-only';

import {
  clientPartyRecipientsRepository,
  MAX_UPCOMING_RANGE_DAYS,
  upcomingMeetingsRepository,
} from '@balo/db';
import { log } from '@/lib/logging';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * How many of the company's upcoming meetings (the next {@link MAX_UPCOMING_RANGE_DAYS} days)
 * each person booked: user id → count. A person with none is absent. Two reads: the company's
 * upcoming meetings, then ONE batch read of each meeting's booker (skipped for an empty list).
 *
 * ⚠ The caller must already have resolved the viewer's company-level `participate`, as
 * `upcomingMeetingsRepository.listForCompany` requires. Throws on a failed read.
 */
export async function countUpcomingBookingsByBooker(
  companyId: string,
  now: Date = new Date()
): Promise<ReadonlyMap<string, number>> {
  const meetings = await upcomingMeetingsRepository.listForCompany({
    companyId,
    rangeStart: now,
    rangeEnd: new Date(now.getTime() + MAX_UPCOMING_RANGE_DAYS * MS_PER_DAY),
  });
  const counts = new Map<string, number>();
  if (meetings.length === 0) return counts;

  const bookers = await clientPartyRecipientsRepository.findMeetingBookerUserIds(
    meetings.map((meeting) => meeting.meetingId)
  );
  for (const bookerUserId of bookers.values()) {
    counts.set(bookerUserId, (counts.get(bookerUserId) ?? 0) + 1);
  }
  return counts;
}

/**
 * The Team page's read: the per-person counts as a plain record for the client, or `null` when
 * the read failed — the removal confirm then simply omits its caution line (never blocks the page).
 */
export async function loadUpcomingBookingCounts(
  companyId: string
): Promise<Record<string, number> | null> {
  try {
    return Object.fromEntries(await countUpcomingBookingsByBooker(companyId));
  } catch (error) {
    log.warn('Upcoming consultation counts unavailable for the Team page', {
      companyId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
