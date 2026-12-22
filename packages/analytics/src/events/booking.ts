/**
 * BAL-400 — case-booking flow CLIENT analytics.
 *
 * ⚠ REGISTRATION IS SIX FILES FOR THE CLIENT FAMILY, NOT CLAUDE.md's THREE (memory
 * `reference_analytics_registration_is_five_files`, and this family needs one more than that):
 *   1. this file
 *   2. `packages/analytics/src/events/index.ts` — re-export
 *   3. `packages/analytics/src/types.ts` — `& BookingEventMap` on `AllEvents`
 *   4. `packages/analytics/src/client/index.ts` — re-export (else `apps/web` cannot import it)
 *   5. `apps/web/src/lib/analytics/index.ts` — re-export in the web client barrel
 *   6. `apps/web/src/test/setup.ts` — the `vi.mock('@/lib/analytics', …)` export list, else
 *      every booking component test throws on an undefined constant
 *
 * BAL-478 ADDS THE FIRST `BOOKING_SERVER_EVENTS` — see below. That family's registration is a
 * DIFFERENT five files (§8 of the BAL-478 plan), not these six: it joins `ServerEvents`, never
 * `AllEvents`.
 */

export const BOOKING_EVENTS = {
  FLOW_OPENED: 'booking_flow_opened',
  CONFIRM_VIEWED: 'booking_confirm_viewed',
  CASE_CHOICE_SHOWN: 'booking_case_choice_shown',
  ATTACHED_TO_CASE: 'booking_attached_to_case',
  COMPANY_SELECTION_SHOWN: 'booking_company_selection_shown',
  GUESTS_INVITED: 'booking_guests_invited',
  /**
   * ⚠ NOT `booking_case_booked` — `case_booked` is the funnel's terminal event and reads as a
   * noun-first outcome, matching the design's own naming rather than the
   * `{feature}_{noun}_{past_tense_verb}` convention the other seven follow.
   */
  CASE_BOOKED: 'case_booked',
  ABANDONED: 'booking_abandoned',
  /** BAL-409 — fired from `reschedule-dialog.tsx` after the Server Action returns `ok`. */
  RESCHEDULED: 'booking_rescheduled',
  /** BAL-410 — fired from `cancel-consultation-dialog.tsx` after the Server Action returns `ok`. */
  CANCELLED: 'booking_cancelled',
  /** BAL-410 — the dialog was opened and dismissed without a successful cancel. */
  CANCEL_ABANDONED: 'booking_cancel_abandoned',
  /** BAL-411 — the expert published a proposal. Fired from the propose dialog on `ok`. */
  RESCHEDULE_PROPOSED: 'reschedule_proposed',
  /**
   * BAL-411 — the proposal reached a terminal state by SOMEONE'S ACTION (accept / decline /
   * withdraw). ⚠ NO `'expired'` outcome — see `deriveRescheduleProposalState`'s docblock:
   * expiry is derived in PostHog as `reschedule_proposed` minus a matching answer, never fired
   * as its own event.
   */
  RESCHEDULE_PROPOSAL_ANSWERED: 'reschedule_proposal_answered',
  /** BAL-411 — the accepted option was gone at re-validation (409 `window_not_available`). */
  RESCHEDULE_PROPOSAL_SLOT_LOST: 'reschedule_proposal_slot_lost',
  /**
   * The viewer's credential was dead when they tried to book, so the flow showed the
   * re-authenticate panel instead of a booking.
   *
   * ⚠ NOT AN ABANDON AND NOT A FAILURE — the user did nothing wrong and the platform did not
   * refuse them, so counting it under either would poison both rates. It is the only signal
   * that says how often silent token-refresh loss actually reaches a real user, which is
   * otherwise invisible: the pre-flight arm never sends a request for the API to log.
   */
  SESSION_EXPIRED: 'booking_session_expired',
  /**
   * The Review & confirm step rendered the inline funding block (a top-up, or Save and finish
   * later for a member). Fires once per shown block, never on a pre-flight that came back clear.
   */
  FUNDING_SHOWN: 'booking_funding_shown',
  /** The inline top-up was credited and the booking went on to submit. */
  FUNDED: 'booking_funded',
  /**
   * The inline top-up did not end in a booked consultation: it was never credited, or it was
   * credited and the booking that followed did not land (`reason: 'booking_failed'`).
   */
  FUNDING_FAILED: 'booking_funding_failed',
  /** The viewer switched the inline funding method (the default selection fires nothing). */
  FUNDING_METHOD_SELECTED: 'booking_funding_method_selected',
  /** A member without billing rights saved the draft and left it for a billing admin. */
  SAVED_FOR_LATER: 'booking_saved_for_later',
} as const;

/** Which funding situation the inline block is resolving. */
export type BookingFundingArmProperty = 'setup' | 'reserved' | 'hold';

/** Which way the inline block funds the booking: a top-up now, or a card charged after the call. */
export type BookingFundingMethodProperty = 'topup' | 'pay_after';

