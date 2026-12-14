import { describe, it, expect } from 'vitest';
import type { BookableStepsStatus } from '@balo/shared/experts';
import {
  BOOKABLE_STEP_COPY,
  HELD_REASON,
  bookableBlockerHref,
  bookableSendBlockReason,
  calendarStepHint,
  formatPhoneForDisplay,
} from './bookable-steps';

function status(overrides: Partial<BookableStepsStatus>): BookableStepsStatus {
  return { bookable: false, missing: [], blockedBeyondSteps: null, ...overrides };
}

describe('bookableSendBlockReason', () => {
  it('is null when bookable', () => {
    expect(bookableSendBlockReason(status({ bookable: true }), true)).toBeNull();
  });

  it.each([
    [
      ['phone', 'calendar', 'availability'] as const,
      'Verify your mobile number to send',
      'Your teammate needs a verified mobile first',
    ],
    [
      ['calendar', 'availability'] as const,
      'Connect a calendar to send',
      'Your teammate needs a calendar connected first',
    ],
    [
      ['availability'] as const,
      'Set your weekly availability to send',
      'Your teammate needs weekly availability set first',
    ],
  ])('names the first missing step in order (%j)', (missing, first, third) => {
    expect(bookableSendBlockReason(status({ missing }), true)).toBe(first);
    expect(bookableSendBlockReason(status({ missing }), false)).toBe(third);
  });

  it('puts a missing step ahead of an incomplete profile', () => {
    expect(
      bookableSendBlockReason(
        status({ missing: ['calendar'], blockedBeyondSteps: 'profile' }),
        true
      )
    ).toBe('Connect a calendar to send');
  });

  it('names the profile when only it fails', () => {
    const profileOnly = status({ blockedBeyondSteps: 'profile' });
    expect(bookableSendBlockReason(profileOnly, true)).toBe('Finish your profile to send');
    expect(bookableSendBlockReason(profileOnly, false)).toBe(
      'Your teammate needs to finish their profile first'
    );
  });

  it("uses the held copy in the viewer's voice", () => {
    const held = status({ blockedBeyondSteps: 'held' });
    expect(bookableSendBlockReason(held, true)).toBe(
      'You can no longer send interest for this request.'
    );
    expect(bookableSendBlockReason(held, false)).toBe(
      'Your teammate can no longer send interest for this request.'
    );
  });

  it('falls back to the held copy when nothing is named but the expert is not bookable', () => {
    expect(bookableSendBlockReason(status({}), true)).toBe(HELD_REASON.first);
  });
});

describe('calendarStepHint', () => {
  it('names the company on the EOI surface', () => {
    expect(calendarStepHint('eoi', 'Northwind')).toBe(
      "Northwind books discovery calls from your interest, so Balo needs to know when you're free."
    );
  });

  it('keeps the return promise on the case surface only', () => {
    expect(calendarStepHint('case', 'Northwind')).toContain("You'll come straight back here.");
    expect(calendarStepHint('dashboard', 'Northwind')).toBe(
      "So Balo only offers times you're free."
    );
  });
});

describe('BOOKABLE_STEP_COPY', () => {
  it('has a done title and teammate copy for every step', () => {
    expect(Object.keys(BOOKABLE_STEP_COPY)).toEqual(['phone', 'calendar', 'availability']);
    expect(BOOKABLE_STEP_COPY.phone.doneTitle).toBe('Mobile verified');
    expect(BOOKABLE_STEP_COPY.phone.teammateTitle).toBe(
      'Your teammate needs to verify a mobile number'
    );
  });
});

describe('bookableBlockerHref', () => {
  it('points at the profile settings when the profile blocks Send', () => {
    expect(bookableBlockerHref(status({ blockedBeyondSteps: 'profile' }))).toBe(
      '/expert/settings?tab=profile&setup=profile'
    );
  });

  it.each([null, 'held'] as const)('is null when blocked by %s', (blockedBeyondSteps) => {
    expect(bookableBlockerHref(status({ blockedBeyondSteps }))).toBeNull();
  });
});

describe('formatPhoneForDisplay', () => {
  it('formats an E.164 number internationally', () => {
    expect(formatPhoneForDisplay('+61412345678')).toBe('+61 412 345 678');
  });

  it('falls back to the raw value when it does not parse', () => {
    expect(formatPhoneForDisplay('not-a-number')).toBe('not-a-number');
  });
});
