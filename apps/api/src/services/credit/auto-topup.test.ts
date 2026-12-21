import { describe, it, expect, beforeEach, vi } from 'vitest';

const {
  mockAcquireWalletLock,
  mockFindWallet,
  mockArmPendingTopup,
  mockRecordPendingTopupPaymentIntent,
  mockClearPendingTopup,
  mockHasActiveSession,
  mockHasOpenReceivable,
  mockGetLatestEntryId,
  mockCreateOffSessionCharge,
  mockPinTopupTax,
  mockRaiseNoTaxRuleAlert,
  mockPublish,
  mockTrackServer,
  mockLog,
} = vi.hoisted(() => ({
  mockAcquireWalletLock: vi.fn(),
  mockFindWallet: vi.fn(),
  mockArmPendingTopup: vi.fn(),
  mockRecordPendingTopupPaymentIntent: vi.fn(),
  mockClearPendingTopup: vi.fn(),
  mockHasActiveSession: vi.fn(),
  mockHasOpenReceivable: vi.fn(),
  mockGetLatestEntryId: vi.fn(),
  mockCreateOffSessionCharge: vi.fn(),
  mockPinTopupTax: vi.fn(),
  mockRaiseNoTaxRuleAlert: vi.fn(),
  mockPublish: vi.fn(),
  mockTrackServer: vi.fn(),
  /** Stable logger — the indeterminate-arm test asserts on its `error` context. */
  mockLog: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@balo/shared/logging', () => ({ createLogger: () => mockLog }));
vi.mock('@balo/db', () => ({
  acquireWalletLock: mockAcquireWalletLock,
  creditWalletsRepository: {
    findById: mockFindWallet,
    armPendingTopup: mockArmPendingTopup,
    recordPendingTopupPaymentIntent: mockRecordPendingTopupPaymentIntent,
    clearPendingTopup: mockClearPendingTopup,
  },
  creditSessionsRepository: { hasActiveSessionForWallet: mockHasActiveSession },
  creditReceivablesRepository: { hasOpenReceivable: mockHasOpenReceivable },
  creditLedgerRepository: { getLatestEntryId: mockGetLatestEntryId },
  deriveIdempotencyKey: (input: { walletId: string; triggeringEntryId: string }) =>
    `auto_topup:${input.walletId}:${input.triggeringEntryId}`,
  db: { transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}) },
}));
vi.mock('../stripe/charges.js', () => ({ createOffSessionCharge: mockCreateOffSessionCharge }));
vi.mock('../tax/topup-tax.js', () => ({
  pinTopupTax: mockPinTopupTax,
  raiseTopupNoTaxRuleAlert: mockRaiseNoTaxRuleAlert,
}));
vi.mock('../../notifications/publisher.js', () => ({
  notificationEvents: { publish: mockPublish },
}));
vi.mock('@balo/analytics/server', () => ({
  trackServer: mockTrackServer,
  CREDIT_SERVER_EVENTS: {
    AUTO_TOPUP_FIRED: 'credit_auto_topup_fired',
    AUTO_TOPUP_FAILED: 'credit_auto_topup_failed',
  },
}));

import type { TopupTaxPin } from '@balo/shared/tax';
import {
  evaluateAutoTopup,
  publishAutoTopupExecuted,
  publishAutoTopupFailed,
  triggerAutoTopupBestEffort,
} from './auto-topup.js';

/** Below-threshold, auto_topup, valid mandate, non-negative, no in-flight marker — happy fixture. */
const WALLET = {
  id: 'wallet_1',
  companyId: 'company_1',
  lowBalanceMode: 'auto_topup',
  mandateStatus: 'active',
  stripeCustomerId: 'cus_1',
  stripePaymentMethodId: 'pm_1',
  balanceMinor: 1000,
  topupThresholdMinor: 2000,
  topupReloadMinor: 10_000,
  pendingTopupAt: null,
  // ⚠ BOTH MARKER CORRELATION COLUMNS ARE EXPLICIT. Guard (e) now reads
  // `pendingTopupPaymentIntentId`, and an ABSENT key would make every derived fixture's answer an
  // accident of `undefined` rather than a stated state.
  pendingTopupTriggeringEntryId: null,
  pendingTopupPaymentIntentId: null,
  expiresAt: null,
};

/** A$100.00 reload + A$10.00 GST. */
const GST_PIN: TopupTaxPin = {
  kind: 'rule',
  creditMinor: 10_000,
  taxMinor: 1000,
  rateBps: 1000,
  taxLabel: 'GST',
  taxRuleId: 'rule_1',
  billingEntityId: 'entity_1',
  billingEntityCode: 'AU',
};

/** A$100.00 reload, no rule covers the company. */
const NO_RULE_PIN: TopupTaxPin = {
  kind: 'no_rule',
  creditMinor: 10_000,
  taxMinor: 0,
  reason: 'no_matching_rule',
  billingEntityCode: null,
};

const EXPECTED_KEY = 'auto_topup:wallet_1:led_E';
const TTL_MS = 15 * 60 * 1000;

beforeEach(() => {
  vi.clearAllMocks();
  mockAcquireWalletLock.mockResolvedValue(undefined);
  mockFindWallet.mockResolvedValue({ ...WALLET });
  mockArmPendingTopup.mockResolvedValue(undefined);
  mockRecordPendingTopupPaymentIntent.mockResolvedValue(true);
  mockClearPendingTopup.mockResolvedValue(undefined);
  mockHasActiveSession.mockResolvedValue(false);
  mockHasOpenReceivable.mockResolvedValue(false);
  mockGetLatestEntryId.mockResolvedValue('led_E');
  mockCreateOffSessionCharge.mockResolvedValue({ status: 'processing', paymentIntentId: 'pi_1' });
  mockPinTopupTax.mockResolvedValue({ pin: GST_PIN, created: true });
  mockRaiseNoTaxRuleAlert.mockResolvedValue(undefined);
  mockPublish.mockResolvedValue(undefined);
});

describe('evaluateAutoTopup — guard sequence (does not fire)', () => {
  it('skips mode_off when lowBalanceMode !== auto_topup', async () => {
    mockFindWallet.mockResolvedValue({ ...WALLET, lowBalanceMode: 'notify_only' });
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'mode_off' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
  });

  it('skips wallet_missing when the wallet is absent', async () => {
    mockFindWallet.mockResolvedValue(undefined);
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'wallet_missing' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
  });

  it('skips no_mandate when the mandate is not active', async () => {
    mockFindWallet.mockResolvedValue({ ...WALLET, mandateStatus: 'failed' });
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'no_mandate' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
  });

  it('skips no_mandate when the customer id is missing', async () => {
    mockFindWallet.mockResolvedValue({ ...WALLET, stripeCustomerId: null });
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'no_mandate' });
  });

  it('skips no_mandate when the payment method id is missing', async () => {
    mockFindWallet.mockResolvedValue({ ...WALLET, stripePaymentMethodId: null });
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'no_mandate' });
  });

  it('skips above_threshold when balance >= threshold', async () => {
    mockFindWallet.mockResolvedValue({ ...WALLET, balanceMinor: 2000 });
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'above_threshold' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
  });

  it('skips active_or_held when a session is active', async () => {
    mockHasActiveSession.mockResolvedValue(true);
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'active_or_held' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
  });

  it('skips active_or_held when a receivable is open', async () => {
    mockHasOpenReceivable.mockResolvedValue(true);
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'active_or_held' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
  });

  it('skips active_or_held when the balance is negative (unsettled overdraft)', async () => {
    mockFindWallet.mockResolvedValue({ ...WALLET, balanceMinor: -500 });
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'active_or_held' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
  });

  it('skips no_ledger_entry when the wallet has no ledger history', async () => {
    mockGetLatestEntryId.mockResolvedValue(undefined);
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'no_ledger_entry' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
  });

  it('skips topup_in_flight when a FRESH pending marker is set (single-in-flight)', async () => {
    mockFindWallet.mockResolvedValue({ ...WALLET, pendingTopupAt: new Date() });
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toEqual({ outcome: 'skipped', reason: 'topup_in_flight' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
    // A skip must NOT (re-)arm the marker.
    expect(mockArmPendingTopup).not.toHaveBeenCalled();
  });

  it('PROCEEDS when a STALE marker carries NO PaymentIntent id (nothing to reconcile — self-heals)', async () => {
    // ⚠ THE EXEMPTION IS LOAD-BEARING. A marker armed in phase 1 by an evaluation that died before
    // phase 2 stamped anything — or a pre-BAL-515 legacy marker — has no PaymentIntent for the
    // reconcile to resolve. If it blocked too, that wallet would never reload again.
    mockFindWallet.mockResolvedValue({
      ...WALLET,
      pendingTopupAt: new Date(Date.now() - TTL_MS - 60_000),
      pendingTopupPaymentIntentId: null,
    });
    const out = await evaluateAutoTopup('wallet_1');
    expect(out).toMatchObject({ outcome: 'charged' });
    expect(mockCreateOffSessionCharge).toHaveBeenCalledTimes(1);
  });

  it('REFUSES to re-arm past the TTL while a PaymentIntent id is STAMPED (never charge over an unresolved PI)', async () => {
    // ⚠⚠ THE DESIGN FIX. The TTL self-heal was written when nothing persisted the in-flight
    // PaymentIntent id, so ageing the marker out was the only way a wallet could reload again —
    // and this file conceded the residual double-CHARGE risk was "NOT ZERO, AND IS NOT CLOSED BY
    // CODE". `auto-topup-reconcile.ts` now owns every marker that carries a PaymentIntent id, so
    // ageing one out is the TTL doing the reconcile's job unsafely: a SECOND real charge under a
    // new `triggeringEntryId`, hence a NEW ledger key, which the ledger unique does not stop.
    // Accepted cost: reloads pause for this wallet until the reconcile or a human resolves it.
    mockFindWallet.mockResolvedValue({
      ...WALLET,
      pendingTopupAt: new Date(Date.now() - TTL_MS - 60_000),
      pendingTopupTriggeringEntryId: 'led_UNRESOLVED',
      pendingTopupPaymentIntentId: 'pi_UNRESOLVED',
    });

    const out = await evaluateAutoTopup('wallet_1');

    expect(out).toEqual({ outcome: 'skipped', reason: 'topup_unresolved' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
    expect(mockArmPendingTopup).not.toHaveBeenCalled();
  });

  it('refuses at ANY age — a DAY-OLD stamped marker is still a block, not a stale row', async () => {
    mockFindWallet.mockResolvedValue({
      ...WALLET,
      pendingTopupAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      pendingTopupTriggeringEntryId: 'led_UNRESOLVED',
      pendingTopupPaymentIntentId: 'pi_UNRESOLVED',
    });

    const out = await evaluateAutoTopup('wallet_1');

    expect(out).toEqual({ outcome: 'skipped', reason: 'topup_unresolved' });
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
  });
});

describe('evaluateAutoTopup — the ABANDONED crossing is recorded before it is erased (BAL-515)', () => {
  /**
   * The only marker a re-arm can still destroy: STALE, correlated to a crossing, and carrying NO
   * PaymentIntent id (phase 2 died before stamping one, or it predates BAL-515). A stale marker
   * WITH a PaymentIntent id no longer reaches the arm at all — guard (e) skips `topup_unresolved`.
   */
  const STALE_MARKER = {
    ...WALLET,
    pendingTopupAt: new Date(Date.now() - TTL_MS - 60_000),
    pendingTopupTriggeringEntryId: 'led_ABANDONED',
    pendingTopupPaymentIntentId: null,
  };

  it('log.errors the abandoned triggering entry when a stale un-stamped marker is OVERWRITTEN', async () => {
    // ⚠ THIS IS THE TICKET'S CENTRAL AC AT ITS WEAKEST POINT. `armPendingTopup` overwrites the
    // entry id, so after it runs NOTHING in the system can name the crossing that was in flight —
    // and it runs in PHASE 1, before the charge, so a re-fire that fails erases the evidence just
    // the same. Without this log the crossing is charged-but-uncredited with NO trace, which is
    // the thing BAL-515 says can no longer happen.
    mockFindWallet.mockResolvedValue({ ...STALE_MARKER });

    await evaluateAutoTopup('wallet_1');

    expect(mockLog.error).toHaveBeenCalledWith(
      expect.objectContaining({
        walletId: 'wallet_1',
        companyId: 'company_1',
        abandonedTriggeringEntryId: 'led_ABANDONED',
        abandonedPaymentIntentId: null,
      }),
      expect.stringContaining('OVERWRITTEN')
    );
  });

  it('never reaches the overwrite at all when the abandoned crossing HAS a PaymentIntent id', async () => {
    // The strongest form of "the evidence is not erased": the arm does not run, so there is
    // nothing to log about — the crossing keeps both correlation columns until it is resolved.
    mockFindWallet.mockResolvedValue({
      ...STALE_MARKER,
      pendingTopupPaymentIntentId: 'pi_ABANDONED',
    });

    const out = await evaluateAutoTopup('wallet_1');

    expect(out).toEqual({ outcome: 'skipped', reason: 'topup_unresolved' });
    expect(mockArmPendingTopup).not.toHaveBeenCalled();
    expect(mockLog.error).not.toHaveBeenCalled();
  });

  it('emits it BEFORE the arm — after `armPendingTopup` there is nothing left to name', async () => {
    mockFindWallet.mockResolvedValue({ ...STALE_MARKER });

    await evaluateAutoTopup('wallet_1');

    const [errorOrder] = mockLog.error.mock.invocationCallOrder;
    const [armOrder] = mockArmPendingTopup.mock.invocationCallOrder;
    expect(errorOrder).toBeDefined();
    expect(armOrder).toBeDefined();
    expect(errorOrder).toBeLessThan(armOrder as number);
  });

  it('stays SILENT on the ordinary path — a first arm on a clean wallet erases nothing', async () => {
    // The alarm has to mean something. A `log.error` on every auto-top-up would be noise, and
    // noise is how the original incident stayed invisible.
    await evaluateAutoTopup('wallet_1');

    expect(mockArmPendingTopup).toHaveBeenCalledTimes(1);
    expect(mockLog.error).not.toHaveBeenCalled();
  });

  it('stays SILENT when a FRESH marker makes the engine skip (nothing is overwritten)', async () => {
    mockFindWallet.mockResolvedValue({ ...STALE_MARKER, pendingTopupAt: new Date() });

    const out = await evaluateAutoTopup('wallet_1');

    expect(out).toEqual({ outcome: 'skipped', reason: 'topup_in_flight' });
    expect(mockLog.error).not.toHaveBeenCalled();
  });
});

describe('evaluateAutoTopup — tax pin (BAL-714)', () => {
  it('pins the tax for the crossing key inside the phase-1 transaction, on the wallet reload', async () => {
    await evaluateAutoTopup('wallet_1');

    expect(mockPinTopupTax).toHaveBeenCalledTimes(1);
    expect(mockPinTopupTax).toHaveBeenCalledWith(
      {
        idempotencyKey: EXPECTED_KEY,
        walletId: 'wallet_1',
        companyId: 'company_1',
        creditMinor: 10_000,
        persistNoRule: true,
      },
      {}
    );
  });

  it('charges the PINNED reload, not the wallet column (a stale-marker re-fire reuses the pin)', async () => {
    mockPinTopupTax.mockResolvedValue({
      pin: { ...GST_PIN, creditMinor: 20_000, taxMinor: 2000 },
      created: false,
    });

    const out = await evaluateAutoTopup('wallet_1');

    expect(mockCreateOffSessionCharge).toHaveBeenCalledWith(
      expect.objectContaining({ tax: { ...GST_PIN, creditMinor: 20_000, taxMinor: 2000 } })
    );
    expect(out).toMatchObject({ outcome: 'charged', reloadMinor: 20_000 });
  });

  it('raises the no-tax-rule alert once — when the no-rule pin is first created — and still charges', async () => {
    mockPinTopupTax.mockResolvedValue({ pin: NO_RULE_PIN, created: true });

    const out = await evaluateAutoTopup('wallet_1');

    expect(mockRaiseNoTaxRuleAlert).toHaveBeenCalledTimes(1);
    expect(mockRaiseNoTaxRuleAlert).toHaveBeenCalledWith({
      companyId: 'company_1',
      walletId: 'wallet_1',
      chargeKind: 'auto_topup',
      pin: NO_RULE_PIN,
    });
    expect(mockCreateOffSessionCharge).toHaveBeenCalledWith(
      expect.objectContaining({ tax: NO_RULE_PIN })
    );
    expect(out.outcome).toBe('charged');
  });

  it('does NOT raise the alert again when the no-rule pin is reused', async () => {
    mockPinTopupTax.mockResolvedValue({ pin: NO_RULE_PIN, created: false });

    await evaluateAutoTopup('wallet_1');

    expect(mockRaiseNoTaxRuleAlert).not.toHaveBeenCalled();
    expect(mockCreateOffSessionCharge).toHaveBeenCalledTimes(1);
  });

  it('does not alert for a pin that has a rule', async () => {
    await evaluateAutoTopup('wallet_1');
    expect(mockRaiseNoTaxRuleAlert).not.toHaveBeenCalled();
  });

  it('carries the attempted tax onto the failed notice when the card is declined', async () => {
    mockCreateOffSessionCharge.mockRejectedValue(
      Object.assign(new Error('declined'), { type: 'card_error', code: 'card_declined' })
    );

    await evaluateAutoTopup('wallet_1');

    expect(mockPublish).toHaveBeenCalledWith(
      'credit.auto_topup.failed',
      expect.objectContaining({ attemptedMinor: 10_000, attemptedTaxMinor: 1000 })
    );
  });
});

describe('evaluateAutoTopup — charge path', () => {
  it('charges once with the crossing key + AUD reload amount; notifies/analytics NOTHING on processing', async () => {
    const out = await evaluateAutoTopup('wallet_1');

    expect(mockCreateOffSessionCharge).toHaveBeenCalledTimes(1);
    expect(mockCreateOffSessionCharge).toHaveBeenCalledWith({
      reason: 'auto_topup',
      walletId: 'wallet_1',
      customerId: 'cus_1',
      paymentMethodId: 'pm_1',
      currency: 'aud',
      tax: GST_PIN,
      idempotencyKey: EXPECTED_KEY,
      triggeringEntryId: 'led_E',
    });
    expect(out).toEqual({
      outcome: 'charged',
      paymentIntentId: 'pi_1',
      triggeringEntryId: 'led_E',
      reloadMinor: 10_000,
    });
    // The credit + executed notice + analytics arrive via the webhook, NOT the engine.
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrackServer).not.toHaveBeenCalled();
    // Phase 1 ARMED the in-flight marker (under the tx); processing LEAVES it set — the webhook
    // clears it, so the engine must NOT clear it here.
    expect(mockArmPendingTopup).toHaveBeenCalledTimes(1);
    expect(mockClearPendingTopup).not.toHaveBeenCalled();
  });

  it('BAL-515: arms the marker WITH the triggering entry id, in the phase-1 locked txn', async () => {
    // ⚠ A BARE TIMESTAMP WAS THE HOLE. It said a reload was in flight but not WHICH one, so
    // nothing could derive `auto_topup:{walletId}:{triggeringEntryId}` and test the ledger for
    // its absence — which is why a charged-but-uncredited reload left nothing to reconcile from.
    await evaluateAutoTopup('wallet_1');

    expect(mockArmPendingTopup).toHaveBeenCalledTimes(1);
    const [armInput, armExec] = mockArmPendingTopup.mock.calls[0] ?? [];
    expect(armInput).toMatchObject({ walletId: 'wallet_1', triggeringEntryId: 'led_E' });
    expect(armInput?.at).toBeInstanceOf(Date);
    // The tx handle — the arm rides the SAME advisory-locked transaction as the decision, so the
    // marker and its correlation can never diverge.
    expect(armExec).toBeDefined();
  });

  it('BAL-515: stamps the in-flight PaymentIntent id after a `processing` charge, guarded on the crossing', async () => {
    await evaluateAutoTopup('wallet_1');

    expect(mockRecordPendingTopupPaymentIntent).toHaveBeenCalledWith({
      walletId: 'wallet_1',
      triggeringEntryId: 'led_E',
      paymentIntentId: 'pi_1',
    });
    // AFTER the charge — the id does not exist before then.
    const armOrder = mockArmPendingTopup.mock.invocationCallOrder[0] ?? Infinity;
    const chargeOrder = mockCreateOffSessionCharge.mock.invocationCallOrder[0] ?? Infinity;
    const stampOrder = mockRecordPendingTopupPaymentIntent.mock.invocationCallOrder[0] ?? -Infinity;
    expect(armOrder).toBeLessThan(chargeOrder);
    expect(chargeOrder).toBeLessThan(stampOrder);
  });

  it('BAL-515: warns but still reports `charged` when the marker moved on before the stamp', async () => {
    mockRecordPendingTopupPaymentIntent.mockResolvedValue(false);

    const out = await evaluateAutoTopup('wallet_1');

    expect(out).toMatchObject({ outcome: 'charged', paymentIntentId: 'pi_1' });
    expect(mockLog.warn).toHaveBeenCalledWith(
      expect.objectContaining({ walletId: 'wallet_1', paymentIntentId: 'pi_1' }),
      expect.stringContaining('marker moved on')
    );
  });

  it('two evaluations of the same crossing pass the IDENTICAL idempotency key (Stripe collapses to one charge)', async () => {
    await evaluateAutoTopup('wallet_1');
    await evaluateAutoTopup('wallet_1');
    const [first, second] = mockCreateOffSessionCharge.mock.calls;
    expect(first?.[0].idempotencyKey).toBe(EXPECTED_KEY);
    expect(second?.[0].idempotencyKey).toBe(first?.[0].idempotencyKey);
  });

  it('acquires the wallet lock BEFORE reading the wallet (Phase 1 under the lock)', async () => {
    await evaluateAutoTopup('wallet_1');
    expect(mockAcquireWalletLock).toHaveBeenCalledTimes(1);
    const lockOrder = mockAcquireWalletLock.mock.invocationCallOrder[0] ?? Infinity;
    const readOrder = mockFindWallet.mock.invocationCallOrder[0] ?? -Infinity;
    expect(lockOrder).toBeLessThan(readOrder);
  });
});

describe('evaluateAutoTopup — failure routing', () => {
  it('requires_action → publishes the failed notice with analytics; returns failed', async () => {
    mockCreateOffSessionCharge.mockResolvedValue({
      status: 'requires_action',
      paymentIntentId: 'pi_sca',
      clientSecret: 'cs_1',
    });

    const out = await evaluateAutoTopup('wallet_1');

    expect(out).toEqual({
      outcome: 'failed',
      reason: 'requires_action',
      triggeringEntryId: 'led_E',
    });
    expect(mockPublish).toHaveBeenCalledWith('credit.auto_topup.failed', {
      correlationId: `${EXPECTED_KEY}:failed`,
      walletId: 'wallet_1',
      companyId: 'company_1',
      reason: 'requires_action',
      attemptedMinor: 10_000,
      attemptedTaxMinor: 1000,
      taxLabel: 'GST',
    });
    expect(mockTrackServer).toHaveBeenCalledWith('credit_auto_topup_failed', {
      amount_minor: 10_000,
      trigger_balance_minor: 1000,
      failure_reason: 'requires_action',
      company_id: 'company_1',
      wallet_id: 'wallet_1',
      distinct_id: 'company_1',
    });
    // A definite non-completion → the in-flight marker is CLEARED (unblock future reloads).
    expect(mockClearPendingTopup).toHaveBeenCalledWith({ walletId: 'wallet_1' });
  });

  it('hard CARD decline → clears the marker, publishes the failed notice + analytics; SWALLOWS', async () => {
    // A genuine card decline carries Stripe's `type: 'card_error'` (the only DEFINITE failure).
    const declineError = Object.assign(new Error('Your card was declined.'), {
      type: 'card_error',
      code: 'card_declined',
    });
    mockCreateOffSessionCharge.mockRejectedValue(declineError);

    // Must RESOLVE (never reject) — best-effort must not break the settlement path.
    const out = await evaluateAutoTopup('wallet_1');

    expect(out).toEqual({ outcome: 'failed', reason: 'declined', triggeringEntryId: 'led_E' });
    expect(mockClearPendingTopup).toHaveBeenCalledWith({ walletId: 'wallet_1' });
    expect(mockPublish).toHaveBeenCalledWith('credit.auto_topup.failed', {
      correlationId: `${EXPECTED_KEY}:failed`,
      walletId: 'wallet_1',
      companyId: 'company_1',
      reason: 'declined',
      attemptedMinor: 10_000,
      attemptedTaxMinor: 1000,
      taxLabel: 'GST',
    });
    expect(mockTrackServer).toHaveBeenCalledWith('credit_auto_topup_failed', {
      amount_minor: 10_000,
      trigger_balance_minor: 1000,
      failure_reason: 'declined',
      failure_code: 'card_declined',
      company_id: 'company_1',
      wallet_id: 'wallet_1',
      distinct_id: 'company_1',
    });
  });

  it('INDETERMINATE (non-card) error → NO notice, NO analytics, marker LEFT set; returns indeterminate', async () => {
    // A connection/api/rate-limit/idempotency error — the PI may have succeeded, so the webhook is
    // authoritative. NOT a card_error.
    const indeterminate = Object.assign(new Error('connection error'), {
      type: 'api_connection_error',
    });
    mockCreateOffSessionCharge.mockRejectedValue(indeterminate);

    const out = await evaluateAutoTopup('wallet_1');

    expect(out).toEqual({ outcome: 'indeterminate', triggeringEntryId: 'led_E' });
    // No customer-facing failure, no analytics.
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrackServer).not.toHaveBeenCalled();
    // The marker is only ARMED in Phase 1 and NEVER cleared — leave it for the webhook/TTL.
    expect(mockClearPendingTopup).not.toHaveBeenCalled();
  });

  it('BAL-515: logs the PaymentIntent id on an indeterminate error raised AFTER the charge', async () => {
    // The stamp is the one call that can throw between a successful charge and the return, and
    // it is exactly the case where a real PaymentIntent is in flight. Without the id on the log,
    // the only record of that charge is Stripe's dashboard.
    mockRecordPendingTopupPaymentIntent.mockRejectedValue(new Error('db down'));

    const out = await evaluateAutoTopup('wallet_1');

    expect(out).toEqual({ outcome: 'indeterminate', triggeringEntryId: 'led_E' });
    expect(mockLog.error).toHaveBeenCalledWith(
      expect.objectContaining({ walletId: 'wallet_1', paymentIntentId: 'pi_1' }),
      expect.stringContaining('indeterminate')
    );
    // Still no customer-facing failure and no analytics — the webhook stays authoritative.
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrackServer).not.toHaveBeenCalled();
    expect(mockClearPendingTopup).not.toHaveBeenCalled();
  });
});

