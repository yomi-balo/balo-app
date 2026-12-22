import {
  findProjectionForMeeting,
  meetingCalendarEventsRepository,
  meetingsRepository,
} from '@balo/db';
import type { MeetingCalendarProviderEvent } from '@balo/db';
import type { FastifyBaseLogger } from 'fastify';
import { enqueueMeetingCalendarAmend } from '../../jobs/meeting-calendar-amend.js';
import { ApirocConfigError, ApirocError } from '../../lib/apiroc/errors.js';
import { manageCallUrl, resolveConsultationEventContent } from './consultation-event-content.js';
import { deleteConsultationEvent } from './delete-consultation-event.js';
import { buildConsultationEvent } from './event-mapper.js';
import { memberCallUrl } from './member-call-url.js';
import { liveTaggedEvents, type ActionableCalendarDriftReading } from './read-calendar-drift.js';
import { reconcileByTag } from './reconcile-by-tag.js';
import { updateConsultationEvent } from './update-consultation-event.js';
import { writeConsultationEvent } from './write-consultation-event.js';

/**
 * How a restore ended. `restored` is the only outcome that tells the expert anything.
 * `withdrawn` means the meeting was cancelled while the event was being recreated, so the event
 * was taken down again; `skipped` means a guard found the row no longer worth restoring.
 */
export type CalendarDriftRestoreOutcome = 'restored' | 'restore_failed' | 'withdrawn' | 'skipped';

export interface RestoreCalendarDriftInput {
  readonly reading: ActionableCalendarDriftReading;
  readonly row: MeetingCalendarProviderEvent;
  readonly endUserAccountId: string;
  /** The expert whose calendar this is: the connection's owner. */
  readonly expertProfileId: string;
  readonly log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
}

/**
 * Is this calendar's owner still the expert the meeting is delivered by? A handed-over meeting
 * answers false, and nothing may then be written to (or announced about) the former expert's
 * calendar.
 */
export async function isCalendarOwnerDeliveringExpert(
  meetingId: string,
  expertProfileId: string
): Promise<boolean> {
  const projection = await findProjectionForMeeting(meetingId);
  return projection?.expertProfileId === expertProfileId;
}

function wholeSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

/**
 * The row's projected window, or null when it has none. A restore with no window has nothing to
 * restore to.
 */
function projectedWindowOf(row: MeetingCalendarProviderEvent): { start: Date; end: Date } | null {
  if (row.projectedStart === null || row.projectedEnd === null) return null;
  return { start: row.projectedStart, end: row.projectedEnd };
}

/**
 * Re-reads the meeting and the row immediately before a write. A restore proceeds only for a
 * scheduled, future meeting whose window still equals the row's projected window, and only for
 * the row that is still the live expert provider event.
 */
async function isStillRestorable(
  row: MeetingCalendarProviderEvent,
  expertProfileId: string,
  window: { start: Date; end: Date }
): Promise<boolean> {
  const meeting = await meetingsRepository.findById(row.meetingId);
  if (
    meeting?.status !== 'scheduled' ||
    meeting.scheduledStart.getTime() <= Date.now() ||
    wholeSeconds(meeting.scheduledStart) !== wholeSeconds(window.start) ||
    wholeSeconds(meeting.scheduledEnd) !== wholeSeconds(window.end)
  ) {
    return false;
  }
  const live = await meetingCalendarEventsRepository.findLiveExpertProviderEvent(row.meetingId);
  if (live?.id !== row.id) return false;
  return isCalendarOwnerDeliveringExpert(row.meetingId, expertProfileId);
}

/**
 * Did a reschedule land while the vendor write was in flight? When the meeting's window is no
 * longer the one just written, the calendar is brought to the meeting's current window by the
 * ordinary amend job.
 */
function windowDiffers(
  meeting: { scheduledStart: Date; scheduledEnd: Date },
  window: { start: Date; end: Date }
): boolean {
  return (
    wholeSeconds(meeting.scheduledStart) !== wholeSeconds(window.start) ||
    wholeSeconds(meeting.scheduledEnd) !== wholeSeconds(window.end)
  );
}

async function meetingMovedSince(
  meetingId: string,
  window: { start: Date; end: Date }
): Promise<boolean> {
  const meeting = await meetingsRepository.findById(meetingId);
  return meeting !== undefined && windowDiffers(meeting, window);
}