/**
 * Why an inline funding attempt did not end in a booked consultation.
 *
 *  · `declined`       — the card was refused.
 *  · `auth_failed`    — the card challenge (3DS) did not complete.
 *  · `credit_timeout` — the charge went through but the credit had not landed when polling stopped.
 *  · `booking_failed` — the credit landed, but the booking that followed was refused or failed.
 *  · `setup_failed`   — Pay after: the card could not be set up for charging after the call.
 *  · `mandate_timeout` — Pay after: the card was set up but the mandate had not turned active when polling stopped.
 *  · `settlement_outstanding` — Pay after: a consultation is live on the card on file, so a new card was refused.
 *  · `error`          — anything else, including outcomes that are ambiguous about the charge.
 */
export type BookingFundingFailureReason =
  | 'declined'
  | 'auth_failed'
  | 'credit_timeout'
  | 'booking_failed'
  | 'setup_failed'
  | 'mandate_timeout'
  | 'settlement_outstanding'
  | 'error';

/**
 * WHERE the credential was found dead, which decides what the user loses.
 *
 * · `preflight` — caught before any write. Nothing exists; re-authenticating resumes cleanly.
 * · `mid_submit` — the case row was already written and the meeting hop got the 401, so a case
 *   now exists with no consultation on it. A rising share here is a different (and worse) bug
 *   from a rising share of `preflight`.
 */
export type BookingSessionExpiryStage = 'preflight' | 'mid_submit';

/** BAL-411 — who answered a reschedule proposal. Deliberately excludes `'expired'` (lazy, never fired). */
export type RescheduleProposalOutcome = 'accepted' | 'declined' | 'withdrawn';

/** Where the booking wrapper was opened from (D4a's four entry points, minus "book again" being its own source). */
/**
 * Where a booking was initiated from. `home_spotlight` (BAL-493) is the marketing home's
 * expert spotlight — deliberately DISTINCT from `search`, so front-page demand is not
 * counted as search-originated in the funnel.
 */
export type BookingSource =
  | 'profile'
  | 'search'
  | 'case_quick_pick'
  | 'book_again'
  /** The case surface's nudge "Book a consultation" CTA, booking in-page for a paused expert. */
  | 'case_nudge'
  | 'home_spotlight'
  /**
   * BAL-616 — the request page's "Book a call" on a not-selected thread or a closed request,
   * which routes to the expert's profile booking (`?book=1&src=request_thread`).
   */
  | 'request_thread'
  /** BAL-651 — the call-now confirm's "Book a time", which opens the case's in-page booking. */
  | 'call_now'
  /** BAL-707 — the "You can now book a call" notice's link (`?book=1&src=bookable_notice`). */
  | 'bookable_notice';

/** Whether the confirm step renders the case chooser or a FIXED case (D4a #3). */
export type BookingEntryMode = 'chooser' | 'fixed_case';

/** Where the wrapper was when it closed without completing a booking. */
export type BookingAbandonStep = 'pick_time' | 'confirm' | 'error';

