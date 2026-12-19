// Balo staff putting an expert in, or taking them out of, the pool the marketing home picks its
// featured experts from. Server-only and staff-only — the outcome is decided in the write.
// Fired by apps/web AFTER the write, and only when the state actually changed. No expert id,
// name or username goes in the properties; `distinct_id` is the acting staff user, required by
// `trackServer`. `source` says which surface made the change (the search box, the list's Remove,
// or the toast's Undo). `pool_size_after` is how many experts are flagged after the write,
// public or not, so it matches the "N of 12" on the page; it is omitted when that count could
// not be read.
export const ADMIN_HOME_FEATURING_SERVER_EVENTS = {
  EXPERT_FEATURING_CHANGED: 'admin_home_featured_expert_changed',
} as const;

export interface AdminHomeFeaturingServerEventMap {
  [ADMIN_HOME_FEATURING_SERVER_EVENTS.EXPERT_FEATURING_CHANGED]: {
    featured: boolean;
    source: 'search' | 'list' | 'undo';
    pool_size_after?: number;
    distinct_id: string;
  };
}