describe('publishAutoTopupExecuted', () => {
  it('emits AUTO_TOPUP_FIRED + publishes the executed notice keyed on the crossing', async () => {
    await publishAutoTopupExecuted({
      walletId: 'wallet_1',
      companyId: 'company_1',
      triggeringEntryId: 'led_E',
      reloadedMinor: 10_000,
      triggerBalanceMinor: 1000,
      balanceAfterMinor: 11_000,
      expiresAt: '2028-01-01T00:00:00.000Z',
      taxMinor: 1000,
      taxLabel: 'GST',
      taxDocumentId: 'doc_1',
      billingEntityCode: 'AU',
    });

    expect(mockTrackServer).toHaveBeenCalledWith('credit_auto_topup_fired', {
      amount_minor: 10_000,
      trigger_balance_minor: 1000,
      tax_minor: 1000,
      billing_entity: 'AU',
      company_id: 'company_1',
      wallet_id: 'wallet_1',
      distinct_id: 'company_1',
    });
    expect(mockPublish).toHaveBeenCalledWith('credit.auto_topup.executed', {
      correlationId: EXPECTED_KEY,
      walletId: 'wallet_1',
      companyId: 'company_1',
      reloadedMinor: 10_000,
      balanceAfterMinor: 11_000,
      expiresAt: '2028-01-01T00:00:00.000Z',
      taxMinor: 1000,
      taxLabel: 'GST',
      taxDocumentId: 'doc_1',
    });
  });

  it('omits the tax fields from the notice when no tax was charged, and reports null entity', async () => {
    await publishAutoTopupExecuted({
      walletId: 'wallet_1',
      companyId: 'company_1',
      triggeringEntryId: 'led_E',
      reloadedMinor: 10_000,
      triggerBalanceMinor: 1000,
      balanceAfterMinor: 11_000,
      expiresAt: '',
      taxMinor: 0,
      taxLabel: null,
      taxDocumentId: null,
      billingEntityCode: null,
    });

    expect(mockTrackServer).toHaveBeenCalledWith(
      'credit_auto_topup_fired',
      expect.objectContaining({ tax_minor: 0, billing_entity: null })
    );
    expect(mockPublish).toHaveBeenCalledWith('credit.auto_topup.executed', {
      correlationId: EXPECTED_KEY,
      walletId: 'wallet_1',
      companyId: 'company_1',
      reloadedMinor: 10_000,
      balanceAfterMinor: 11_000,
      expiresAt: '',
    });
  });

  it('swallows a publish failure (money committed; notification best-effort)', async () => {
    mockPublish.mockRejectedValue(new Error('redis down'));
    await expect(
      publishAutoTopupExecuted({
        walletId: 'wallet_1',
        companyId: 'company_1',
        triggeringEntryId: 'led_E',
        reloadedMinor: 10_000,
        triggerBalanceMinor: 1000,
        balanceAfterMinor: 11_000,
        expiresAt: '',
        taxMinor: 0,
        taxLabel: null,
        taxDocumentId: null,
        billingEntityCode: null,
      })
    ).resolves.toBeUndefined();
  });
});

