import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type Stripe from 'stripe';
import type { SettlementFields, StripeEffect } from './types.js';

interface DeriveInput {
  reason: string;
  paymentIntentId?: string;
  walletId?: string;
  triggeringEntryId?: string;
  sessionId?: string;
}

const {
  mockApplyLedgerEntry,
  mockAuditRecord,
  mockApplyMandate,
  mockApplyMandateStatus,
  mockRedeem,
  mockDeriveIdempotencyKey,
  mockRetrieveSettlement,
  mockPaymentIntentsRetrieve,
  mockChargesRetrieve,
  mockSessionFindById,
  mockMarkSettlementResult,
  mockReceivableOpen,
  mockReceivableClear,
  mockReceivableClearOpenForWallet,
  mockEarliestOpenDebtAnchor,
  mockSumPromoGrantedSince,
  mockAcquireWalletLock,
  mockPublishSessionSettled,
  mockPublishSettlementFailure,
  mockPublishReceivableCleared,
  mockNotificationPublish,
  mockWalletFindById,
  mockClearPendingTopup,
  mockPublishAutoTopupExecuted,
  mockPublishAutoTopupFailed,
  mockTriggerAutoTopup,
  mockApplySavedCardDisplay,
  mockListByPaymentMethodId,
  mockRefreshSavedCardDisplay,
  mockClearSavedCard,
  mockClearSavedCardAndReconcileMode,
  mockRetrieveCardDisplay,
  mockTrackServer,
  mockCreatePendingInvoice,
  mockCreatePendingAdjustmentNote,
  mockFindInvoiceForLedgerEntry,
  mockFindCashInByStripeChargeId,
  mockApplyTopupRefund,
  mockEnqueueTaxDocumentIssue,
  mockRefundsList,
  mockLog,
  REPAIR_TX,
} = vi.hoisted(() => ({
  // Default: a fresh credit onto a wallet the receipt can read (companyId/balance/expiry).
  mockApplyLedgerEntry: vi.fn(async () => ({
    deduped: false,
    entry: { id: 'ledger_1' },
    wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
  })),
  mockAuditRecord: vi.fn(),
  mockApplyMandate: vi.fn(),
  mockApplyMandateStatus: vi.fn(),
  mockRedeem: vi.fn(),
  mockDeriveIdempotencyKey: vi.fn((input: DeriveInput) => {
    switch (input.reason) {
      case 'manual_purchase':
        return `manual_purchase:${input.paymentIntentId}`;
      case 'auto_topup':
        return `auto_topup:${input.walletId}:${input.triggeringEntryId}`;
      case 'overdraft_settlement':
        return `overdraft_settlement:${input.sessionId}`;
      default:
        return String(input.reason);
    }
  }),
  mockRetrieveSettlement: vi.fn(),
  mockPaymentIntentsRetrieve: vi.fn(),
  mockChargesRetrieve: vi.fn(),
  mockSessionFindById: vi.fn(),
  // BAL-474 (D5.2 / D7.4, V4-F6) — `markSettlementResult` is compare-and-set and RETURNS the row it
  // found; `handleOverdraftChargeFailed` reads `settlementStatus` off it. A bare `vi.fn()` resolves
  // `undefined` and every async-failure case below would throw. The default is a row still in
  // flight — the stamp APPLIED; individual cases override it with `{ settlementStatus: 'settled' }`.
  mockMarkSettlementResult: vi.fn(
    async (): Promise<{ settlementStatus: string }> => ({ settlementStatus: 'failed' })
  ),
  mockReceivableOpen: vi.fn(),
  mockReceivableClear: vi.fn(),
  // BAL-535 — default: nothing open on the wallet, so `clearReceivablesCoveredByCredit` is a
  // silent no-op for every EXISTING test fixture that does not explicitly override this. The
  // explicit return type is required — otherwise TS infers `never[]` from this empty-array
  // implementation and every `mockResolvedValueOnce([{ ...row }])` override below fails to typecheck.
  mockReceivableClearOpenForWallet: vi.fn(
    async (): Promise<
      Array<{
        id: string;
        companyId: string;
        sessionId: string;
        amountMinor: number;
        status: string;
      }>
    > => []
  ),
  // BAL-535 fix round B1 — the coverage decision now asks TWO questions before it clears:
  // "when did the oldest still-open debt on this wallet become outstanding" and "how much promo
  // credit has landed since". Default: NOTHING is open (`undefined`), so `assessCashCoverage`
  // short-circuits and every EXISTING fixture is a silent no-op that never reaches the promo sum.
  mockEarliestOpenDebtAnchor: vi.fn(async (): Promise<Date | undefined> => undefined),
  mockSumPromoGrantedSince: vi.fn(async (): Promise<number> => 0),
  // M2 — both R3b sites now take the wallet advisory lock before they write.
  mockAcquireWalletLock: vi.fn(),
  mockPublishSessionSettled: vi.fn(),
  mockPublishSettlementFailure: vi.fn(),
  mockPublishReceivableCleared: vi.fn(),
  mockNotificationPublish: vi.fn(),
  mockWalletFindById: vi.fn(),
  mockClearPendingTopup: vi.fn(),
  mockPublishAutoTopupExecuted: vi.fn(),
  mockPublishAutoTopupFailed: vi.fn(),
  mockTriggerAutoTopup: vi.fn(),
  mockApplySavedCardDisplay: vi.fn(),
  // BAL-515 — the `payment_method.*` arms. Default: no wallet holds the payment method.
  mockListByPaymentMethodId: vi.fn(async (): Promise<Array<{ id: string }>> => []),
  mockRefreshSavedCardDisplay: vi.fn(),
  mockClearSavedCard: vi.fn(),
  // BAL-521 §3 — default: not card-backed, nothing reconciled. Individual cases override.
  mockClearSavedCardAndReconcileMode: vi.fn(async () => ({
    wallet: { id: 'wallet_1', companyId: 'company_1', lowBalanceMode: 'notify_only' },
    modeReconciled: false,
    auditEventId: 'audit_1',
    previousLowBalanceMode: 'notify_only',
  })),
  // Default: Stripe has no card facts to give (the common case in these fixtures, whose PIs
  // carry no customer / payment_method). Individual cases override it.
  mockRetrieveCardDisplay: vi.fn(async () => null),
  mockTrackServer: vi.fn(),
  // BAL-714 — tax documents + refunds.
  mockCreatePendingInvoice: vi.fn(async () => 'doc_inv_1'),
  mockCreatePendingAdjustmentNote: vi.fn(async (): Promise<string | null> => 'doc_adj_1'),
  mockFindInvoiceForLedgerEntry: vi.fn(
    async (): Promise<Record<string, unknown> | undefined> => undefined
  ),
  mockFindCashInByStripeChargeId: vi.fn(
    async (): Promise<Record<string, unknown> | undefined> => undefined
  ),
  mockApplyTopupRefund: vi.fn(
    async (): Promise<{
      outcome: string;
      debitedMinor?: number;
      refundEntryId?: string;
      balanceAfterMinor?: number;
    }> => ({
      outcome: 'applied',
      debitedMinor: 0,
      refundEntryId: 'refund_row',
    })
  ),
  mockEnqueueTaxDocumentIssue: vi.fn(async () => undefined),
  mockRefundsList: vi.fn(),
  mockLog: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  /** Identity marker for the transaction `applyOverdraftSettlementFromStripe` opens itself. */
  REPAIR_TX: { __repairTx: true },
}));

vi.mock('@balo/shared/logging', () => ({
  createLogger: () => mockLog,
}));
vi.mock('@balo/analytics/server', () => ({
  trackServer: mockTrackServer,
  CREDIT_SERVER_EVENTS: { MANUAL_PURCHASE_CREDITED: 'credit_manual_purchase_credited' },
}));
vi.mock('@balo/db', () => ({
  applyLedgerEntry: mockApplyLedgerEntry,
  auditEventsRepository: { record: mockAuditRecord },
  creditWalletsRepository: {
    applyMandate: mockApplyMandate,
    applyMandateStatus: mockApplyMandateStatus,
    applySavedCardDisplay: mockApplySavedCardDisplay,
    findById: mockWalletFindById,
    clearPendingTopup: mockClearPendingTopup,
    listByStripePaymentMethodId: mockListByPaymentMethodId,
    refreshSavedCardDisplay: mockRefreshSavedCardDisplay,
    clearSavedCard: mockClearSavedCard,
    clearSavedCardAndReconcileMode: mockClearSavedCardAndReconcileMode,
  },
  creditSessionsRepository: {
    findById: mockSessionFindById,
    markSettlementResult: mockMarkSettlementResult,
  },
  creditReceivablesRepository: {
    open: mockReceivableOpen,
    clear: mockReceivableClear,
    clearOpenForWallet: mockReceivableClearOpenForWallet,
    earliestOpenDebtAnchor: mockEarliestOpenDebtAnchor,
  },
  creditLedgerRepository: {
    sumPromoGrantedSince: mockSumPromoGrantedSince,
    findCashInByStripeChargeId: mockFindCashInByStripeChargeId,
    applyTopupRefund: mockApplyTopupRefund,
  },
  taxDocumentsRepository: {
    createPendingInvoice: mockCreatePendingInvoice,
    createPendingAdjustmentNote: mockCreatePendingAdjustmentNote,
    findInvoiceForLedgerEntry: mockFindInvoiceForLedgerEntry,
  },
  acquireWalletLock: mockAcquireWalletLock,
  promoRedemptionsRepository: { redeem: mockRedeem },
  deriveIdempotencyKey: mockDeriveIdempotencyKey,
  // `applyOverdraftSettlementFromStripe` opens its own transaction (every other export here is
  // handed one by its caller). The stub runs the callback with a marker handle so the assertions
  // below can prove the ledger write and the mark + clear share ONE transaction.
  db: { transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(REPAIR_TX) },
}));
vi.mock('../credit-session/notify.js', () => ({
  publishSessionSettled: mockPublishSessionSettled,
  publishSettlementFailure: mockPublishSettlementFailure,
  publishReceivableCleared: mockPublishReceivableCleared,
}));
vi.mock('../../notifications/publisher.js', () => ({
  notificationEvents: { publish: mockNotificationPublish },
}));
vi.mock('../../lib/stripe.js', () => ({
  getStripeClient: () => ({
    paymentIntents: { retrieve: mockPaymentIntentsRetrieve },
    charges: { retrieve: mockChargesRetrieve },
    refunds: { list: mockRefundsList },
  }),
}));
vi.mock('../tax/issue-tax-documents.js', () => ({
  enqueueTaxDocumentIssue: mockEnqueueTaxDocumentIssue,
}));
vi.mock('./charges.js', () => ({ retrieveSettlement: mockRetrieveSettlement }));
vi.mock('./mandate.js', () => ({ retrieveCardDisplay: mockRetrieveCardDisplay }));
vi.mock('../credit/auto-topup.js', () => ({
  publishAutoTopupExecuted: mockPublishAutoTopupExecuted,
  publishAutoTopupFailed: mockPublishAutoTopupFailed,
  triggerAutoTopupBestEffort: mockTriggerAutoTopup,
}));

import {
  applyAutoTopupFromStripe,
  applyOverdraftSettlementFromStripe,
  applyStripeEffect,
  resolveStripeEffect,
} from './dispatch.js';
import { StripeRefundBeforeCreditError, StripeSettlementError } from './errors.js';

/** Build a minimal Stripe.Event shell for the dispatcher's `switch (event.type)`. */
function event(type: string, object: Record<string, unknown>): Stripe.Event {
  return { id: `evt_${type}`, type, data: { object } } as unknown as Stripe.Event;
}

const SETTLEMENT: SettlementFields = {
  creditAmountMinor: 7600,
  chargedCurrency: 'usd',
  chargedAmountMinor: 5000,
  fxRate: '1.52',
  stripePaymentIntentId: 'pi_1',
  stripeChargeId: 'ch_1',
  stripeBalanceTransactionId: 'txn_1',
  // BAL-714 — no tax: a legacy PaymentIntent / overseas client.
  taxMinor: null,
  taxRuleId: null,
  billingEntityId: null,
  billingEntityCode: null,
  taxRateBps: null,
  taxLabel: null,
};

/** A$100.00 credit + A$10.00 GST, settled as A$110.00. */
const TAXED_SETTLEMENT: SettlementFields = {
  creditAmountMinor: 10_000,
  chargedCurrency: 'aud',
  chargedAmountMinor: 11_000,
  fxRate: null,
  stripePaymentIntentId: 'pi_tax',
  stripeChargeId: 'ch_tax',
  stripeBalanceTransactionId: 'txn_tax',
  taxMinor: 1000,
  taxRuleId: 'rule_1',
  billingEntityId: 'entity_1',
  billingEntityCode: 'AU',
  taxRateBps: 1000,
  taxLabel: 'GST',
};

/** A stub transaction handle — the mocked repos ignore it. */
const tx = {} as Parameters<typeof applyStripeEffect>[0];

