import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  BOOKING_EVENTS,
  BOOKING_FUNDING_BLOCK_REASONS,
  type BookingEventMap,
  type BookingFundingFailureReason,
  type BookingFundingMethodProperty,
  type BookingSource,
} from './booking';

describe('BOOKING_EVENTS', () => {
  it('exposes exactly the booking CLIENT events (guards against accidental drift)', () => {
    expect(Object.keys(BOOKING_EVENTS).sort((a, b) => a.localeCompare(b))).toEqual([
      'ABANDONED',
      'ATTACHED_TO_CASE',
      'CANCEL_ABANDONED',
      'CANCELLED',
      'CASE_BOOKED',
      'CASE_CHOICE_SHOWN',
      'COMPANY_SELECTION_SHOWN',
      'CONFIRM_VIEWED',
      'FLOW_OPENED',
      'FUNDED',
      'FUNDING_FAILED',
      'FUNDING_METHOD_SELECTED',
      'FUNDING_SHOWN',
      'GUESTS_INVITED',
      'RESCHEDULE_PROPOSAL_ANSWERED',
      'RESCHEDULE_PROPOSAL_SLOT_LOST',
      'RESCHEDULE_PROPOSED',
      'RESCHEDULED',
      'SAVED_FOR_LATER',
      'SESSION_EXPIRED',
    ]);
  });

  it('maps every constant to its exact snake_case wire value', () => {
    expect(BOOKING_EVENTS.FLOW_OPENED).toBe('booking_flow_opened');
    expect(BOOKING_EVENTS.CONFIRM_VIEWED).toBe('booking_confirm_viewed');
    expect(BOOKING_EVENTS.CASE_CHOICE_SHOWN).toBe('booking_case_choice_shown');
    expect(BOOKING_EVENTS.ATTACHED_TO_CASE).toBe('booking_attached_to_case');
    expect(BOOKING_EVENTS.COMPANY_SELECTION_SHOWN).toBe('booking_company_selection_shown');
    expect(BOOKING_EVENTS.GUESTS_INVITED).toBe('booking_guests_invited');
    expect(BOOKING_EVENTS.CASE_BOOKED).toBe('case_booked');
    expect(BOOKING_EVENTS.ABANDONED).toBe('booking_abandoned');
    expect(BOOKING_EVENTS.RESCHEDULED).toBe('booking_rescheduled');
    expect(BOOKING_EVENTS.CANCELLED).toBe('booking_cancelled');
    expect(BOOKING_EVENTS.CANCEL_ABANDONED).toBe('booking_cancel_abandoned');
    expect(BOOKING_EVENTS.SESSION_EXPIRED).toBe('booking_session_expired');
    expect(BOOKING_EVENTS.RESCHEDULE_PROPOSED).toBe('reschedule_proposed');
    expect(BOOKING_EVENTS.RESCHEDULE_PROPOSAL_ANSWERED).toBe('reschedule_proposal_answered');
    expect(BOOKING_EVENTS.RESCHEDULE_PROPOSAL_SLOT_LOST).toBe('reschedule_proposal_slot_lost');
    expect(BOOKING_EVENTS.FUNDING_SHOWN).toBe('booking_funding_shown');
    expect(BOOKING_EVENTS.FUNDED).toBe('booking_funded');
    expect(BOOKING_EVENTS.FUNDING_FAILED).toBe('booking_funding_failed');
    expect(BOOKING_EVENTS.FUNDING_METHOD_SELECTED).toBe('booking_funding_method_selected');
    expect(BOOKING_EVENTS.SAVED_FOR_LATER).toBe('booking_saved_for_later');
  });

  it('uses snake_case event values throughout', () => {
    for (const value of Object.values(BOOKING_EVENTS)) {
      expect(value).toMatch(/^[a-z0-9]+(_[a-z0-9]+)*$/);
    }
  });
});

describe('BOOKING_FUNDING_BLOCK_REASONS', () => {
  it('is exactly the four refusal reasons (BAL-474 added the hold and the reservation)', () => {
    expect([...BOOKING_FUNDING_BLOCK_REASONS].sort((a, b) => a.localeCompare(b))).toEqual([
      'account_on_hold',
      'no_mandate_insufficient_balance',
      'no_wallet',
      'reserved_by_upcoming',
    ]);
  });

  it('uses snake_case values', () => {
    for (const value of BOOKING_FUNDING_BLOCK_REASONS) {
      expect(value).toMatch(/^[a-z0-9]+(_[a-z0-9]+)*$/);
    }
  });
});

describe('BookingFundingFailureReason', () => {
  it('names every way an inline funding attempt can end without a booked consultation', () => {
    expectTypeOf<
      | 'declined'
      | 'auth_failed'
      | 'credit_timeout'
      | 'booking_failed'
      | 'setup_failed'
      | 'mandate_timeout'
      | 'settlement_outstanding'
      | 'error'
    >().toEqualTypeOf<BookingFundingFailureReason>();
    expectTypeOf<
      BookingEventMap[typeof BOOKING_EVENTS.FUNDING_FAILED]['reason']
    >().toEqualTypeOf<BookingFundingFailureReason>();
  });
});

describe('BookingFundingMethodProperty', () => {
  it('is the funded and method-selected method vocabulary', () => {
    expectTypeOf<'topup' | 'pay_after'>().toEqualTypeOf<BookingFundingMethodProperty>();
    expectTypeOf<
      BookingEventMap[typeof BOOKING_EVENTS.FUNDED]['method']
    >().toEqualTypeOf<BookingFundingMethodProperty>();
    expectTypeOf<
      BookingEventMap[typeof BOOKING_EVENTS.FUNDING_METHOD_SELECTED]['method']
    >().toEqualTypeOf<BookingFundingMethodProperty>();
  });
});

describe('BookingSource', () => {
  it('is exactly the booking entry points, including the request thread (BAL-616) and Call now (BAL-651)', () => {
    expectTypeOf<
      | 'profile'
      | 'search'
      | 'case_quick_pick'
      | 'book_again'
      | 'case_nudge'
      | 'home_spotlight'
      | 'request_thread'
      | 'call_now'
      | 'bookable_notice'
    >().toEqualTypeOf<BookingSource>();
    expectTypeOf<
      BookingEventMap[typeof BOOKING_EVENTS.FLOW_OPENED]['source']
    >().toEqualTypeOf<BookingSource>();
  });
});
