import { fromZonedTime } from 'date-fns-tz';

/** A calendar month as `YYYY-MM`. */
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** True for a well-formed `YYYY-MM`. */
export function isGstSummaryMonth(value: string): boolean {
  return MONTH_PATTERN.test(value);
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

function startOfMonthUtc(year: number, month: number, timeZone: string): Date {
  return fromZonedTime(`${year}-${twoDigits(month)}-01T00:00:00`, timeZone);
}

/**
 * The instants `[from, to)` that bound `month` on the wall clock of `timeZone`. A month is cut
 * where the billing company's own calendar cuts it, so a document issued at 10am on 1 December
 * in Sydney belongs to December although it is still 30 November in UTC.
 */
export function gstSummaryRange(month: string, timeZone: string): { from: Date; to: Date } | null {
  const match = MONTH_PATTERN.exec(month);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  const nextYear = monthNumber === 12 ? year + 1 : year;
  const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1;
  return {
    from: startOfMonthUtc(year, monthNumber, timeZone),
    to: startOfMonthUtc(nextYear, nextMonth, timeZone),
  };
}

/** The last `count` months ending at the month containing `now` (UTC), newest first, as `YYYY-MM`. */
export function recentGstSummaryMonths(now: Date, count: number): string[] {
  const months: string[] = [];
  let year = now.getUTCFullYear();
  let month = now.getUTCMonth() + 1;
  for (let i = 0; i < count; i += 1) {
    months.push(`${year}-${twoDigits(month)}`);
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  return months;
}