/** Queues the converging amend. A failed enqueue is logged; the next drift ping retries. */
async function enqueueConvergence(input: RestoreCalendarDriftInput): Promise<void> {
  const { row, expertProfileId, log } = input;
  try {
    await enqueueMeetingCalendarAmend(
      row.meetingId,
      expertProfileId,
      `calendar-drift-${row.id}-${Date.now()}`
    );
  } catch (error) {
    log.error(
      {
        meetingId: row.meetingId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'Calendar drift restore could not queue the converging amend'
    );
  }
}

/** Puts a moved or resized event back on its projected window. */
async function restoreWindow(
  input: RestoreCalendarDriftInput,
  window: { start: Date; end: Date }
): Promise<CalendarDriftRestoreOutcome> {
  const { row, endUserAccountId, log } = input;
  const content = await resolveConsultationEventContent(row.meetingId, log);
  await updateConsultationEvent({
    meetingId: row.meetingId,
    endUserAccountId,
    calendarId: row.calendarId,
    vendorEventId: row.vendorEventId,
    startAt: window.start,
    endAt: window.end,
    ...(content === undefined ? {} : { description: content.description }),
  });
  const stamped = await meetingCalendarEventsRepository.stampProjectedWindow({
    id: row.id,
    meetingId: row.meetingId,
    projectedStart: window.start,
    projectedEnd: window.end,
    expectedProjectedStart: window.start,
    expectedProjectedEnd: window.end,
  });
  if (!stamped || (await meetingMovedSince(row.meetingId, window))) {
    await enqueueConvergence(input);
    return 'skipped';
  }
  return 'restored';
}

/**
 * Recreates a deleted event on the STORED connection and calendar, expert party only. It never
 * goes through the booking projection, which would also write an ICS fallback row and invite the
 * client.
 */
async function recreateEvent(
  input: RestoreCalendarDriftInput,
  window: { start: Date; end: Date }
): Promise<CalendarDriftRestoreOutcome> {
  const { row, endUserAccountId, log } = input;

  const stillThere = liveTaggedEvents(
    await reconcileByTag({
      endUserAccountId,
      calendarId: row.calendarId,
      baloBookingId: row.baloBookingId,
    })
  );
  if (stillThere.length > 0) return 'skipped';

  const content = await resolveConsultationEventContent(row.meetingId, log);
  if (content === undefined) {
    log.error(
      { meetingId: row.meetingId },
      'Calendar drift restore could not resolve the event content — the deleted event was not recreated'
    );
    return 'restore_failed';
  }

  const event = buildConsultationEvent({
    title: `${content.facts.eventLabel} with ${content.facts.clientCompanyName}`,
    caseTitle: content.facts.title,
    startAt: window.start,
    endAt: window.end,
    baloBookingId: row.baloBookingId,
    joinUrl: memberCallUrl(row.meetingId),
    manageUrl: manageCallUrl(content.facts.managePath),
  });
  await writeConsultationEvent({
    meetingId: row.meetingId,
    connectionId: row.connectionId,
    endUserAccountId,
    calendarId: row.calendarId,
    baloBookingId: row.baloBookingId,
    event,
    projectedStart: window.start,
    projectedEnd: window.end,
  });

  const meeting = await meetingsRepository.findById(row.meetingId);
  if (meeting === undefined || meeting.status === 'cancelled') {
    await deleteConsultationEvent({ meetingId: row.meetingId, endUserAccountId });
    return 'withdrawn';
  }
  if (windowDiffers(meeting, window)) {
    await enqueueConvergence(input);
    return 'skipped';
  }
  return 'restored';
}

/**
 * Restores one drifted event to the window Balo last wrote. A delete is only undone; it never
 * cancels the meeting.
 *
 * Vendor errors (`ApirocError`, `ApirocConfigError`) propagate: the caller classifies and
 * retries them. Any other failure is logged and answered as `restore_failed`.
 */
export async function restoreCalendarDrift(
  input: RestoreCalendarDriftInput
): Promise<CalendarDriftRestoreOutcome> {
  const { reading, row, log } = input;
  const window = projectedWindowOf(row);
  if (window === null) return 'skipped';

  try {
    if (!(await isStillRestorable(row, input.expertProfileId, window))) return 'skipped';
    if (reading.kind === 'deleted') return await recreateEvent(input, window);
    return await restoreWindow(input, window);
  } catch (error) {
    if (error instanceof ApirocError || error instanceof ApirocConfigError) throw error;
    log.error(
      {
        meetingId: row.meetingId,
        change: reading.kind,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'Calendar drift restore failed'
    );
    return 'restore_failed';
  }
}
