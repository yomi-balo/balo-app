import {
  findProjectionForMeeting,
  meetingCalendarEventsRepository,
  meetingsRepository,
} from '@balo/db';
import type { MeetingCalendarProviderEvent } from '@balo/db';
import type { FastifyBaseLogger } from 'fastify';
import { enqueueMeetingCalendarAmend } from '../../jobs/meeting-calendar-amend.js';
import { ApirocConfigError, ApirocError, type ApirocFailureKind } from '../../lib/apiroc/errors.js';
import { manageCallUrl, resolveConsultationEventContent } from './consultation-event-content.js';
import { deleteConsultationEvent } from './delete-consultation-event.js';
import { buildConsultationEvent } from './event-mapper.js';
import { memberCallUrl } from './member-call-url.js';
import {
  classifyCalendarDrift,
  liveTaggedEvents,
  type ActionableCalendarDriftReading,
} from './read-calendar-drift.js';
import { reconcileByTag } from './reconcile-by-tag.js';
import { updateConsultationEvent } from './update-consultation-event.js';
import { writeConsultationEvent } from './write-consultation-event.js';

/**
 * How a restore ended. `restored` is the only outcome that tells the expert anything (the time
 * or the event itself was put back). `adopted` means a landed event's id was recorded and its
 * times were already right, so there is nothing to tell. `withdrawn` means the meeting was cancelled while the event was being recreated, so the event
 * was taken down again; `skipped` means a guard found the row no longer worth restoring.
 */