export interface BookingEventMap {
  [BOOKING_EVENTS.FLOW_OPENED]: {
    expert_id: string;
    source: BookingSource;
  };
  [BOOKING_EVENTS.CONFIRM_VIEWED]: {
    expert_id: string;
    entry_mode: BookingEntryMode;
  };
  [BOOKING_EVENTS.CASE_CHOICE_SHOWN]: {
    open_case_count: number;
  };
  [BOOKING_EVENTS.ATTACHED_TO_CASE]: {
    existing_consultation_count: number;
  };
  [BOOKING_EVENTS.COMPANY_SELECTION_SHOWN]: {
    eligible_count: number;
  };
  [BOOKING_EVENTS.GUESTS_INVITED]: {
    count: number;
    /**
     * ⚠ A CLIENT-SIDE ESTIMATE for funnel purposes only. The AUTHORITATIVE `access_scope` is
     * computed and stored by `inviteGuests` at invite time (ADR-1038) — this property never
     * gates anything, it only annotates the funnel.
     */
    same_domain_count: number;
  };
  [BOOKING_EVENTS.CASE_BOOKED]: {
    expert_id: string;
    duration_minutes: number;
    products_count: number;
    has_description: boolean;
    guest_count: number;
    is_new_case: boolean;
    provisioned: boolean;
  };
  [BOOKING_EVENTS.ABANDONED]: {
    expert_id: string;
    step: BookingAbandonStep;
  };
  [BOOKING_EVENTS.RESCHEDULED]: {
    /** `'client'` (BAL-409, client-initiated) or `'expert'` (BAL-411, accept of a proposal). */
    initiated_by: 'client' | 'expert';
    hours_before_start: number;
    /** Where the move was opened from: the nudge, a row's kebab menu, or a proposal card's accept. */
    source: 'nudge' | 'row' | 'proposal';
  };
  [BOOKING_EVENTS.CANCELLED]: {
    /**
     * WHICH AXIS AUTHORIZED IT — taken verbatim from the API's `initiatedBy`, never re-derived
     * client-side, so the funnel and the audit row cannot disagree about who cancelled.
     */
    initiated_by: 'client' | 'expert' | 'admin';
    /**
     * ⚠⚠ THE v2-CUTOFF DECISION INPUT — the ticket says so in as many words: "`hours_before_start`
     * IS THE NUMBER THAT DECIDES WHETHER v2 NEEDS A CUTOFF". Notice given: `now` → the meeting's
     * EXISTING `scheduledStart`, computed exactly as `reschedule-dialog.tsx` does for
     * `booking_rescheduled`.
     *
     * ⚠ IT CAN BE NEGATIVE, AND A NEGATIVE IS NOT BAD DATA. `resolveCancelRefusal` reads no clock
     * (BAL-410 D5), so a `scheduled` meeting whose start has passed but which NOBODY JOINED is
     * still cancellable. A negative value means "cancelled after the scheduled start, with no
     * presence" — which is the honest outcome there, because with no presence there is no
     * no-show to settle. The cutoff analysis must treat it that way rather than filtering it out.
     */
    hours_before_start: number;
    /** The case surface's single nudge, or a per-row kebab menu. */
    source: 'nudge' | 'row';
  };
  [BOOKING_EVENTS.CANCEL_ABANDONED]: {
    /** Which move button the viewer left through, or `null` for a plain dismiss (Keep it / ESC)
     *  with no divert. Clicking a move button only reaches this far — `booking_rescheduled` is
     *  the one that counts a completed save. */
    diverted_to: 'reschedule' | 'propose' | null;
  };
  [BOOKING_EVENTS.RESCHEDULE_PROPOSED]: {
    proposal_id: string;
    /** 1–3 — `RESCHEDULE_PROPOSAL_MAX_OPTIONS` in `@balo/shared/meetings`. */
    option_count: number;
    hours_before_start: number;
  };
  [BOOKING_EVENTS.RESCHEDULE_PROPOSAL_ANSWERED]: {
    proposal_id: string;
    outcome: RescheduleProposalOutcome;
    hours_to_respond: number;
    option_count: number;
  };
  [BOOKING_EVENTS.RESCHEDULE_PROPOSAL_SLOT_LOST]: {
    proposal_id: string;
    option_count: number;
  };
  [BOOKING_EVENTS.SESSION_EXPIRED]: {
    expert_id: string;
    stage: BookingSessionExpiryStage;
  };
  [BOOKING_EVENTS.FUNDING_SHOWN]: {
    arm: BookingFundingArmProperty;
    can_manage_billing: boolean;
  };
  [BOOKING_EVENTS.FUNDED]: {
    method: BookingFundingMethodProperty;
    saved_card: boolean;
  };
  [BOOKING_EVENTS.FUNDING_METHOD_SELECTED]: {
    method: BookingFundingMethodProperty;
  };
  [BOOKING_EVENTS.FUNDING_FAILED]: {
    reason: BookingFundingFailureReason;
  };
  [BOOKING_EVENTS.SAVED_FOR_LATER]: Record<string, never>;
}

/** BAL-478 — the booking flow's first SERVER event. Emitted by `enforceBookingFunding`. */
export const BOOKING_SERVER_EVENTS = {
  /**
   * A Case booking was refused before any write because neither funding arm held.
   *
   * ⚠ COUNTS ATTEMPTS, NOT DISTINCT BLOCKED BOOKERS (fix round 2 NB). The billing-admin EMAIL
   * is hour-bucketed (`booking-funding:{companyId}:{userId}:{hourBucket}`), but this event
   * fires on EVERY refused submit — a booker retrying the same doomed booking five times in a
   * minute emits five events. The existing/replay arms also never touch the case-create rate
   * limit (`enforceCaseCreateRateLimit`), which only bounds the NEW-case path. A dashboard
   * answering "how many bookers hit this?" must dedupe on `(distinct_id, hour bucket)`, not
   * count raw events.
   */
  FUNDING_BLOCKED: 'booking_funding_blocked',
} as const;

/**
 * WHICH refusal it was — separates "never transacted" from "lapsed card / drained balance".
 * BAL-474 (ADR-1040 Amendment 7 §H) added `account_on_hold` (D6.1's brake: an open receivable)
 * and `reserved_by_upcoming` (D6.5's check-time reservation). The tuple is the source; the union is
 * DERIVED from it so a test can pin the exact set.
 */
export const BOOKING_FUNDING_BLOCK_REASONS = [
  'no_wallet',
  'no_mandate_insufficient_balance',
  'account_on_hold',
  'reserved_by_upcoming',
] as const;

export type BookingFundingBlockReason = (typeof BOOKING_FUNDING_BLOCK_REASONS)[number];

export interface BookingServerEventMap {
  [BOOKING_SERVER_EVENTS.FUNDING_BLOCKED]: {
    expert_id: string;
    reason: BookingFundingBlockReason;
    /** True ⇒ the panel offered the self-serve route; false ⇒ only the billing-admin fan-out. */
    can_manage_billing: boolean;
    /** The slot's declared duration — the estimate's minutes input. */
    duration_minutes: number;
    /**
     * BAL-474 — `reserved_by_upcoming` only: how many planned consultations set credit aside. A
     * COUNT, never money (BAL-478 REV-2: no money figure on this event).
     */
    reserved_booking_count?: number;
    distinct_id: string;
  };
}
