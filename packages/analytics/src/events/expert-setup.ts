import type {
  BookableStepKey,
  BookableStepsSurface,
  ExpertChecklistItemKey,
  ExpertLiveState,
  ExpertSearchabilitySource,
  ExpertSearchabilityTrigger,
  LiveStatusAction,
} from '@balo/shared/experts';

export const EXPERT_SETUP_EVENTS = {
  SETUP_STEP_COMPLETED: 'expert_setup_step_completed',
  SETUP_ALL_COMPLETE: 'expert_setup_all_complete',
  LIVE_STATUS_OPENED: 'expert_live_status_opened',
  LIVE_STATUS_ACTION: 'expert_live_status_action',
  BOOKABLE_STEPS_SHOWN: 'bookable_steps_shown',
} as const;

export interface ExpertSetupEventMap {
  [EXPERT_SETUP_EVENTS.SETUP_STEP_COMPLETED]: {
    step: string;
    step_number: number;
    completed_count: number;
    total: 6;
  };
  [EXPERT_SETUP_EVENTS.SETUP_ALL_COMPLETE]: Record<string, never>;
  [EXPERT_SETUP_EVENTS.LIVE_STATUS_OPENED]: { state: ExpertLiveState };
  [EXPERT_SETUP_EVENTS.LIVE_STATUS_ACTION]: {
    state: ExpertLiveState;
    action: LiveStatusAction;
  };
  /** BAL-706 — the "Before you send" steps block first rendered with something still missing. */
  [EXPERT_SETUP_EVENTS.BOOKABLE_STEPS_SHOWN]: {
    surface: BookableStepsSurface;
    missing: BookableStepKey[];
  };
}

/**
 * BAL-414 (D7) — `expert_profiles.searchable` now derives from the six-item checklist in BOTH
 * directions, from BOTH a server context (the API credential-break/repair triggers) and the
 * web dashboard read path (an `import 'server-only'` RSC function — `track()` is unusable
 * there). SERVER-ONLY by construction: no client event, no `AllEvents` entry.
 *
 * `failing_items` is required-and-empty rather than optional-when-searchable, so the payload
 * shape stays constant — that is what the exact-key-set guard in `expert-setup.test.ts` checks.
 */
export const EXPERT_SETUP_SERVER_EVENTS = {
  SEARCHABILITY_CHANGED: 'expert_searchability_changed',
  BOOKABILITY_CHANGED: 'expert_bookability_changed',
  LIVE_CELEBRATION_VIEWED: 'expert_live_celebration_viewed',
  /** BAL-707 — waiting clients were told an expert can now be booked on their case. */
  BOOKABLE_NOTICE_SENT: 'expert_bookable_notice_sent',
} as const;

export interface ExpertSetupServerEventMap {
  [EXPERT_SETUP_SERVER_EVENTS.SEARCHABILITY_CHANGED]: {
    expert_id: string;
    searchable: boolean;
    trigger: ExpertSearchabilityTrigger;
    failing_items: ExpertChecklistItemKey[];
    previous_state: boolean;
    distinct_id: string;
  };
  [EXPERT_SETUP_SERVER_EVENTS.BOOKABILITY_CHANGED]: {
    expert_id: string;
    bookable: boolean;
    previous_state: boolean;
    failing_items: ExpertChecklistItemKey[];
    source: ExpertSearchabilitySource;
    distinct_id: string;
  };
  [EXPERT_SETUP_SERVER_EVENTS.LIVE_CELEBRATION_VIEWED]: {
    expert_id: string;
    distinct_id: string;
  };
  [EXPERT_SETUP_SERVER_EVENTS.BOOKABLE_NOTICE_SENT]: {
    expert_id: string;
    case_count: number;
    reason: 'missed_call' | 'opened_by_message';
    distinct_id: string;
  };
}