describe('resolveStripeEffect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('maps payment_intent.succeeded → credit effect (with settlement)', async () => {
    mockRetrieveSettlement.mockResolvedValue(SETTLEMENT);
    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', {
        id: 'pi_1',
        metadata: { walletId: 'wallet_1', reason: 'manual_purchase', memberId: 'member_1' },
      })
    );
    expect(effect).toEqual({
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
      earlyRefunds: [],
    });
    expect(mockRetrieveSettlement).toHaveBeenCalledWith('pi_1');
  });

  it('threads a manual_purchase promoCode from PI metadata into the credit effect', async () => {
    mockRetrieveSettlement.mockResolvedValue(SETTLEMENT);
    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', {
        id: 'pi_1',
        metadata: {
          walletId: 'wallet_1',
          reason: 'manual_purchase',
          memberId: 'member_1',
          promoCode: 'WELCOME50',
        },
      })
    );
    expect(effect).toMatchObject({ kind: 'credit', promoCode: 'WELCOME50' });
  });

  it('never threads a promoCode for a non-manual credit reason (auto_topup)', async () => {
    mockRetrieveSettlement.mockResolvedValue(SETTLEMENT);
    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', {
        id: 'pi_1',
        metadata: {
          walletId: 'wallet_1',
          reason: 'auto_topup',
          triggeringEntryId: 'entry_1',
          promoCode: 'WELCOME50',
        },
      })
    );
    expect(effect).toMatchObject({ kind: 'credit', reason: 'auto_topup', promoCode: null });
  });

  it('returns null for payment_intent.succeeded with missing metadata', async () => {
    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', { id: 'pi_x', metadata: {} })
    );
    expect(effect).toBeNull();
    expect(mockRetrieveSettlement).not.toHaveBeenCalled();
  });

  it('maps payment_intent.payment_failed → charge_failed with Radar-aware outcome', async () => {
    mockChargesRetrieve.mockResolvedValue({
      outcome: { type: 'blocked', reason: 'highest_risk_level' },
    });
    const effect = await resolveStripeEffect(
      event('payment_intent.payment_failed', {
        id: 'pi_2',
        amount: 5000,
        latest_charge: 'ch_2',
        metadata: { walletId: 'wallet_1' },
        last_payment_error: { code: 'card_declined' },
      })
    );
    expect(effect).toEqual({
      kind: 'charge_failed',
      walletId: 'wallet_1',
      paymentIntentId: 'pi_2',
      code: 'card_declined',
      outcome: { type: 'blocked', reason: 'highest_risk_level' },
      reason: null,
      sessionId: null,
      triggeringEntryId: null,
      amountMinor: 5000,
      taxMinor: null,
      taxLabel: null,
    });
  });

  it('maps payment_intent.payment_failed → charge_failed carrying overdraft reason + sessionId', async () => {
    mockChargesRetrieve.mockResolvedValue({ outcome: { type: 'issuer_declined' } });
    const effect = await resolveStripeEffect(
      event('payment_intent.payment_failed', {
        id: 'pi_ov',
        latest_charge: 'ch_ov',
        metadata: { walletId: 'wallet_1', reason: 'overdraft_settlement', sessionId: 'session_9' },
        last_payment_error: { code: 'card_declined' },
      })
    );
    expect(effect).toMatchObject({
      kind: 'charge_failed',
      reason: 'overdraft_settlement',
      sessionId: 'session_9',
    });
  });

  it('maps setup_intent.succeeded → mandate_active', async () => {
    const effect = await resolveStripeEffect(
      event('setup_intent.succeeded', {
        id: 'seti_1',
        customer: 'cus_1',
        payment_method: 'pm_1',
        metadata: { walletId: 'wallet_1' },
      })
    );
    expect(effect).toEqual({
      kind: 'mandate_active',
      walletId: 'wallet_1',
      customerId: 'cus_1',
      paymentMethodId: 'pm_1',
      mandateRef: 'seti_1',
      card: null,
    });
  });

  it('carries the confirmed card display facts into the mandate_active effect', async () => {
    mockRetrieveCardDisplay.mockResolvedValueOnce({
      cardBrand: 'visa',
      cardLast4: '4242',
      cardExpMonth: 8,
      cardExpYear: 2028,
    } as never);
    const effect = await resolveStripeEffect(
      event('setup_intent.succeeded', {
        id: 'seti_1',
        customer: 'cus_1',
        payment_method: 'pm_1',
        metadata: { walletId: 'wallet_1' },
      })
    );
    expect(mockRetrieveCardDisplay).toHaveBeenCalledWith('pm_1');
    expect(effect).toMatchObject({
      kind: 'mandate_active',
      card: { cardBrand: 'visa', cardLast4: '4242', cardExpMonth: 8, cardExpYear: 2028 },
    });
  });

  it('captures the card on a manual_purchase credit, off the event object (no extra PI read)', async () => {
    mockRetrieveSettlement.mockResolvedValue(SETTLEMENT);
    mockRetrieveCardDisplay.mockResolvedValueOnce({
      cardBrand: 'visa',
      cardLast4: '4242',
      cardExpMonth: 8,
      cardExpYear: 2028,
    } as never);
    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', {
        id: 'pi_1',
        customer: 'cus_1',
        payment_method: 'pm_1',
        metadata: { walletId: 'wallet_1', reason: 'manual_purchase', memberId: 'member_1' },
      })
    );
    expect(effect).toMatchObject({
      kind: 'credit',
      cardOnFile: {
        customerId: 'cus_1',
        paymentMethodId: 'pm_1',
        cardBrand: 'visa',
        cardLast4: '4242',
      },
    });
    // The ids came off the event; the only Stripe read is the payment-method one.
    expect(mockPaymentIntentsRetrieve).not.toHaveBeenCalled();
  });

  it('NEVER captures a card on a non-manual credit reason (auto_topup)', async () => {
    mockRetrieveSettlement.mockResolvedValue(SETTLEMENT);
    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', {
        id: 'pi_1',
        customer: 'cus_1',
        payment_method: 'pm_1',
        metadata: {
          walletId: 'wallet_1',
          reason: 'auto_topup',
          triggeringEntryId: 'entry_1',
        },
      })
    );
    expect(effect).toMatchObject({ kind: 'credit', reason: 'auto_topup', cardOnFile: null });
    expect(mockRetrieveCardDisplay).not.toHaveBeenCalled();
  });

  it('lists the charge refunds for a credit whose charge is already refunded (BAL-714)', async () => {
    mockRetrieveSettlement.mockResolvedValue({ ...TAXED_SETTLEMENT, amountRefundedMinor: 11_000 });
    mockRefundsList.mockResolvedValue({
      has_more: false,
      data: [{ id: 're_early', amount: 11_000, created: 1, status: 'succeeded' }],
    });

    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', {
        id: 'pi_tax',
        metadata: { walletId: 'wallet_1', reason: 'auto_topup', triggeringEntryId: 'entry_1' },
      })
    );

    expect(mockRefundsList).toHaveBeenCalledWith({ charge: 'ch_tax', limit: 100 });
    expect(effect).toMatchObject({
      kind: 'credit',
      earlyRefunds: [{ refundId: 're_early', amountMinor: 11_000 }],
    });
  });

  it('applies no early refunds when the charge lists more than one page, and says so', async () => {
    mockRetrieveSettlement.mockResolvedValue({ ...TAXED_SETTLEMENT, amountRefundedMinor: 11_000 });
    mockRefundsList.mockResolvedValue({
      has_more: true,
      data: [{ id: 're_early', amount: 11_000, created: 1, status: 'succeeded' }],
    });

    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', {
        id: 'pi_tax',
        metadata: { walletId: 'wallet_1', reason: 'auto_topup', triggeringEntryId: 'entry_1' },
      })
    );

    expect(mockLog.error).toHaveBeenCalledWith(
      expect.objectContaining({ stripeId: 'ch_tax' }),
      expect.stringContaining('more than')
    );
    expect(effect).toMatchObject({ kind: 'credit', earlyRefunds: [] });
  });

  it('reads no refunds for a credit whose charge has none', async () => {
    mockRetrieveSettlement.mockResolvedValue({ ...TAXED_SETTLEMENT, amountRefundedMinor: 0 });

    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', {
        id: 'pi_tax',
        metadata: { walletId: 'wallet_1', reason: 'auto_topup', triggeringEntryId: 'entry_1' },
      })
    );

    expect(mockRefundsList).not.toHaveBeenCalled();
    expect(effect).toMatchObject({ kind: 'credit', earlyRefunds: [] });
  });

  it('applies no early refunds for a refunded charge that is not in AUD, and says so', async () => {
    mockRetrieveSettlement.mockResolvedValue({
      ...TAXED_SETTLEMENT,
      chargedCurrency: 'usd',
      amountRefundedMinor: 500,
    });

    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', {
        id: 'pi_tax',
        metadata: { walletId: 'wallet_1', reason: 'auto_topup', triggeringEntryId: 'entry_1' },
      })
    );

    expect(mockRefundsList).not.toHaveBeenCalled();
    expect(mockLog.error).toHaveBeenCalled();
    expect(effect).toMatchObject({ kind: 'credit', earlyRefunds: [] });
  });

  it('still credits when the card read fails (fail-soft — a money effect never depends on it)', async () => {
    mockRetrieveSettlement.mockResolvedValue(SETTLEMENT);
    mockRetrieveCardDisplay.mockResolvedValueOnce(null);
    const effect = await resolveStripeEffect(
      event('payment_intent.succeeded', {
        id: 'pi_1',
        customer: 'cus_1',
        payment_method: 'pm_1',
        metadata: { walletId: 'wallet_1', reason: 'manual_purchase', memberId: 'member_1' },
      })
    );
    expect(effect).toMatchObject({ kind: 'credit', cardOnFile: null, settlement: SETTLEMENT });
  });

  it('maps setup_intent.setup_failed → mandate_failed', async () => {
    const effect = await resolveStripeEffect(
      event('setup_intent.setup_failed', { id: 'seti_2', metadata: { walletId: 'wallet_1' } })
    );
    expect(effect).toEqual({ kind: 'mandate_failed', walletId: 'wallet_1' });
  });

  it('maps charge.dispute.created → dispute (walletId recovered from the PaymentIntent)', async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({ metadata: { walletId: 'wallet_1' } });
    const effect = await resolveStripeEffect(
      event('charge.dispute.created', {
        id: 'dp_1',
        charge: 'ch_1',
        payment_intent: 'pi_1',
        amount: 7600,
        currency: 'aud',
        reason: 'fraudulent',
      })
    );
    expect(effect).toEqual({
      kind: 'dispute',
      walletId: 'wallet_1',
      disputeId: 'dp_1',
      chargeId: 'ch_1',
      paymentIntentId: 'pi_1',
      amountMinor: 7600,
      currency: 'aud',
      reason: 'fraudulent',
    });
    expect(mockPaymentIntentsRetrieve).toHaveBeenCalledWith('pi_1');
  });

  it('returns null for an unhandled event type', async () => {
    const effect = await resolveStripeEffect(event('invoice.paid', { id: 'in_1' }));
    expect(effect).toBeNull();
  });

  it('payment_intent.payment_failed with no latest_charge uses last_payment_error as outcome', async () => {
    const effect = await resolveStripeEffect(
      event('payment_intent.payment_failed', {
        id: 'pi_3',
        amount: 10_000,
        latest_charge: null,
        metadata: { walletId: 'wallet_1' },
        last_payment_error: { code: 'card_declined', decline_code: 'generic_decline' },
      })
    );
    expect(effect).toEqual({
      kind: 'charge_failed',
      walletId: 'wallet_1',
      paymentIntentId: 'pi_3',
      code: 'card_declined',
      outcome: { code: 'card_declined', decline_code: 'generic_decline' },
      reason: null,
      sessionId: null,
      triggeringEntryId: null,
      amountMinor: 10_000,
      taxMinor: null,
      taxLabel: null,
    });
    expect(mockChargesRetrieve).not.toHaveBeenCalled();
  });

  it('payment_intent.payment_failed falls back to last_payment_error when the charge retrieve fails', async () => {
    mockChargesRetrieve.mockRejectedValue(new Error('stripe unavailable'));
    const effect = await resolveStripeEffect(
      event('payment_intent.payment_failed', {
        id: 'pi_4',
        amount: 10_000,
        latest_charge: 'ch_4',
        metadata: {}, // no walletId → null
        last_payment_error: { code: 'processing_error' },
      })
    );
    expect(effect).toEqual({
      kind: 'charge_failed',
      walletId: null,
      paymentIntentId: 'pi_4',
      code: 'processing_error',
      outcome: { code: 'processing_error' },
      reason: null,
      sessionId: null,
      triggeringEntryId: null,
      amountMinor: 10_000,
      taxMinor: null,
      taxLabel: null,
    });
  });

  it('returns null for setup_intent.succeeded missing customer / payment_method / walletId', async () => {
    const effect = await resolveStripeEffect(
      event('setup_intent.succeeded', {
        id: 'seti_x',
        customer: null,
        payment_method: null,
        metadata: {},
      })
    );
    expect(effect).toBeNull();
  });

  it('returns null for setup_intent.setup_failed missing walletId', async () => {
    const effect = await resolveStripeEffect(
      event('setup_intent.setup_failed', { id: 'seti_y', metadata: {} })
    );
    expect(effect).toBeNull();
  });

  it('returns null for charge.dispute.created with no payment_intent', async () => {
    const effect = await resolveStripeEffect(
      event('charge.dispute.created', {
        id: 'dp_2',
        charge: 'ch_2',
        payment_intent: null,
        amount: 100,
        currency: 'aud',
        reason: 'fraudulent',
      })
    );
    expect(effect).toBeNull();
    expect(mockPaymentIntentsRetrieve).not.toHaveBeenCalled();
  });

  it('returns null for charge.dispute.created when the PaymentIntent has no walletId metadata', async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({ metadata: {} });
    const effect = await resolveStripeEffect(
      event('charge.dispute.created', {
        id: 'dp_3',
        charge: 'ch_3',
        payment_intent: 'pi_5',
        amount: 100,
        currency: 'aud',
        reason: 'fraudulent',
      })
    );
    expect(effect).toBeNull();
  });

  it('propagates a settlement error from retrieveSettlement (e.g. the non-AUD guard)', async () => {
    mockRetrieveSettlement.mockRejectedValue(new StripeSettlementError('not AUD'));
    await expect(
      resolveStripeEffect(
        event('payment_intent.succeeded', {
          id: 'pi_6',
          metadata: { walletId: 'wallet_1', reason: 'manual_purchase' },
        })
      )
    ).rejects.toBeInstanceOf(StripeSettlementError);
  });
});

