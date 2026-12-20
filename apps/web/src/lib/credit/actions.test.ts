import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

vi.mock('server-only', () => ({}));

const mockEnsureForCompany = vi.fn();
const mockFindByCompanyId = vi.fn();
const mockUpdateConfig = vi.fn();
const mockValidate = vi.fn();
const mockFindByIdempotencyKey = vi.fn();
const mockHasActiveSessionForWallet = vi.fn();
const mockFindNameById = vi.fn();
vi.mock('@balo/db', () => ({
  db: {},
  companiesRepository: {
    findNameById: (...a: unknown[]) => mockFindNameById(...a),
  },
  creditWalletsRepository: {
    ensureForCompany: (...a: unknown[]) => mockEnsureForCompany(...a),
    findByCompanyId: (...a: unknown[]) => mockFindByCompanyId(...a),
    updateConfig: (...a: unknown[]) => mockUpdateConfig(...a),
  },
  creditSessionsRepository: {
    hasActiveSessionForWallet: (...a: unknown[]) => mockHasActiveSessionForWallet(...a),
  },
  creditLedgerRepository: {
    findByIdempotencyKey: (...a: unknown[]) => mockFindByIdempotencyKey(...a),
  },
  promoRedemptionsRepository: {
    validate: (...a: unknown[]) => mockValidate(...a),
  },
  // The REAL derivation shape — a stub that returned a constant would let a key regression
  // (`manual_purchase:{piId}`) pass unnoticed, and that key is the whole terminal condition.
  deriveIdempotencyKey: (input: {
    reason: string;
    paymentIntentId?: string;
    walletId?: string;
    promoCodeId?: string;
  }) =>
    input.reason === 'promo'
      ? `promo:${input.walletId ?? ''}:${input.promoCodeId ?? ''}`
      : `${input.reason}:${input.paymentIntentId ?? ''}`,
}));

const mockRequireUser = vi.fn();
const mockGetCompanyContext = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  // The actions authenticate via requireOnboardedUser() (BAL-365 fail-closed gate); both
  // resolve the same session user, so one mock drives both.
  requireUser: (...a: unknown[]) => mockRequireUser(...a),
  requireOnboardedUser: (...a: unknown[]) => mockRequireUser(...a),
  getCompanyContext: (...a: unknown[]) => mockGetCompanyContext(...a),
}));

const mockHasCapability = vi.fn();
vi.mock('@/lib/authz', () => ({
  hasCapability: (...a: unknown[]) => mockHasCapability(...a),
  CAPABILITIES: { MANAGE_BILLING: 'manage_billing' },
}));

const mockLogError = vi.fn();
const mockLogWarn = vi.fn();
vi.mock('@/lib/logging', () => ({
  log: {
    error: (...a: unknown[]) => mockLogError(...a),
    warn: (...a: unknown[]) => mockLogWarn(...a),
    info: vi.fn(),
  },
}));

const mockPublish = vi.fn();
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mockPublish(...a),
}));

const mockCreatePurchaseIntent = vi.fn();
const mockCreateMandateSetupIntent = vi.fn();
const mockConfirmSavedCardMandate = vi.fn();
const mockDetachSavedCardPaymentMethod = vi.fn();
const mockSetCompanyBillingEmail = vi.fn();

/**
 * A stand-in for the real error class. `vi.hoisted` because the `vi.mock` factory below is
 * hoisted above every top-level declaration — and the action's failure mapping is
 * `instanceof`-based, so the SUT and the test must share ONE class identity.
 */
const { TestCreditApiError } = vi.hoisted(() => ({
  TestCreditApiError: class TestCreditApiError extends Error {
    constructor(
      message: string,
      public readonly status?: number,
      public readonly body?: {
        outcome?: string;
        error?: string;
        code?: string | null;
        topUpNeededMinor?: number;
        reservedBookingCount?: number;
      }
    ) {
      super(message);
      this.name = 'CreditApiError';
    }
  },
}));

vi.mock('./api-client', () => ({
  createPurchaseIntent: (...a: unknown[]) => mockCreatePurchaseIntent(...a),
  createMandateSetupIntent: (...a: unknown[]) => mockCreateMandateSetupIntent(...a),
  confirmSavedCardMandate: (...a: unknown[]) => mockConfirmSavedCardMandate(...a),
  detachSavedCardPaymentMethod: (...a: unknown[]) => mockDetachSavedCardPaymentMethod(...a),
  setCompanyBillingEmail: (...a: unknown[]) => mockSetCompanyBillingEmail(...a),
  CreditApiError: TestCreditApiError,
}));

import {
  startPurchaseAction,
  validatePromoAction,
  saveLowBalanceConfigAction,
  nudgeBillingAdminAction,
  getTopUpCreditStatusAction,
  armSavedCardMandateAction,
  startCardCaptureAction,
  getWalletMandateStatusAction,
  removeSavedCardAction,
  saveBillingEmailAction,
  type StartPurchaseInput,
  type SaveConfigResult,
} from './actions';
// BAL-528 — deliberately the REAL module, never mocked: the wiring these tests exercise is
// whether `requireBillingActor()` actually calls the real predicate, so mocking it away would
// prove nothing.
import { IMPERSONATION_REFUSAL_MESSAGE } from '@/lib/auth/impersonation';

const CLIENT_REQUEST_ID = '11111111-1111-4111-8111-111111111111';

function baseStartInput(overrides: Partial<StartPurchaseInput> = {}): StartPurchaseInput {
  return {
    amountMinor: 100_000,
    expectedTaxMinor: 10_000,
    clientRequestId: CLIENT_REQUEST_ID,
    config: { lowBalanceMode: 'keep_going', topupReloadMinor: 30_000, topupThresholdMinor: 5_000 },
    ...overrides,
  };
}

