/**
 * The three setup stages, in display order. `search` puts an expert in search, `bookings` makes
 * them bookable (ADR-1065) and `paid` is needed only before the first payout, so it carries a note.
 */
export const CHECKLIST_GROUPS = [
  { key: 'search', heading: 'Appear in search', note: null },
  { key: 'bookings', heading: 'Take bookings', note: null },
  { key: 'paid', heading: 'Get paid', note: 'Needed before your first payout' },
] as const;

export type ChecklistGroupKey = (typeof CHECKLIST_GROUPS)[number]['key'];

/** Every checklist item in display order, grouped by stage. */
export const CHECKLIST_ITEMS = [
  { key: 'profile', label: 'Complete your profile', group: 'search' },
  { key: 'rate', label: 'Set your rate', group: 'search' },
  { key: 'calendar', label: 'Connect calendar', group: 'bookings' },
  { key: 'availability', label: 'Set your weekly availability', group: 'bookings' },
  { key: 'phone', label: 'Verify your mobile', group: 'bookings' },
  { key: 'payouts', label: 'Set up payouts', group: 'paid' },
] as const satisfies readonly { key: string; label: string; group: ChecklistGroupKey }[];

export type ChecklistItemKey = (typeof CHECKLIST_ITEMS)[number]['key'];

/**
 * BAL-566 fix round 2 (W2) — the ONE key → settings-tab mapping. Fix round 1 (F11) had
 * `CHECKLIST_ITEMS` carry its own `tab` field AND this record repeat the same six literals a
 * second time, with nothing tying the two together — a wrong tab in either place still compiled.
 * `CHECKLIST_ITEMS` no longer has a `tab` field: every reader of it in `apps/web/src`
 * (`expert-dashboard.tsx`, `expert/settings/page.tsx`, `setup-banner.tsx`) uses only `.key`
 * and/or `.label`, never `.tab`. This Record is now the SOLE definition, and `satisfies` keeps it
 * total BY CONSTRUCTION: TypeScript refuses to compile if a `ChecklistItemKey` is added above
 * without a matching entry here. No throw is needed, and none was reachable anyway — every
 * `ChecklistItemKey` value is a literal from `CHECKLIST_ITEMS` itself.
 */
const CHECKLIST_TAB_BY_KEY = {
  profile: 'profile',
  phone: 'profile',
  rate: 'rate',
  calendar: 'schedule',
  availability: 'schedule',
  payouts: 'payouts',
} as const satisfies Record<ChecklistItemKey, string>;

/** The `?tab=` value of the expert-settings tab a checklist item lives on. */
export type ExpertSettingsTabKey = (typeof CHECKLIST_TAB_BY_KEY)[ChecklistItemKey];

/**
 * The settings tab a checklist item lives on — read by the settings setup banner to tell
 * whether that tab is already the one on screen, from the same record the deep link uses.
 */
export function expertSettingsTabFor(key: ChecklistItemKey): ExpertSettingsTabKey {
  return CHECKLIST_TAB_BY_KEY[key];
}

/**
 * BAL-566 — the ONE definition of "which settings tab does this checklist item deep-link to",
 * extracted from `getting-started-checklist.tsx`'s inline template so the dashboard's R2
 * calendar-disconnected banner can point at the exact same destination
 * (`expertSettingsHrefFor('calendar')` → `/expert/settings?tab=schedule&setup=calendar`, the same
 * URL Calendar's own connect CTA uses) without a second hand-written template.
 */
export function expertSettingsHrefFor(key: ChecklistItemKey): string {
  return `/expert/settings?tab=${expertSettingsTabFor(key)}&setup=${key}`;
}

/** The payouts row's label while it waits on the agency's owner or an admin (BAL-688). */
export function payoutsWaitingLabel(agencyName: string): string {
  return `Payouts: waiting on ${agencyName}`;
}
