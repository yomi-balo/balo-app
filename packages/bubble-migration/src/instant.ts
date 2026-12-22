// No timezone defaults, duration inference or use of actual end as scheduled end.
export function instant(value: unknown): Date | null {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value
    )
  )
    return null;
  const date = new Date(value);
  const day = value.slice(0, 10);
  const calendar = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) &&
    Number.isFinite(calendar.getTime()) &&
    calendar.toISOString().slice(0, 10) === day
    ? date
    : null;
}
