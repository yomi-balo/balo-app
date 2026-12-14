/**
 * BAL-705 — message-first cases: a client messages an expert from their profile and the first
 * message opens a case. Two families live here, and they must never cross:
 *
 * - `CASE_MESSAGING_EVENTS` is the CLIENT family: the composer opening and the Send that
 *   succeeded. It joins `AllEvents` and the client barrels, never `ServerEvents`.
 * - `CASE_MESSAGING_SERVER_EVENTS` is SERVER-ONLY: the case being opened and the expert's first
 *   reply are facts the server decided, and the browser must not assert them. It joins
 *   `ServerEvents` and `server/index.ts`. It MUST NOT be added to `AllEvents` or to the
 *   `apps/web/src/test/setup.mocks.ts` client analytics mock.
 *
 * ⚠ REGISTRATION IS FIVE FILES per family: this one, `events/index.ts`, `types.ts`, the matching
 * barrel (`server/index.ts` / `client/index.ts`) and, for the server family, the `apps/web`
 * `lib/analytics/server.ts` allowlist.
 *
 * ⚠ NO PII, NO MESSAGE CONTENT. Ids, flags and one duration. `distinct_id` is the CLIENT's user
 * id on `case_opened_by_message` and the REPLYING expert-side user's id on `case_first_expert_reply`.
 */

/** Where the composer was opened from: the profile, a search card, or the paused-expert card. */
export type ExpertMessageComposerSource = 'profile' | 'search' | 'paused';

export const CASE_MESSAGING_EVENTS = {
  /** The message composer opened. Fires on every open, including a re-open after a close. */
  EXPERT_MESSAGE_COMPOSER_OPENED: 'expert_message_composer_opened',
  /** The server accepted the first message and the client is on their new case. */
  CASE_MESSAGE_SENT_FIRST: 'case_message_sent_first',
} as const;

export interface CaseMessagingEventMap {
  [CASE_MESSAGING_EVENTS.EXPERT_MESSAGE_COMPOSER_OPENED]: {
    expert_id: string;
    source: ExpertMessageComposerSource;
  };
  [CASE_MESSAGING_EVENTS.CASE_MESSAGE_SENT_FIRST]: {
    expert_id: string;
    /** Whether the expert could be booked at the time of sending. */
    bookable: boolean;
  };
}

export const CASE_MESSAGING_SERVER_EVENTS = {
  /** A case was opened by a first message. Fires once per case, after the commit. */
  CASE_OPENED_BY_MESSAGE: 'case_opened_by_message',
  /** The expert side's first reply ended the case's awaiting-reply state. */
  CASE_FIRST_EXPERT_REPLY: 'case_first_expert_reply',
} as const;

export interface CaseMessagingServerEventMap {
  [CASE_MESSAGING_SERVER_EVENTS.CASE_OPENED_BY_MESSAGE]: {
    expert_id: string;
    company_id: string;
    expert_signed_in: boolean;
    engagement_id: string;
    distinct_id: string;
  };
  [CASE_MESSAGING_SERVER_EVENTS.CASE_FIRST_EXPERT_REPLY]: {
    /** Whole minutes from the client's first message to this reply. */
    minutes_to_reply: number;
    /** Whether the expert had signed in to the new Balo before the client's message arrived. */
    expert_signed_in: boolean;
    engagement_id: string;
    distinct_id: string;
  };
}