describe('applyStripeEffect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Ledger writes report a fresh (non-deduped) apply onto a wallet the receipt can read;
    // receivable opens are fresh.
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });
    mockReceivableOpen.mockResolvedValue({ receivable: { id: 'rcv_1' }, created: true });
    // BAL-379: the auto_topup charge_failed arm reads the committed wallet (balance unchanged).
    mockWalletFindById.mockResolvedValue({
      companyId: 'company_1',
      balanceMinor: 500,
      topupReloadMinor: 10_000,
    });
  });

  it('applies a manual_purchase credit via applyLedgerEntry with the PI-keyed idempotency key', async () => {
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockApplyLedgerEntry).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        walletId: 'wallet_1',
        entryType: 'purchase',
        reason: 'manual_purchase',
        amountMinor: 7600,
        idempotencyKey: 'manual_purchase:pi_1',
        memberId: 'member_1',
        chargedCurrency: 'usd',
        chargedAmountMinor: 5000,
        fxRate: '1.52',
        stripePaymentIntentId: 'pi_1',
        stripeChargeId: 'ch_1',
        stripeBalanceTransactionId: 'txn_1',
      })
    );
    // Fresh manual_purchase → one DEFERRED post-commit receipt publish (no promo → 0 bonus).
    expect(mockRedeem).not.toHaveBeenCalled();
    expect(mockNotificationPublish).not.toHaveBeenCalled();
    expect(postCommit).toHaveLength(1);
    await postCommit[0]?.();
    expect(mockNotificationPublish).toHaveBeenCalledWith(
      'credit.topup.completed',
      expect.objectContaining({
        correlationId: 'manual_purchase:pi_1',
        userId: 'member_1',
        companyId: 'company_1',
        creditedMinor: 7600,
        promoGrantedMinor: 0,
        balanceAfterMinor: 17600,
      })
    );
  });

  it('grants a promo best-effort on a manual_purchase and reflects it in the receipt', async () => {
    mockRedeem.mockResolvedValue({ outcome: 'redeemed', grantMinor: 5000, ledgerEntryId: 'le_2' });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: 'WELCOME50',
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockRedeem).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        code: 'WELCOME50',
        companyId: 'company_1',
        walletId: 'wallet_1',
        redeemedByUserId: 'member_1',
      })
    );
    expect(postCommit).toHaveLength(1);
    await postCommit[0]?.();
    expect(mockNotificationPublish).toHaveBeenCalledWith(
      'credit.topup.completed',
      expect.objectContaining({ promoGrantedMinor: 5000, balanceAfterMinor: 22600 })
    );
  });

  it('persists the saved-card display facts on a FRESH manual_purchase — and never a mandate', async () => {
    await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: {
        customerId: 'cus_1',
        paymentMethodId: 'pm_1',
        cardBrand: 'visa',
        cardLast4: '4242',
        cardExpMonth: 8,
        cardExpYear: 2028,
      },
      settlement: SETTLEMENT,
    });
    expect(mockApplySavedCardDisplay).toHaveBeenCalledWith(tx, {
      walletId: 'wallet_1',
      stripeCustomerId: 'cus_1',
      stripePaymentMethodId: 'pm_1',
      card: { cardBrand: 'visa', cardLast4: '4242', cardExpMonth: 8, cardExpYear: 2028 },
    });
    // R4 — THE safety property. Persisting a payment-method id must not activate a mandate:
    // every off-session charge gates on `isWalletMandateActive`, which needs a status neither
    // of these two writes ever sets. If this assertion ever fails, an unconsented off-session
    // charge has become possible.
    expect(mockApplyMandate).not.toHaveBeenCalled();
    expect(mockApplyMandateStatus).not.toHaveBeenCalled();
  });

  it('hands the FRESH payment-method id to the repository when the card changed (mandate revocation seam)', async () => {
    // ⚠ THE PAYMENT-MANIPULATION SEAM. A wallet already holding an ACTIVE mandate on pm_A takes
    // a manual purchase on pm_B. `applySavedCardDisplay` is what revokes the pm_A consent (one
    // UPDATE, proven against real Postgres in `credit-wallets.integration.test.ts`); this pins
    // the two things dispatch owns and can silently break:
    //   1. it passes the CARD JUST CHARGED through — the value the repository keys the revoke
    //      decision on. An "optimisation" that skipped or reused a stale id would leave pm_B
    //      chargeable under pm_A's mandate.
    //   2. it performs NO mandate write of its own that could put the status back to 'active'.
    await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: {
        customerId: 'cus_1',
        paymentMethodId: 'pm_B',
        cardBrand: 'amex',
        cardLast4: '0005',
        cardExpMonth: 12,
        cardExpYear: 2030,
      },
      settlement: SETTLEMENT,
    });

    expect(mockApplySavedCardDisplay).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ walletId: 'wallet_1', stripePaymentMethodId: 'pm_B' })
    );
    expect(mockApplyMandate).not.toHaveBeenCalled();
    expect(mockApplyMandateStatus).not.toHaveBeenCalled();
  });

  it('does NOT re-write the card on a deduped (replayed) manual_purchase', async () => {
    mockApplyLedgerEntry.mockResolvedValueOnce({
      deduped: true,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });
    await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: {
        customerId: 'cus_1',
        paymentMethodId: 'pm_1',
        cardBrand: 'visa',
        cardLast4: '4242',
        cardExpMonth: 8,
        cardExpYear: 2028,
      },
      settlement: SETTLEMENT,
    });
    expect(mockApplySavedCardDisplay).not.toHaveBeenCalled();
  });

  it('credits normally when the card could not be read (cardOnFile null)', async () => {
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockApplyLedgerEntry).toHaveBeenCalledTimes(1);
    expect(mockApplySavedCardDisplay).not.toHaveBeenCalled();
    expect(postCommit).toHaveLength(1);
  });

  it('skips a promo that failed re-validation at settlement (base purchase still credits)', async () => {
    mockRedeem.mockRejectedValue(new Error('PromoExhaustedError'));
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: 'WELCOME50',
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    // Base purchase credited; promo skipped → 0 bonus, receipt still published post-commit.
    expect(mockApplyLedgerEntry).toHaveBeenCalledTimes(1);
    expect(postCommit).toHaveLength(1);
    await postCommit[0]?.();
    expect(mockNotificationPublish).toHaveBeenCalledWith(
      'credit.topup.completed',
      expect.objectContaining({ promoGrantedMinor: 0, balanceAfterMinor: 17600 })
    );
  });

  it('does not re-grant or surface a receipt on a deduped (replayed) manual_purchase credit', async () => {
    mockApplyLedgerEntry.mockResolvedValueOnce({
      deduped: true,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: 'WELCOME50',
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(postCommit).toEqual([]);
    expect(mockRedeem).not.toHaveBeenCalled();
    expect(mockNotificationPublish).not.toHaveBeenCalled();
    // The money did not move a second time, so neither does the money-in series.
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  // ── MANUAL_PURCHASE_CREDITED — the money-in truth (the "charged but never credited" alarm) ──

  it('emits MANUAL_PURCHASE_CREDITED once on a FRESH manual_purchase, with the promo grant folded in', async () => {
    mockRedeem.mockResolvedValue({ outcome: 'redeemed', grantMinor: 5000, ledgerEntryId: 'le_2' });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: 'WELCOME50',
      cardOnFile: null,
      settlement: SETTLEMENT,
    });

    // POST-COMMIT ONLY — a persisted marker must always imply a committed credit.
    expect(mockTrackServer).not.toHaveBeenCalled();
    await postCommit[0]?.();

    expect(mockTrackServer).toHaveBeenCalledTimes(1);
    expect(mockTrackServer).toHaveBeenCalledWith('credit_manual_purchase_credited', {
      amount_minor: 7600,
      promo_granted_minor: 5000,
      balance_after_minor: 22_600,
      company_id: 'company_1',
      wallet_id: 'wallet_1',
      distinct_id: 'company_1',
    });
  });

  it('emits MANUAL_PURCHASE_CREDITED even when there is no purchaser to notify (the wallet still moved)', async () => {
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      // Defensive: a manual_purchase always stamps memberId, but a missing NOTIFICATION
      // recipient must never silence the MONEY series.
      memberId: null,
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    await postCommit[0]?.();

    expect(mockNotificationPublish).not.toHaveBeenCalled();
    expect(mockTrackServer).toHaveBeenCalledWith(
      'credit_manual_purchase_credited',
      expect.objectContaining({ amount_minor: 7600, promo_granted_minor: 0 })
    );
  });

  it('does NOT let an analytics throw abort the receipt notification (money already committed)', async () => {
    mockTrackServer.mockImplementationOnce(() => {
      throw new Error('posthog down');
    });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });

    await expect(postCommit[0]?.()).resolves.toBeUndefined();
    expect(mockNotificationPublish).toHaveBeenCalledWith(
      'credit.topup.completed',
      expect.objectContaining({ correlationId: 'manual_purchase:pi_1' })
    );
  });

  it('applies a FRESH auto_topup credit with the entry-keyed key + surfaces the executed notice (BAL-379)', async () => {
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'auto_topup',
      walletId: 'wallet_1',
      memberId: null,
      sessionId: null,
      triggeringEntryId: 'entry_1',
      promoCode: null,
      cardOnFile: null,
      settlement: { ...SETTLEMENT, stripePaymentIntentId: 'pi_9' },
    });
    expect(mockApplyLedgerEntry).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        reason: 'auto_topup',
        idempotencyKey: 'auto_topup:wallet_1:entry_1',
        memberId: null,
      })
    );
    // A fresh auto_topup credit CLEARS the in-flight marker in the webhook txn + DEFERS the
    // executed notice + AUTO_TOPUP_FIRED analytics post-commit. `triggerBalanceMinor` = balanceAfter
    // (17600) − reload (7600) = 10000.
    // ⚠ GUARDED ON THE CROSSING (BAL-515). A redelivery days later must not wipe a marker that
    // now belongs to a DIFFERENT, live crossing — the wallet id alone cannot express that.
    expect(mockClearPendingTopup).toHaveBeenCalledWith(
      { walletId: 'wallet_1', triggeringEntryId: 'entry_1' },
      tx
    );
    expect(postCommit).toHaveLength(1);
    await postCommit[0]?.();
    expect(mockPublishAutoTopupExecuted).toHaveBeenCalledWith({
      walletId: 'wallet_1',
      companyId: 'company_1',
      triggeringEntryId: 'entry_1',
      reloadedMinor: 7600,
      triggerBalanceMinor: 10_000,
      balanceAfterMinor: 17_600,
      expiresAt: new Date('2027-01-01').toISOString(),
      taxMinor: 0,
      taxLabel: null,
      taxDocumentId: null,
      billingEntityCode: null,
    });
  });

  it('does NOT surface the executed notice OR clear the marker on a deduped (replayed) auto_topup credit (BAL-379)', async () => {
    mockApplyLedgerEntry.mockResolvedValueOnce({
      deduped: true,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'auto_topup',
      walletId: 'wallet_1',
      memberId: null,
      sessionId: null,
      triggeringEntryId: 'entry_1',
      promoCode: null,
      cardOnFile: null,
      settlement: { ...SETTLEMENT, stripePaymentIntentId: 'pi_9' },
    });
    expect(postCommit).toEqual([]);
    expect(mockPublishAutoTopupExecuted).not.toHaveBeenCalled();
    expect(mockClearPendingTopup).not.toHaveBeenCalled();
  });

  it('activates the mandate via applyMandate', async () => {
    await applyStripeEffect(tx, {
      kind: 'mandate_active',
      walletId: 'wallet_1',
      customerId: 'cus_1',
      paymentMethodId: 'pm_1',
      mandateRef: 'seti_1',
      card: null,
    });
    // No `card` key at all when Stripe could not be read — the wallet keeps whatever card it
    // was already showing rather than being blanked by a failed display read.
    expect(mockApplyMandate).toHaveBeenCalledWith(tx, {
      walletId: 'wallet_1',
      stripeCustomerId: 'cus_1',
      stripePaymentMethodId: 'pm_1',
      mandateRef: 'seti_1',
      mandateStatus: 'active',
    });
  });

  it('writes the card display facts in the SAME applyMandate call when they are present', async () => {
    await applyStripeEffect(tx, {
      kind: 'mandate_active',
      walletId: 'wallet_1',
      customerId: 'cus_1',
      paymentMethodId: 'pm_1',
      mandateRef: 'seti_1',
      card: { cardBrand: 'visa', cardLast4: '4242', cardExpMonth: 8, cardExpYear: 2028 },
    });
    expect(mockApplyMandate).toHaveBeenCalledWith(tx, {
      walletId: 'wallet_1',
      stripeCustomerId: 'cus_1',
      stripePaymentMethodId: 'pm_1',
      mandateRef: 'seti_1',
      mandateStatus: 'active',
      card: { cardBrand: 'visa', cardLast4: '4242', cardExpMonth: 8, cardExpYear: 2028 },
    });
    expect(mockApplySavedCardDisplay).not.toHaveBeenCalled();
  });

  it('flips the mandate to failed via applyMandateStatus', async () => {
    await applyStripeEffect(tx, { kind: 'mandate_failed', walletId: 'wallet_1' });
    expect(mockApplyMandateStatus).toHaveBeenCalledWith(tx, 'wallet_1', 'failed');
  });

  it('logs a log-only charge_failed (manual_purchase) without any DB write or post-commit effect', async () => {
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_1',
      paymentIntentId: 'pi_2',
      code: 'card_declined',
      outcome: { type: 'blocked', reason: 'highest_risk_level' },
      reason: 'manual_purchase',
      sessionId: null,
      triggeringEntryId: null,
      amountMinor: null,
      taxMinor: null,
      taxLabel: null,
    });
    expect(mockApplyLedgerEntry).not.toHaveBeenCalled();
    expect(mockMarkSettlementResult).not.toHaveBeenCalled();
    expect(mockReceivableOpen).not.toHaveBeenCalled();
    expect(postCommit).toEqual([]);
  });

  it('routes an async auto_topup charge_failed → failed NOTICE only, NO receivable (BAL-379)', async () => {
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_1',
      paymentIntentId: 'pi_at',
      code: 'card_declined',
      outcome: null,
      reason: 'auto_topup',
      sessionId: null,
      triggeringEntryId: 'entry_7',
      amountMinor: 10_000,
      taxMinor: null,
      taxLabel: null,
    });
    // NO receivable, NO settlement mark — an auto-top-up failure is not money owed.
    expect(mockReceivableOpen).not.toHaveBeenCalled();
    expect(mockMarkSettlementResult).not.toHaveBeenCalled();
    // The reload definitively failed → CLEAR the in-flight marker in the webhook txn, GUARDED on
    // the crossing so a late redelivery cannot erase a newer crossing's evidence (BAL-515).
    expect(mockClearPendingTopup).toHaveBeenCalledWith(
      { walletId: 'wallet_1', triggeringEntryId: 'entry_7' },
      tx
    );
    expect(postCommit).toHaveLength(1);
    await postCommit[0]?.();
    // Notification-only recovery belt: emitAnalytics false, keyed on the crossing + wallet balance.
    expect(mockPublishAutoTopupFailed).toHaveBeenCalledWith({
      walletId: 'wallet_1',
      companyId: 'company_1',
      triggeringEntryId: 'entry_7',
      reason: 'declined',
      attemptedMinor: 10_000,
      triggerBalanceMinor: 500,
      failureCode: 'card_declined',
      emitAnalytics: false,
    });
  });

  it('auto_topup charge_failed no-ops when the wallet is missing (BAL-379)', async () => {
    mockWalletFindById.mockResolvedValueOnce(undefined);
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_gone',
      paymentIntentId: 'pi_at2',
      code: 'card_declined',
      outcome: null,
      reason: 'auto_topup',
      sessionId: null,
      triggeringEntryId: 'entry_7',
      amountMinor: 10_000,
      taxMinor: null,
      taxLabel: null,
    });
    expect(postCommit).toEqual([]);
    expect(mockPublishAutoTopupFailed).not.toHaveBeenCalled();
  });

  it('records a dispute audit row', async () => {
    await applyStripeEffect(tx, {
      kind: 'dispute',
      walletId: 'wallet_1',
      disputeId: 'dp_1',
      chargeId: 'ch_1',
      paymentIntentId: 'pi_1',
      amountMinor: 7600,
      currency: 'aud',
      reason: 'fraudulent',
    });
    expect(mockAuditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: null,
        action: 'credit_wallet.dispute_opened',
        entityType: 'credit_wallet',
        entityId: 'wallet_1',
        metadata: expect.objectContaining({ disputeId: 'dp_1', chargeId: 'ch_1' }),
      }),
      tx
    );
  });

  it('applies an overdraft_settlement credit, marks the session settled, clears the receivable + publishes (BAL-378)', async () => {
    mockSessionFindById.mockResolvedValue({
      id: 'session_1',
      companyId: 'company_1',
      walletId: 'wallet_1',
      expertProfileId: 'expert_1',
      overdraftSettledMinor: 7600,
    });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'overdraft_settlement',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: 'session_1',
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: { ...SETTLEMENT, stripePaymentIntentId: 'pi_7' },
    });
    expect(mockApplyLedgerEntry).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        reason: 'overdraft_settlement',
        idempotencyKey: 'overdraft_settlement:session_1',
        memberId: 'member_1',
        sessionId: 'session_1',
      })
    );
    expect(mockMarkSettlementResult).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        sessionId: 'session_1',
        status: 'settled',
        stripePaymentIntentId: 'pi_7',
      })
    );
    expect(mockReceivableClear).toHaveBeenCalledWith({ sessionId: 'session_1' }, tx);

    // The settled publish is DEFERRED post-commit, ALONGSIDE the BAL-379 auto-top-up trigger
    // (an overdraft settlement lands the wallet at ~0 < threshold ⇒ a reload crossing).
    expect(mockPublishSessionSettled).not.toHaveBeenCalled();
    expect(postCommit).toHaveLength(2);
    await postCommit[0]?.();
    await postCommit[1]?.();
    expect(mockPublishSessionSettled).toHaveBeenCalled();
    expect(mockTriggerAutoTopup).toHaveBeenCalledWith(
      'wallet_1',
      expect.objectContaining({ reason: 'auto_topup_trigger' })
    );
  });

  it('a REPLAYED overdraft_settlement credit re-marks idempotently but never re-publishes (FIX 9)', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: true,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });
    mockSessionFindById.mockResolvedValue({
      id: 'session_1',
      companyId: 'company_1',
      walletId: 'wallet_1',
      expertProfileId: 'expert_1',
      overdraftSettledMinor: 7600,
    });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'overdraft_settlement',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: 'session_1',
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: { ...SETTLEMENT, stripePaymentIntentId: 'pi_7' },
    });
    // The mark + clear stay (idempotent), but no post-commit receipt fires on the replay.
    expect(mockMarkSettlementResult).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ sessionId: 'session_1', status: 'settled' })
    );
    expect(mockReceivableClear).toHaveBeenCalledWith({ sessionId: 'session_1' }, tx);
    expect(postCommit).toEqual([]);
  });

  it('routes an async overdraft_settlement payment_failed → mark failed + open receivable + dun (BAL-378)', async () => {
    mockSessionFindById.mockResolvedValue({
      id: 'session_2',
      companyId: 'company_2',
      walletId: 'wallet_2',
      expertProfileId: 'expert_2',
      overdraftSettledMinor: 5000,
    });
    // BAL-535 (R3b) — the debt is still UNCOVERED, so the receivable stays open and dunning
    // still fires. The suite's default `mockWalletFindById` balance (500) is POSITIVE, which
    // would otherwise trip the R3b self-clear this test is not exercising.
    mockWalletFindById.mockResolvedValue({ companyId: 'company_2', balanceMinor: -5000 });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_2',
      paymentIntentId: 'pi_8',
      code: 'card_declined',
      outcome: null,
      reason: 'overdraft_settlement',
      sessionId: 'session_2',
      triggeringEntryId: null,
      amountMinor: null,
      taxMinor: null,
      taxLabel: null,
    });
    expect(mockMarkSettlementResult).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        sessionId: 'session_2',
        status: 'failed',
        stripePaymentIntentId: 'pi_8',
      })
    );
    expect(mockReceivableOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company_2',
        walletId: 'wallet_2',
        sessionId: 'session_2',
        amountMinor: 5000,
        reason: 'settlement_declined',
      }),
      tx
    );
    expect(mockPublishSettlementFailure).not.toHaveBeenCalled();
    expect(postCommit).toHaveLength(1);
    await postCommit[0]?.();
    expect(mockPublishSettlementFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'declined',
        amountMinor: 5000,
        // BAL-474 (D7.1) — the notice's per-write identity is the receivable this path opened.
        receivableId: expect.any(String),
        now: expect.any(Date),
      })
    );
  });

  it('⚠ BAL-474 (D5.2 / D7.4) — a failure that arrives AFTER the success webhook settled the session records NO receivable and duns nobody', async () => {
    mockSessionFindById.mockResolvedValue({
      id: 'session_2',
      companyId: 'company_2',
      walletId: 'wallet_2',
      expertProfileId: 'expert_2',
      overdraftSettledMinor: 5000,
    });
    // The compare-and-set found the row already `settled`: the charge in fact succeeded.
    mockMarkSettlementResult.mockResolvedValueOnce({ settlementStatus: 'settled' });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_2',
      paymentIntentId: 'pi_8',
      code: 'card_declined',
      outcome: null,
      reason: 'overdraft_settlement',
      sessionId: 'session_2',
      triggeringEntryId: null,
      amountMinor: null,
      taxMinor: null,
      taxLabel: null,
    });
    expect(postCommit).toHaveLength(0);
    expect(mockReceivableOpen).not.toHaveBeenCalled();
    expect(mockPublishSettlementFailure).not.toHaveBeenCalled();
  });

  it('R3b (BAL-535, ADR-1040 Amendment 6 §F residual) — self-clears the just-opened receivable and suppresses dunning when a covering CASH credit already landed', async () => {
    mockSessionFindById.mockResolvedValue({
      id: 'session_2',
      companyId: 'company_2',
      walletId: 'wallet_2',
      expertProfileId: 'expert_2',
      overdraftSettledMinor: 5000,
    });
    // A covering top-up raced the settlement failure — the wallet is ALREADY non-negative, and
    // NO promo landed since the debt became outstanding, so the coverage is real cash.
    mockWalletFindById.mockResolvedValue({ companyId: 'company_2', balanceMinor: 200 });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(new Date('2026-09-01T00:00:00Z'));
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    // `clear()` returns the row it transitioned; the audit row is written only when it really did.
    mockReceivableClear.mockResolvedValueOnce({ id: 'rcv_1', status: 'cleared' });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_2',
      paymentIntentId: 'pi_8',
      code: 'card_declined',
      outcome: null,
      reason: 'overdraft_settlement',
      sessionId: 'session_2',
      triggeringEntryId: null,
      amountMinor: null,
      taxMinor: null,
      taxLabel: null,
    });
    // M2 — the wallet is locked before anything is written.
    expect(mockAcquireWalletLock).toHaveBeenCalledWith(tx, 'wallet_2');
    // The receivable STILL opens — the failure is a real event worth recording.
    expect(mockReceivableOpen).toHaveBeenCalled();
    // But it self-clears in the SAME txn, and no dunning thunk is returned at all.
    expect(mockReceivableClear).toHaveBeenCalledWith({ receivableId: 'rcv_1' }, tx);
    expect(postCommit).toEqual([]);
    // N2 — the clear leaves a DISTINCT trace, so an R3b clear is separable from an R3 one.
    expect(mockAuditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'credit_receivable.cleared_on_late_open',
        entityType: 'credit_receivable',
        entityId: 'rcv_1',
        metadata: expect.objectContaining({
          openedBy: 'stripe_webhook',
          created: true,
          companyId: 'company_2',
          sessionId: 'session_2',
          promoDiscountedMinor: 0,
          cashBackedBalanceMinor: 200,
        }),
      }),
      tx
    );
  });

  it('⚠⚠ B1 (R3b) — a PROMO-funded non-negative balance does NOT self-clear; the hold and the dunning stand', async () => {
    mockSessionFindById.mockResolvedValue({
      id: 'session_2',
      companyId: 'company_2',
      walletId: 'wallet_2',
      expertProfileId: 'expert_2',
      overdraftSettledMinor: 5000,
    });
    // The shipped defect: committed wallet state reads a $50 promo as if it were cash, so a
    // $50 receivable discharged itself with no hold and no dunning.
    mockWalletFindById.mockResolvedValue({ companyId: 'company_2', balanceMinor: 0 });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(new Date('2026-09-01T00:00:00Z'));
    mockSumPromoGrantedSince.mockResolvedValueOnce(5000);
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_2',
      paymentIntentId: 'pi_8',
      code: 'card_declined',
      outcome: null,
      reason: 'overdraft_settlement',
      sessionId: 'session_2',
      triggeringEntryId: null,
      amountMinor: null,
      taxMinor: null,
      taxLabel: null,
    });
    expect(mockReceivableClear).not.toHaveBeenCalled();
    expect(postCommit).toHaveLength(1);
    await postCommit[0]?.();
    expect(mockPublishSettlementFailure).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'declined', amountMinor: 5000 })
    );
  });

  it('does NOT re-dun when the async payment_failed opens onto an already-open receivable (FIX 5)', async () => {
    mockSessionFindById.mockResolvedValue({
      id: 'session_2',
      companyId: 'company_2',
      walletId: 'wallet_2',
      expertProfileId: 'expert_2',
      overdraftSettledMinor: 5000,
    });
    // The sync end-session hard-decline path already opened this session's receivable.
    mockReceivableOpen.mockResolvedValue({ receivable: { id: 'rcv_2' }, created: false });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_2',
      paymentIntentId: 'pi_8',
      code: 'card_declined',
      outcome: null,
      reason: 'overdraft_settlement',
      sessionId: 'session_2',
      triggeringEntryId: null,
      amountMinor: null,
      taxMinor: null,
      taxLabel: null,
    });
    expect(mockReceivableOpen).toHaveBeenCalled();
    expect(postCommit).toEqual([]);
  });

  // ⚠ FIX ROUND N3 — the two R3b sites used to DISAGREE on `created`: this one returned early and
  // never asked about coverage, while `end-session.ts` asked unconditionally. They now agree —
  // coverage is a fact about the WALLET, not about which path inserted the row — and `created`
  // keeps only its FIX-5 job of gating the dunning publish. Restoring the `if (!created) return
  // []` short-circuit above the coverage check fails HERE.
  it('N3 — a `created: false` hit STILL asks about coverage, and clears when the debt is covered', async () => {
    mockSessionFindById.mockResolvedValue({
      id: 'session_2',
      companyId: 'company_2',
      walletId: 'wallet_2',
      expertProfileId: 'expert_2',
      overdraftSettledMinor: 5000,
    });
    mockReceivableOpen.mockResolvedValue({ receivable: { id: 'rcv_2' }, created: false });
    mockWalletFindById.mockResolvedValue({ companyId: 'company_2', balanceMinor: 200 });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(new Date('2026-09-01T00:00:00Z'));
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    // `clear()` returns the row it transitioned; the audit row is written only when it really did.
    mockReceivableClear.mockResolvedValueOnce({ id: 'rcv_2', status: 'cleared' });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_2',
      paymentIntentId: 'pi_8',
      code: 'card_declined',
      outcome: null,
      reason: 'overdraft_settlement',
      sessionId: 'session_2',
      triggeringEntryId: null,
      amountMinor: null,
      taxMinor: null,
      taxLabel: null,
    });
    expect(mockReceivableClear).toHaveBeenCalledWith({ receivableId: 'rcv_2' }, tx);
    expect(mockAuditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'credit_receivable.cleared_on_late_open',
        metadata: expect.objectContaining({ created: false, openedBy: 'stripe_webhook' }),
      }),
      tx
    );
    expect(postCommit).toEqual([]);
  });

  it('no-ops (no receivable) when the overdraft charge_failed session is missing', async () => {
    mockSessionFindById.mockResolvedValue(undefined);
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_3',
      paymentIntentId: 'pi_9',
      code: 'card_declined',
      outcome: null,
      reason: 'overdraft_settlement',
      sessionId: 'session_missing',
      triggeringEntryId: null,
      amountMinor: null,
      taxMinor: null,
      taxLabel: null,
    });
    expect(mockMarkSettlementResult).not.toHaveBeenCalled();
    expect(mockReceivableOpen).not.toHaveBeenCalled();
    expect(postCommit).toEqual([]);
  });

  it('throws (no ledger write) when an auto_topup credit is missing triggeringEntryId', async () => {
    await expect(
      applyStripeEffect(tx, {
        kind: 'credit',
        reason: 'auto_topup',
        walletId: 'wallet_1',
        memberId: null,
        sessionId: null,
        triggeringEntryId: null,
        promoCode: null,
        cardOnFile: null,
        settlement: SETTLEMENT,
      })
    ).rejects.toThrow(/triggeringEntryId/);
    expect(mockApplyLedgerEntry).not.toHaveBeenCalled();
  });

  it('throws (no ledger write) when an overdraft_settlement credit is missing sessionId', async () => {
    await expect(
      applyStripeEffect(tx, {
        kind: 'credit',
        reason: 'overdraft_settlement',
        walletId: 'wallet_1',
        memberId: 'member_1',
        sessionId: null,
        triggeringEntryId: null,
        promoCode: null,
        cardOnFile: null,
        settlement: SETTLEMENT,
      })
    ).rejects.toThrow(/sessionId/);
    expect(mockApplyLedgerEntry).not.toHaveBeenCalled();
  });
});

