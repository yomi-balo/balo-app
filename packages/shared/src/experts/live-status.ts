import { BOOKABLE_ITEM_KEYS, SEARCHABLE_ITEM_KEYS, type ExpertChecklistItemKey } from './checklist';

export const LIVE_STATUS_ACTIONS = [
  'reconnect_calendar',
  'change_availability',
  'view_public_profile',
  'finish_setup',
] as const;
export type LiveStatusAction = (typeof LIVE_STATUS_ACTIONS)[number];

export const EXPERT_LIVE_STATES = ['live', 'paused', 'away', 'not_listed'] as const;
export type ExpertLiveState = (typeof EXPERT_LIVE_STATES)[number];

export interface ExpertLiveStatus {
  readonly state: ExpertLiveState;
  /** Non-null for `not_listed` and `paused`: the checklist item the expert should fix first. */
  readonly fixItem: ExpertChecklistItemKey | null;
}

/**
 * Before an expert has first gone live the checklist owns the sidebar. An expert is live once they
 * are bookable (ADR-1065); once the go-live card has been seen, the status stays visible even if a
 * later regression makes them unbookable.
 */
export function isExpertLiveStatusVisible(input: {
  bookable: boolean;
  liveCelebrationSeen: boolean;
}): boolean {
  return input.bookable || input.liveCelebrationSeen;
}

/**
 * Derives the marketplace status; first matching rule wins. `null` means "show no badge".
 *
 * `not_listed` is about search (profile or rate); `paused` covers a listed expert who cannot be
 * booked (ADR-1065), where a failing calendar is the item to fix first.
 */
export function deriveExpertLiveStatus(input: {
  liveCelebrationSeen: boolean;
  searchable: boolean;
  bookable: boolean;
  availableForWork: boolean;
  failingItems: readonly ExpertChecklistItemKey[];
  hasUnreadableBusyTarget: boolean;
}): ExpertLiveStatus | null {
  if (!isExpertLiveStatusVisible(input)) return null;
  if (!input.searchable) {
    const fixItem = SEARCHABLE_ITEM_KEYS.find((key) => input.failingItems.includes(key)) ?? null;
    return { state: 'not_listed', fixItem };
  }
  if (!input.availableForWork) return { state: 'away', fixItem: null };
  if (!input.bookable) {
    const fixItem = input.failingItems.includes('calendar')
      ? 'calendar'
      : (BOOKABLE_ITEM_KEYS.find((key) => input.failingItems.includes(key)) ?? null);
    return { state: 'paused', fixItem };
  }
  if (input.hasUnreadableBusyTarget) return { state: 'paused', fixItem: null };
  return { state: 'live', fixItem: null };
}
