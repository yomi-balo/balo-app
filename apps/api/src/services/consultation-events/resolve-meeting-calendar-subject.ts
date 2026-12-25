import { meetingContextsRepository } from '@balo/db';
import { isBookableContextType, selectPrimaryMeetingContext } from '@balo/shared/meetings';
import type { CalendarProjectedContextType } from './calendar-context-registry.js';

/** The booking context that decides how a meeting is titled and projected. */
export interface MeetingCalendarSubject {
  readonly contextType: CalendarProjectedContextType;
  readonly contextId: string;
}

/** The booking context that decides how the meeting is titled and projected, or null. */
export async function resolveMeetingCalendarSubject(
  meetingId: string
): Promise<MeetingCalendarSubject | null> {
  const contexts = await meetingContextsRepository.listByMeeting(meetingId);
  const primary = selectPrimaryMeetingContext(contexts);
  if (!primary.ok) return null;
  const { contextType, contextId } = primary.context;
  return isBookableContextType(contextType) ? { contextType, contextId } : null;
}