/**
 * BAL-535 (ADR-1040 Amendment 6 §F) — `clearReceivablesCoveredByCredit`, exercised through
 * `applyStripeEffect`'s `credit` arm (it is not exported on its own). Arms covered: wrong reason
 * → no clear; nothing open → no clear (and no promo query); negative balance → no clear;
 * PROMO-funded balance → no clear (fix round B1); covered by cash with an open row → cleared +
 * audit + ONE aggregated post-commit thunk; deduped replay → still clears.
 */
describe('applyStripeEffect — credit clears a covering receivable (BAL-535)', () => {
  /** One open receivable on the wallet, opened while the debt was outstanding. */
  const ANCHOR = new Date('2026-09-01T00:00:00Z');

  beforeEach(() => {
    vi.clearAllMocks();
    // ⚠ FIX ROUND N6 — this note is about `mockReceivableClearOpenForWallet` (and the two
    // coverage mocks below) ONLY, which is what it was ever true of: use mockResolvedValueONCE
    // for those, never mockResolvedValue, because the LATTER sets a PERSISTENT implementation
    // that survives vi.clearAllMocks() (only mockReset/resetAllMocks clear it) and would leak a
    // non-empty return into every later describe block in this file that shares these
    // module-level mocks. Their vi.hoisted defaults (`[]` / `undefined` / `0`) are already the
    // correct baseline for every test that does not explicitly need otherwise.
    //
    // It was NEVER true of `mockApplyLedgerEntry`, which every test below deliberately opens with
    // a plain `mockResolvedValue(...)`: it is re-set at the top of each test, so a leak is
    // impossible, and a `…Once` there would starve the second internal call some arms make.
  });

  // ⚠ BAL-474 (ADR-1040 Amendment 7 §F) INVERTED THIS CASE ON THE RECORD. It used to read "a non-cash
  // reason (overdraft_settlement) never even asks — the clear is skipped by reason" and asserted the
  // anchor read was NEVER made. A session's own settlement charge is the company's own money on its
  // own card, so the reason set that arms the clear is now the DEBT-COVERING set, and this arm asks —
  // but only AFTER `markSettlementSettled` has cleared the session's own receivable (R3-F6a / R4-F5).
  it('overdraft_settlement asks, AFTER markSettlementSettled clears the session’s own receivable', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 500, expiresAt: new Date('2027-01-01') },
    });
    mockSessionFindById.mockResolvedValue({ id: 'session_1', settlementShape: null });
    await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'overdraft_settlement',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: 'session_1',
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockReceivableClear).toHaveBeenCalledWith({ sessionId: 'session_1' }, tx);
    expect(mockEarliestOpenDebtAnchor).toHaveBeenCalledWith('wallet_1', tx);
    // The ordered assertion: the session settles (its own receivable clears) BEFORE the wallet-grain
    // coverage question is asked, so the anchor is judged from the debts that REMAIN.
    expect(mockMarkSettlementResult.mock.invocationCallOrder[0]).toBeLessThan(
      mockEarliestOpenDebtAnchor.mock.invocationCallOrder[0] ?? 0
    );
    expect(mockReceivableClear.mock.invocationCallOrder[0]).toBeLessThan(
      mockEarliestOpenDebtAnchor.mock.invocationCallOrder[0] ?? 0
    );
  });

  it('⚠ D5.8 — the settlement arm’s wallet-grain clear is a SYSTEM act: actor NULL, the session and its initiating member in the metadata', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 0, expiresAt: new Date('2027-01-01') },
    });
    mockSessionFindById.mockResolvedValue({ id: 'session_2', settlementShape: null });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    mockReceivableClearOpenForWallet.mockResolvedValueOnce([
      {
        id: 'rcv_older',
        companyId: 'company_1',
        sessionId: 'session_1',
        amountMinor: 5000,
        status: 'cleared',
      },
    ]);
    await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'overdraft_settlement',
      walletId: 'wallet_1',
      memberId: 'member_2',
      sessionId: 'session_2',
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockAuditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: null,
        action: 'credit_receivable.cleared_by_credit',
        entityId: 'rcv_older',
        metadata: expect.objectContaining({
          creditReason: 'overdraft_settlement',
          settlementSessionId: 'session_2',
          settlementInitiatingMemberId: 'member_2',
        }),
      }),
      tx
    );
  });

  it('a CASH arm keeps the purchaser as the audit actor and carries no settlement metadata', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    mockReceivableClearOpenForWallet.mockResolvedValueOnce([
      {
        id: 'rcv_1',
        companyId: 'company_1',
        sessionId: 'session_1',
        amountMinor: 1200,
        status: 'cleared',
      },
    ]);
    await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    const audit = mockAuditRecord.mock.calls[0]?.[0] as {
      actorUserId: string | null;
      metadata: Record<string, unknown>;
    };
    expect(audit.actorUserId).toBe('member_1');
    expect(audit.metadata).not.toHaveProperty('settlementSessionId');
    expect(audit.metadata).not.toHaveProperty('settlementInitiatingMemberId');
  });

  // ── D8.3 (V4-F1) — "account clear" for a session's own late success ───────────────────────────────

  /** The settlement effect for `session_1` on a wallet returned to `balanceMinor`. */
  function settlementEffect(): Extract<
    Parameters<typeof applyStripeEffect>[1],
    { kind: 'credit' }
  > {
    return {
      kind: 'credit',
      reason: 'overdraft_settlement',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: 'session_1',
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    };
  }

  it('D8.3 — own receivable only, then the PaymentIntent succeeds ⇒ exactly ONE account-clear notice, keyed on the ledger entry', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_9' },
      wallet: { companyId: 'company_1', balanceMinor: 0, expiresAt: new Date('2027-01-01') },
    });
    mockSessionFindById.mockResolvedValue({ id: 'session_1', settlementShape: null });
    // `markSettlementSettled` clears the session's OWN receivable …
    mockReceivableClear.mockResolvedValueOnce({
      id: 'rcv_own',
      companyId: 'company_1',
      sessionId: 'session_1',
      amountMinor: 900,
      status: 'cleared',
    });
    // … and nothing else is open, so the wallet-grain clear has nothing left to announce.
    const postCommit = await applyStripeEffect(tx, settlementEffect());
    for (const thunk of postCommit) {
      await thunk();
    }
    expect(mockReceivableClearOpenForWallet).not.toHaveBeenCalled();
    expect(mockPublishReceivableCleared).toHaveBeenCalledTimes(1);
    expect(mockPublishReceivableCleared).toHaveBeenCalledWith({
      operationId: 'ledger_9',
      companyId: 'company_1',
      walletId: 'wallet_1',
      receivableCount: 1,
      clearedMinor: 900,
      balanceAfterMinor: 0,
      clearedBy: 'overdraft_settlement',
    });
  });

  it('D8.3 — own receivable plus ANOTHER still open and uncovered ⇒ no account-clear notice (the hold is still on)', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_9' },
      wallet: { companyId: 'company_1', balanceMinor: -4000, expiresAt: new Date('2027-01-01') },
    });
    mockSessionFindById.mockResolvedValue({ id: 'session_1', settlementShape: null });
    mockReceivableClear.mockResolvedValueOnce({
      id: 'rcv_own',
      companyId: 'company_1',
      sessionId: 'session_1',
      amountMinor: 900,
      status: 'cleared',
    });
    // An OLDER receivable remains open, and −4,000 does not cover it.
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    const postCommit = await applyStripeEffect(tx, settlementEffect());
    for (const thunk of postCommit) {
      await thunk();
    }
    expect(mockReceivableClearOpenForWallet).not.toHaveBeenCalled();
    expect(mockPublishReceivableCleared).not.toHaveBeenCalled();
  });

  it('D8.3 — when the wallet-grain clear itself clears rows it is the ONE notice; the own-receivable arm adds none', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_9' },
      wallet: { companyId: 'company_1', balanceMinor: 0, expiresAt: new Date('2027-01-01') },
    });
    mockSessionFindById.mockResolvedValue({ id: 'session_2', settlementShape: null });
    mockReceivableClear.mockResolvedValueOnce({
      id: 'rcv_own',
      companyId: 'company_1',
      sessionId: 'session_2',
      amountMinor: 900,
      status: 'cleared',
    });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    mockReceivableClearOpenForWallet.mockResolvedValueOnce([
      {
        id: 'rcv_older',
        companyId: 'company_1',
        sessionId: 'session_1',
        amountMinor: 5000,
        status: 'cleared',
      },
    ]);
    const postCommit = await applyStripeEffect(tx, {
      ...settlementEffect(),
      sessionId: 'session_2',
    });
    for (const thunk of postCommit) {
      await thunk();
    }
    expect(mockPublishReceivableCleared).toHaveBeenCalledTimes(1);
    expect(mockPublishReceivableCleared).toHaveBeenCalledWith(
      expect.objectContaining({
        operationId: 'ledger_9',
        receivableCount: 1,
        clearedMinor: 5000,
        clearedBy: 'overdraft_settlement',
      })
    );
  });

  it('D8.3 — a webhook REPLAY (deduped) publishes nothing for the session: it was already cleared and announced', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: true,
      entry: { id: 'ledger_9' },
      wallet: { companyId: 'company_1', balanceMinor: 0, expiresAt: new Date('2027-01-01') },
    });
    mockSessionFindById.mockResolvedValue({ id: 'session_1', settlementShape: null });
    // Already cleared by the first delivery — the idempotent clear returns nothing.
    mockReceivableClear.mockResolvedValueOnce(undefined);
    const postCommit = await applyStripeEffect(tx, settlementEffect());
    expect(postCommit).toHaveLength(0);
    expect(mockPublishReceivableCleared).not.toHaveBeenCalled();
  });

  it('a wallet with nothing open short-circuits on the anchor read — no promo query, no clear', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockEarliestOpenDebtAnchor).toHaveBeenCalledWith('wallet_1', tx);
    expect(mockSumPromoGrantedSince).not.toHaveBeenCalled();
    expect(mockReceivableClearOpenForWallet).not.toHaveBeenCalled();
    expect(mockAuditRecord).not.toHaveBeenCalled();
    expect(postCommit).toHaveLength(1); // the ordinary receipt thunk only
  });

  it('a cash credit that leaves the balance negative never clears (partial top-up)', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: -100, expiresAt: new Date('2027-01-01') },
    });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockReceivableClearOpenForWallet).not.toHaveBeenCalled();
    expect(mockAuditRecord).not.toHaveBeenCalled();
    // The ordinary receipt thunk still runs — only the receivable-clear half is skipped.
    expect(postCommit).toHaveLength(1);
  });

  it('⚠⚠ B1 — a PROMO granted since the debt opened is discounted back out: a cent of cash does NOT clear', async () => {
    // THE SHIPPED DEFECT, at R3. A $50 promo redeemed in an EARLIER transaction (the standalone
    // Model-C redeem needs no purchase and passes no receivable gate) is already inside
    // `balance_minor`, so the old predicate saw a covered wallet and cleared the whole hold on
    // one cent of real money. Deleting the discount fails HERE.
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 1, expiresAt: new Date('2027-01-01') },
    });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(5000);
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockSumPromoGrantedSince).toHaveBeenCalledWith(
      { walletId: 'wallet_1', since: ANCHOR },
      tx
    );
    expect(mockReceivableClearOpenForWallet).not.toHaveBeenCalled();
    expect(mockPublishReceivableCleared).not.toHaveBeenCalled();
    expect(postCommit).toHaveLength(1); // the receipt only — the hold stands
  });

  it('⚠⚠ B1 — cash ON TOP of the promo does clear (the discount is a discount, not a veto)', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 5000, expiresAt: new Date('2027-01-01') },
    });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(5000);
    mockReceivableClearOpenForWallet.mockResolvedValueOnce([
      {
        id: 'rcv_1',
        companyId: 'company_1',
        sessionId: 'session_1',
        amountMinor: 1200,
        status: 'cleared',
      },
    ]);
    await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockReceivableClearOpenForWallet).toHaveBeenCalledWith({ walletId: 'wallet_1' }, tx);
  });

  it('a cash credit that covers an OPEN receivable clears it, records provenance, and returns one extra thunk', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    mockReceivableClearOpenForWallet.mockResolvedValueOnce([
      {
        id: 'rcv_1',
        companyId: 'company_1',
        sessionId: 'session_1',
        amountMinor: 1200,
        status: 'cleared',
      },
    ]);
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'auto_topup',
      walletId: 'wallet_1',
      memberId: null,
      sessionId: null,
      triggeringEntryId: 'entry_1',
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockAuditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: null,
        action: 'credit_receivable.cleared_by_credit',
        entityType: 'credit_receivable',
        entityId: 'rcv_1',
        metadata: expect.objectContaining({
          walletId: 'wallet_1',
          // N11 — the ROW's company, not the wallet's.
          companyId: 'company_1',
          sessionId: 'session_1',
          ledgerEntryId: 'ledger_1',
          creditReason: 'auto_topup',
          receivableAmountMinor: 1200,
          // M3 — the PREDICATE's figures live here and are NOT named `balanceAfterMinor`.
          predicateBalanceMinor: 17600,
          promoDiscountedMinor: 0,
          cashBackedBalanceMinor: 17600,
        }),
      }),
      tx
    );
    // The auto_topup arm's own executed-notice thunk PLUS the receivable-cleared thunk.
    expect(postCommit).toHaveLength(2);
    await postCommit[0]?.();
    expect(mockPublishReceivableCleared).toHaveBeenCalledWith({
      operationId: 'ledger_1',
      companyId: 'company_1',
      walletId: 'wallet_1',
      receivableCount: 1,
      clearedMinor: 1200,
      balanceAfterMinor: 17600,
      clearedBy: 'auto_topup',
    });
  });

  it('⚠ N4 — THREE cleared receivables produce ONE notice, keyed on the ledger entry', async () => {
    // The regression: one thunk per row meant three identical "your account is clear" emails,
    // each quoting the same balance. `credit-receivables.integration.test.ts` proves a wallet
    // really can hold several open rows.
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_7' },
      wallet: { companyId: 'company_1', balanceMinor: 900, expiresAt: new Date('2027-01-01') },
    });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    mockReceivableClearOpenForWallet.mockResolvedValueOnce([
      { id: 'rcv_1', companyId: 'company_1', sessionId: 's1', amountMinor: 100, status: 'cleared' },
      { id: 'rcv_2', companyId: 'company_1', sessionId: 's2', amountMinor: 250, status: 'cleared' },
      { id: 'rcv_3', companyId: 'company_1', sessionId: 's3', amountMinor: 400, status: 'cleared' },
    ]);
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'auto_topup',
      walletId: 'wallet_1',
      memberId: null,
      sessionId: null,
      triggeringEntryId: 'entry_1',
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    // One audit row PER ROW (provenance is per receivable) …
    expect(mockAuditRecord).toHaveBeenCalledTimes(3);
    // … but exactly ONE notice thunk, alongside the auto-top-up executed notice.
    expect(postCommit).toHaveLength(2);
    await postCommit[0]?.();
    expect(mockPublishReceivableCleared).toHaveBeenCalledTimes(1);
    expect(mockPublishReceivableCleared).toHaveBeenCalledWith(
      expect.objectContaining({
        operationId: 'ledger_7',
        receivableCount: 3,
        clearedMinor: 750,
      })
    );
  });

  it('⚠ M3 — the notice quotes the TRUE final balance (promo included), not the predicate figure', async () => {
    // Both emails reach the same MANAGE_BILLING holder seconds apart: the top-up receipt quotes
    // `base + promo`, so a cleared notice quoting the pre-promo figure contradicts it.
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 1000, expiresAt: new Date('2027-01-01') },
    });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    mockReceivableClearOpenForWallet.mockResolvedValueOnce([
      {
        id: 'rcv_1',
        companyId: 'company_1',
        sessionId: 'session_1',
        amountMinor: 300,
        status: 'cleared',
      },
    ]);
    mockRedeem.mockResolvedValue({ outcome: 'redeemed', grantMinor: 2500 });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: 'WELCOME25',
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    await postCommit[0]?.();
    expect(mockPublishReceivableCleared).toHaveBeenCalledWith(
      expect.objectContaining({ balanceAfterMinor: 3500 })
    );
    // …while the AUDIT row keeps the predicate's own pre-promo figure. Different questions.
    expect(mockAuditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ predicateBalanceMinor: 1000 }),
      }),
      tx
    );
  });

  it('clears on a DEDUPED (replayed) credit too — the predicate reads current state, not the fresh flag', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: true,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 200, expiresAt: new Date('2027-01-01') },
    });
    mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
    mockSumPromoGrantedSince.mockResolvedValueOnce(0);
    mockReceivableClearOpenForWallet.mockResolvedValueOnce([
      {
        id: 'rcv_2',
        companyId: 'company_1',
        sessionId: 'session_2',
        amountMinor: 900,
        status: 'cleared',
      },
    ]);
    const postCommit = await applyStripeEffect(tx, {
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: SETTLEMENT,
    });
    expect(mockReceivableClearOpenForWallet).toHaveBeenCalledWith({ walletId: 'wallet_1' }, tx);
    // The receivable-cleared thunk runs; the ordinary manual_purchase receipt does NOT (deduped).
    expect(postCommit).toHaveLength(1);
    // N10 — a replay is separable in the audit trail from a fresh credit.
    expect(mockAuditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ deduped: true }) }),
      tx
    );
  });
});