export type CalendarDriftRestoreOutcome =
  | 'restored'
  | 'adopted'
  | 'restore_failed'
  | 'withdrawn'
  | 'skipped';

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
  const { row, endUserAccountId } = input;
  await updateConsultationEvent({
    meetingId: row.meetingId,
    endUserAccountId,
    calendarId: row.calendarId,
    vendorEventId: row.vendorEventId,
    startAt: window.start,
    endAt: window.end,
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
  try {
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
  } catch (error) {
    if (isDefinitiveCreateFailure(error)) throw error;
    const adopted = await adoptAfterAmbiguousWrite(input, window, error);
    if ('outcome' in adopted) return adopted.outcome;
    const settled = await settleRecreated(input, window);
    if (settled !== 'restored') return settled;
    return adopted.adoptOutcome === 'skipped' ? 'skipped' : 'restored';
  }

  return settleRecreated(input, window);
}

const DEFINITIVE_CREATE_FAILURE_KINDS: ReadonlySet<ApirocFailureKind> = new Set([
  'validation',
  'unauthorized',
  'forbidden',
  'not_found',
  'rate_limited',
]);

/** A refusal that means the vendor created nothing, so there is nothing to look for. */
function isDefinitiveCreateFailure(error: unknown): boolean {
  return (
    error instanceof ApirocConfigError ||
    (error instanceof ApirocError && DEFINITIVE_CREATE_FAILURE_KINDS.has(error.kind))
  );
}

/**
 * After the recreate: a meeting cancelled meanwhile is withdrawn again; one rescheduled meanwhile
 * is converged by the amend job; otherwise the event is restored.
 */
async function settleRecreated(
  input: RestoreCalendarDriftInput,
  window: { start: Date; end: Date }
): Promise<CalendarDriftRestoreOutcome> {
  const { row, endUserAccountId } = input;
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

/** An event Balo did not record, as the vendor shows it: its id and, when readable, its times. */
interface LandedEvent {
  readonly vendorEventId: string;
  readonly observed: { start: Date; end: Date } | null;
}

/**
 * Records a landed event's id on the row (the projected window is kept), then puts it back on the
 * projected window if its times differ. `adopted`: the times were already right. `restored`: they
 * were corrected. `skipped`: the times could not be read, or a reschedule won the compare-and-set.
 */
async function adoptLandedEvent(
  input: RestoreCalendarDriftInput,
  window: { start: Date; end: Date },
  landed: LandedEvent
): Promise<'adopted' | 'restored' | 'skipped'> {
  const { row, log } = input;
  await meetingCalendarEventsRepository.recordProviderEvent({
    meetingId: row.meetingId,
    party: 'expert',
    connectionId: row.connectionId,
    calendarId: row.calendarId,
    vendorEventId: landed.vendorEventId,
    baloBookingId: row.baloBookingId,
    projectedStart: window.start,
    projectedEnd: window.end,
  });
  log.warn({ meetingId: row.meetingId }, 'Calendar drift restore: adopted a landed vendor event');

  if (landed.observed === null) {
    log.warn(
      { meetingId: row.meetingId, reason: 'unreadable' },
      'Calendar drift restore: the adopted event cannot be read — no time correction'
    );
    return 'skipped';
  }
  if (
    wholeSeconds(landed.observed.start) === wholeSeconds(window.start) &&
    wholeSeconds(landed.observed.end) === wholeSeconds(window.end)
  ) {
    return 'adopted';
  }
  const outcome = await restoreWindow(
    { ...input, row: { ...row, vendorEventId: landed.vendorEventId } },
    window
  );
  return outcome === 'restored' ? 'restored' : 'skipped';
}

/** The times a one-event reading observed, or null when they could not be read. */
function observedWindowOf(
  reading: ReturnType<typeof classifyCalendarDrift>,
  window: { start: Date; end: Date }
): { start: Date; end: Date } | null {
  if (reading.kind === 'in_sync') return window;
  if (reading.kind === 'moved' || reading.kind === 'resized') {
    return { start: reading.observedStart, end: reading.observedEnd };
  }
  return null;
}

/**
 * The create may have landed even though the write reported failure: the response was lost, or
 * recording the vendor id failed. Look the event up by tag. Exactly one live event is adopted. None
 * is a plain failure (a vendor error is rethrown for the caller's retry rules); several are
 * ambiguous and left alone. `outcome` is a final answer; `adoptOutcome` means the event was
 * adopted and the caller still settles the meeting.
 */
async function adoptAfterAmbiguousWrite(
  input: RestoreCalendarDriftInput,
  window: { start: Date; end: Date },
  writeError: unknown
): Promise<
  { outcome: CalendarDriftRestoreOutcome } | { adoptOutcome: 'adopted' | 'restored' | 'skipped' }
> {
  const { row, endUserAccountId, log } = input;
  const found = liveTaggedEvents(
    await reconcileByTag({
      endUserAccountId,
      calendarId: row.calendarId,
      baloBookingId: row.baloBookingId,
    })
  );
  const [event, ...rest] = found;

  if (event === undefined) {
    if (writeError instanceof ApirocError) throw writeError;
    log.error(
      {
        meetingId: row.meetingId,
        error: writeError instanceof Error ? writeError.message : String(writeError),
        stack: writeError instanceof Error ? writeError.stack : undefined,
      },
      'Calendar drift restore: the recreate failed and no event exists'
    );
    return { outcome: 'restore_failed' };
  }
  if (rest.length > 0) {
    log.warn(
      { meetingId: row.meetingId, reason: 'multiple' },
      'Calendar drift restore: several events carry the tag after a failed recreate — no action'
    );
    return { outcome: 'skipped' };
  }

  const reading = classifyCalendarDrift(
    [event],
    { vendorEventId: event.id },
    window.start,
    window.end
  );
  const observed = observedWindowOf(reading, window);
  return {
    adoptOutcome: await adoptLandedEvent(input, window, { vendorEventId: event.id, observed }),
  };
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
    if (reading.kind === 'id_changed') {
      const adopted = await adoptLandedEvent(input, window, {
        vendorEventId: reading.vendorEventId,
        observed: { start: reading.observedStart, end: reading.observedEnd },
      });
      const settled = await settleRecreated(input, window);
      return settled === 'restored' ? adopted : settled;
    }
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
