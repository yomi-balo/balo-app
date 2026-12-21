import type { TopupTaxPreview } from '@balo/shared/tax';
import type { SavedCard } from '@/components/billing/top-up/types';

/**
 * Wire types for the inline-funding actions (`read-booking-funding.ts`,
 * `save-booking-for-later.ts`). Kept in a SIBLING, non-`'use server'` module because a
 * `'use server'` module may export ONLY async functions (see `types.ts`).
 */

/** Which refusal the view is showing: no usable funding, planned consultations, or an open hold. */
export type BookingFundingArm = 'setup' | 'reserved' | 'hold';

export interface BookingFundingRequest {
  expertProfileId: string;
  slot: {
    startIso: string;
    endIso: string;
    durationMinutes: 15 | 30 | 45 | 60;
  };
  caseChoice: { kind: 'new'; companyId?: string } | { kind: 'existing'; engagementId: string };
  /**
   * The ring a callee is answering. The browser never names a meeting to exclude: the action
   * resolves this ring through the viewer's own party-scoped ring read and, only when the viewer is
   * the ring's callee awaiting the answer on the same case, excludes that ring's meeting from the
   * pre-flight. Any mismatch excludes nothing. Honoured only with `caseChoice.kind === 'existing'`.
   */
  ringId?: string;
}

/**
 * What the funding controls need: the card on file, and the stored top-up figures. The TOP-UP
 * method never touches the low-balance setting; Pay after switches it to `keep_going` and sends
 * `lowBalanceFigures` back unchanged.
 */
export interface BookingTopUpWallet {
  savedCard: SavedCard | null;
  lowBalanceFigures: {
    readonly topupReloadMinor: number;
    readonly topupThresholdMinor: number;
  };
}

/**
 * How the inline funding block ended a successful attempt. `card` is `null` for a new card: the
 * client never learns the brand or last4.
 */
export type FundedVia =
  | {
      readonly method: 'topup';
      readonly creditedMinor: number;
      readonly companyName: string | null;
    }
  | {
      readonly method: 'pay_after';
      readonly card: SavedCard | null;
      readonly companyName: string | null;
    };

/**
 * The read-only pre-flight's answer.
 *
 * ⚠ THE VIEW NEVER CARRIES A RATE, AN ESTIMATE, AN AVAILABLE FIGURE OR A RESERVED FIGURE. The only
 * money it names is the top-up the client would be asked to make: `topUpNeededMinor` (the figure
 * the refusal states, `null` on the setup arm and on a failed-heal hold) and `suggestedTopUpMinor`
 * (the amount that makes the booking pass, `null` for a viewer who cannot manage billing).
 * `wallet` and `firstTime` are read only for a billing manager of the active workspace company;
 * otherwise `wallet` is `null`.
 */
export type BookingFundingView =
  | { kind: 'clear' }
  | { kind: 'unavailable' }
  | {
      kind: 'refused';
      arm: BookingFundingArm;
      canManageBilling: boolean;
      company: { id: string; name: string | null; isActive: boolean };
      firstTime: boolean;
      topUpNeededMinor: number | null;
      reservedBookingCount: number | null;
      suggestedTopUpMinor: number | null;
      wallet: BookingTopUpWallet | null;
      /**
       * BAL-714 — the tax an inline top-up would carry. Read only for a billing manager of the
       * active company (the one audience that can pay here); `unavailable` for everyone else,
       * who never sees Pay.
       */
      tax: TopupTaxPreview;
    };

export type SaveBookingForLaterResult =
  | { ok: true }
  | { ok: false; reason: 'not_refused' | 'refused' | 'failed' };