describe('applyOverdraftSettlementFromStripe (the stuck-settlement repair arm)', () => {
  /** The already-committed session row the reconciler hands in. */
  const SESSION = {
    id: 'session_1',
    companyId: 'company_1',
    walletId: 'wallet_1',
    expertProfileId: 'expert_1',
    initiatingMemberId: 'member_1',
    overdraftSettledMinor: 7600,
  } as unknown as Parameters<typeof applyOverdraftSettlementFromStripe>[0];

  beforeEach(() => {
    vi.clearAllMocks();
    mockRetrieveSettlement.mockResolvedValue({ ...SETTLEMENT, stripePaymentIntentId: 'pi_stuck' });
    mockSessionFindById.mockResolvedValue({
      id: 'session_1',
      companyId: 'company_1',
      walletId: 'wallet_1',
      expertProfileId: 'expert_1',
      overdraftSettledMinor: 7600,
    });
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 0, expiresAt: new Date('2027-01-01') },
    });
  });

  it('reads the settlement for the proven-succeeded PI and credits under overdraft_settlement:{sessionId}', async () => {
    await applyOverdraftSettlementFromStripe(SESSION, 'pi_stuck');

    // READ-ONLY — no charge is created anywhere on this path.
    expect(mockRetrieveSettlement).toHaveBeenCalledWith('pi_stuck');
    expect(mockApplyLedgerEntry).toHaveBeenCalledWith(
      REPAIR_TX,
      expect.objectContaining({
        walletId: 'wallet_1',
        entryType: 'purchase',
        reason: 'overdraft_settlement',
        // The ONE key shared by the original Stripe charge, the webhook and the reconcile lookup.
        idempotencyKey: 'overdraft_settlement:session_1',
        // NOT NULL on the session row ⇒ `applyLedgerEntry`'s attribution guard is satisfied.
        memberId: 'member_1',
        sessionId: 'session_1',
      })
    );
  });

  it('commits the mark-settled + receivable-clear in the SAME transaction as the ledger write', async () => {
    await applyOverdraftSettlementFromStripe(SESSION, 'pi_stuck');

    // ⚠ THE WHOLE POINT OF THE FIX: the debt evidence can no longer be erased ahead of the money,
    // because both statements ride the transaction the ledger row is written in.
    expect(mockMarkSettlementResult).toHaveBeenCalledWith(
      REPAIR_TX,
      expect.objectContaining({
        sessionId: 'session_1',
        status: 'settled',
        stripePaymentIntentId: 'pi_stuck',
      })
    );
    expect(mockReceivableClear).toHaveBeenCalledWith({ sessionId: 'session_1' }, REPAIR_TX);
  });

  it('runs the post-commit publishes AFTER the transaction (receipt + auto-top-up trigger)', async () => {
    await applyOverdraftSettlementFromStripe(SESSION, 'pi_stuck');
    // The webhook never landed, so the receipt it would have sent is sent from here — exactly
    // once, because a later webhook dedups on the ledger key and returns no effects.
    expect(mockPublishSessionSettled).toHaveBeenCalled();
    expect(mockTriggerAutoTopup).toHaveBeenCalledWith(
      'wallet_1',
      expect.objectContaining({ reason: 'auto_topup_trigger' })
    );
  });

  it('a racing webhook that already credited dedups — mark + clear only, no re-publish', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: true,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 0, expiresAt: new Date('2027-01-01') },
    });
    await applyOverdraftSettlementFromStripe(SESSION, 'pi_stuck');
    expect(mockMarkSettlementResult).toHaveBeenCalled();
    expect(mockReceivableClear).toHaveBeenCalled();
    expect(mockPublishSessionSettled).not.toHaveBeenCalled();
    expect(mockTriggerAutoTopup).not.toHaveBeenCalled();
  });

  it('writes NOTHING when the settlement cannot be read (the debt stays intact)', async () => {
    mockRetrieveSettlement.mockRejectedValue(new Error('no balance_transaction'));
    await expect(applyOverdraftSettlementFromStripe(SESSION, 'pi_stuck')).rejects.toThrow(
      'no balance_transaction'
    );
    expect(mockApplyLedgerEntry).not.toHaveBeenCalled();
    expect(mockMarkSettlementResult).not.toHaveBeenCalled();
    expect(mockReceivableClear).not.toHaveBeenCalled();
  });
});

