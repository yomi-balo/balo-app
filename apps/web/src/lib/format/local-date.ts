/**
 * local-date — pure, client-safe short-date formatters. Two flavours of the same
 * "12 Jun" label:
 *
 *   · `formatLocalShortDate` reads the date in the caller's LOCAL timezone (the
 *     viewer's browser zone when run client-side) — the label a distributed team
 *     across timezones should each see in their own frame.
 *   · `formatUtcShortDate` reads it in UTC — a stable value that is identical on the
 *     server and on the client's FIRST render, so the `<LocalDate>` component can
 *     paint it during SSR/hydration and swap to the local value after mount without
 *     a hydration mismatch.
 *
 * The month abbreviation is hand-rolled (not `Intl`) so it never drifts by shell
 * locale (`en-AU`'s `month: 'short'` renders June as "June", not "Jun").
 */

import { localIsoDate } from '@balo/shared/timezone';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** "12 Jun" in the caller's LOCAL timezone (the browser zone client-side). */
export function formatLocalShortDate(iso: string): string {
  const date = new Date(iso);
  return `${date.getDate()} ${SHORT_MONTHS[date.getMonth()] ?? ''}`;
}

/** "12 Jun" in UTC — the stable SSR / first-client-render fallback. */
export function formatUtcShortDate(iso: string): string {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${SHORT_MONTHS[date.getUTCMonth()] ?? ''}`;
}

const LONG_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/**
 * "13 August 2026" in UTC — the helpful-fact expiry label for shared proposal
 * links (BAL-386). Hand-rolled (not `Intl`) so it never drifts by shell locale,
 * and read in UTC so the server-formatted email value and the SSR-rendered footer
 * agree regardless of the viewer's timezone. Accepts a `Date` or an ISO string.
 */
export function formatUtcLongDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getUTCDate()} ${LONG_MONTHS[date.getUTCMonth()] ?? ''} ${date.getUTCFullYear()}`;
}

/**
 * "14 August 2026" read in `timeZone` — the long date as the wall clock of that zone shows it,
 * for a label whose reader works in a known zone (a 23:30 UTC lock is already tomorrow in
 * Melbourne). Hand-rolled over `localIsoDate` (not `Intl`) so it never drifts by shell locale.
 * An unrecognised zone falls back to UTC. Accepts a `Date` or an ISO string.
 */
export function formatZonedLongDate(value: Date | string, timeZone: string): string {
  const date = value instanceof Date ? value : new Date(value);
  const [year = '', month = '', day = ''] = localIsoDate(date, timeZone).split('-');
  return `${Number(day)} ${LONG_MONTHS[Number(month) - 1] ?? ''} ${year}`;
}

/**
 * "Oct 2026" in UTC — the month-and-year label on a review entry. Hand-rolled (not `Intl`)
 * and read in UTC for the same reasons as {@link formatUtcLongDate}. Accepts a `Date` or an
 * ISO string.
 */
export function formatUtcMonthYear(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return `${SHORT_MONTHS[date.getUTCMonth()] ?? ''} ${date.getUTCFullYear()}`;
}

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

/**
 * "Tuesday, 1 September 2026" in UTC — {@link formatUtcLongDate} with the WEEKDAY.
 *
 * ⚠ THE WEEKDAY IS THE POINT, NOT DECORATION. On a surface where the reader is deciding
 * whether they are free (the `/join/{token}` guest landing), the day of the week is the
 * token people actually reason with — nobody holds "1 September" and "next Tuesday" in the
 * same frame. The guest invite EMAIL already renders one (`Tue, 1 Sep 2026 · 10:00–11:00
 * (UTC)`), so the landing dropping it made the two descriptions of the same instant
 * disagree on the most useful field.
 *
 * Hand-rolled and UTC for the same two reasons as `formatUtcLongDate`: no `Intl` locale
 * drift, and an identical string on the server and on first client render.
 */
export function formatUtcLongDateWithWeekday(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  const weekday = WEEKDAYS[date.getUTCDay()];
  const longDate = formatUtcLongDate(date);
  return weekday === undefined ? longDate : `${weekday}, ${longDate}`;
}
