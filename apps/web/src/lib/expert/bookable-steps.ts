import { parsePhoneNumber } from 'libphonenumber-js/min';
import type {
  BookableStepKey,
  BookableStepsStatus,
  BookableStepsSurface,
} from '@balo/shared/experts';
import { expertSettingsHrefFor } from '@/lib/constants/expert-checklist';

/**
 * BAL-706 — what the "Before you send" steps block renders from. The status is the live
 * derivation; the two extra fields say who is looking and which number to offer in the field.
 */
export interface BookableStepsView extends BookableStepsStatus {
  /** The viewer is the expert whose steps these are. `false` for a covering agency admin. */
  readonly viewerIsExpert: boolean;
  /** The saved but unverified number, E.164. `null` unless the viewer owns the profile. */
  readonly unverifiedPhone: string | null;
}

const STEP_REASONS: Record<BookableStepKey, { first: string; third: string }> = {
  phone: {
    first: 'Verify your mobile number to send',
    third: 'Your teammate needs a verified mobile first',
  },
  calendar: {
    first: 'Connect a calendar to send',
    third: 'Your teammate needs a calendar connected first',
  },
  availability: {
    first: 'Set your weekly availability to send',
    third: 'Your teammate needs weekly availability set first',
  },
};

const PROFILE_REASON = {
  first: 'Finish your profile to send',
  third: 'Your teammate needs to finish their profile first',
} as const;

export const HELD_REASON = 'You can no longer send interest for this request.';

/**
 * Why Send is unavailable, or `null` when the expert is bookable. The first failing step wins, in
 * step order, then the profile, then a held (deleted or departed) expert. `firstPerson` is false
 * when the viewer is a covering agency admin acting for a teammate.
 */
export function bookableSendBlockReason(
  status: BookableStepsStatus,
  firstPerson: boolean
): string | null {
  if (status.bookable) return null;
  const voice = firstPerson ? 'first' : 'third';

  const [firstMissing] = status.missing;
  if (firstMissing !== undefined) return STEP_REASONS[firstMissing][voice];
  if (status.blockedBeyondSteps === 'profile') return PROFILE_REASON[voice];
  return HELD_REASON;
}

export const BOOKABLE_STEP_COPY: Record<
  BookableStepKey,
  { title: string; teammateTitle: string; teammateHint: string; doneTitle: string }
> = {
  phone: {
    title: 'Verify your mobile number',
    teammateTitle: 'Your teammate needs to verify a mobile number',
    teammateHint: 'They can do it in Expert Settings → Profile.',
    doneTitle: 'Mobile verified',
  },
  calendar: {
    title: 'Connect a calendar',
    teammateTitle: 'Your teammate needs to connect a calendar',
    teammateHint: 'They can do it in Expert Settings → Schedule.',
    doneTitle: 'Calendar connected',
  },
  availability: {
    title: 'Set your weekly availability',
    teammateTitle: 'Your teammate needs to set their weekly availability',
    teammateHint: 'They can do it in Expert Settings → Schedule.',
    doneTitle: 'Weekly availability set',
  },
};

export const PHONE_STEP_HINT = "We'll text you when a client is waiting in your call room.";
export const AVAILABILITY_STEP_HINT = 'Choose the hours clients can book you.';

/** The calendar row's sub-line, which depends on where the steps block is mounted. */
export function calendarStepHint(surface: BookableStepsSurface, companyName: string): string {
  switch (surface) {
    case 'eoi':
      return `${companyName} books discovery calls from your interest, so Balo needs to know when you're free.`;
    case 'case':
      return "So Balo only offers times you're free. You'll come straight back here.";
    case 'settings':
      return "So Balo only offers times you're free.";
  }
}

/** Shown under the calendar buttons on the EOI card only, where an unsent draft is at stake. */
export const EOI_CALENDAR_DRAFT_NOTE = "Your draft is kept. You'll come straight back here.";

/**
 * Where an expert finishes the profile when that is what blocks Send, or `null` when nothing in
 * Settings can unblock it (bookable, only steps remain, or the expert is held).
 */
export function bookableBlockerHref(status: BookableStepsStatus): string | null {
  return status.blockedBeyondSteps === 'profile' ? expertSettingsHrefFor('profile') : null;
}

/** An E.164 number as "+61 412 345 678"; the raw string when it does not parse. */
export function formatPhoneForDisplay(e164: string): string {
  try {
    return parsePhoneNumber(e164).formatInternational();
  } catch {
    return e164;
  }
}