// ── BAL-515: the two saved-card hygiene arms ─────────────────────────────────

/** A Stripe PaymentMethod payload as it arrives on a `payment_method.*` event. */
function paymentMethod(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'pm_1',
    type: 'card',
    card: { brand: 'visa', last4: '4242', exp_month: 4, exp_year: 2030 },
    ...overrides,
  };
}

describe('resolveStripeEffect — payment_method.* (BAL-515)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListByPaymentMethodId.mockResolvedValue([{ id: 'wallet_1' }]);
  });

  it('maps payment_method.automatically_updated → card_display_refreshed off the EVENT object', async () => {
    const effect = await resolveStripeEffect(
      event('payment_method.automatically_updated', paymentMethod())
    );

    expect(effect).toEqual({
      kind: 'card_display_refreshed',
      walletId: 'wallet_1',
      card: { cardBrand: 'visa', cardLast4: '4242', cardExpMonth: 4, cardExpYear: 2030 },
    });
    // No extra PaymentMethod retrieve — the payload already carries the new digits.
    expect(mockPaymentIntentsRetrieve).not.toHaveBeenCalled();
  });

  it('maps payment_method.detached → saved_card_detached, carrying the EVENT id and the card label off the EVENT (B12/D7/D9)', async () => {
    // ⚠ Stripe NULLS `pm.customer` on a detach, which is why the wallet lookup is by
    // payment-method id and never by customer.
    const effect = await resolveStripeEffect(
      event('payment_method.detached', paymentMethod({ customer: null }))
    );

    expect(effect).toEqual({
      kind: 'saved_card_detached',
      walletId: 'wallet_1',
      paymentMethodId: 'pm_1',
      stripeEventId: 'evt_payment_method.detached',
      cardLabel: { cardBrand: 'visa', cardLast4: '4242' },
    });
    expect(mockListByPaymentMethodId).toHaveBeenCalledWith('pm_1');
  });

  it('(B12) a NON-CARD payment method still resolves an effect (the mandate must still clear) — only the label degrades to null', async () => {
    const effect = await resolveStripeEffect(
      event(
        'payment_method.detached',
        paymentMethod({ type: 'au_becs_debit', card: undefined, customer: null })
      )
    );

    expect(effect).toEqual({
      kind: 'saved_card_detached',
      walletId: 'wallet_1',
      paymentMethodId: 'pm_1',
      stripeEventId: 'evt_payment_method.detached',
      cardLabel: null,
    });
  });

  it('acks with NO effect when no wallet holds the payment method (not ours)', async () => {
    mockListByPaymentMethodId.mockResolvedValue([]);
    expect(await resolveStripeEffect(event('payment_method.detached', paymentMethod()))).toBeNull();
    expect(
      await resolveStripeEffect(event('payment_method.automatically_updated', paymentMethod()))
    ).toBeNull();
  });

  it('REFUSES to act when TWO wallets name the same payment method (money-adjacent ambiguity)', async () => {
    mockListByPaymentMethodId.mockResolvedValue([{ id: 'wallet_1' }, { id: 'wallet_2' }]);

    expect(
      await resolveStripeEffect(event('payment_method.automatically_updated', paymentMethod()))
    ).toBeNull();
    expect(await resolveStripeEffect(event('payment_method.detached', paymentMethod()))).toBeNull();
  });

  it('acks with NO effect for a non-card payment method (nothing to display)', async () => {
    const effect = await resolveStripeEffect(
      event(
        'payment_method.automatically_updated',
        paymentMethod({ type: 'au_becs_debit', card: undefined })
      )
    );
    expect(effect).toBeNull();
    expect(mockListByPaymentMethodId).not.toHaveBeenCalled();
  });
});

describe('applyStripeEffect — payment_method.* (BAL-515)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('card_display_refreshed writes the display columns and NEVER touches the mandate', async () => {
    // ⚠ `applySavedCardDisplay` is a CONSENT boundary that REVOKES the mandate when the card
    // changes. A network reissue carries the SAME payment-method id, so routing this through the
    // consent path would silently disable a buyer's auto-top-up for a cosmetic digit change.
    const post = await applyStripeEffect(tx, {
      kind: 'card_display_refreshed',
      walletId: 'wallet_1',
      card: { cardBrand: 'visa', cardLast4: '4242', cardExpMonth: 4, cardExpYear: 2030 },
    });

    expect(post).toEqual([]);
    expect(mockRefreshSavedCardDisplay).toHaveBeenCalledWith(tx, {
      walletId: 'wallet_1',
      card: { cardBrand: 'visa', cardLast4: '4242', cardExpMonth: 4, cardExpYear: 2030 },
    });
    expect(mockApplySavedCardDisplay).not.toHaveBeenCalled();
    expect(mockApplyMandate).not.toHaveBeenCalled();
    expect(mockApplyMandateStatus).not.toHaveBeenCalled();
    expect(mockClearSavedCard).not.toHaveBeenCalled();
  });

  it('(B9, acceptance-mandated) saved_card_detached goes THROUGH clearSavedCardAndReconcileMode with EXACTLY {actorUserId: null, source: "stripe_webhook"} — NEVER the bare clearSavedCard', async () => {
    // A detached payment method cannot be charged; leaving `mandate_status = active` would let
    // auto-top-up and overdraft settlement keep firing off-session charges at a dead card.
    const post = await applyStripeEffect(tx, {
      kind: 'saved_card_detached',
      walletId: 'wallet_1',
      paymentMethodId: 'pm_1',
      stripeEventId: 'evt_1',
      cardLabel: { cardBrand: 'visa', cardLast4: '4242' },
    });

    expect(mockClearSavedCardAndReconcileMode).toHaveBeenCalledWith(tx, 'wallet_1', {
      actorUserId: null,
      source: 'stripe_webhook',
    });
    expect(mockClearSavedCard).not.toHaveBeenCalled();
    expect(mockRefreshSavedCardDisplay).not.toHaveBeenCalled();
    expect(post).toHaveLength(1);
  });

  it('(B11) the audit row carries NO Stripe id and NO card facts — the primitive is called with EXACTLY {actorUserId, source}', async () => {
    await applyStripeEffect(tx, {
      kind: 'saved_card_detached',
      walletId: 'wallet_1',
      paymentMethodId: 'pm_1',
      stripeEventId: 'evt_1',
      cardLabel: { cardBrand: 'visa', cardLast4: '4242' },
    });

    expect(mockClearSavedCardAndReconcileMode).toHaveBeenCalledTimes(1);
    const call = mockClearSavedCardAndReconcileMode.mock.calls[0] as unknown as [
      unknown,
      unknown,
      Record<string, unknown>,
    ];
    const actor = call[2];
    expect(Object.keys(actor).sort()).toEqual(['actorUserId', 'source']);
  });

  it('(B10) the ONE post-commit thunk publishes credit.saved_card.detached with source, modeReconciled, previousLowBalanceMode, the card label, companyId off the returned wallet (M5), and the event-id correlationId', async () => {
    mockClearSavedCardAndReconcileMode.mockResolvedValueOnce({
      wallet: { id: 'wallet_1', companyId: 'company_9', lowBalanceMode: 'notify_only' },
      modeReconciled: true,
      auditEventId: 'audit_ignored_on_webhook_door',
      previousLowBalanceMode: 'auto_topup',
    });

    const post = await applyStripeEffect(tx, {
      kind: 'saved_card_detached',
      walletId: 'wallet_1',
      paymentMethodId: 'pm_1',
      stripeEventId: 'evt_detach_1',
      cardLabel: { cardBrand: 'visa', cardLast4: '4242' },
    });

    expect(post).toHaveLength(1);
    expect(mockNotificationPublish).not.toHaveBeenCalled(); // not yet — the thunk hasn't run
    await post[0]!();

    expect(mockNotificationPublish).toHaveBeenCalledTimes(1);
    const [event_, payload] = mockNotificationPublish.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(event_).toBe('credit.saved_card.detached');
    expect(payload).toMatchObject({
      correlationId: 'saved-card-detached.wallet_1.evt_detach_1',
      companyId: 'company_9', // off the returned wallet (M5), NOT the effect (which carries none)
      walletId: 'wallet_1',
      source: 'stripe_webhook',
      modeReconciled: true,
      previousLowBalanceMode: 'auto_topup',
      cardBrand: 'visa',
      cardLast4: '4242',
    });
    expect(payload.detachedByUserId).toBeUndefined();
    expect(payload.userId).toBeUndefined();
  });

  it('(B12) a non-card payment method (cardLabel: null) publishes the notice with NO cardBrand/cardLast4 keys', async () => {
    const post = await applyStripeEffect(tx, {
      kind: 'saved_card_detached',
      walletId: 'wallet_1',
      paymentMethodId: 'pm_1',
      stripeEventId: 'evt_detach_2',
      cardLabel: null,
    });
    await post[0]!();

    const [, payload] = mockNotificationPublish.mock.calls[0] as [string, Record<string, unknown>];
    expect('cardBrand' in payload).toBe(false);
    expect('cardLast4' in payload).toBe(false);
  });

  it('(B13, PIN) a detach naming a payment method NO WALLET HOLDS acks with no effect and NO audit row', async () => {
    mockListByPaymentMethodId.mockResolvedValue([]);
    const effect = await resolveStripeEffect(event('payment_method.detached', paymentMethod()));

    expect(effect).toBeNull();
    expect(mockClearSavedCardAndReconcileMode).not.toHaveBeenCalled();
    expect(mockAuditRecord).not.toHaveBeenCalled();
  });

  it('(B14) a publish failure inside the post-commit thunk is logged and NEVER thrown', async () => {
    mockNotificationPublish.mockRejectedValueOnce(new Error('queue unavailable'));

    const post = await applyStripeEffect(tx, {
      kind: 'saved_card_detached',
      walletId: 'wallet_1',
      paymentMethodId: 'pm_1',
      stripeEventId: 'evt_detach_3',
      cardLabel: null,
    });

    await expect(post[0]!()).resolves.toBeUndefined();
  });
});

describe('applyAutoTopupFromStripe (the auto-top-up repair arm, BAL-515)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRetrieveSettlement.mockResolvedValue(SETTLEMENT);
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });
  });

  it('credits through the ORDINARY pipeline under the crossing key, in ONE transaction', async () => {
    await applyAutoTopupFromStripe('wallet_1', 'led_E', 'pi_stuck');

    expect(mockRetrieveSettlement).toHaveBeenCalledWith('pi_stuck');
    expect(mockApplyLedgerEntry).toHaveBeenCalledWith(
      REPAIR_TX,
      expect.objectContaining({
        walletId: 'wallet_1',
        reason: 'auto_topup',
        entryType: 'purchase',
        idempotencyKey: 'auto_topup:wallet_1:led_E',
        // `auto_topup` is a SYSTEM reason — a null actor is correct, not a contrived member id.
        memberId: null,
        sessionId: null,
      })
    );
    // The marker clear rides the SAME transaction as the ledger write, guarded on the crossing.
    expect(mockClearPendingTopup).toHaveBeenCalledWith(
      { walletId: 'wallet_1', triggeringEntryId: 'led_E' },
      REPAIR_TX
    );
  });

  it('RETURNS the executed notice UNRUN on a FRESH credit — the caller runs it after its commit proof', async () => {
    // ⚠ THE ORDERING FIX. This function used to run its own post-commit effects, which put the
    // notice and the `AUTO_TOPUP_FIRED` analytics BEFORE `repairOrClear`'s read-back — the inverse
    // of `routes/stripe/webhook.ts`, whose proof deliberately precedes its post-commit drain. On a
    // phantom commit that told a client "we added $100" about a credit that does not exist.
    const postCommit = await applyAutoTopupFromStripe('wallet_1', 'led_E', 'pi_stuck');

    expect(postCommit).toHaveLength(1);
    expect(mockPublishAutoTopupExecuted).not.toHaveBeenCalled();

    for (const run of postCommit) await run();

    expect(mockPublishAutoTopupExecuted).toHaveBeenCalledWith(
      expect.objectContaining({
        walletId: 'wallet_1',
        companyId: 'company_1',
        triggeringEntryId: 'led_E',
        reloadedMinor: 7600,
        balanceAfterMinor: 17600,
      })
    );
  });

  it('a DEDUPED credit (a webhook won the race) returns NO effects and publishes NOTHING', async () => {
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: true,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });

    const postCommit = await applyAutoTopupFromStripe('wallet_1', 'led_E', 'pi_stuck');

    expect(postCommit).toEqual([]);
    expect(mockPublishAutoTopupExecuted).not.toHaveBeenCalled();
  });

  it('writes NOTHING when the settlement cannot be read (the marker survives for the next tick)', async () => {
    mockRetrieveSettlement.mockRejectedValue(new Error('no balance_transaction'));

    await expect(applyAutoTopupFromStripe('wallet_1', 'led_E', 'pi_stuck')).rejects.toThrow(
      'no balance_transaction'
    );

    expect(mockApplyLedgerEntry).not.toHaveBeenCalled();
    expect(mockClearPendingTopup).not.toHaveBeenCalled();
  });
});