describe('triggerAutoTopupBestEffort', () => {
  it('swallows a Phase-1 fault (a lock/DB throw never propagates to the caller)', async () => {
    mockAcquireWalletLock.mockRejectedValue(new Error('db down'));
    await expect(triggerAutoTopupBestEffort('wallet_1', { op: 'test' })).resolves.toBeUndefined();
    expect(mockCreateOffSessionCharge).not.toHaveBeenCalled();
  });

  it('drives evaluateAutoTopup on the happy path', async () => {
    await triggerAutoTopupBestEffort('wallet_1', { op: 'test' });
    expect(mockCreateOffSessionCharge).toHaveBeenCalledTimes(1);
  });
});

describe('publishAutoTopupFailed', () => {
  it('adds attemptedTaxMinor to the notice only when tax was attempted', async () => {
    await publishAutoTopupFailed({
      walletId: 'wallet_1',
      companyId: 'company_1',
      triggeringEntryId: 'led_E',
      reason: 'declined',
      attemptedMinor: 10_000,
      attemptedTaxMinor: 1000,
      taxLabel: 'GST',
      triggerBalanceMinor: 1000,
      emitAnalytics: false,
    });
    await publishAutoTopupFailed({
      walletId: 'wallet_1',
      companyId: 'company_1',
      triggeringEntryId: 'led_E',
      reason: 'declined',
      attemptedMinor: 10_000,
      attemptedTaxMinor: 0,
      triggerBalanceMinor: 1000,
      emitAnalytics: false,
    });

    expect(mockPublish).toHaveBeenNthCalledWith(
      1,
      'credit.auto_topup.failed',
      expect.objectContaining({ attemptedTaxMinor: 1000, taxLabel: 'GST' })
    );
    expect(mockPublish.mock.calls[1]?.[1]).not.toHaveProperty('attemptedTaxMinor');
    expect(mockPublish.mock.calls[1]?.[1]).not.toHaveProperty('taxLabel');
  });

  it('with emitAnalytics=false publishes the notice but emits NO analytics (async recovery belt)', async () => {
    await publishAutoTopupFailed({
      walletId: 'wallet_1',
      companyId: 'company_1',
      triggeringEntryId: 'led_E',
      reason: 'declined',
      attemptedMinor: 10_000,
      triggerBalanceMinor: 1000,
      emitAnalytics: false,
    });

    expect(mockPublish).toHaveBeenCalledWith('credit.auto_topup.failed', {
      correlationId: `${EXPECTED_KEY}:failed`,
      walletId: 'wallet_1',
      companyId: 'company_1',
      reason: 'declined',
      attemptedMinor: 10_000,
    });
    expect(mockTrackServer).not.toHaveBeenCalled();
  });
});