describe('credit actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUser.mockResolvedValue({ id: 'user-1' });
    mockGetCompanyContext.mockResolvedValue({ companyId: 'company-1' });
    mockHasCapability.mockResolvedValue(true);
    mockEnsureForCompany.mockResolvedValue({
      id: 'wallet-1',
      balanceMinor: 0,
      stripePaymentMethodId: null,
      // BAL-523/F3 — the schema default. Stated explicitly so the live-session disarm guard is
      // exercised against a REAL current mode, not `undefined`.
      lowBalanceMode: 'notify_only',
    });
    mockFindByCompanyId.mockResolvedValue({
      id: 'wallet-1',
      balanceMinor: 0,
      stripePaymentMethodId: null,
      lowBalanceMode: 'notify_only',
    });
    // BAL-524 — `persistLowBalanceConfig` now reads `.outcome` off `updateConfig`'s result.
    // Without this, mockUpdateConfig resolves `undefined` and every test in this suite reds
    // with a confusing error that looks like unrelated logic is broken.
    mockUpdateConfig.mockResolvedValue({ outcome: 'written', wallet: { id: 'wallet-1' } });
    mockFindByIdempotencyKey.mockResolvedValue(undefined);
    mockHasActiveSessionForWallet.mockResolvedValue(false);
    mockCreatePurchaseIntent.mockResolvedValue({
      outcome: 'needs_client_confirmation',
      clientSecret: 'pi_secret',
      paymentIntentId: 'pi_1',
    });
    mockCreateMandateSetupIntent.mockResolvedValue({
      clientSecret: 'seti_secret',
      setupIntentId: 'seti_new_card',
    });
    mockConfirmSavedCardMandate.mockResolvedValue({ status: 'succeeded', clientSecret: null });
    mockPublish.mockResolvedValue(undefined);
  });

  describe('startPurchaseAction', () => {
    it('gates on MANAGE_BILLING', async () => {
      mockHasCapability.mockResolvedValue(false);
      const res = await startPurchaseAction(baseStartInput());
      expect(res).toEqual({ ok: false, error: 'unauthorized' });
      expect(mockCreatePurchaseIntent).not.toHaveBeenCalled();
      // Provisioning is a WRITE — it must never run ahead of the capability gate.
      expect(mockEnsureForCompany).not.toHaveBeenCalled();
    });

    describe('card-swap guard', () => {
      const withCard = {
        id: 'wallet-1',
        balanceMinor: 0,
        stripePaymentMethodId: 'pm_1',
        lowBalanceMode: 'notify_only',
      };

      it('refuses a new card over a stored card during a live session, before any write', async () => {
        mockEnsureForCompany.mockResolvedValue(withCard);
        mockHasActiveSessionForWallet.mockResolvedValue(true);

        const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'new_card' }));

        expect(res).toEqual({ ok: false, error: 'card_change_refused' });
        expect(mockUpdateConfig).not.toHaveBeenCalled();
        expect(mockCreatePurchaseIntent).not.toHaveBeenCalled();
        expect(mockLogWarn).toHaveBeenCalledWith(
          'Card swap refused on purchase — consultation live on the stored card',
          expect.objectContaining({ walletId: 'wallet-1', companyId: 'company-1' })
        );
      });

      it('lets a FIRST card through during a live session', async () => {
        mockHasActiveSessionForWallet.mockResolvedValue(true);

        const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'new_card' }));

        expect(res).toMatchObject({ ok: true });
      });

      it('lets a saved card through during a live session', async () => {
        mockEnsureForCompany.mockResolvedValue(withCard);
        mockHasActiveSessionForWallet.mockResolvedValue(true);

        const res = await startPurchaseAction(
          baseStartInput({
            paymentMethodSource: 'saved_card',
            config: undefined,
            lowBalance: 'keep',
          })
        );

        expect(res).toMatchObject({ ok: true });
      });

      it('lets a new card through when no session is live', async () => {
        mockEnsureForCompany.mockResolvedValue(withCard);

        const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'new_card' }));

        expect(res).toMatchObject({ ok: true });
      });
    });

    it('rejects an out-of-range amount as invalid_input', async () => {
      const res = await startPurchaseAction(baseStartInput({ amountMinor: 1 }));
      expect(res).toEqual({ ok: false, error: 'invalid_input' });
    });

    it('PROVISIONS the wallet when the company has never held credit', async () => {
      // The regression this guards: a company with no `credit_wallets` row used to dead-end on
      // `no_wallet`, and since promo redemption was the only other path that creates one, a
      // client who never redeemed a code could never buy credit at all.
      mockEnsureForCompany.mockResolvedValue({ id: 'wallet-new', balanceMinor: 0 });

      const res = await startPurchaseAction(baseStartInput());

      expect(res).toMatchObject({ ok: true, walletId: 'wallet-new' });
      expect(mockEnsureForCompany).toHaveBeenCalledWith(expect.anything(), 'company-1');
      expect(mockCreatePurchaseIntent).toHaveBeenCalledWith(
        expect.objectContaining({ walletId: 'wallet-new' })
      );
    });

    it('reports a provisioning fault as stripe_error, not as a missing balance', async () => {
      // Absence is no longer possible here, so a throw is infrastructure. The buyer must be
      // told no charge was made — never "we couldn't find your balance", which invites them
      // to retry a lookup that was never the problem.
      mockEnsureForCompany.mockRejectedValue(new Error('pool exhausted'));

      const res = await startPurchaseAction(baseStartInput());

      expect(res).toEqual({ ok: false, error: 'stripe_error' });
      expect(mockLogError).toHaveBeenCalledWith(
        'Top-up purchase intent creation failed',
        expect.objectContaining({ error: 'pool exhausted' })
      );
      // A provisioning fault must never reach Stripe — no charge is attempted.
      expect(mockCreatePurchaseIntent).not.toHaveBeenCalled();
    });

    it('persists config, creates BOTH intents for a card-backed mode, and returns both secrets', async () => {
      const res = await startPurchaseAction(baseStartInput());
      expect(res).toEqual({
        ok: true,
        outcome: 'needs_client_confirmation',
        clientSecret: 'pi_secret',
        paymentIntentId: 'pi_1',
        mandate: {
          outcome: 'requires_action',
          clientSecret: 'seti_secret',
          setupIntentId: 'seti_new_card',
        },
        walletId: 'wallet-1',
      });
      // BAL-524 — the D3 exemption: this purchase ESTABLISHES the card, so the guard is named off.
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-1',
        { lowBalanceMode: 'keep_going' },
        'card_is_established_by_this_same_operation'
      );
      // BAL-522 — the actor rides along to the mandate SetupIntent.
      expect(mockCreateMandateSetupIntent).toHaveBeenCalledWith('wallet-1', 'user-1');
    });

    it('skips the SetupIntent when the wallet already has an ACTIVE mandate on the card being charged', async () => {
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        mandateStatus: 'active',
      });
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));
      // The live mandate was captured against the very card being charged, so it IS captured
      // and a SetupIntent would be pure churn. (saved_card ONLY — see the next case.)
      expect(res).toMatchObject({ ok: true, mandate: { outcome: 'captured' } });
      expect(mockCreateMandateSetupIntent).not.toHaveBeenCalled();
    });

    it('OPENS a SetupIntent for a NEW card even when the old card holds an active mandate', async () => {
      // The regression this guards: `new_card` + active mandate used to return `not_required`,
      // opening no SetupIntent for the new card — while the purchase webhook revokes the OLD
      // card's mandate (a card change). Net effect: an auto-top-up client who paid with a new
      // card silently lost auto-top-up (`mandate_status = NULL`), and the only signal was the
      // receipt's small warning. Safe to open now: `applyMandateStatus` refuses
      // active → pending, so the SetupIntent's pending write cannot downgrade the live mandate,
      // and either webhook order converges on `active` for the new card.
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        mandateStatus: 'active',
      });

      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'new_card' }));

      expect(mockCreateMandateSetupIntent).toHaveBeenCalledWith('wallet-1', 'user-1');
      expect(res).toMatchObject({
        ok: true,
        mandate: { outcome: 'requires_action', clientSecret: 'seti_secret' },
      });
    });

    it('§G — the new_card mandate arm carries the SetupIntent id through to the browser', async () => {
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'new_card' }));
      expect(res).toMatchObject({
        ok: true,
        mandate: {
          outcome: 'requires_action',
          clientSecret: 'seti_secret',
          setupIntentId: 'seti_new_card',
        },
      });
    });

    it('§G — the saved-card mandate arm states setupIntentId: null', async () => {
      mockConfirmSavedCardMandate.mockResolvedValue({
        status: 'requires_action',
        clientSecret: 'seti_saved_secret',
      });
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));
      expect(res).toMatchObject({
        ok: true,
        mandate: {
          outcome: 'requires_action',
          clientSecret: 'seti_saved_secret',
          setupIntentId: null,
        },
      });
    });

    it('omits the SetupIntent for notify_only (no mandate)', async () => {
      const res = await startPurchaseAction(
        baseStartInput({
          config: {
            lowBalanceMode: 'notify_only',
            topupReloadMinor: 30_000,
            topupThresholdMinor: 5_000,
          },
        })
      );
      expect(res).toMatchObject({ ok: true, mandate: { outcome: 'not_required' } });
      expect(mockCreateMandateSetupIntent).not.toHaveBeenCalled();
    });

    it('writes reload/threshold for auto_topup', async () => {
      await startPurchaseAction(
        baseStartInput({
          config: {
            lowBalanceMode: 'auto_topup',
            topupReloadMinor: 40_000,
            topupThresholdMinor: 10_000,
          },
        })
      );
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-1',
        {
          lowBalanceMode: 'auto_topup',
          topupReloadMinor: 40_000,
          topupThresholdMinor: 10_000,
        },
        'card_is_established_by_this_same_operation'
      );
    });

    it('logs and returns stripe_error when intent creation throws', async () => {
      mockCreatePurchaseIntent.mockRejectedValue(new Error('stripe down'));
      const res = await startPurchaseAction(baseStartInput());
      expect(res).toEqual({ ok: false, error: 'stripe_error' });
      expect(mockLogError).toHaveBeenCalled();
    });

    it('defaults paymentMethodSource to new_card when the caller omits it', async () => {
      await startPurchaseAction(baseStartInput());
      expect(mockCreatePurchaseIntent).toHaveBeenCalledWith(
        expect.objectContaining({ paymentMethodSource: 'new_card' })
      );
    });

    // ── Saved-card branch (top-up redesign) ─────────────────────────────────

    it('forwards saved_card and returns the server-confirmed complete outcome', async () => {
      mockCreatePurchaseIntent.mockResolvedValue({
        outcome: 'complete',
        paymentIntentId: 'pi_saved',
      });
      const res = await startPurchaseAction(
        baseStartInput({
          paymentMethodSource: 'saved_card',
          config: {
            lowBalanceMode: 'notify_only',
            topupReloadMinor: 30_000,
            topupThresholdMinor: 5_000,
          },
        })
      );

      expect(res).toEqual({
        ok: true,
        outcome: 'complete',
        paymentIntentId: 'pi_saved',
        mandate: { outcome: 'not_required' },
        walletId: 'wallet-1',
      });
      expect(mockCreatePurchaseIntent).toHaveBeenCalledWith(
        expect.objectContaining({ paymentMethodSource: 'saved_card' })
      );
    });

    it('passes a requires_action outcome through with its client secret', async () => {
      mockCreatePurchaseIntent.mockResolvedValue({
        outcome: 'requires_action',
        clientSecret: 'pi_3ds',
        paymentIntentId: 'pi_saved',
      });
      const res = await startPurchaseAction(
        baseStartInput({
          paymentMethodSource: 'saved_card',
          config: {
            lowBalanceMode: 'notify_only',
            topupReloadMinor: 30_000,
            topupThresholdMinor: 5_000,
          },
        })
      );
      expect(res).toMatchObject({ ok: true, outcome: 'requires_action', clientSecret: 'pi_3ds' });
    });

    it('confirms the mandate against the STORED card, not a fresh SetupIntent', async () => {
      mockCreatePurchaseIntent.mockResolvedValue({
        outcome: 'complete',
        paymentIntentId: 'pi_saved',
      });
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));

      expect(mockConfirmSavedCardMandate).toHaveBeenCalledWith(
        'wallet-1',
        CLIENT_REQUEST_ID,
        'user-1'
      );
      expect(mockCreateMandateSetupIntent).not.toHaveBeenCalled();
      // `succeeded` ⇒ nothing for the browser to do; the webhook activates the mandate.
      expect(res).toMatchObject({ ok: true, mandate: { outcome: 'captured' } });
    });

    it('returns the mandate 3DS secret only when the stored-card confirm needs action', async () => {
      mockCreatePurchaseIntent.mockResolvedValue({
        outcome: 'complete',
        paymentIntentId: 'pi_saved',
      });
      mockConfirmSavedCardMandate.mockResolvedValue({
        status: 'requires_action',
        clientSecret: 'seti_3ds',
      });
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));
      expect(res).toMatchObject({
        ok: true,
        mandate: { outcome: 'requires_action', clientSecret: 'seti_3ds' },
      });
    });

    it('reports a FAILED stored-card mandate as failed — never as captured (purchase still ok)', async () => {
      // ⚠ The bug this pins: `failed` used to collapse to the same `null` secret as `succeeded`,
      // and the composer read any null on the saved-card path as "captured". The buyer was told
      // automatic charging was on while the wallet sat at `pending` forever.
      mockCreatePurchaseIntent.mockResolvedValue({
        outcome: 'complete',
        paymentIntentId: 'pi_saved',
      });
      mockConfirmSavedCardMandate.mockResolvedValue({ status: 'failed', clientSecret: null });
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));
      // The money is already charged — a mandate hiccup never fails the purchase.
      expect(res).toMatchObject({ ok: true, mandate: { outcome: 'failed' } });
    });

    it('treats a requires_action WITHOUT a client secret as failed (the browser cannot act)', async () => {
      mockCreatePurchaseIntent.mockResolvedValue({
        outcome: 'complete',
        paymentIntentId: 'pi_saved',
      });
      mockConfirmSavedCardMandate.mockResolvedValue({
        status: 'requires_action',
        clientSecret: null,
      });
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));
      expect(res).toMatchObject({ ok: true, mandate: { outcome: 'failed' } });
    });

    it('never fails a completed purchase because the mandate hop threw (UX 3)', async () => {
      // On the saved-card path the money moved INSIDE createPurchaseIntent. A throw from the
      // second internal hop must not discard a successful purchase as `saved_card_error`.
      mockCreatePurchaseIntent.mockResolvedValue({
        outcome: 'complete',
        paymentIntentId: 'pi_saved',
      });
      mockConfirmSavedCardMandate.mockRejectedValue(new Error('api 502'));
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));

      expect(res).toMatchObject({
        ok: true,
        outcome: 'complete',
        paymentIntentId: 'pi_saved',
        mandate: { outcome: 'failed' },
      });
      expect(mockLogWarn).toHaveBeenCalledWith(
        'Mandate capture failed — the top-up itself is unaffected',
        expect.objectContaining({ error: 'api 502' })
      );
    });

    // ── Failure mapping ─────────────────────────────────────────────────────

    it('maps a 402 decline to card_declined with its code, and WARNS rather than errors', async () => {
      mockCreatePurchaseIntent.mockRejectedValue(
        new TestCreditApiError('declined', 402, {
          outcome: 'declined',
          code: 'insufficient_funds',
        })
      );
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));

      expect(res).toEqual({
        ok: false,
        error: 'card_declined',
        declineCode: 'insufficient_funds',
      });
      // A decline is a USER outcome, not a system fault.
      expect(mockLogWarn).toHaveBeenCalledWith(
        'Top-up card declined',
        expect.objectContaining({ declineCode: 'insufficient_funds' })
      );
      expect(mockLogError).not.toHaveBeenCalled();
    });

    it('maps a 409 tax_changed to tax_changed, and WARNS rather than errors', async () => {
      mockCreatePurchaseIntent.mockRejectedValue(
        new TestCreditApiError('changed', 409, { error: 'tax_changed' })
      );
      const res = await startPurchaseAction(baseStartInput({ expectedTaxMinor: 0 }));

      expect(res).toEqual({ ok: false, error: 'tax_changed' });
      expect(mockLogWarn).toHaveBeenCalledWith(
        'Top-up refused on tax',
        expect.objectContaining({ expectedTaxMinor: 0, reason: 'tax_changed' })
      );
      expect(mockLogError).not.toHaveBeenCalled();
    });

    it('maps a 422 no_tax_rule to tax_unavailable, and WARNS rather than errors', async () => {
      mockCreatePurchaseIntent.mockRejectedValue(
        new TestCreditApiError('no rule', 422, { error: 'no_tax_rule' })
      );
      const res = await startPurchaseAction(baseStartInput());

      expect(res).toEqual({ ok: false, error: 'tax_unavailable' });
      expect(mockLogError).not.toHaveBeenCalled();
    });

    it('rejects a purchase that omits the tax the rail showed as invalid_input', async () => {
      const withoutTax: unknown = {
        amountMinor: 100_000,
        clientRequestId: CLIENT_REQUEST_ID,
        lowBalance: 'keep',
      };
      const res = await startPurchaseAction(withoutTax as StartPurchaseInput);

      expect(res).toEqual({ ok: false, error: 'invalid_input' });
      expect(mockCreatePurchaseIntent).not.toHaveBeenCalled();
    });

    it('forwards the expected tax to the api beside the credit amount', async () => {
      await startPurchaseAction(baseStartInput());

      expect(mockCreatePurchaseIntent).toHaveBeenCalledWith(
        expect.objectContaining({ presentmentAmountMinor: 100_000, expectedTaxMinor: 10_000 })
      );
    });

    it('maps a 400 no_saved_card body to no_saved_card', async () => {
      mockCreatePurchaseIntent.mockRejectedValue(
        new TestCreditApiError('no card', 400, { error: 'no_saved_card' })
      );
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));
      expect(res).toEqual({ ok: false, error: 'no_saved_card' });
    });

    it('uses saved_card_error — NOT stripe_error — for a saved-card generic failure (R14)', async () => {
      mockCreatePurchaseIntent.mockRejectedValue(new Error('socket hang up'));
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));

      // On this path the charge is attempted INSIDE the api call, so the new-card copy
      // ("no charge was made") would be a lie about the buyer's money.
      expect(res).toEqual({ ok: false, error: 'saved_card_error' });
    });

    it('still uses stripe_error for a NEW-card generic failure (nothing was charged)', async () => {
      mockCreatePurchaseIntent.mockRejectedValue(new Error('socket hang up'));
      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'new_card' }));
      expect(res).toEqual({ ok: false, error: 'stripe_error' });
    });

    // D3, PINNED (BAL-524) — if this ever reds, the exemption has been lost and every
    // first-time cardless auto-top-up purchase is broken.
    it('persists a CARD-BACKED mode on a wallet with NO card — the card is established by this same purchase', async () => {
      // Default fixture (cardless wallet) + default baseStartInput() (keep_going, card-backed).
      const res = await startPurchaseAction(baseStartInput());

      expect(res).toMatchObject({ ok: true });
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-1',
        { lowBalanceMode: 'keep_going' },
        'card_is_established_by_this_same_operation'
      );
      expect(mockCreatePurchaseIntent).toHaveBeenCalled();
    });

    // ── FIX ROUND 2 (R4, security) — the guard bypass this action WAS ────────────────────
    //
    // Fix round 1 put the live-session disarm guard in `saveLowBalanceConfigAction` only. This
    // action is the OTHER caller of `persistLowBalanceConfig` and ran completely unguarded: the
    // shipped in-call low-balance CTA opens this very composer, which renders
    // `LowBalanceModePicker`, so a client mid-consultation could flip to `notify_only` here (or
    // call the Server Action directly, start a purchase and never confirm the `clientSecret`) and
    // the flip landed permanently. The guard now lives at the shared chokepoint.

    function cardBackedWalletMidSession(): void {
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        stripePaymentMethodId: 'pm_1',
        lowBalanceMode: 'keep_going',
      });
      mockHasActiveSessionForWallet.mockResolvedValue(true);
    }

    function notifyOnlyConfig(): StartPurchaseInput['config'] {
      return {
        lowBalanceMode: 'notify_only',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      };
    }

    it('⚠⚠ R4: REFUSES the card-backed → notify_only flip mid-session, and charges NOTHING', async () => {
      cardBackedWalletMidSession();

      const res = await startPurchaseAction(
        baseStartInput({ config: notifyOnlyConfig(), paymentMethodSource: 'saved_card' })
      );

      expect(res).toEqual({ ok: false, error: 'settlement_outstanding' });
      expect(mockUpdateConfig).not.toHaveBeenCalled();
      // The refusal is BEFORE the PaymentIntent, so the composer's "no charge was made" is true.
      expect(mockCreatePurchaseIntent).not.toHaveBeenCalled();
    });

    it('⚠⚠ R4: a TOP-UP mid-session that does NOT change the mode still goes through — the in-call CTA must never be blocked', async () => {
      cardBackedWalletMidSession();

      // The composer seeds its picker from `wallet.lowBalanceMode`, so an untouched picker sends
      // the current mode straight back. This is the ordinary in-call top-up.
      const res = await startPurchaseAction(
        baseStartInput({
          paymentMethodSource: 'saved_card',
          config: {
            lowBalanceMode: 'keep_going',
            topupReloadMinor: 30_000,
            topupThresholdMinor: 5_000,
          },
        })
      );

      expect(res).toMatchObject({ ok: true });
      // REBASE (BAL-524) — the third argument is BAL-524's D3 exemption, asserted here too so
      // this case also pins that `startPurchaseAction` keeps it while gaining BAL-523's guard.
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-1',
        { lowBalanceMode: 'keep_going' },
        'card_is_established_by_this_same_operation'
      );
      expect(mockCreatePurchaseIntent).toHaveBeenCalled();
    });

    it('⚠⚠ R4: a FIRST purchase on a brand-new wallet is never refused — notify_only in, notify_only already stored, no card at all', async () => {
      // The regression the guard must not create: BAL-524's pre-flight showed a card-PRESENCE
      // guard on this shared helper WOULD break this path. A live-SESSION guard does not, and a
      // fresh wallet's schema default is `notify_only`, so there is no transition to refuse.
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-new',
        balanceMinor: 0,
        stripePaymentMethodId: null,
        lowBalanceMode: 'notify_only',
      });
      mockHasActiveSessionForWallet.mockResolvedValue(true);

      const res = await startPurchaseAction(baseStartInput({ config: notifyOnlyConfig() }));

      expect(res).toMatchObject({ ok: true, walletId: 'wallet-new' });
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-new',
        { lowBalanceMode: 'notify_only' },
        'card_is_established_by_this_same_operation'
      );
      // A no-op mode means the guard is never even consulted.
      expect(mockHasActiveSessionForWallet).not.toHaveBeenCalled();
    });

    it('R4: ARMING a card-backed mode mid-session is never refused', async () => {
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        stripePaymentMethodId: 'pm_1',
        lowBalanceMode: 'notify_only',
      });
      mockHasActiveSessionForWallet.mockResolvedValue(true);

      const res = await startPurchaseAction(baseStartInput({ paymentMethodSource: 'saved_card' }));

      expect(res).toMatchObject({ ok: true });
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-1',
        { lowBalanceMode: 'keep_going' },
        'card_is_established_by_this_same_operation'
      );
    });

    it('R4: the SAME flip is allowed once no session is live', async () => {
      cardBackedWalletMidSession();
      mockHasActiveSessionForWallet.mockResolvedValue(false);

      const res = await startPurchaseAction(baseStartInput({ config: notifyOnlyConfig() }));

      expect(res).toMatchObject({ ok: true });
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-1',
        { lowBalanceMode: 'notify_only' },
        'card_is_established_by_this_same_operation'
      );
    });

    it('R4: the refusal is WARNED with the wallet + company, never silently swallowed', async () => {
      cardBackedWalletMidSession();

      await startPurchaseAction(
        baseStartInput({ config: notifyOnlyConfig(), paymentMethodSource: 'saved_card' })
      );

      expect(mockLogWarn).toHaveBeenCalledWith(
        'Low-balance disarm refused — a session is live on the wallet',
        { walletId: 'wallet-1', companyId: 'company-1' }
      );
    });

    describe("lowBalance: 'keep' — a pure top-up (the booking surface)", () => {
      function keepInput(overrides: Partial<StartPurchaseInput> = {}): StartPurchaseInput {
        return {
          amountMinor: 100_000,
          expectedTaxMinor: 10_000,
          clientRequestId: CLIENT_REQUEST_ID,
          lowBalance: 'keep',
          ...overrides,
        };
      }

      it('writes no low-balance config and attempts no mandate, on either card source', async () => {
        for (const paymentMethodSource of ['new_card', 'saved_card'] as const) {
          vi.clearAllMocks();
          mockHasCapability.mockResolvedValue(true);
          mockEnsureForCompany.mockResolvedValue({
            id: 'wallet-1',
            lowBalanceMode: 'keep_going',
            stripePaymentMethodId: null,
          });
          mockCreatePurchaseIntent.mockResolvedValue({
            outcome: 'needs_client_confirmation',
            clientSecret: 'pi_secret',
            paymentIntentId: 'pi_1',
          });

          const res = await startPurchaseAction(keepInput({ paymentMethodSource }));

          expect(res).toMatchObject({ ok: true, mandate: { outcome: 'not_required' } });
          expect(mockUpdateConfig).not.toHaveBeenCalled();
          expect(mockHasActiveSessionForWallet).not.toHaveBeenCalled();
          expect(mockCreateMandateSetupIntent).not.toHaveBeenCalled();
          expect(mockConfirmSavedCardMandate).not.toHaveBeenCalled();
        }
      });

      it('re-arms an ACTIVE mandate on a NEW card, without writing any config', async () => {
        // The purchase webhook clears a mandate whose card changed (`applySavedCardDisplay`).
        // Without this arm a booking top-up on a new card would leave a card-backed mode inert.
        for (const lowBalanceMode of ['keep_going', 'auto_topup'] as const) {
          vi.clearAllMocks();
          mockHasCapability.mockResolvedValue(true);
          mockEnsureForCompany.mockResolvedValue({
            id: 'wallet-1',
            lowBalanceMode,
            mandateStatus: 'active',
            stripeCustomerId: 'cus_1',
            stripePaymentMethodId: 'pm_old',
          });
          mockCreatePurchaseIntent.mockResolvedValue({
            outcome: 'needs_client_confirmation',
            clientSecret: 'pi_secret',
            paymentIntentId: 'pi_1',
          });
          mockCreateMandateSetupIntent.mockResolvedValue({
            clientSecret: 'seti_secret',
            setupIntentId: 'seti_new_card',
          });

          const res = await startPurchaseAction(keepInput({ paymentMethodSource: 'new_card' }));

          expect(res).toMatchObject({
            ok: true,
            mandate: {
              outcome: 'requires_action',
              clientSecret: 'seti_secret',
              setupIntentId: 'seti_new_card',
            },
          });
          expect(mockCreateMandateSetupIntent).toHaveBeenCalledWith('wallet-1', 'user-1');
          expect(mockUpdateConfig).not.toHaveBeenCalled();
          // Only the card-swap guard consults the session here, never the mode-disarm guard.
          expect(mockHasActiveSessionForWallet).toHaveBeenCalledTimes(1);
          expect(mockHasActiveSessionForWallet).toHaveBeenCalledWith('wallet-1');
        }
      });

      it.each([
        {
          name: 'a saved card (the mandate already belongs to it)',
          wallet: { lowBalanceMode: 'keep_going', mandateStatus: 'active' },
          paymentMethodSource: 'saved_card',
        },
        {
          name: 'a new card with no active mandate',
          wallet: { lowBalanceMode: 'keep_going', mandateStatus: null },
          paymentMethodSource: 'new_card',
        },
        {
          name: "a new card whose 'active' mandate has no payment method behind it",
          wallet: {
            lowBalanceMode: 'keep_going',
            mandateStatus: 'active',
            stripeCustomerId: 'cus_1',
            stripePaymentMethodId: null,
          },
          paymentMethodSource: 'new_card',
        },
        {
          name: 'a new card with a pending mandate',
          wallet: { lowBalanceMode: 'auto_topup', mandateStatus: 'pending' },
          paymentMethodSource: 'new_card',
        },
        {
          name: 'a new card on a mode that is not card-backed',
          wallet: {
            lowBalanceMode: 'notify_only',
            mandateStatus: 'active',
            stripeCustomerId: 'cus_1',
            stripePaymentMethodId: 'pm_old',
          },
          paymentMethodSource: 'new_card',
        },
      ] as const)('stays not_required for $name', async ({ wallet, paymentMethodSource }) => {
        mockEnsureForCompany.mockResolvedValue({ id: 'wallet-1', ...wallet });

        const res = await startPurchaseAction(keepInput({ paymentMethodSource }));

        expect(res).toMatchObject({ ok: true, mandate: { outcome: 'not_required' } });
        expect(mockCreateMandateSetupIntent).not.toHaveBeenCalled();
        expect(mockConfirmSavedCardMandate).not.toHaveBeenCalled();
        expect(mockUpdateConfig).not.toHaveBeenCalled();
      });

      it('still creates the purchase intent with the same clientRequestId', async () => {
        const res = await startPurchaseAction(keepInput({ promoCode: 'WELCOME' }));

        expect(res).toMatchObject({ ok: true, paymentIntentId: 'pi_1', walletId: 'wallet-1' });
        expect(mockCreatePurchaseIntent).toHaveBeenCalledTimes(1);
        expect(mockCreatePurchaseIntent).toHaveBeenCalledWith(
          expect.objectContaining({
            walletId: 'wallet-1',
            presentmentAmountMinor: 100_000,
            expectedTaxMinor: 10_000,
            clientRequestId: CLIENT_REQUEST_ID,
            promoCode: 'WELCOME',
            paymentMethodSource: 'new_card',
          })
        );
      });

      it('is never refused as settlement_outstanding, even mid-session on a card-backed wallet', async () => {
        mockEnsureForCompany.mockResolvedValue({
          id: 'wallet-1',
          balanceMinor: 0,
          stripePaymentMethodId: 'pm_1',
          lowBalanceMode: 'keep_going',
        });
        mockHasActiveSessionForWallet.mockResolvedValue(true);

        const res = await startPurchaseAction(keepInput({ paymentMethodSource: 'saved_card' }));

        expect(res).toMatchObject({ ok: true });
        expect(mockCreatePurchaseIntent).toHaveBeenCalled();
      });

      it('still gates on MANAGE_BILLING', async () => {
        mockHasCapability.mockResolvedValue(false);

        const res = await startPurchaseAction(keepInput());

        expect(res).toEqual({ ok: false, error: 'unauthorized' });
        expect(mockCreatePurchaseIntent).not.toHaveBeenCalled();
      });

      it('rejects a persist purchase that carries no config as invalid_input', async () => {
        const res = await startPurchaseAction({
          amountMinor: 100_000,
          expectedTaxMinor: 10_000,
          clientRequestId: CLIENT_REQUEST_ID,
        });

        expect(res).toEqual({ ok: false, error: 'invalid_input' });
        expect(mockCreatePurchaseIntent).not.toHaveBeenCalled();
      });
    });
  });

  describe('validatePromoAction', () => {
    it('gates on MANAGE_BILLING', async () => {
      mockHasCapability.mockResolvedValue(false);
      expect(await validatePromoAction('X')).toEqual({ ok: false, reason: 'unauthorized' });
    });

    it('returns the grant on a valid code', async () => {
      mockValidate.mockResolvedValue({ ok: true, promoCodeId: 'p1', grantMinor: 5_000 });
      // promoCodeId rides along so the receipt can later ask whether the grant landed.
      expect(await validatePromoAction('WELCOME50')).toEqual({
        ok: true,
        grantMinor: 5_000,
        promoCodeId: 'p1',
      });
    });

    it('passes through the specific failure reason', async () => {
      mockValidate.mockResolvedValue({ ok: false, reason: 'expired' });
      expect(await validatePromoAction('OLD')).toEqual({ ok: false, reason: 'expired' });
    });

    it('rejects an over-long code as invalid without hitting the repo', async () => {
      const result = await validatePromoAction('X'.repeat(65));
      expect(result).toEqual({ ok: false, reason: 'invalid' });
      expect(mockValidate).not.toHaveBeenCalled();
    });

    it('logs and returns error on an unexpected throw', async () => {
      mockValidate.mockRejectedValue(new Error('db down'));
      expect(await validatePromoAction('X')).toEqual({ ok: false, reason: 'error' });
      expect(mockLogError).toHaveBeenCalled();
    });
  });

  describe('saveLowBalanceConfigAction', () => {
    it('rejects reload < threshold for auto_topup as invalid_input', async () => {
      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'auto_topup',
        topupReloadMinor: 5_000,
        topupThresholdMinor: 30_000,
      });
      expect(res).toEqual({ ok: false, error: 'invalid_input' });
    });

    it('gates on MANAGE_BILLING', async () => {
      mockHasCapability.mockResolvedValue(false);
      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'notify_only',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });
      expect(res).toEqual({ ok: false, error: 'unauthorized' });
      expect(mockEnsureForCompany).not.toHaveBeenCalled();
    });

    it('provisions the wallet when the company has never held credit', async () => {
      mockEnsureForCompany.mockResolvedValue({ id: 'wallet-new', balanceMinor: 0 });

      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'notify_only',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });

      expect(res).toEqual({ ok: true });
      expect(mockEnsureForCompany).toHaveBeenCalledWith(expect.anything(), 'company-1');
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-new',
        { lowBalanceMode: 'notify_only' },
        'require_card_on_file'
      );
    });

    it('persists valid config', async () => {
      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'notify_only',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });
      expect(res).toEqual({ ok: true });
      // notify_only on a cardless wallet (the shipped beforeEach fixture) still saves — the
      // guard is card-backed-mode-only and this is the default, unexempted call shape.
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-1',
        { lowBalanceMode: 'notify_only' },
        'require_card_on_file'
      );
    });

    // ── BAL-524 — the card-backed mode write guard, at the web layer ────────────────────────

    it('refuses auto_topup with no card', async () => {
      // The shipped beforeEach fixture already resolves stripePaymentMethodId: null.
      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'auto_topup',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });

      expect(res).toEqual({ ok: false, error: 'no_saved_card' });
      // The guard sits after provisioning, deliberately — the row still gets minted.
      expect(mockEnsureForCompany).toHaveBeenCalled();
      expect(mockUpdateConfig).not.toHaveBeenCalled();
      expect(mockLogWarn).toHaveBeenCalledWith(
        'Card-backed low-balance mode refused — no card on file',
        expect.objectContaining({ refusedBy: 'action_guard', lowBalanceMode: 'auto_topup' })
      );
      // FIX ROUND (F9, folded from a separate case) — a card-backed refusal is a RETURNED
      // result, never the invalid_input catch arm: it must not ALSO log as a fault.
      expect(mockLogError).not.toHaveBeenCalled();
    });

    it('R4 (external review, BAL-524) — refuses auto_topup when stripePaymentMethodId is "" (empty string), not just null', async () => {
      // Proves the guard now runs through `isAbsentPaymentMethodId` (shared with
      // `updateConfig`'s write guard) rather than a bare `=== null` — a stored `''` must refuse
      // here exactly like `null` does, never fall through to the unguarded write.
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        stripePaymentMethodId: '',
      });

      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'auto_topup',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });

      expect(res).toEqual({ ok: false, error: 'no_saved_card' });
      expect(mockUpdateConfig).not.toHaveBeenCalled();
    });

    it("refuses keep_going with no card — the D4 set is both modes, not just the AC sentence's auto_topup", async () => {
      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'keep_going',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });

      expect(res).toEqual({ ok: false, error: 'no_saved_card' });
      expect(mockUpdateConfig).not.toHaveBeenCalled();
      expect(mockLogWarn).toHaveBeenCalledWith(
        'Card-backed low-balance mode refused — no card on file',
        expect.objectContaining({ refusedBy: 'action_guard', lowBalanceMode: 'keep_going' })
      );
    });

    it('persists auto_topup when the wallet HAS a card', async () => {
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        stripePaymentMethodId: 'pm_1',
      });

      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'auto_topup',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });

      expect(res).toEqual({ ok: true });
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-1',
        { lowBalanceMode: 'auto_topup', topupReloadMinor: 30_000, topupThresholdMinor: 5_000 },
        'require_card_on_file'
      );
    });

    it('the TOCTOU arm surfaces, never silently succeeds: the wallet HAD a card at read time but the write refused', async () => {
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        stripePaymentMethodId: 'pm_1',
      });
      mockUpdateConfig.mockResolvedValue({ outcome: 'refused_no_card_on_file' });

      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'auto_topup',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });

      expect(res).toEqual({ ok: false, error: 'no_saved_card' });
      expect(mockLogWarn).toHaveBeenCalledWith(
        'Card-backed low-balance mode refused — no card on file',
        expect.objectContaining({ refusedBy: 'atomic_write' })
      );
    });

    // ── FIX ROUND 1 (F3, security) — the mid-session disarm guard ─────────────────────────
    //
    // BAL-523 is what creates this exposure: the mode now STOPS the meter, so a flip from a
    // second tab mid-call leaves the crossing minute unposted and the expert unpaid for the
    // rest of the call. Same `hasActiveSessionForWallet` guard as card CHANGE and card REMOVE.
    function disarmSave(): Promise<SaveConfigResult> {
      return saveLowBalanceConfigAction({
        lowBalanceMode: 'notify_only',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });
    }

    it('⚠ F3: REFUSES a move out of a card-backed mode while a session is live on the wallet', async () => {
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        stripePaymentMethodId: 'pm_1',
        lowBalanceMode: 'keep_going',
      });
      mockHasActiveSessionForWallet.mockResolvedValue(true);

      expect(await disarmSave()).toEqual({ ok: false, error: 'settlement_outstanding' });
      expect(mockHasActiveSessionForWallet).toHaveBeenCalledWith('wallet-1');
      expect(mockUpdateConfig).not.toHaveBeenCalled(); // nothing persisted
    });

    it('F3: the SAME disarm is allowed once no session is live', async () => {
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        stripePaymentMethodId: 'pm_1',
        lowBalanceMode: 'keep_going',
      });
      mockHasActiveSessionForWallet.mockResolvedValue(false);

      expect(await disarmSave()).toEqual({ ok: true });
      expect(mockUpdateConfig).toHaveBeenCalled();
    });

    it('F3: a save INTO a card-backed mode is never blocked, even mid-session', async () => {
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        stripePaymentMethodId: 'pm_1',
        lowBalanceMode: 'notify_only',
      });
      mockHasActiveSessionForWallet.mockResolvedValue(true);

      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'keep_going',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });
      expect(res).toEqual({ ok: true });
      expect(mockUpdateConfig).toHaveBeenCalled();
    });

    it('F3: a no-op re-save of notify_only does not even consult the guard', async () => {
      mockHasActiveSessionForWallet.mockResolvedValue(true);
      expect(await disarmSave()).toEqual({ ok: true }); // wallet is already notify_only
      expect(mockHasActiveSessionForWallet).not.toHaveBeenCalled();
    });

    /**
     * ⚠ FIX ROUND 2 (R6) — THE ONE SURVIVING MUTATION the technical re-review found (X4).
     * Dropping the `lowBalanceMode === 'notify_only'` conjunct from the disarm predicate passed
     * ALL 78 tests: every existing case either has an INCOMING `notify_only` or an OUTGOING
     * `notify_only`, so the surviving `wallet.lowBalanceMode !== 'notify_only'` half answered
     * identically in each. This case has NEITHER: card-backed → card-backed, mid-session.
     * The guard exists to stop a DISARM, not to freeze the setting.
     */
    it('⚠ R6: a card-backed → card-backed mode change is NOT a disarm and is allowed mid-session', async () => {
      mockEnsureForCompany.mockResolvedValue({
        id: 'wallet-1',
        balanceMinor: 0,
        stripePaymentMethodId: 'pm_1',
        lowBalanceMode: 'keep_going',
      });
      mockHasActiveSessionForWallet.mockResolvedValue(true);

      const res = await saveLowBalanceConfigAction({
        lowBalanceMode: 'auto_topup',
        topupReloadMinor: 30_000,
        topupThresholdMinor: 5_000,
      });

      expect(res).toEqual({ ok: true });
      // REBASE (BAL-524) — the Save path is NOT exempt from the card guard; it passes the
      // default. Asserted so this case cannot silently start exercising the exemption.
      expect(mockUpdateConfig).toHaveBeenCalledWith(
        'wallet-1',
        { lowBalanceMode: 'auto_topup', topupReloadMinor: 30_000, topupThresholdMinor: 5_000 },
        'require_card_on_file'
      );
    });
  });

  describe('armSavedCardMandateAction', () => {
    const CLIENT_REQUEST_ID_2 = '22222222-2222-4222-8222-222222222222';

    it('gates on MANAGE_BILLING', async () => {
      mockHasCapability.mockResolvedValue(false);
      const res = await armSavedCardMandateAction({ clientRequestId: CLIENT_REQUEST_ID_2 });
      expect(res).toEqual({ ok: false, error: 'unauthorized' });
      expect(mockConfirmSavedCardMandate).not.toHaveBeenCalled();
    });

    it('rejects an invalid clientRequestId', async () => {
      const res = await armSavedCardMandateAction({ clientRequestId: 'not-a-uuid' });
      expect(res).toEqual({ ok: false, error: 'invalid_input' });
      expect(mockConfirmSavedCardMandate).not.toHaveBeenCalled();
    });

    it('returns no_saved_card when there is no wallet', async () => {
      mockFindByCompanyId.mockResolvedValue(undefined);
      const res = await armSavedCardMandateAction({ clientRequestId: CLIENT_REQUEST_ID_2 });
      expect(res).toEqual({ ok: false, error: 'no_saved_card' });
      expect(mockConfirmSavedCardMandate).not.toHaveBeenCalled();
    });

    it('returns no_saved_card when the wallet has no stored payment method', async () => {
      mockFindByCompanyId.mockResolvedValue({
        id: 'wallet-1',
        stripeCustomerId: null,
        stripePaymentMethodId: null,
        mandateStatus: null,
      });
      const res = await armSavedCardMandateAction({ clientRequestId: CLIENT_REQUEST_ID_2 });
      expect(res).toEqual({ ok: false, error: 'no_saved_card' });
    });

    it('short-circuits captured when the mandate is already active, WITHOUT calling the api', async () => {
      mockFindByCompanyId.mockResolvedValue({
        id: 'wallet-1',
        stripeCustomerId: 'cus_1',
        stripePaymentMethodId: 'pm_1',
        mandateStatus: 'active',
      });
      const res = await armSavedCardMandateAction({ clientRequestId: CLIENT_REQUEST_ID_2 });
      expect(res).toEqual({ ok: true, outcome: 'captured' });
      expect(mockConfirmSavedCardMandate).not.toHaveBeenCalled();
    });

    it('maps succeeded to captured', async () => {
      mockFindByCompanyId.mockResolvedValue({
        id: 'wallet-1',
        stripeCustomerId: 'cus_1',
        stripePaymentMethodId: 'pm_1',
        mandateStatus: 'pending',
      });
      mockConfirmSavedCardMandate.mockResolvedValue({ status: 'succeeded', clientSecret: null });
      const res = await armSavedCardMandateAction({ clientRequestId: CLIENT_REQUEST_ID_2 });
      expect(res).toEqual({ ok: true, outcome: 'captured' });
      expect(mockConfirmSavedCardMandate).toHaveBeenCalledWith(
        'wallet-1',
        CLIENT_REQUEST_ID_2,
        'user-1'
      );
    });

    it('maps requires_action WITH a secret to requires_action', async () => {
      mockFindByCompanyId.mockResolvedValue({
        id: 'wallet-1',
        stripeCustomerId: 'cus_1',
        stripePaymentMethodId: 'pm_1',
        mandateStatus: 'pending',
      });
      mockConfirmSavedCardMandate.mockResolvedValue({
        status: 'requires_action',
        clientSecret: 'seti_secret',
      });
      const res = await armSavedCardMandateAction({ clientRequestId: CLIENT_REQUEST_ID_2 });
      expect(res).toEqual({ ok: true, outcome: 'requires_action', clientSecret: 'seti_secret' });
    });

    it('maps requires_action with a NULL secret to failed (the browser cannot act on it)', async () => {
      mockFindByCompanyId.mockResolvedValue({
        id: 'wallet-1',
        stripeCustomerId: 'cus_1',
        stripePaymentMethodId: 'pm_1',
        mandateStatus: 'pending',
      });
      mockConfirmSavedCardMandate.mockResolvedValue({
        status: 'requires_action',
        clientSecret: null,
      });
      const res = await armSavedCardMandateAction({ clientRequestId: CLIENT_REQUEST_ID_2 });
      expect(res).toEqual({ ok: false, error: 'failed' });
    });

    it('maps a terminal failed status to failed', async () => {
      mockFindByCompanyId.mockResolvedValue({
        id: 'wallet-1',
        stripeCustomerId: 'cus_1',
        stripePaymentMethodId: 'pm_1',
        mandateStatus: 'pending',
      });
      mockConfirmSavedCardMandate.mockResolvedValue({ status: 'failed', clientSecret: null });
      const res = await armSavedCardMandateAction({ clientRequestId: CLIENT_REQUEST_ID_2 });
      expect(res).toEqual({ ok: false, error: 'failed' });
    });

    it('maps a thrown error to failed (never lets a network hiccup crash Save), logging companyId (security LOW)', async () => {
      mockFindByCompanyId.mockResolvedValue({
        id: 'wallet-1',
        stripeCustomerId: 'cus_1',
        stripePaymentMethodId: 'pm_1',
        mandateStatus: 'pending',
      });
      mockConfirmSavedCardMandate.mockRejectedValue(new Error('network blip'));
      const res = await armSavedCardMandateAction({ clientRequestId: CLIENT_REQUEST_ID_2 });
      expect(res).toEqual({ ok: false, error: 'failed' });
      const [, context] = mockLogError.mock.calls[0] as [string, Record<string, unknown>];
      expect(context).toMatchObject({ companyId: 'company-1' });
    });
  });

  describe('startCardCaptureAction', () => {
    const PREV_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;

    beforeEach(() => {
      process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_test_settings';
    });
    afterAll(() => {
      process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = PREV_PUBLISHABLE_KEY;
    });

    it('gates on MANAGE_BILLING', async () => {
      mockHasCapability.mockResolvedValue(false);
      const res = await startCardCaptureAction();
      expect(res).toEqual({ ok: false, error: 'unauthorized' });
      expect(mockEnsureForCompany).not.toHaveBeenCalled();
    });

    it('returns unconfigured when the publishable key is missing', async () => {
      delete process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
      const res = await startCardCaptureAction();
      expect(res).toEqual({ ok: false, error: 'unconfigured' });
      expect(mockEnsureForCompany).not.toHaveBeenCalled();
    });

    it('provisions the wallet (a company may add a card first) and returns the secret + key — a first Add never consults the settlement guard', async () => {
      mockEnsureForCompany.mockResolvedValue({ id: 'wallet-1', stripePaymentMethodId: null });
      mockCreateMandateSetupIntent.mockResolvedValue({
        clientSecret: 'seti_secret',
        setupIntentId: 'seti_1',
      });

      const res = await startCardCaptureAction();

      expect(res).toEqual({
        ok: true,
        clientSecret: 'seti_secret',
        setupIntentId: 'seti_1',
        publishableKey: 'pk_test_settings',
      });
      expect(mockEnsureForCompany).toHaveBeenCalledWith(expect.anything(), 'company-1');
      expect(mockCreateMandateSetupIntent).toHaveBeenCalledWith('wallet-1', 'user-1');
      // FIX ROUND 2 (security MEDIUM — NEW-1) asymmetry: a first Add is not an evasion surface,
      // so it must not even query the session guard.
      expect(mockHasActiveSessionForWallet).not.toHaveBeenCalled();
    });

    it('refuses a card CHANGE while the wallet has a live overdraft-grace session (fix round 2 G2 — closes the variant survivor of the removal exploit)', async () => {
      mockEnsureForCompany.mockResolvedValue({ id: 'wallet-1', stripePaymentMethodId: 'pm_old' });
      mockHasActiveSessionForWallet.mockResolvedValue(true);

      const res = await startCardCaptureAction();

      expect(res).toEqual({ ok: false, error: 'settlement_outstanding' });
      expect(mockHasActiveSessionForWallet).toHaveBeenCalledWith('wallet-1');
      expect(mockCreateMandateSetupIntent).not.toHaveBeenCalled();
      expect(mockLogWarn).toHaveBeenCalledWith(
        'Card change refused — settlement outstanding on the wallet',
        expect.objectContaining({ walletId: 'wallet-1', companyId: 'company-1' })
      );
    });

    it('allows a card CHANGE with no active session — the guard is session-scoped, not receivable-scoped', async () => {
      mockEnsureForCompany.mockResolvedValue({ id: 'wallet-1', stripePaymentMethodId: 'pm_old' });
      mockHasActiveSessionForWallet.mockResolvedValue(false);
      mockCreateMandateSetupIntent.mockResolvedValue({
        clientSecret: 'seti_secret',
        setupIntentId: 'seti_1',
      });

      const res = await startCardCaptureAction();

      expect(res).toEqual({
        ok: true,
        clientSecret: 'seti_secret',
        setupIntentId: 'seti_1',
        publishableKey: 'pk_test_settings',
      });
      expect(mockHasActiveSessionForWallet).toHaveBeenCalledWith('wallet-1');
      expect(mockCreateMandateSetupIntent).toHaveBeenCalledWith('wallet-1', 'user-1');
    });

    it('maps a thrown error to error, logging companyId (security LOW)', async () => {
      mockEnsureForCompany.mockRejectedValue(new Error('db down'));
      const res = await startCardCaptureAction();
      expect(res).toEqual({ ok: false, error: 'error' });
      const [, context] = mockLogError.mock.calls[0] as [string, Record<string, unknown>];
      expect(context).toMatchObject({ companyId: 'company-1' });
    });
  });

  describe('removeSavedCardAction', () => {
    it('gates on MANAGE_BILLING', async () => {
      mockHasCapability.mockResolvedValue(false);
      const res = await removeSavedCardAction();
      expect(res).toEqual({ ok: false, error: 'unauthorized' });
      expect(mockDetachSavedCardPaymentMethod).not.toHaveBeenCalled();
    });

    it('returns no_wallet when the company has no wallet row, and NEVER provisions one', async () => {
      mockFindByCompanyId.mockResolvedValue(undefined);
      const res = await removeSavedCardAction();
      expect(res).toEqual({ ok: false, error: 'no_wallet' });
      expect(mockDetachSavedCardPaymentMethod).not.toHaveBeenCalled();
      expect(mockEnsureForCompany).not.toHaveBeenCalled();
    });

    it('passes through the effective mode, using the wallet resolved from the SESSION company', async () => {
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1' });
      mockDetachSavedCardPaymentMethod.mockResolvedValue({
        removed: true,
        lowBalanceMode: 'notify_only',
        modeReconciled: true,
      });

      const res = await removeSavedCardAction();

      expect(res).toEqual({ ok: true, lowBalanceMode: 'notify_only', modeReconciled: true });
      // The wallet id crossing the internal hop is the one resolved from
      // `findByCompanyId(actor.companyId)` — never anything the client could supply. The actor
      // id is the SESSION's own user id (FIX ROUND 3 N2) — also never client-supplied.
      expect(mockDetachSavedCardPaymentMethod).toHaveBeenCalledWith('wallet-1', 'user-1');
    });

    it('threads the actor id from the SESSION, never from an argument — removeSavedCardAction takes none (FIX ROUND 3 N2)', async () => {
      // A different session actor than the fixture default proves the id is READ from the
      // session at call time, not hard-coded coincidence — and the action's own signature
      // (`removeSavedCardAction(): Promise<...>`) structurally forbids a caller-supplied one.
      mockRequireUser.mockResolvedValue({ id: 'user-42' });
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1' });
      mockDetachSavedCardPaymentMethod.mockResolvedValue({
        removed: true,
        lowBalanceMode: 'notify_only',
        modeReconciled: false,
      });

      await removeSavedCardAction();

      expect(mockDetachSavedCardPaymentMethod).toHaveBeenCalledWith('wallet-1', 'user-42');
    });

    it('maps a CreditApiError to error, logging walletId + companyId for forensics (security LOW)', async () => {
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1' });
      mockDetachSavedCardPaymentMethod.mockRejectedValue(
        new TestCreditApiError('failed', 502, { error: 'stripe_detach_failed' })
      );

      const res = await removeSavedCardAction();

      expect(res).toEqual({ ok: false, error: 'error' });
      const [, context] = mockLogError.mock.calls[0] as [string, Record<string, unknown>];
      expect(context).toMatchObject({ walletId: 'wallet-1', companyId: 'company-1' });
    });

    it('maps the 409 settlement_outstanding refusal to its own error arm — never the generic error (security MEDIUM)', async () => {
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1' });
      mockDetachSavedCardPaymentMethod.mockRejectedValue(
        new TestCreditApiError('conflict', 409, { error: 'settlement_outstanding' })
      );

      const res = await removeSavedCardAction();

      expect(res).toEqual({ ok: false, error: 'settlement_outstanding' });
      // A refusal is expected/user-actionable, not a fault — warn, not error.
      expect(mockLogWarn).toHaveBeenCalledWith(
        'Saved card removal refused — settlement outstanding on the wallet',
        { walletId: 'wallet-1', companyId: 'company-1' }
      );
      expect(mockLogError).not.toHaveBeenCalled();
    });

    describe('D10.6 — the 409 upcoming_bookings_uncovered refusal', () => {
      function refuse(body: Record<string, unknown>): void {
        mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1' });
        mockDetachSavedCardPaymentMethod.mockRejectedValue(
          new TestCreditApiError('conflict', 409, {
            error: 'upcoming_bookings_uncovered',
            ...body,
          })
        );
      }

      it('maps it to its own arm carrying the api figures and the server-read company name — never the generic error', async () => {
        refuse({ topUpNeededMinor: 123_450, reservedBookingCount: 2 });
        mockFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });

        const res = await removeSavedCardAction();

        expect(res).toEqual({
          ok: false,
          error: 'upcoming_bookings_uncovered',
          topUpNeededMinor: 123_450,
          reservedBookingCount: 2,
          companyName: 'Northwind Industrial',
        });
        // The name is read for the SESSION's company — never anything client-supplied.
        expect(mockFindNameById).toHaveBeenCalledWith('company-1');
        // Expected and user-actionable: warn with the figures, not error.
        expect(mockLogWarn).toHaveBeenCalledWith(
          'Saved card removal refused — upcoming bookings are not covered by the balance',
          {
            walletId: 'wallet-1',
            companyId: 'company-1',
            topUpNeededMinor: 123_450,
            reservedBookingCount: 2,
          }
        );
        expect(mockLogError).not.toHaveBeenCalled();
      });

      it('a failed or empty company-name read degrades to a null name — the refusal itself is still returned', async () => {
        refuse({ topUpNeededMinor: 30_000, reservedBookingCount: 1 });
        mockFindNameById.mockRejectedValue(new Error('db blip'));
        expect(await removeSavedCardAction()).toMatchObject({
          ok: false,
          error: 'upcoming_bookings_uncovered',
          companyName: null,
        });

        mockFindNameById.mockResolvedValue(undefined);
        expect(await removeSavedCardAction()).toMatchObject({ companyName: null });
      });

      it.each([
        ['a missing top-up figure', { reservedBookingCount: 2 }],
        ['a missing count', { topUpNeededMinor: 30_000 }],
        ['a zero figure', { topUpNeededMinor: 0, reservedBookingCount: 2 }],
        ['a fractional figure', { topUpNeededMinor: 30_000.5, reservedBookingCount: 2 }],
        ['a zero count', { topUpNeededMinor: 30_000, reservedBookingCount: 0 }],
      ])(
        '%s is a contract break — the generic error, never a made-up figure',
        async (_name, body) => {
          refuse(body);

          expect(await removeSavedCardAction()).toEqual({ ok: false, error: 'error' });
          expect(mockLogError).toHaveBeenCalledTimes(1);
        }
      );
    });
  });

  describe('getTopUpCreditStatusAction', () => {
    it('gates on MANAGE_BILLING and reads nothing', async () => {
      mockHasCapability.mockResolvedValue(false);
      expect(await getTopUpCreditStatusAction('pi_1')).toEqual({ status: 'unauthorized' });
      expect(mockFindByCompanyId).not.toHaveBeenCalled();
      expect(mockFindByIdempotencyKey).not.toHaveBeenCalled();
    });

    it('asks the ledger for the PI-derived manual_purchase key', async () => {
      await getTopUpCreditStatusAction('pi_abc');
      expect(mockFindByIdempotencyKey).toHaveBeenCalledWith('manual_purchase:pi_abc');
    });

    it('returns credited with the ACTOR-OWN wallet balance once the entry lands', async () => {
      // ⚠ Deliberately NOT `previous + amount + promo` — the standing guard that the answer is a
      // READ of the wallet, never arithmetic.
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1', balanceMinor: 137_500 });
      mockFindByIdempotencyKey.mockResolvedValue({ id: 'le_1', walletId: 'wallet-1' });

      expect(await getTopUpCreditStatusAction('pi_1')).toEqual({
        status: 'credited',
        balanceMinor: 137_500,
        promoGranted: null, // no promo asked about
        mandateActive: false,
      });
    });

    it('reports mandateActive by the same predicate the booking gate reads', async () => {
      mockFindByIdempotencyKey.mockResolvedValue({ id: 'le_1', walletId: 'wallet-1' });
      const live = {
        id: 'wallet-1',
        balanceMinor: 30_000,
        mandateStatus: 'active',
        stripeCustomerId: 'cus_1',
        stripePaymentMethodId: 'pm_1',
      };

      mockFindByCompanyId.mockResolvedValue(live);
      expect(await getTopUpCreditStatusAction('pi_1')).toMatchObject({ mandateActive: true });

      // The purchase webhook cleared the mandate when the new card replaced the old one.
      mockFindByCompanyId.mockResolvedValue({ ...live, mandateStatus: null });
      expect(await getTopUpCreditStatusAction('pi_1')).toMatchObject({ mandateActive: false });

      mockFindByCompanyId.mockResolvedValue({ ...live, stripePaymentMethodId: null });
      expect(await getTopUpCreditStatusAction('pi_1')).toMatchObject({ mandateActive: false });
    });

    it('answers promoGranted TRUE only when the grant key is in the ledger', async () => {
      // The settlement webhook re-validates the promo and can SKIP the grant while the base
      // credit lands — so the receipt must ASK, not render the bonus off apply-time state.
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1', balanceMinor: 105_000 });
      const PROMO_ID = '550e8400-e29b-41d4-a716-446655440077';
      mockFindByIdempotencyKey.mockImplementation((key: string) =>
        key === 'manual_purchase:pi_1' || key === `promo:wallet-1:${PROMO_ID}`
          ? { id: 'le', walletId: 'wallet-1' }
          : undefined
      );

      const res = await getTopUpCreditStatusAction('pi_1', PROMO_ID);

      expect(res).toEqual({
        status: 'credited',
        balanceMinor: 105_000,
        promoGranted: true,
        mandateActive: false,
      });
      // The grant key is checked against the ACTOR's wallet — the wallet id is half the key.
      expect(mockFindByIdempotencyKey).toHaveBeenCalledWith(`promo:wallet-1:${PROMO_ID}`);
    });

    it('answers promoGranted FALSE when the purchase credited but the grant was skipped', async () => {
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1', balanceMinor: 100_000 });
      mockFindByIdempotencyKey.mockImplementation((key: string) =>
        key === 'manual_purchase:pi_1' ? { id: 'le', walletId: 'wallet-1' } : undefined
      );

      const res = await getTopUpCreditStatusAction('pi_1', '550e8400-e29b-41d4-a716-446655440077');

      expect(res).toEqual({
        status: 'credited',
        balanceMinor: 100_000,
        promoGranted: false,
        mandateActive: false,
      });
    });

    it('answers promoGranted FALSE (never an error) for a malformed promoCodeId', async () => {
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1', balanceMinor: 100_000 });
      mockFindByIdempotencyKey.mockImplementation((key: string) =>
        key === 'manual_purchase:pi_1' ? { id: 'le', walletId: 'wallet-1' } : undefined
      );

      const res = await getTopUpCreditStatusAction('pi_1', 'not-a-uuid');

      expect(res).toMatchObject({ status: 'credited', promoGranted: false });
    });

    it('returns pending while the webhook has not posted the entry', async () => {
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1', balanceMinor: 2_500 });
      mockFindByIdempotencyKey.mockResolvedValue(undefined);

      expect(await getTopUpCreditStatusAction('pi_1')).toEqual({
        status: 'pending',
        balanceMinor: 2_500,
      });
    });

    it('⚠ IDOR — an entry on ANOTHER wallet reads exactly like no entry, and leaks no balance', async () => {
      // The key is `manual_purchase:{piId}` — derived wholly from caller input, so it is
      // guessable. A foreign hit must be reported to nobody.
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-mine', balanceMinor: 2_500 });
      mockFindByIdempotencyKey.mockResolvedValue({
        id: 'le_other',
        walletId: 'wallet-someone-else',
        // Present precisely so the assertion below can prove it never escapes.
        amountMinor: 999_999,
      });

      const res = await getTopUpCreditStatusAction('pi_guessed');

      expect(res).toEqual({ status: 'pending', balanceMinor: 2_500 });
      expect(JSON.stringify(res)).not.toContain('999999');
      expect(JSON.stringify(res)).not.toContain('wallet-someone-else');
      expect(mockLogWarn).toHaveBeenCalledWith(
        'Top-up credit status asked about a PaymentIntent from another wallet',
        expect.objectContaining({ companyId: 'company-1', walletId: 'wallet-mine' })
      );
    });

    it('⚠ a company with NO wallet row reads pending at 0 — and NEVER mints one', async () => {
      // `ensureForCompany` is a WRITE, and this read runs ~13 times per receipt. A status check
      // must not conjure a wallet for a company that never bought anything.
      mockFindByCompanyId.mockResolvedValue(undefined);

      expect(await getTopUpCreditStatusAction('pi_1')).toEqual({
        status: 'pending',
        balanceMinor: 0,
      });
      expect(mockEnsureForCompany).not.toHaveBeenCalled();
      // No wallet ⇒ nothing to scope a ledger answer to, so it never asks.
      expect(mockFindByIdempotencyKey).not.toHaveBeenCalled();
    });

    it('rejects a structurally invalid id without a DB round-trip', async () => {
      expect(await getTopUpCreditStatusAction('x'.repeat(256))).toEqual({ status: 'error' });
      expect(mockFindByCompanyId).not.toHaveBeenCalled();
    });

    it('logs and returns error — carrying NO balance — when the read throws', async () => {
      mockFindByIdempotencyKey.mockRejectedValue(new Error('pool exhausted'));

      const res = await getTopUpCreditStatusAction('pi_1');

      // Reporting a DB blip as `balanceMinor: 0` would be the same class of lie the client
      // arithmetic was.
      expect(res).toEqual({ status: 'error' });
      expect(mockLogError).toHaveBeenCalledWith(
        'Top-up credit status read failed',
        expect.objectContaining({ error: 'pool exhausted' })
      );
    });
  });

  describe('getWalletMandateStatusAction', () => {
    const live = {
      id: 'wallet-1',
      mandateStatus: 'active',
      stripeCustomerId: 'cus_1',
      stripePaymentMethodId: 'pm_1',
    };

    it('gates on MANAGE_BILLING and reads nothing', async () => {
      mockHasCapability.mockResolvedValue(false);
      expect(await getWalletMandateStatusAction()).toEqual({ status: 'unauthorized' });
      expect(mockFindByCompanyId).not.toHaveBeenCalled();
    });

    it('never provisions a wallet', async () => {
      await getWalletMandateStatusAction();
      expect(mockEnsureForCompany).not.toHaveBeenCalled();
    });

    it('is pending when there is no wallet row', async () => {
      mockFindByCompanyId.mockResolvedValue(undefined);
      expect(await getWalletMandateStatusAction()).toEqual({ status: 'pending' });
    });

    it('is active only when the mandate is live with a card on file', async () => {
      mockFindByCompanyId.mockResolvedValue(live);
      expect(await getWalletMandateStatusAction()).toEqual({ status: 'active' });

      mockFindByCompanyId.mockResolvedValue({ ...live, stripePaymentMethodId: null });
      expect(await getWalletMandateStatusAction()).toEqual({ status: 'pending' });
    });

    it('is failed for a failed mandate', async () => {
      mockFindByCompanyId.mockResolvedValue({ ...live, mandateStatus: 'failed' });
      expect(await getWalletMandateStatusAction()).toEqual({ status: 'failed' });
    });

    it.each(['pending', 'requires_action', null])(
      'reports %s as pending',
      async (mandateStatus) => {
        mockFindByCompanyId.mockResolvedValue({ ...live, mandateStatus });
        expect(await getWalletMandateStatusAction()).toEqual({ status: 'pending' });
      }
    );

    it('logs and returns error when the read throws', async () => {
      mockFindByCompanyId.mockRejectedValue(new Error('pool exhausted'));
      expect(await getWalletMandateStatusAction()).toEqual({ status: 'error' });
      expect(mockLogError).toHaveBeenCalledWith(
        'Wallet mandate status read failed',
        expect.objectContaining({ error: 'pool exhausted' })
      );
    });

    it('refuses under impersonation', async () => {
      mockRequireUser.mockResolvedValue({
        id: 'user-1',
        isImpersonating: true,
        impersonatorUserId: 'admin-1',
      });
      expect(await getWalletMandateStatusAction()).toEqual({ status: 'unauthorized' });
    });
  });

  describe('nudgeBillingAdminAction', () => {
    it('publishes credit.topup.requested without a MANAGE_BILLING gate', async () => {
      const res = await nudgeBillingAdminAction();
      expect(res).toEqual({ ok: true });
      expect(mockHasCapability).not.toHaveBeenCalled();
      expect(mockPublish).toHaveBeenCalledWith(
        'credit.topup.requested',
        expect.objectContaining({ companyId: 'company-1', requestedByUserId: 'user-1' })
      );
    });

    it('window-buckets the correlationId so repeat nudges dedup within the hour', async () => {
      await nudgeBillingAdminAction();
      await nudgeBillingAdminAction();
      const first = mockPublish.mock.calls[0]?.[1] as { correlationId: string };
      const second = mockPublish.mock.calls[1]?.[1] as { correlationId: string };
      expect(first.correlationId).toMatch(/^topup-nudge:company-1:user-1:\d+$/);
      // Same (company, user, hour) → identical id → the engine's jobId dedups the repeat.
      expect(second.correlationId).toBe(first.correlationId);
    });

    it('logs and returns error on a publish throw', async () => {
      mockPublish.mockRejectedValue(new Error('queue down'));
      expect(await nudgeBillingAdminAction()).toEqual({ ok: false, error: 'error' });
      expect(mockLogError).toHaveBeenCalled();
    });
  });

  describe('saveBillingEmailAction (BAL-522)', () => {
    it('returns invalid_input for a blank or malformed email, and never calls the api', async () => {
      expect(await saveBillingEmailAction({ billingEmail: '   ' })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await saveBillingEmailAction({ billingEmail: 'not-an-email' })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(mockSetCompanyBillingEmail).not.toHaveBeenCalled();
    });

    it('returns unauthorized when the actor lacks MANAGE_BILLING, and never calls the api', async () => {
      mockHasCapability.mockResolvedValue(false);
      const result = await saveBillingEmailAction({ billingEmail: 'dana@northwind.test' });
      expect(result).toEqual({ ok: false, error: 'unauthorized' });
      expect(mockSetCompanyBillingEmail).not.toHaveBeenCalled();
    });

    it('calls the api client with the SESSION-resolved companyId/actorUserId — never anything from the input', async () => {
      mockSetCompanyBillingEmail.mockResolvedValue({
        status: 'updated',
        billingEmail: 'dana@northwind.test',
        setAt: '2026-08-10T00:00:00.000Z',
      });

      await saveBillingEmailAction({ billingEmail: 'dana@northwind.test' });

      expect(mockSetCompanyBillingEmail).toHaveBeenCalledWith({
        companyId: 'company-1',
        actorUserId: 'user-1',
        billingEmail: 'dana@northwind.test',
      });
    });

    it('resolves ok:true with the response billingEmail/setAt and the session display name', async () => {
      mockRequireUser.mockResolvedValue({ id: 'user-1', firstName: 'Dana', lastName: 'Okoro' });
      mockSetCompanyBillingEmail.mockResolvedValue({
        status: 'updated',
        billingEmail: 'dana@northwind.test',
        setAt: '2026-08-10T00:00:00.000Z',
      });

      const result = await saveBillingEmailAction({ billingEmail: 'dana@northwind.test' });

      expect(result).toEqual({
        ok: true,
        status: 'updated',
        billingEmail: 'dana@northwind.test',
        source: 'set',
        setAt: '2026-08-10T00:00:00.000Z',
        setByName: 'Dana Okoro',
      });
    });

    // REVIEW FIX — an `unchanged` reply wrote NOTHING, so the row still says whatever it said
    // before (possibly `seeded`, possibly attributed to someone else, on a date this actor had
    // nothing to do with). Claiming `source: 'set'` + this actor's name there would repaint a
    // provenance screen with a claim the database contradicts.
    it('an unchanged reply carries NO provenance — no source, no setAt, no setByName', async () => {
      mockRequireUser.mockResolvedValue({ id: 'user-1', firstName: 'Dana', lastName: 'Okoro' });
      mockSetCompanyBillingEmail.mockResolvedValue({
        status: 'unchanged',
        billingEmail: 'dana@northwind.test',
        setAt: '2026-07-01T00:00:00.000Z',
      });

      const result = await saveBillingEmailAction({ billingEmail: 'dana@northwind.test' });

      expect(result).toEqual({
        ok: true,
        status: 'unchanged',
        billingEmail: 'dana@northwind.test',
      });
    });

    it('maps a 403 forbidden CreditApiError to unauthorized', async () => {
      mockSetCompanyBillingEmail.mockRejectedValue(
        new TestCreditApiError('forbidden', 403, { error: 'forbidden' })
      );
      const result = await saveBillingEmailAction({ billingEmail: 'dana@northwind.test' });
      expect(result).toEqual({ ok: false, error: 'unauthorized' });
    });

    it('logs (never the address) and returns error on a generic failure', async () => {
      mockSetCompanyBillingEmail.mockRejectedValue(new Error('network blip'));
      const result = await saveBillingEmailAction({ billingEmail: 'dana@northwind.test' });
      expect(result).toEqual({ ok: false, error: 'error' });
      expect(mockLogError).toHaveBeenCalledWith(
        'Billing email save failed',
        expect.objectContaining({ companyId: 'company-1' })
      );
      const [, meta] = mockLogError.mock.calls[0] as [string, Record<string, unknown>];
      expect(JSON.stringify(meta)).not.toContain('dana@northwind.test');
    });
  });

  // ── BAL-528 — destructive money actions refuse under an impersonated session ────────────────
  //
  // INERT TODAY (no impersonation entry point exists), but the guard is real code and must be
  // proven against the REAL predicate — `@/lib/auth/impersonation` is deliberately NOT mocked
  // anywhere in this file. Every case below sets `isImpersonating: true` on the mocked session
  // user; `mockRequireUser` already drives both `requireUser` and `requireOnboardedUser` (see the
  // `@/lib/auth/session` mock above), so no new mock plumbing is needed.
  describe('BAL-528 impersonation refusal', () => {
    beforeEach(() => {
      // BAL-553 — `impersonatorUserId` set alongside the flag, so the exact-payload test below
      // is a real mutation proof: revert the guard's payload change and it fails.
      mockRequireUser.mockResolvedValue({
        id: 'user-1',
        isImpersonating: true,
        impersonatorUserId: 'admin-1',
      });
    });

    // Six mutations, one table — near-identical bodies otherwise, which is exactly the shape
    // `npx jscpd` flags against SonarCloud's <3% new-code duplication gate.
    it.each([
      [
        'startPurchaseAction',
        () => startPurchaseAction(baseStartInput()),
        [mockCreatePurchaseIntent, mockEnsureForCompany, mockCreateMandateSetupIntent],
      ],
      [
        'saveLowBalanceConfigAction',
        () =>
          saveLowBalanceConfigAction({
            lowBalanceMode: 'notify_only',
            topupReloadMinor: 30_000,
            topupThresholdMinor: 5_000,
          }),
        [mockUpdateConfig, mockEnsureForCompany],
      ],
      [
        'armSavedCardMandateAction',
        () => armSavedCardMandateAction({ clientRequestId: CLIENT_REQUEST_ID }),
        [mockConfirmSavedCardMandate, mockFindByCompanyId],
      ],
      [
        'startCardCaptureAction',
        () => startCardCaptureAction(),
        [mockCreateMandateSetupIntent, mockEnsureForCompany],
      ],
      [
        'removeSavedCardAction',
        () => removeSavedCardAction(),
        [mockDetachSavedCardPaymentMethod, mockFindByCompanyId],
      ],
      [
        'saveBillingEmailAction',
        () => saveBillingEmailAction({ billingEmail: 'billing@northwind.test' }),
        [mockSetCompanyBillingEmail],
      ],
    ] as const)(
      '%s refuses under an impersonated session and fires none of its side effects',
      async (_name, invoke, forbiddenMocks) => {
        const res = await invoke();
        expect(res).toMatchObject({ ok: false, error: 'unauthorized' });
        for (const mock of forbiddenMocks) {
          expect(mock).not.toHaveBeenCalled();
        }
      }
    );

    it("⚠ the refusal names the acting company, the specific action, and the session's user id", async () => {
      await removeSavedCardAction();

      expect(mockLogWarn).toHaveBeenCalledWith(IMPERSONATION_REFUSAL_MESSAGE, {
        action: 'removeSavedCardAction',
        companyId: 'company-1',
        actorUserId: 'user-1',
        impersonatorUserId: 'admin-1',
      });
    });

    it('⚠ the refusal precedes the membership read — no DB round-trip is paid to say no', async () => {
      await removeSavedCardAction();

      expect(mockHasCapability).not.toHaveBeenCalled();
    });

    it('getTopUpCreditStatusAction still ANSWERS under impersonation (the skill permits billing reads)', async () => {
      mockFindByCompanyId.mockResolvedValue({ id: 'wallet-1', balanceMinor: 100_000 });
      mockFindByIdempotencyKey.mockResolvedValue(undefined);

      const res = await getTopUpCreditStatusAction('pi_1');

      expect(res).toEqual({ status: 'pending', balanceMinor: 100_000 });
      // Proves the exemption reaches the repo, not merely that nothing threw (mirrors the
      // validatePromoAction exemption test directly below).
      expect(mockFindByCompanyId).toHaveBeenCalled();
      // A polled read firing a warn ~13× per receipt would be noise — it must stay silent.
      expect(mockLogWarn).not.toHaveBeenCalledWith(
        IMPERSONATION_REFUSAL_MESSAGE,
        expect.anything()
      );
    });

    it('validatePromoAction still ANSWERS under impersonation', async () => {
      mockValidate.mockResolvedValue({ ok: true, promoCodeId: 'p1', grantMinor: 5_000 });

      const res = await validatePromoAction('WELCOME50');

      expect(res).toEqual({ ok: true, grantMinor: 5_000, promoCodeId: 'p1' });
      // Proves the exemption reaches the repo, not merely that nothing threw.
      expect(mockValidate).toHaveBeenCalled();
      expect(mockLogWarn).not.toHaveBeenCalledWith(
        IMPERSONATION_REFUSAL_MESSAGE,
        expect.anything()
      );
    });
  });
});