describe('BAL-714 — tax on a credit (applyStripeEffect)', () => {
  const creditEffect = (
    reason: 'manual_purchase' | 'auto_topup' | 'overdraft_settlement',
    settlement: SettlementFields
  ): Parameters<typeof applyStripeEffect>[1] => ({
    kind: 'credit',
    reason,
    walletId: 'wallet_1',
    memberId: reason === 'auto_topup' ? null : 'member_1',
    sessionId: reason === 'overdraft_settlement' ? 'session_1' : null,
    triggeringEntryId: reason === 'auto_topup' ? 'entry_1' : null,
    promoCode: null,
    cardOnFile: null,
    settlement,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockApplyLedgerEntry.mockResolvedValue({
      deduped: false,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });
    mockCreatePendingInvoice.mockResolvedValue('doc_inv_1');
    mockSessionFindById.mockResolvedValue({ id: 'session_1', walletId: 'wallet_1' });
  });

  it('credits the ex-tax amount and records the tax triplet on the ledger row', async () => {
    await applyStripeEffect(tx, creditEffect('manual_purchase', TAXED_SETTLEMENT));

    expect(mockApplyLedgerEntry).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        amountMinor: 10_000,
        chargedAmountMinor: 11_000,
        taxMinor: 1000,
        taxRuleId: 'rule_1',
        billingEntityId: 'entity_1',
      })
    );
  });

  it('writes a PENDING tax invoice in the same transaction for a fresh taxed credit', async () => {
    await applyStripeEffect(tx, creditEffect('manual_purchase', TAXED_SETTLEMENT));

    expect(mockCreatePendingInvoice).toHaveBeenCalledWith(tx, {
      billingEntityId: 'entity_1',
      companyId: 'company_1',
      creditLedgerId: 'ledger_1',
      amountExTaxMinor: 10_000,
      taxMinor: 1000,
      taxLabel: 'GST',
      taxRateBps: 1000,
      description: 'Balo credit',
    });
  });

  it('enqueues the issuance AFTER commit (a returned thunk), never inside the transaction', async () => {
    const postCommit = await applyStripeEffect(
      tx,
      creditEffect('manual_purchase', TAXED_SETTLEMENT)
    );

    expect(mockEnqueueTaxDocumentIssue).not.toHaveBeenCalled();
    for (const run of postCommit) {
      await run();
    }
    expect(mockEnqueueTaxDocumentIssue).toHaveBeenCalledWith('doc_inv_1');
  });

  it('threads the tax and the invoice into the top-up receipt', async () => {
    const postCommit = await applyStripeEffect(
      tx,
      creditEffect('manual_purchase', TAXED_SETTLEMENT)
    );
    for (const run of postCommit) {
      await run();
    }

    expect(mockNotificationPublish).toHaveBeenCalledWith(
      'credit.topup.completed',
      expect.objectContaining({
        creditedMinor: 10_000,
        chargedAmountMinor: 11_000,
        taxMinor: 1000,
        taxLabel: 'GST',
        taxDocumentId: 'doc_inv_1',
      })
    );
  });

  it('threads the tax, label and pending invoice into the session-settled receipt', async () => {
    mockSessionFindById.mockResolvedValue({
      id: 'session_1',
      companyId: 'company_1',
      walletId: 'wallet_1',
      expertProfileId: 'expert_1',
      overdraftSettledMinor: 10_000,
    });
    const postCommit = await applyStripeEffect(
      tx,
      creditEffect('overdraft_settlement', TAXED_SETTLEMENT)
    );
    for (const run of postCommit) {
      await run();
    }

    expect(mockPublishSessionSettled).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Date),
      undefined,
      { taxMinor: 1000, taxLabel: 'GST', taxDocumentId: 'doc_inv_1' }
    );
  });

  it('carries no tax on the session-settled receipt for an untaxed settlement', async () => {
    mockSessionFindById.mockResolvedValue({
      id: 'session_1',
      companyId: 'company_1',
      walletId: 'wallet_1',
      expertProfileId: 'expert_1',
      overdraftSettledMinor: 7600,
    });
    const postCommit = await applyStripeEffect(
      tx,
      creditEffect('overdraft_settlement', SETTLEMENT)
    );
    for (const run of postCommit) {
      await run();
    }

    expect(mockPublishSessionSettled).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Date),
      undefined,
      { taxMinor: 0, taxLabel: null, taxDocumentId: null }
    );
  });

  it('writes no invoice for an untaxed credit (legacy PI, no-rule pin, or an overseas client at 0%)', async () => {
    const zeroTax: SettlementFields = { ...TAXED_SETTLEMENT, taxMinor: 0 };
    for (const settlement of [SETTLEMENT, zeroTax]) {
      mockCreatePendingInvoice.mockClear();
      const postCommit = await applyStripeEffect(tx, creditEffect('manual_purchase', settlement));
      expect(mockCreatePendingInvoice).not.toHaveBeenCalled();
      for (const run of postCommit) {
        await run();
      }
    }
    expect(mockEnqueueTaxDocumentIssue).not.toHaveBeenCalled();
    expect(mockNotificationPublish).toHaveBeenLastCalledWith(
      'credit.topup.completed',
      expect.not.objectContaining({ taxDocumentId: expect.anything() })
    );
  });

  it('writes no second invoice on a replayed (deduped) credit', async () => {
    mockApplyLedgerEntry.mockResolvedValueOnce({
      deduped: true,
      entry: { id: 'ledger_1' },
      wallet: { companyId: 'company_1', balanceMinor: 17600, expiresAt: new Date('2027-01-01') },
    });

    const postCommit = await applyStripeEffect(
      tx,
      creditEffect('manual_purchase', TAXED_SETTLEMENT)
    );

    expect(mockCreatePendingInvoice).not.toHaveBeenCalled();
    expect(postCommit).toEqual([]);
  });

  describe('refunds that landed before the credit (BAL-714)', () => {
    const EARLY = [{ refundId: 're_early', amountMinor: 11_000 }];
    const withEarlyRefunds = (): Extract<StripeEffect, { kind: 'credit' }> => ({
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: TAXED_SETTLEMENT,
      earlyRefunds: EARLY,
    });

    beforeEach(() => {
      mockFindCashInByStripeChargeId.mockResolvedValue({
        id: 'ledger_1',
        walletId: 'wallet_1',
        amountMinor: 10_000,
        chargedAmountMinor: 11_000,
      });
      mockFindInvoiceForLedgerEntry.mockResolvedValue({
        id: 'doc_inv_1',
        kind: 'tax_invoice',
        companyId: 'company_1',
      });
      mockApplyTopupRefund.mockResolvedValue({
        outcome: 'applied',
        debitedMinor: 10_000,
        refundEntryId: 'refund_row',
        balanceAfterMinor: 7_600,
      });
      mockCreatePendingAdjustmentNote.mockResolvedValue('doc_adj_1');
    });

    it('debits the refunded credit and writes the adjustment note in the credit transaction', async () => {
      const postCommit = await applyStripeEffect(tx, withEarlyRefunds());

      expect(mockFindCashInByStripeChargeId).toHaveBeenCalledWith('ch_tax', tx);
      expect(mockApplyTopupRefund).toHaveBeenCalledTimes(1);
      expect(mockApplyTopupRefund).toHaveBeenCalledWith(tx, {
        walletId: 'wallet_1',
        stripeRefundId: 're_early',
        creditPortionMinor: 10_000,
        stripeChargeId: 'ch_tax',
      });
      expect(mockCreatePendingAdjustmentNote).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          stripeRefundId: 're_early',
          amountExTaxMinor: 10_000,
          taxMinor: 1000,
        })
      );
      for (const run of postCommit) {
        await run();
      }
      expect(mockEnqueueTaxDocumentIssue).toHaveBeenCalledWith('doc_inv_1');
      expect(mockEnqueueTaxDocumentIssue).toHaveBeenCalledWith('doc_adj_1');
    });

    it('applies nothing on a replayed (deduped) credit, so the net debit lands once', async () => {
      mockApplyLedgerEntry.mockResolvedValueOnce({
        deduped: true,
        entry: { id: 'ledger_1' },
        wallet: { companyId: 'company_1', balanceMinor: 7_600, expiresAt: new Date('2027-01-01') },
      });

      await applyStripeEffect(tx, withEarlyRefunds());

      expect(mockApplyTopupRefund).not.toHaveBeenCalled();
      expect(mockCreatePendingAdjustmentNote).not.toHaveBeenCalled();
    });

    it('writes nothing twice when a refund is already debited and noted', async () => {
      mockApplyTopupRefund.mockResolvedValue({ outcome: 'deduped' });
      mockCreatePendingAdjustmentNote.mockResolvedValue(null);

      const postCommit = await applyStripeEffect(tx, withEarlyRefunds());

      for (const run of postCommit) {
        await run();
      }
      expect(mockEnqueueTaxDocumentIssue).toHaveBeenCalledTimes(1);
      expect(mockEnqueueTaxDocumentIssue).toHaveBeenCalledWith('doc_inv_1');
    });

    describe('a charge refunded in full as its credit lands', () => {
      const ANCHOR = new Date('2026-09-01T00:00:00Z');
      /** Owed A$10.00 before; the credit lands at +9,000 and the full refund takes it to −1,000. */
      const owing = (): void => {
        mockApplyLedgerEntry.mockResolvedValue({
          deduped: false,
          entry: { id: 'ledger_1' },
          wallet: {
            companyId: 'company_1',
            balanceMinor: 9_000,
            expiresAt: new Date('2027-01-01'),
          },
        });
        mockApplyTopupRefund.mockResolvedValue({
          outcome: 'applied',
          debitedMinor: 10_000,
          refundEntryId: 'refund_row',
          balanceAfterMinor: -1_000,
        });
        mockEarliestOpenDebtAnchor.mockResolvedValueOnce(ANCHOR);
        mockSumPromoGrantedSince.mockResolvedValueOnce(0);
      };

      it('clears no receivable: the cash was handed back, so it covers no debt', async () => {
        owing();
        mockReceivableClearOpenForWallet.mockResolvedValueOnce([
          {
            id: 'rcv_1',
            companyId: 'company_1',
            sessionId: 's1',
            amountMinor: 1_000,
            status: 'cleared',
          },
        ]);

        const postCommit = await applyStripeEffect(tx, withEarlyRefunds());
        for (const run of postCommit) {
          await run();
        }

        expect(mockReceivableClearOpenForWallet).not.toHaveBeenCalled();
        expect(mockPublishReceivableCleared).not.toHaveBeenCalled();
      });

      it('grants no promo bonus, and the receipt quotes the post-refund balance', async () => {
        owing();
        mockRedeem.mockResolvedValueOnce({
          outcome: 'redeemed',
          grantMinor: 5_000,
          ledgerEntryId: 'le_2',
        });

        const postCommit = await applyStripeEffect(tx, {
          ...withEarlyRefunds(),
          promoCode: 'WELCOME',
        });
        for (const run of postCommit) {
          await run();
        }

        expect(mockRedeem).not.toHaveBeenCalled();
        expect(mockNotificationPublish).toHaveBeenCalledWith(
          'credit.topup.completed',
          expect.objectContaining({ promoGrantedMinor: 0, balanceAfterMinor: -1_000 })
        );
      });

      it('quotes the post-refund balance in the auto-top-up notice too', async () => {
        owing();

        const postCommit = await applyStripeEffect(tx, {
          ...withEarlyRefunds(),
          reason: 'auto_topup',
          memberId: null,
          triggeringEntryId: 'entry_1',
        });
        for (const run of postCommit) {
          await run();
        }

        expect(mockPublishAutoTopupExecuted).toHaveBeenCalledWith(
          expect.objectContaining({ balanceAfterMinor: -1_000 })
        );
      });

      it('still clears when the refund is partial and the cash that remains covers the debt', async () => {
        owing();
        mockApplyTopupRefund.mockResolvedValue({
          outcome: 'applied',
          debitedMinor: 2_000,
          refundEntryId: 'refund_row',
          balanceAfterMinor: 7_000,
        });
        mockReceivableClearOpenForWallet.mockResolvedValueOnce([
          {
            id: 'rcv_1',
            companyId: 'company_1',
            sessionId: 's1',
            amountMinor: 1_000,
            status: 'cleared',
          },
        ]);

        await applyStripeEffect(tx, withEarlyRefunds());

        expect(mockReceivableClearOpenForWallet).toHaveBeenCalledWith({ walletId: 'wallet_1' }, tx);
      });
    });

    it('applies no refund step when the credit carries none', async () => {
      await applyStripeEffect(tx, creditEffect('manual_purchase', TAXED_SETTLEMENT));

      expect(mockFindCashInByStripeChargeId).not.toHaveBeenCalled();
      expect(mockApplyTopupRefund).not.toHaveBeenCalled();
    });
  });

  it('credits an auto-top-up ex-tax and carries the tax into the executed notice', async () => {
    const postCommit = await applyStripeEffect(tx, creditEffect('auto_topup', TAXED_SETTLEMENT));

    expect(mockCreatePendingInvoice).toHaveBeenCalledTimes(1);
    for (const run of postCommit) {
      await run();
    }
    expect(mockEnqueueTaxDocumentIssue).toHaveBeenCalledWith('doc_inv_1');
    expect(mockPublishAutoTopupExecuted).toHaveBeenCalledWith(
      expect.objectContaining({
        reloadedMinor: 10_000,
        taxMinor: 1000,
        taxLabel: 'GST',
        taxDocumentId: 'doc_inv_1',
        billingEntityCode: 'AU',
        // balance after (17,600) − the EX-TAX reload (10,000).
        triggerBalanceMinor: 7600,
      })
    );
  });

  it('invoices an overdraft settlement charge too', async () => {
    const postCommit = await applyStripeEffect(
      tx,
      creditEffect('overdraft_settlement', TAXED_SETTLEMENT)
    );
    for (const run of postCommit) {
      await run();
    }

    expect(mockCreatePendingInvoice).toHaveBeenCalledTimes(1);
    expect(mockEnqueueTaxDocumentIssue).toHaveBeenCalledWith('doc_inv_1');
  });
});

describe('BAL-714 — a failed auto-top-up reports the pinned credit, not the charged total', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockChargesRetrieve.mockResolvedValue({ outcome: null });
  });

  const failedEvent = (metadata: Record<string, string>): Stripe.Event =>
    event('payment_intent.payment_failed', {
      id: 'pi_f',
      amount: 11_000,
      latest_charge: 'ch_f',
      metadata,
      last_payment_error: { code: 'card_declined' },
    });

  it('uses the metadata credit and carries the tax', async () => {
    const effect = await resolveStripeEffect(
      failedEvent({
        walletId: 'wallet_1',
        reason: 'auto_topup',
        triggeringEntryId: 'entry_1',
        creditMinor: '10000',
        taxMinor: '1000',
        taxLabel: 'GST',
      })
    );
    expect(effect).toMatchObject({ amountMinor: 10_000, taxMinor: 1000, taxLabel: 'GST' });
  });

  it('falls back to pi.amount with no tax for a PaymentIntent without a pin', async () => {
    const effect = await resolveStripeEffect(
      failedEvent({ walletId: 'wallet_1', reason: 'auto_topup', triggeringEntryId: 'entry_1' })
    );
    expect(effect).toMatchObject({ amountMinor: 11_000, taxMinor: null, taxLabel: null });
  });

  it('falls back to pi.amount rather than failing the event when the pin is unreadable', async () => {
    const effect = await resolveStripeEffect(
      failedEvent({ walletId: 'wallet_1', creditMinor: 'oops', taxMinor: '1' })
    );
    expect(effect).toMatchObject({ amountMinor: 11_000, taxMinor: null });
  });

  it('passes the attempted tax to the failed notice', async () => {
    mockWalletFindById.mockResolvedValue({
      companyId: 'company_1',
      balanceMinor: 500,
      topupReloadMinor: 10_000,
    });
    const postCommit = await applyStripeEffect(tx, {
      kind: 'charge_failed',
      walletId: 'wallet_1',
      paymentIntentId: 'pi_f',
      code: 'card_declined',
      outcome: null,
      reason: 'auto_topup',
      sessionId: null,
      triggeringEntryId: 'entry_7',
      amountMinor: 10_000,
      taxMinor: 1000,
      taxLabel: 'GST',
    });
    await postCommit[0]?.();
    expect(mockPublishAutoTopupFailed).toHaveBeenCalledWith(
      expect.objectContaining({ attemptedMinor: 10_000, attemptedTaxMinor: 1000, taxLabel: 'GST' })
    );
  });
});

const CHARGE_CREATED_SEC = 1_800_000_000;

