/**
 * BAL-726 — the starter suggestions clients see in the Describe step: the vocabulary, the four
 * seed rows, and the three pure rules every layer shares (which starters a client sees today,
 * whether a pin is active, and how counts roll up through merges).
 *
 * WHY HERE AND NOT `@balo/db`. `@balo/db`'s pgEnums spread {@link REQUEST_STARTER_STATUSES} and
 * {@link REQUEST_STARTER_ORIGINS} from here, and a client island (the Describe step) needs
 * {@link REQUEST_STARTER_SLOTS}; a client component must not value-import `@balo/db`.
 *
 * ⚠ NO `.js` EXTENSIONS ON RELATIVE IMPORTS IN `packages/shared`. EVER.
 *
 * PURE. No I/O, no clock: callers pass the day in.
 */
import { localIsoDate } from '../timezone';

/** `suggested` awaits staff; `live` is shown to clients; `hidden` and `merged` are retired. */
export const REQUEST_STARTER_STATUSES = ['suggested', 'live', 'hidden', 'merged'] as const;
export type RequestStarterStatus = (typeof REQUEST_STARTER_STATUSES)[number];

/** Who first wrote the starter: the seed migration, a staff member, or the matching model. */
export const REQUEST_STARTER_ORIGINS = ['seed', 'admin', 'ai'] as const;
export type RequestStarterOrigin = (typeof REQUEST_STARTER_ORIGINS)[number];

export const REQUEST_STARTER_LABEL_MAX = 40;
export const REQUEST_STARTER_TEXT_MAX = 300;
/** How many starters the Describe step shows, and the fewest live starters staff may leave. */
export const REQUEST_STARTER_SLOTS = 4;
/** The "recent" window of the admin page's counts. */
export const REQUEST_STARTER_RECENT_DAYS = 90;
/** Pin first and last days are Sydney calendar days (BAL-726 decision 1). */
export const REQUEST_STARTER_PIN_TIME_ZONE = 'Australia/Sydney';

/**
 * The four starters seeded for Salesforce. `text` is stored trimmed; the Describe step adds the
 * one trailing space when it fills the box. "Automate manual work" is a placeholder pending MJ's
 * copy sign-off.
 */
export const SALESFORCE_SEED_REQUEST_STARTERS: readonly {
  key: string;
  label: string;
  text: string;
}[] = [
  {
    key: 'hubspot',
    label: 'Move from HubSpot',
    text: "We're moving off HubSpot and onto Salesforce. The data we need to bring across is",
  },
  {
    key: 'tidy',
    label: 'Fix or tidy our org',
    text: 'Our Salesforce org has become hard to use. The main problems are',
  },
  {
    key: 'connect',
    label: 'Connect another system',
    text: 'We need Salesforce to share data with',
  },
  {
    key: 'automate',
    label: 'Automate manual work',
    text: "We're still doing this by hand and want Salesforce to handle",
  },
];

/** `audit_events.entity_type` of every starter change. */
export const REQUEST_STARTER_AUDIT_ENTITY_TYPE = 'request_starter';

/** `audit_events.action` values written by the request-starters repository. */
export const REQUEST_STARTER_AUDIT_ACTIONS = {
  CREATED: 'request_starter.created',
  UPDATED: 'request_starter.updated',
  APPROVED: 'request_starter.approved',
  HIDDEN: 'request_starter.hidden',
  MERGED: 'request_starter.merged',
  RESTORED: 'request_starter.restored',
  MOVED: 'request_starter.moved',
} as const;

export type RequestStarterAuditAction =
  (typeof REQUEST_STARTER_AUDIT_ACTIONS)[keyof typeof REQUEST_STARTER_AUDIT_ACTIONS];

/** A pin's first and last day, as Sydney `YYYY-MM-DD` dates (both inclusive). */
export interface RequestStarterPin {
  startDate: string;
  endDate: string;
}

/** The Sydney calendar day `now` falls on: the day {@link isPinActive} compares against. */
export function pinZoneDay(now: Date): string {
  return localIsoDate(now, REQUEST_STARTER_PIN_TIME_ZONE);
}

/**
 * Whether a pin applies on `day` (a Sydney `YYYY-MM-DD`): from 00:00 Sydney on its start date
 * through 23:59:59 on its end date. ISO dates compare correctly as strings.
 */
export function isPinActive(pin: RequestStarterPin | null, day: string): boolean {
  if (pin === null) return false;
  return pin.startDate <= day && day <= pin.endDate;
}

/**
 * THE definition of what a client sees: live starters in staff order, with the ones whose pin is
 * active today moved to the front, capped at {@link REQUEST_STARTER_SLOTS}. Pass LIVE rows only;
 * a pin can only be set on a live row, so a hidden or merged one never reaches here.
 */
export function resolveShownStarters<
  T extends { id: string; sortOrder: number; pin: RequestStarterPin | null },
>(live: readonly T[], day: string): T[] {
  const ordered = [...live].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  const pinned = ordered.filter((row) => isPinActive(row.pin, day));
  const rest = ordered.filter((row) => !isPinActive(row.pin, day));
  return [...pinned, ...rest].slice(0, REQUEST_STARTER_SLOTS);
}

export interface RequestStarterCounts {
  allTime: number;
  last90Days: number;
}

/**
 * Each starter's own counts plus those of every starter merged into it, at any depth. A starter
 * with no entry in `own` counts as zero. A visited set stops a cycle from looping.
 */
export function rollUpStarterCounts(
  starters: readonly { id: string; mergedIntoId: string | null }[],
  own: ReadonlyMap<string, RequestStarterCounts>
): Map<string, RequestStarterCounts> {
  const childrenOf = new Map<string, string[]>();
  for (const starter of starters) {
    if (starter.mergedIntoId === null) continue;
    const siblings = childrenOf.get(starter.mergedIntoId) ?? [];
    siblings.push(starter.id);
    childrenOf.set(starter.mergedIntoId, siblings);
  }

  const result = new Map<string, RequestStarterCounts>();
  for (const starter of starters) {
    const total: RequestStarterCounts = { allTime: 0, last90Days: 0 };
    const visited = new Set<string>();
    const pending = [starter.id];
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (visited.has(id)) continue;
      visited.add(id);
      const counts = own.get(id);
      if (counts) {
        total.allTime += counts.allTime;
        total.last90Days += counts.last90Days;
      }
      pending.push(...(childrenOf.get(id) ?? []));
    }
    result.set(starter.id, total);
  }
  return result;
}
