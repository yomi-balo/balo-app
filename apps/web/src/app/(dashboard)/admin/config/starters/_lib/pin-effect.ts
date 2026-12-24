import { resolveShownStarters, type RequestStarterPin } from '@balo/shared/project-requests';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2027-01-05` → `5 Jan`. Reads the ISO string directly, so no time zone can shift it. */
export function formatPinDay(iso: string): string {
  const [, month, date] = iso.split('-').map(Number);
  const name = month === undefined ? undefined : MONTHS[month - 1];
  if (name === undefined || date === undefined) return iso;
  return `${date} ${name}`;
}

export interface PinEffectRow {
  id: string;
  label: string;
  sortOrder: number;
  pin: RequestStarterPin | null;
}

export interface PinEffectEdit {
  /** `null` for a row that isn't live yet (a new option, or a suggestion being approved). */
  id: string | null;
  label: string;
  pin: { startDate: string; endDate: string };
}

/** A row that is not live yet joins the end of the live order, as the repository will place it. */
const NEW_ROW_ID = '__edited__';
const END_OF_ORDER = Number.MAX_SAFE_INTEGER;

/**
 * What a pin would do to the four options clients see, in a sentence. A port of the design's
 * `describePin` onto the shared `resolveShownStarters`, so the preview and the Describe step can
 * never disagree about the rule.
 */
export function describePinEffect(
  liveRows: readonly PinEffectRow[],
  edited: PinEffectEdit,
  today: string
): string {
  const { startDate, endDate } = edited.pin;
  if (startDate === '' || endDate === '' || startDate > endDate) {
    return 'The last day must be on or after the first day.';
  }
  if (endDate < today) return 'That last day has already passed, so this pin has no effect.';

  const editedId = edited.id ?? NEW_ROW_ID;
  const others = liveRows.filter((row) => row.id !== edited.id);
  const existing = liveRows.find((row) => row.id === edited.id);
  const sortOrder = existing?.sortOrder ?? END_OF_ORDER;
  const withPin: PinEffectRow[] = [
    ...others,
    { id: editedId, label: edited.label, sortOrder, pin: edited.pin },
  ];
  const withoutPin: PinEffectRow[] = [
    ...others,
    { id: editedId, label: edited.label, sortOrder, pin: null },
  ];

  const day = startDate < today ? today : startDate;
  const after = resolveShownStarters(withPin, day);
  if (!after.some((row) => row.id === editedId)) {
    return "Four options are already pinned then, so clients won't see this one.";
  }
  const before = resolveShownStarters(withoutPin, day);
  const replaced = before.find((row) => !after.some((kept) => kept.id === row.id));
  const dates = `from ${formatPinDay(startDate)} to ${formatPinDay(endDate)}`;
  return replaced === undefined
    ? `Moves to the front ${dates}.`
    : `Takes the place of “${replaced.label}” ${dates}.`;
}

/** `2027-01-05` plus 30 → `2027-02-04`. UTC arithmetic on the calendar day, so no zone shifts it. */
export function addDaysToIsoDay(iso: string, days: number): string {
  const [year, month, date] = iso.split('-').map(Number);
  if (year === undefined || month === undefined || date === undefined) return iso;
  const shifted = new Date(Date.UTC(year, month - 1, date + days));
  return shifted.toISOString().slice(0, 10);
}
