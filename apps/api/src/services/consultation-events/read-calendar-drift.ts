import type { Event, EventDateTime } from '@apiroc/unified-calendar-api-node-sdk';
import type { MeetingCalendarProviderEvent } from '@balo/db';
import { fromZonedTime } from 'date-fns-tz';
import { reconcileByTag } from './reconcile-by-tag.js';

/**
 * What the expert's calendar says about one Balo event, against the window Balo last wrote.
 *
 * `ambiguous` is never acted on: more than one tagged event, an all-day event, or a start or end that cannot be read as an instant.
 */
export type CalendarDriftReading =
  | { kind: 'in_sync' }
  | { kind: 'moved' | 'resized'; observedStart: Date; observedEnd: Date }
  | { kind: 'deleted' }
  | { kind: 'id_changed'; vendorEventId: string; observedStart: Date; observedEnd: Date }
  | { kind: 'ambiguous'; reason: 'multiple' | 'unreadable' };

/**
 * The readings a restore acts on. `id_changed` is one live event under an id other than the
 * stored one: a recreate that landed but was never recorded.
 */
export type ActionableCalendarDriftReading = Extract<
  CalendarDriftReading,
  { kind: 'moved' | 'resized' | 'deleted' | 'id_changed' }
>;

/** The tagged events that still stand: a cancelled tombstone is not an event. */
export function liveTaggedEvents(events: readonly Event[]): Event[] {
  return events.filter((event) => event.isCancelled !== true);
}

function wholeSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

/** Drops the fractional seconds of an ISO date-time, whatever their precision. */
function withoutFraction(value: string): string {
  const timeStart = value.indexOf('T');
  const dot = value.indexOf('.', timeStart);
  if (timeStart === -1 || dot === -1) return value;
  let end = dot + 1;
  while (end < value.length && value.charAt(end) >= '0' && value.charAt(end) <= '9') end += 1;
  return value.slice(0, dot) + value.slice(end);
}

/** Does the date-time carry its own UTC marker or numeric offset? */
function carriesOffset(value: string): boolean {
  const timeStart = value.indexOf('T');
  if (timeStart === -1) return false;
  const last = value.charAt(value.length - 1);
  if (last === 'Z' || last === 'z') return true;
  const time = value.slice(timeStart + 1);
  return time.indexOf('+') !== -1 || time.indexOf('-') !== -1;
}

/**
 * One vendor date-time as an instant, or null when it cannot be read as one. A value with an
 * offset is read as written; one without is read in its own IANA zone; with neither it is
 * unreadable. Strings are never compared.
 */
function parseInstant(value: EventDateTime): Date | null {
  const raw = value.dateTime;
  if (raw === undefined || raw.length === 0) return null;
  try {
    const text = withoutFraction(raw);
    let instant: Date;
    if (carriesOffset(text)) {
      instant = new Date(text);
    } else if (value.timeZone === undefined || value.timeZone.length === 0) {
      return null;
    } else {
      instant = fromZonedTime(text, value.timeZone);
    }
    return Number.isNaN(instant.getTime()) ? null : instant;
  } catch {
    return null;
  }
}

/**
 * Compares one calendar's tagged events with the window Balo last wrote. Pure.
 *
 * Order matters: cancelled events are dropped, then none is `deleted`, several is `multiple`, an
 * all-day or unreadable event is `unreadable`, a single event under a foreign id is `id_changed`,
 * and only then are the instants compared at whole-second precision.
 */
export function classifyCalendarDrift(
  events: readonly Event[],
  row: Pick<MeetingCalendarProviderEvent, 'vendorEventId'>,
  projectedStart: Date,
  projectedEnd: Date
): CalendarDriftReading {
  const live = liveTaggedEvents(events);
  const [event, ...rest] = live;
  if (event === undefined) return { kind: 'deleted' };
  if (rest.length > 0) return { kind: 'ambiguous', reason: 'multiple' };
  if (event.isAllDay === true) return { kind: 'ambiguous', reason: 'unreadable' };

  const observedStart = parseInstant(event.start);
  const observedEnd = parseInstant(event.end);
  if (observedStart === null || observedEnd === null) {
    return { kind: 'ambiguous', reason: 'unreadable' };
  }

  if (event.id !== row.vendorEventId) {
    return { kind: 'id_changed', vendorEventId: event.id, observedStart, observedEnd };
  }
  if (wholeSeconds(observedStart) !== wholeSeconds(projectedStart)) {
    return { kind: 'moved', observedStart, observedEnd };
  }
  if (wholeSeconds(observedEnd) !== wholeSeconds(projectedEnd)) {
    return { kind: 'resized', observedStart, observedEnd };
  }
  return { kind: 'in_sync' };
}

export interface ReadCalendarDriftInput {
  readonly endUserAccountId: string;
  readonly row: MeetingCalendarProviderEvent;
}

/**
 * Reads Balo's own tagged event back from the STORED calendar and classifies it against the row's
 * projected window. A row with no projected window reads `unreadable`: there is nothing to
 * compare to. Vendor errors propagate; raw events never leave this module.
 */
export async function readCalendarDrift(
  input: ReadCalendarDriftInput
): Promise<CalendarDriftReading> {
  const { row } = input;
  if (row.projectedStart === null || row.projectedEnd === null) {
    return { kind: 'ambiguous', reason: 'unreadable' };
  }
  const events = await reconcileByTag({
    endUserAccountId: input.endUserAccountId,
    calendarId: row.calendarId,
    baloBookingId: row.baloBookingId,
  });
  return classifyCalendarDrift(events, row, row.projectedStart, row.projectedEnd);
}