describe('BAL-714 — charge.refunded', () => {
  const charge = {
    id: 'ch_r',
    currency: 'aud',
    payment_intent: 'pi_r',
    created: CHARGE_CREATED_SEC,
  };
  const refund = (id: string, amount: number, created: number, status = 'succeeded') => ({
    id,
    amount,
    created,
    status,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockPaymentIntentsRetrieve.mockResolvedValue({
      status: 'succeeded',
      metadata: { walletId: 'wallet_1' },
    });
    mockRefundsList.mockResolvedValue({ has_more: false, data: [] });
  });

  describe('resolveStripeEffect', () => {
    it('lists the charge refunds oldest first and keeps only those that returned money', async () => {
      mockRefundsList.mockResolvedValue({
        has_more: false,
        data: [
          refund('re_b', 3000, 200),
          refund('re_failed', 9999, 150, 'failed'),
          refund('re_a', 2000, 100),
          refund('re_pending', 500, 300, 'pending'),
        ],
      });

      const effect = await resolveStripeEffect(event('charge.refunded', charge));

      expect(mockRefundsList).toHaveBeenCalledWith({ charge: 'ch_r', limit: 100 });
      expect(effect).toEqual({
        kind: 'topup_refunded',
        walletId: 'wallet_1',
        chargeId: 'ch_r',
        paymentIntentId: 'pi_r',
        refunds: [
          { refundId: 're_a', amountMinor: 2000 },
          { refundId: 're_b', amountMinor: 3000 },
          { refundId: 're_pending', amountMinor: 500 },
        ],
        chargeCreatedSec: CHARGE_CREATED_SEC,
        creditExpected: true,
      });
    });

    it('does not expect a credit for a PaymentIntent that has not succeeded', async () => {
      mockPaymentIntentsRetrieve.mockResolvedValue({
        status: 'requires_payment_method',
        metadata: { walletId: 'wallet_1' },
      });
      const effect = await resolveStripeEffect(event('charge.refunded', charge));
      expect(effect).toMatchObject({ kind: 'topup_refunded', creditExpected: false });
    });

    it('expects a credit for an auto-top-up too: the webhook credits it from a pre-transaction refund list', async () => {
      mockPaymentIntentsRetrieve.mockResolvedValue({
        status: 'succeeded',
        metadata: { walletId: 'wallet_1', reason: 'auto_topup' },
      });
      const effect = await resolveStripeEffect(event('charge.refunded', charge));
      expect(effect).toMatchObject({ kind: 'topup_refunded', creditExpected: true });
    });

    it('orders refunds created in the same second by id, so every delivery splits identically', async () => {
      mockRefundsList.mockResolvedValue({
        has_more: false,
        data: [refund('re_z', 100, 50), refund('re_a', 100, 50)],
      });
      const effect = await resolveStripeEffect(event('charge.refunded', charge));
      expect(effect).toMatchObject({
        refunds: [
          { refundId: 're_a', amountMinor: 100 },
          { refundId: 're_z', amountMinor: 100 },
        ],
      });
    });

    it('acks with no effect for a charge with no payment_intent', async () => {
      await expect(
        resolveStripeEffect(event('charge.refunded', { ...charge, payment_intent: null }))
      ).resolves.toBeNull();
      expect(mockRefundsList).not.toHaveBeenCalled();
    });

    it('acks with no effect for a non-AUD charge', async () => {
      await expect(
        resolveStripeEffect(event('charge.refunded', { ...charge, currency: 'usd' }))
      ).resolves.toBeNull();
      expect(mockRefundsList).not.toHaveBeenCalled();
    });

    it('acks with no effect when the PaymentIntent names no wallet', async () => {
      mockPaymentIntentsRetrieve.mockResolvedValue({ metadata: {} });
      await expect(resolveStripeEffect(event('charge.refunded', charge))).resolves.toBeNull();
    });

    it('acks with no effect when there are more refunds than one page (a cumulative split would be wrong)', async () => {
      mockRefundsList.mockResolvedValue({ has_more: true, data: [refund('re_a', 100, 1)] });
      await expect(resolveStripeEffect(event('charge.refunded', charge))).resolves.toBeNull();
    });
  });

  describe('applyStripeEffect', () => {
    const refundedEffect = (refunds: { refundId: string; amountMinor: number }[]) =>
      ({
        kind: 'topup_refunded',
        walletId: 'wallet_1',
        chargeId: 'ch_r',
        paymentIntentId: 'pi_r',
        refunds,
      }) as const;

    /** A$100.00 credit + A$10.00 GST, charged A$110.00. */
    const CASH_IN = {
      id: 'ledger_in',
      walletId: 'wallet_1',
      amountMinor: 10_000,
      chargedAmountMinor: 11_000,
    };
    const INVOICE = {
      id: 'doc_inv',
      kind: 'tax_invoice',
      billingEntityId: 'entity_1',
      companyId: 'company_1',
      creditLedgerId: 'ledger_in',
      currency: 'AUD',
      taxLabel: 'GST',
      taxRateBps: 1000,
      description: 'Balo credit',
    };

    beforeEach(() => {
      mockFindCashInByStripeChargeId.mockResolvedValue(CASH_IN);
      mockFindInvoiceForLedgerEntry.mockResolvedValue(INVOICE);
      mockApplyTopupRefund.mockImplementation(async () => ({
        outcome: 'applied',
        debitedMinor: 0,
        refundEntryId: 'refund_row',
      }));
      mockCreatePendingAdjustmentNote.mockResolvedValue('doc_adj_1');
    });

    it('debits the credit portion of a full refund and writes an adjustment note for credit and tax', async () => {
      const postCommit = await applyStripeEffect(
        tx,
        refundedEffect([{ refundId: 're_1', amountMinor: 11_000 }])
      );

      expect(mockFindCashInByStripeChargeId).toHaveBeenCalledWith('ch_r', tx);
      expect(mockApplyTopupRefund).toHaveBeenCalledWith(tx, {
        walletId: 'wallet_1',
        stripeRefundId: 're_1',
        creditPortionMinor: 10_000,
        stripeChargeId: 'ch_r',
      });
      expect(mockCreatePendingAdjustmentNote).toHaveBeenCalledWith(tx, {
        original: INVOICE,
        stripeRefundId: 're_1',
        amountExTaxMinor: 10_000,
        taxMinor: 1000,
      });
      expect(mockEnqueueTaxDocumentIssue).not.toHaveBeenCalled();
      for (const run of postCommit) {
        await run();
      }
      expect(mockEnqueueTaxDocumentIssue).toHaveBeenCalledWith('doc_adj_1');
    });

    it('splits two partial refunds cumulatively, in order — together they never exceed the credit', async () => {
      await applyStripeEffect(
        tx,
        refundedEffect([
          { refundId: 're_1', amountMinor: 5_500 },
          { refundId: 're_2', amountMinor: 5_500 },
        ])
      );

      const credits = mockApplyTopupRefund.mock.calls.map(
        (call) =>
          (call as unknown as [unknown, { creditPortionMinor: number }])[1].creditPortionMinor
      );
      expect(credits).toEqual([5000, 5000]);
      const notes = mockCreatePendingAdjustmentNote.mock.calls.map(
        (call) => (call as unknown as [unknown, { amountExTaxMinor: number; taxMinor: number }])[1]
      );
      expect(notes.map((n) => n.amountExTaxMinor + n.taxMinor)).toEqual([5500, 5500]);
      expect(notes.reduce((sum, n) => sum + n.taxMinor, 0)).toBe(1000);
    });

    it('writes no adjustment note when the charge has no tax invoice (legacy or overseas) — debit only', async () => {
      mockFindInvoiceForLedgerEntry.mockResolvedValue(undefined);
      mockFindCashInByStripeChargeId.mockResolvedValue({
        ...CASH_IN,
        chargedAmountMinor: 10_000,
      });

      const postCommit = await applyStripeEffect(
        tx,
        refundedEffect([{ refundId: 're_1', amountMinor: 4_000 }])
      );

      expect(mockApplyTopupRefund).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ creditPortionMinor: 4_000 })
      );
      expect(mockCreatePendingAdjustmentNote).not.toHaveBeenCalled();
      expect(postCommit).toEqual([]);
    });

    it('treats a row with no recorded charged amount as an untaxed charge of the credit', async () => {
      mockFindInvoiceForLedgerEntry.mockResolvedValue(undefined);
      mockFindCashInByStripeChargeId.mockResolvedValue({ ...CASH_IN, chargedAmountMinor: null });

      await applyStripeEffect(tx, refundedEffect([{ refundId: 're_1', amountMinor: 10_000 }]));

      expect(mockApplyTopupRefund).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ creditPortionMinor: 10_000 })
      );
    });

    it('enqueues nothing for a replayed refund whose note already exists', async () => {
      mockApplyTopupRefund.mockResolvedValue({ outcome: 'deduped' });
      mockCreatePendingAdjustmentNote.mockResolvedValue(null);

      const postCommit = await applyStripeEffect(
        tx,
        refundedEffect([{ refundId: 're_1', amountMinor: 11_000 }])
      );

      expect(postCommit).toEqual([]);
    });

    it('skips a charge with no ledger credit and logs an error (the refund landed before the credit)', async () => {
      mockFindCashInByStripeChargeId.mockResolvedValue(undefined);

      const postCommit = await applyStripeEffect(
        tx,
        refundedEffect([{ refundId: 're_1', amountMinor: 11_000 }])
      );

      expect(postCommit).toEqual([]);
      expect(mockApplyTopupRefund).not.toHaveBeenCalled();
      expect(mockCreatePendingAdjustmentNote).not.toHaveBeenCalled();
      expect(mockLog.error).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'topup_refunded', stripeId: 'ch_r' }),
        expect.stringContaining('no ledger credit')
      );
    });

    it('warns when a refund leaves the wallet balance negative', async () => {
      mockApplyTopupRefund.mockResolvedValue({
        outcome: 'applied',
        debitedMinor: 10_000,
        refundEntryId: 'refund_row',
        balanceAfterMinor: -2_500,
      });

      await applyStripeEffect(tx, refundedEffect([{ refundId: 're_1', amountMinor: 11_000 }]));

      expect(mockLog.warn).toHaveBeenCalledWith(
        expect.objectContaining({ walletId: 'wallet_1', balanceAfterMinor: -2_500 }),
        expect.stringContaining('negative')
      );
    });

    it('does not warn when the balance stays non-negative after a refund', async () => {
      mockApplyTopupRefund.mockResolvedValue({
        outcome: 'applied',
        debitedMinor: 10_000,
        refundEntryId: 'refund_row',
        balanceAfterMinor: 0,
      });

      await applyStripeEffect(tx, refundedEffect([{ refundId: 're_1', amountMinor: 11_000 }]));

      expect(mockLog.warn).not.toHaveBeenCalled();
    });

    it('refuses a refund whose metadata wallet differs from the wallet the charge credited', async () => {
      mockFindCashInByStripeChargeId.mockResolvedValue({ ...CASH_IN, walletId: 'wallet_other' });

      const postCommit = await applyStripeEffect(
        tx,
        refundedEffect([{ refundId: 're_1', amountMinor: 11_000 }])
      );

      expect(postCommit).toEqual([]);
      expect(mockApplyTopupRefund).not.toHaveBeenCalled();
    });

    it('lets a refund larger than the charge fail loudly rather than debit more than the credit', async () => {
      await expect(
        applyStripeEffect(tx, refundedEffect([{ refundId: 're_1', amountMinor: 12_000 }]))
      ).rejects.toThrow(RangeError);
      expect(mockApplyTopupRefund).not.toHaveBeenCalled();
    });

    describe('a refund that beats its credit', () => {
      const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
      const NOW = new Date('2027-01-15T00:00:00Z');
      const chargeCreatedAgo = (ageMs: number): number => (NOW.getTime() - ageMs) / 1000;
      const noCreditYet = (overrides: {
        ageMs: number;
        creditExpected: boolean;
      }): Parameters<typeof applyStripeEffect>[1] => ({
        ...refundedEffect([{ refundId: 're_1', amountMinor: 11_000 }]),
        chargeCreatedSec: chargeCreatedAgo(overrides.ageMs),
        creditExpected: overrides.creditExpected,
      });

      beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        mockFindCashInByStripeChargeId.mockResolvedValue(undefined);
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      it('fails the webhook (so Stripe redelivers) while the credit is expected and the charge is young', async () => {
        await expect(
          applyStripeEffect(tx, noCreditYet({ ageMs: 60_000, creditExpected: true }))
        ).rejects.toBeInstanceOf(StripeRefundBeforeCreditError);

        expect(mockLog.warn).toHaveBeenCalledWith(
          expect.objectContaining({ kind: 'topup_refunded', stripeId: 'ch_r' }),
          expect.stringContaining('redeliver')
        );
        expect(mockApplyTopupRefund).not.toHaveBeenCalled();
      });

      it('still fails the webhook one millisecond inside the six-hour window', async () => {
        await expect(
          applyStripeEffect(tx, noCreditYet({ ageMs: SIX_HOURS_MS - 1, creditExpected: true }))
        ).rejects.toBeInstanceOf(StripeRefundBeforeCreditError);
      });

      it('acks, logging an error, from exactly six hours on', async () => {
        const postCommit = await applyStripeEffect(
          tx,
          noCreditYet({ ageMs: SIX_HOURS_MS, creditExpected: true })
        );

        expect(postCommit).toEqual([]);
        expect(mockLog.error).toHaveBeenCalledWith(
          expect.objectContaining({ kind: 'topup_refunded', stripeId: 'ch_r' }),
          expect.stringContaining('no ledger credit')
        );
      });

      it('acks when no credit is expected (PaymentIntent not succeeded)', async () => {
        await expect(
          applyStripeEffect(tx, noCreditYet({ ageMs: 60_000, creditExpected: false }))
        ).resolves.toEqual([]);
        expect(mockLog.error).toHaveBeenCalled();
      });

      it('acks when the effect carries no charge age', async () => {
        await expect(
          applyStripeEffect(tx, { ...refundedEffect([]), creditExpected: true })
        ).resolves.toEqual([]);
      });
    });
  });

  describe('ordering — the refund event beats the credit, then Stripe redelivers', () => {
    /** A$100.00 credit + A$10.00 GST on a charge that is later refunded in full. */
    const FULL_REFUND = [{ refundId: 're_1', amountMinor: 11_000 }];
    const wallet = { balanceMinor: 0 };
    const seen = new Set<string>();
    let credited = false;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2027-01-15T00:00:00Z'));
      wallet.balanceMinor = 0;
      seen.clear();
      credited = false;
      mockFindCashInByStripeChargeId.mockImplementation(async () =>
        credited
          ? {
              id: 'ledger_1',
              walletId: 'wallet_1',
              amountMinor: 10_000,
              chargedAmountMinor: 11_000,
            }
          : undefined
      );
      mockFindInvoiceForLedgerEntry.mockResolvedValue(undefined);
      mockApplyLedgerEntry.mockImplementation((async (
        _tx: unknown,
        input: { idempotencyKey: string; amountMinor: number }
      ) => {
        const deduped = seen.has(input.idempotencyKey);
        if (!deduped) {
          seen.add(input.idempotencyKey);
          wallet.balanceMinor += input.amountMinor;
        }
        return {
          deduped,
          entry: { id: 'ledger_1' },
          wallet: { companyId: 'company_1', balanceMinor: wallet.balanceMinor, expiresAt: null },
        };
      }) as unknown as Parameters<typeof mockApplyLedgerEntry.mockImplementation>[0]);
      mockApplyTopupRefund.mockImplementation((async (
        _tx: unknown,
        input: { stripeRefundId: string; creditPortionMinor: number }
      ) => {
        if (seen.has(input.stripeRefundId)) {
          return { outcome: 'deduped' };
        }
        seen.add(input.stripeRefundId);
        wallet.balanceMinor -= input.creditPortionMinor;
        return {
          outcome: 'applied',
          debitedMinor: input.creditPortionMinor,
          refundEntryId: 'refund_row',
          balanceAfterMinor: wallet.balanceMinor,
        };
      }) as unknown as Parameters<typeof mockApplyTopupRefund.mockImplementation>[0]);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const refundEvent = (): Parameters<typeof applyStripeEffect>[1] => ({
      kind: 'topup_refunded',
      walletId: 'wallet_1',
      chargeId: 'ch_tax',
      paymentIntentId: 'pi_tax',
      refunds: FULL_REFUND,
      chargeCreatedSec: Date.now() / 1000 - 30,
      creditExpected: true,
    });
    // The credit read Stripe BEFORE the refund existed, so it carries no early refunds.
    const creditEvent = (): Parameters<typeof applyStripeEffect>[1] => ({
      kind: 'credit',
      reason: 'manual_purchase',
      walletId: 'wallet_1',
      memberId: 'member_1',
      sessionId: null,
      triggeringEntryId: null,
      promoCode: null,
      cardOnFile: null,
      settlement: TAXED_SETTLEMENT,
      earlyRefunds: [],
    });

    it('ends at credit − refund, and replaying both events changes nothing', async () => {
      await expect(applyStripeEffect(tx, refundEvent())).rejects.toBeInstanceOf(
        StripeRefundBeforeCreditError
      );
      expect(wallet.balanceMinor).toBe(0);

      await applyStripeEffect(tx, creditEvent());
      credited = true;
      expect(wallet.balanceMinor).toBe(10_000);

      await applyStripeEffect(tx, refundEvent());
      expect(wallet.balanceMinor).toBe(0);

      await applyStripeEffect(tx, creditEvent());
      await applyStripeEffect(tx, refundEvent());
      expect(wallet.balanceMinor).toBe(0);
    });
  });
});
