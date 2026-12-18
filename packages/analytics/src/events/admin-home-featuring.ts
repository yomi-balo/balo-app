// Balo staff putting an expert in, or taking them out of, the pool the marketing home picks its
// featured experts from. Server-only and staff-only — the outcome is decided in the write.
// Fired by apps/web AFTER the write, and only when the state actually changed. No expert id,
// name or username goes in the properties; `distinct_id` is the acting staff user, required by
// `trackServer`.
export const ADMIN_HOME_FEATURING_SERVER_EVENTS = {
  EXPERT_FEATURING_CHANGED: 'admin_home_featured_expert_changed',
} as const;

export interface AdminHomeFeaturingServerEventMap {
  [ADMIN_HOME_FEATURING_SERVER_EVENTS.EXPERT_FEATURING_CHANGED]: {
    featured: boolean;
    distinct_id: string;
  };
}
