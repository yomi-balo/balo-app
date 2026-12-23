import type { LandedRecord } from '../contract';

export interface WeeklySlot {
  bubbleId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function wallClock(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const time = value.trim();
  if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return time + ':00';
  const match = /^(0?[1-9]|1[0-2]):([0-5]\d) (am|pm)$/i.exec(time);
  if (!match) return null;
  const hour = (Number(match[1]) % 12) + (match[3]?.toLowerCase() === 'pm' ? 12 : 0);
  return String(hour).padStart(2, '0') + ':' + match[2] + ':00';
}

interface WeeklyPlan {
  byUser: Map<string, WeeklySlot[]>;
  invalid: Set<string>;
  orphaned: number;
}

type Payload = LandedRecord['payload'];

function validSlots(raw: unknown, day: string, children: Map<string, Payload>) {
  if (raw == null) return true;
  return (
    Array.isArray(raw) &&
    new Set(raw).size === raw.length &&
    raw.every((id) => typeof id === 'string' && children.get(id)?.['Rule/Day'] === day)
  );
}

function parseSlot(bubbleId: string, s: Payload, rule: Payload): WeeklySlot | null {
  const day = rule['day of the week'];
  const dayOfWeek = typeof day === 'string' ? DAYS.indexOf(day.trim().toLowerCase()) : -1;
  const startTime = wallClock(s['Start Time']);
  const endTime = wallClock(s['End Time']);
  if (
    dayOfWeek < 0 ||
    !startTime ||
    !endTime ||
    startTime === endTime ||
    s.Period ||
    (s.deleting != null && s.deleting !== false) ||
    (Array.isArray(rule.Slots) && !rule.Slots.includes(bubbleId))
  ) {
    return null;
  }

  return { bubbleId, dayOfWeek, startTime, endTime };
}

function addSlots(
  plan: WeeklyPlan,
  slots: readonly LandedRecord[],
  days: Map<string, Payload>,
  users: ReadonlySet<string>
) {
  const { byUser, invalid } = plan;
  for (const { bubbleId, payload: s } of slots) {
    if (s.deleting === true || (s.Period && !s['Rule/Day'])) continue;
    const rule = typeof s['Rule/Day'] === 'string' ? days.get(s['Rule/Day']) : undefined;
    if (!rule) {
      plan.orphaned++;
      continue;
    }
    if (rule.enabled !== true || typeof rule.User !== 'string' || !users.has(rule.User)) continue;

    const slot = parseSlot(bubbleId, s, rule);
    if (!slot) {
      invalid.add(rule.User);
      continue;
    }
    const { dayOfWeek, startTime, endTime } = slot;
    const rows = byUser.get(rule.User) ?? [];
    if (
      rows.some(
        (r) => r.dayOfWeek === dayOfWeek && r.startTime === startTime && r.endTime === endTime
      )
    ) {
      invalid.add(rule.User);
    }
    rows.push(slot);
    byUser.set(rule.User, rows);
  }
}

/** Slots refer back to their day. Check both directions when the day supplies a list.
 * Period-only slots belong to date overrides. Keep overnight ranges on their start day. */
export function planWeekly(
  rules: readonly LandedRecord[],
  slots: readonly LandedRecord[],
  users: ReadonlySet<string>
): WeeklyPlan {
  const byUser = new Map<string, WeeklySlot[]>();
  const invalid = new Set<string>();
  const days = new Map(rules.map((r) => [r.bubbleId, r.payload]));
  const children = new Map(slots.map((s) => [s.bubbleId, s.payload]));
  const activeDays = new Set(
    slots.filter((s) => s.payload.deleting !== true).map((s) => s.payload['Rule/Day'])
  );
  let orphaned = 0;
  for (const { bubbleId, payload: r } of rules) {
    if (r.enabled === false) continue;
    if (typeof r.User !== 'string' || !users.has(r.User)) {
      orphaned++;
      continue;
    }
    if (
      r.enabled !== true ||
      !activeDays.has(bubbleId) ||
      !validSlots(r.Slots, bubbleId, children)
    ) {
      invalid.add(r.User);
    }
  }
  const plan = { byUser, invalid, orphaned };
  addSlots(plan, slots, days, users);
  return plan;
}
