/**
 * BAL-379 (ADR-1040) — between-session auto-top-up engine + its single-authority publish
 * helpers.
 *
 * When a session settles and the wallet's RESTING balance finalizes below the configured
 * threshold, `evaluateAutoTopup` charges the reload chunk on the company's stored off-session
 * mandate. The `payment_intent.succeeded` webhook (`dispatch.ts`) is the PRIMARY crediting
 * authority — it writes the `auto_topup` ledger entry keyed
 * `auto_topup:{walletId}:{triggeringEntryId}` and auto-rolls `expires_at`. This engine only
 * DECIDES + CHARGES; it never applies the ledger effect itself.
 *
 * ⚠ BAL-515 — "SOLE" IS NOW "PRIMARY", AND THE DISTINCTION IS THE POINT. There is a SECOND
 * trigger: `auto-topup-reconcile.ts` repairs a crossing whose PaymentIntent Stripe reports
 * `succeeded` while no `auto_topup:{walletId}:{triggeringEntryId}` ledger row exists. It reaches
 * the SAME `applyStripeEffect` pipeline (via `applyAutoTopupFromStripe`) and the SAME ledger key,
 * so there is still exactly ONE crediting implementation and still at most one credit per
 * crossing — two triggers, one authority. What is no longer true is that a lost webhook means
 * lost credit. Same qualification `end-session.ts` already carries for overdraft settlement.
 *
 * ── Two-phase locking discipline (mirrors BAL-378 `settleOverdraft`) ──
 * Phase 1 (read + guards + pin `triggeringEntryId` + derive the idempotency key + ARM the
 * `pending_topup_at` in-flight marker) runs inside a short txn whose FIRST statement takes the
 * per-wallet advisory lock; the commit releases it. Phase 2 (`createOffSessionCharge`) runs
 * OUTSIDE the lock — the transaction-scoped `pg_advisory_xact_lock` is NEVER held across the slow
 * Stripe HTTP call (holding it would starve the `postgres-js` pool). Correctness does not need the
 * lock across the charge: the lock only has to make two concurrent evaluations agree on
 * `triggeringEntryId` (⇒ the SAME Stripe idempotency key ⇒ Stripe collapses them to one
 * PaymentIntent); the ledger `idempotency_key` unique then guarantees at-most-one CREDIT per
 * crossing even if two PIs somehow land.
 *
 * ── Durable per-wallet single-in-flight marker (`credit_wallets.pending_topup_at`) ──
 * The crossing key alone gives exactly-once PER CROSSING but NOT single-in-flight PER WALLET:
 * session A ends low → fires reload PI₁ (processing, no ledger row yet, balance unchanged); a NEW
 * session B can then open on the mandate (`open()` allows below-threshold starts when the mandate
 * is active), consume ≥1 min (new latest entry `E_B`), end still-low → the crossing guards see no
 * active session / no receivable / balance ≥ 0 and the in-flight PI₁ is INVISIBLE → a SECOND
 * reload PI₂ under a DIFFERENT key → double CHARGE. The marker closes it: Phase 1 ARMS it under the
 * lock on a charge decision; the safe-to-charge guard SKIPS (`topup_in_flight`) while it is set and
 * younger than `TOPUP_IN_FLIGHT_TTL_MS`; the success/fail webhook (or a definite sync failure)
 * CLEARS it. A marker OLDER than the TTL is a lost webhook and a later crossing may re-fire
 * (self-healing).
 *
 * BAL-515 — the marker is now a TRIPLE: `pending_topup_at` + `pending_topup_triggering_entry_id`
 * + `pending_topup_payment_intent_id`, written and cleared together (`armPendingTopup` /
 * `recordPendingTopupPaymentIntent` / `clearPendingTopup`).
 *
 * ⚠⚠ A STAMPED PaymentIntent ID BLOCKS THE RE-ARM AT ANY AGE — the TTL self-heal applies ONLY to a
 * marker that never got one. Guard (e) refuses to re-arm while `pending_topup_payment_intent_id`
 * is set, so an unresolved-but-KNOWN PaymentIntent can no longer age out of the way and be charged
 * over. The reconcile is what resolves those markers (repair / drain / fail-closed / alarm), so
 * they have an owner; ageing one out would be the TTL doing the reconcile's job unsafely, minting
 * a second charge under a new `triggeringEntryId` — hence a NEW ledger key, so the ledger unique
 * does not stop it. Accepted cost: auto-top-up pauses for that wallet until the reconcile or a
 * human resolves it. Pausing reloads is recoverable; charging a card twice is not.
 *
 * WHAT STILL SELF-HEALS, AND THE RESIDUAL THAT LEAVES. A marker with NO stamped PaymentIntent id
 * still ages out past `TOPUP_IN_FLIGHT_TTL_MS` — deliberately, so a legacy marker or one armed by
 * an evaluation that died before phase 2 can never wedge a wallet forever. Those are the same
 * markers the reconcile cannot resolve either (no id to retrieve, and an inconclusive
 * idempotency-key scan alarms rather than drains), so the re-arm can still overwrite an
 * abandoned crossing. It is never SILENT: `loadAndDecide` emits a `log.error` naming
 * `abandonedTriggeringEntryId` immediately before every overwriting arm, so the crossing is
 * greppable and alertable in Axiom and a human can resolve it in the Stripe Dashboard.
 *
 * `TOPUP_RECONCILE_AFTER_MS` still stays strictly below `TOPUP_IN_FLIGHT_TTL_MS` (pinned by a unit
 * test in `packages/shared`) so the reconcile gets its ~10 ticks at a marker before that last
 * overwrite path can open.
 *
 * ── Cycle-avoidance ──
 * `createOffSessionCharge` is imported DIRECTLY from `../stripe/charges.js`, NOT the
 * `../stripe/index.js` barrel — the barrel re-exports `dispatch.js`, and `dispatch.js` imports
 * THIS module, so importing the barrel here would create an import cycle.
 *
 * ── Lost-webhook recovery, and the residual that survives it (BAL-515) ──
 * ⚠ THE ORIGINAL VERSION OF THIS PARAGRAPH PRICED THE RISK AGAINST A CLAIM THAT TURNED OUT TO BE
 * FALSE. It leant on "Stripe retries failed webhook deliveries for ~3 days" — but the delivery
 * that lost a real A$300 top-up DID NOT FAIL. It returned 200 on a transaction that had committed
 * nothing (`postgres-js` retried a NAMED `COMMIT` inside an aborted block; see
 * `packages/db/src/client.ts:12-41`). Stripe had nothing to retry, and this module's only trace —
 * `pending_topup_at` — self-healed 15 minutes later. "The webhook will eventually land" is not a
 * recovery mechanism when a 200 can be a lie.
 *
 * BAL-515 therefore BUILT the PI-status recheck home this paragraph said would be needed:
 * `auto-topup-reconcile.ts`, driven per-minute by `jobs/auto-topup-reconcile-sweep.ts` over
 * markers older than `TOPUP_RECONCILE_AFTER_MS` (5 min). Phase 1 arms the marker WITH its
 * crossing correlation and phase 2 stamps the PaymentIntent id, so the reconcile can name the
 * crossing it is repairing, ask Stripe for the PI's real status, and — on `succeeded` with no
 * ledger row — apply the credit through the ordinary pipeline. It NEVER charges.
 *
 * THE RESIDUAL THAT REMAINS — AND WHAT CLOSED. The double-CHARGE path this paragraph used to
 * describe (a PI created, both webhooks lost, the reconcile deferring past `TOPUP_IN_FLIGHT_TTL_MS`,
 * the marker self-healing, a second PI minted after Stripe's ~24h key expiry) is CLOSED: guard (e)
 * refuses to re-arm while a PaymentIntent id is stamped, so the self-heal can no longer reach a
 * crossing whose charge is known. What remains is the crossing whose id was NEVER stamped —
 * phase 2 threw between `paymentIntents.create` and `recordPendingTopupPaymentIntent`, and the
 * reconcile's read-only `paymentIntents.list` scan came back inconclusive rather than exhaustive.
 * That marker still ages out and can still be overwritten, so a second PI is still possible for it,
 * still bounded to ONE CREDIT by the ledger key, and still recorded by the abandoned-crossing
 * `log.error` above.
 */
import {
  acquireWalletLock,
  creditLedgerRepository,
  creditReceivablesRepository,
  creditSessionsRepository,
  creditWalletsRepository,
  db,
  deriveIdempotencyKey,
} from '@balo/db';
import { isWalletMandateActive } from '@balo/shared/credit';
import { createLogger } from '@balo/shared/logging';
import { TOPUP_IN_FLIGHT_TTL_MS } from '@balo/shared/pricing';
import { trackServer, CREDIT_SERVER_EVENTS } from '@balo/analytics/server';
import type { BillingEntityCode, TopupTaxPin } from '@balo/shared/tax';
import { createOffSessionCharge } from '../stripe/charges.js';
import { pinTopupTax, raiseTopupNoTaxRuleAlert } from '../tax/topup-tax.js';
import { notificationEvents } from '../../notifications/publisher.js';

const log = createLogger('credit-auto-topup');

/**
 * Why the engine declined to charge (observability + unit-test assertions).
 *
 * `topup_in_flight` — a marker YOUNGER than `TOPUP_IN_FLIGHT_TTL_MS`; the ordinary single-in-flight
 * skip, expected to clear itself within seconds when the webhook lands.
 * `topup_unresolved` — a marker of ANY age carrying a stamped PaymentIntent id that nothing has
 * resolved. NOT self-healing: see guard (e). It stays until the reconcile or a human resolves it.
 */
export type AutoTopupSkipReason =
  | 'mode_off'
  | 'no_mandate'
  | 'above_threshold'
  | 'active_or_held'
  | 'topup_in_flight'
  | 'topup_unresolved'
  | 'no_ledger_entry'
  | 'wallet_missing';

/**
 * The discriminated outcome — for observability + unit-test assertions. Callers ignore it
 * (auto-top-up is a best-effort side-effect). `failed` = a DEFINITE non-completion (card decline
 * or off-session SCA) — the failed notice was published and the marker cleared. `indeterminate` =
 * a non-card Stripe error (connection / api / rate_limit / idempotency / invalid_request) where
 * the PI MAY have succeeded — NO notice, NO analytics, marker LEFT for the webhook/TTL.
 */
export type AutoTopupOutcome =
  | { outcome: 'skipped'; reason: AutoTopupSkipReason }
  | { outcome: 'charged'; paymentIntentId: string; triggeringEntryId: string; reloadMinor: number }
  | { outcome: 'failed'; reason: 'requires_action' | 'declined'; triggeringEntryId: string }
  | { outcome: 'indeterminate'; triggeringEntryId: string };

/** Display facts a FRESH (non-deduped) `auto_topup` webhook credit surfaces (from `dispatch.ts`). */
export interface AutoTopupExecutedInput {
  walletId: string;
  companyId: string;
  triggeringEntryId: string;
  reloadedMinor: number; // ex-tax AUD reload credited
  triggerBalanceMinor: number; // resting balance that triggered the reload (pre-reload)
  balanceAfterMinor: number; // wallet balance after the reload
  expiresAt: string; // ISO rolled expiry, or '' when unknown
  /** BAL-714 — tax charged on top of the reload (0 when none) and its context. */
  taxMinor: number;
  taxLabel: string | null;
  taxDocumentId: string | null;
  billingEntityCode: BillingEntityCode | null;
}

/** The failure notice/analytics inputs (from the sync engine OR the async recovery belt). */
export interface AutoTopupFailedInput {
  walletId: string;
  companyId: string;
  triggeringEntryId: string;
  reason: 'declined' | 'requires_action';
  attemptedMinor: number; // ex-tax AUD reload credit we tried to charge
  attemptedTaxMinor?: number; // BAL-714: tax we tried to charge on top of it
  taxLabel?: string; // BAL-714: that tax's label, e.g. 'GST'
  triggerBalanceMinor: number; // resting balance at fire time (analytics only)
  failureCode?: string; // Stripe decline code when present (analytics only)
  /** SYNC engine emits analytics (true); the async webhook belt is notification-only (false). */
  emitAnalytics: boolean;
}

/** The params captured out of the Phase-1 locked txn, used to charge in Phase 2. */
interface AutoTopupChargeParams {
  customerId: string;
  paymentMethodId: string;
  companyId: string;
  /** The tax pin for this crossing (BAL-714); its `creditMinor` IS the reload, pinned. */
  pin: TopupTaxPin;
  /** `true` only for the evaluation that wrote the pin (the no-rule alert keys off it). */
  pinCreated: boolean;
  triggerBalanceMinor: number;
  triggeringEntryId: string;
  idempotencyKey: string;
}

/** The tax label a pin carries, as an optional spread; empty when the pin has no rule. */
function pinTaxLabel(pin: TopupTaxPin): { taxLabel?: string } {
  return pin.kind === 'rule' ? { taxLabel: pin.taxLabel } : {};
}

type Phase1Result =
  | { kind: 'skip'; reason: AutoTopupSkipReason }
  | { kind: 'charge'; params: AutoTopupChargeParams };

/** The ledger/Stripe idempotency key for a crossing = `auto_topup:{walletId}:{triggeringEntryId}`. */
function crossingKey(walletId: string, triggeringEntryId: string): string {
  return deriveIdempotencyKey({ reason: 'auto_topup', walletId, triggeringEntryId });
}

/**
 * Structural extraction of a Stripe decline code from a thrown error (no Stripe import, mirrors
 * `extractPaymentIntentId` in `end-session.ts`). Prefers `code`, falls back to `decline_code`.
 */
function extractFailureCode(error: unknown): string | undefined {
  if (error === null || typeof error !== 'object') {
    return undefined;
  }
  const e = error as { code?: unknown; decline_code?: unknown };
  if (typeof e.code === 'string') {
    return e.code;
  }
  if (typeof e.decline_code === 'string') {
    return e.decline_code;
  }
  return undefined;
}

function errorFields(error: unknown): { error: string; stack: string | undefined } {
  return {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

/**
 * A GENUINE customer card decline — a Stripe `StripeCardError` carries `type === 'card_error'`.
 * The ONLY thrown error that is a definite non-completion we surface (structural, no Stripe import
 * — mirrors `extractFailureCode`). Every OTHER thrown error (connection / api / rate_limit /
 * idempotency-in-progress / invalid_request) is INDETERMINATE: the PI may still have succeeded, so
 * the webhook — not this throw — is authoritative, and we neither notify nor clear the marker.
 */
function isCardDeclineError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { type?: unknown }).type === 'card_error'
  );
}

/**
 * Phase 1 — load the wallet + apply the guard sequence + pin `triggeringEntryId` + derive the
 * idempotency key + ARM the `pending_topup_at` marker, ALL under the per-wallet advisory lock in
 * one short txn. The commit releases the lock. Guard order (exact): mode → valid mandate → below
 * threshold → safe-to-charge (no active session, no open receivable, balance ≥ 0, no fresh
 * in-flight marker) → pin latest entry id → derive key → arm the marker.
 */
async function loadAndDecide(walletId: string): Promise<Phase1Result> {
  return db.transaction(async (tx) => {
    // First statement — serialise against every other wallet writer (consume / settle / expire).
    await acquireWalletLock(tx, walletId);
    const now = new Date();

    const wallet = await creditWalletsRepository.findById(walletId, tx);
    if (wallet === undefined) {
      return { kind: 'skip', reason: 'wallet_missing' };
    }

    // (a) mode.
    if (wallet.lowBalanceMode !== 'auto_topup') {
      return { kind: 'skip', reason: 'mode_off' };
    }

    // (b) valid mandate. The explicit null checks ALSO narrow customer/PM to `string` for the
    //     charge (isWalletMandateActive returns a boolean → no TS narrowing on its own).
    if (
      !isWalletMandateActive(wallet) ||
      wallet.stripeCustomerId === null ||
      wallet.stripePaymentMethodId === null
    ) {
      return { kind: 'skip', reason: 'no_mandate' };
    }

    // (c) resting balance below threshold.
    if (wallet.balanceMinor >= wallet.topupThresholdMinor) {
      return { kind: 'skip', reason: 'above_threshold' };
    }

    // (d) safe-to-charge-between-sessions: never during a live consultation / in-flight
    //     settlement, never on a soft account-hold, never on an unsettled negative balance.
    const activeSession = await creditSessionsRepository.hasActiveSessionForWallet(walletId, tx);
    const openReceivable = await creditReceivablesRepository.hasOpenReceivable(
      wallet.companyId,
      tx
    );
    if (activeSession || openReceivable || wallet.balanceMinor < 0) {
      return { kind: 'skip', reason: 'active_or_held' };
    }

    // (e) single-in-flight: a FRESH `pending_topup_at` marker means a prior reload PI is still in
    //     flight (its success/fail webhook has not cleared it). Skip so a second session can't fire
    //     a concurrent reload. A marker OLDER than the TTL with NO PaymentIntent id is a lost
    //     webhook with nothing to reconcile from → treat as stale and allow the re-fire.
    //
    // ⚠⚠ A KNOWN-BUT-UNRESOLVED PaymentIntent BLOCKS AT ANY AGE (BAL-515). The TTL self-heal was
    // written when nothing persisted the in-flight PaymentIntent id: ageing the marker out of the
    // way was the ONLY way a wallet could ever reload again, and this file conceded in its own
    // docblock that the residual double-CHARGE risk was "NOT ZERO, AND IS NOT CLOSED BY CODE".
    // That reasoning is obsolete. `auto-topup-reconcile.ts` now owns every marker that carries a
    // PaymentIntent id and resolves it — repair, drain, fail-closed or alarm — so ageing one out
    // is no longer recovery, it is the TTL doing the reconcile's job unsafely: a second real
    // charge under a NEW `triggeringEntryId` (hence a new ledger key, so the ledger unique does
    // NOT stop it) against a PaymentIntent nobody has established the fate of.
    //
    // ACCEPTED COST, STATED PLAINLY: auto-top-up PAUSES for this wallet until the reconcile or a
    // human resolves the crossing. That is the fail-closed-on-charging posture this codebase
    // already takes everywhere money is at stake (`isCardDeclineError`'s docblock; the reconcile's
    // own alarm arms, which write nothing rather than guess). Pausing reloads is recoverable;
    // charging a card twice is not.
    //
    // ⚠ A MARKER WITH NO STAMPED PI ID STILL AGES OUT, and that exemption is load-bearing: it is
    // what keeps a pre-existing/legacy marker — or one armed in phase 1 by an evaluation that died
    // before phase 2 stamped anything — from wedging a wallet forever. Those are exactly the
    // markers the reconcile cannot resolve either, and the abandoned-crossing `log.error` below is
    // what records them.
    if (wallet.pendingTopupAt !== null) {
      if (wallet.pendingTopupPaymentIntentId !== null) {
        return { kind: 'skip', reason: 'topup_unresolved' };
      }
      if (now.getTime() - wallet.pendingTopupAt.getTime() < TOPUP_IN_FLIGHT_TTL_MS) {
        return { kind: 'skip', reason: 'topup_in_flight' };
      }
    }

    // Pin the entry that produced the current resting balance ⇒ the crossing's stable key.
    const triggeringEntryId = await creditLedgerRepository.getLatestEntryId(walletId, tx);
    if (triggeringEntryId === undefined) {
      return { kind: 'skip', reason: 'no_ledger_entry' };
    }

    // ARM the in-flight marker BEFORE the txn commits, so any concurrent/subsequent evaluation
    // serialized behind THIS advisory lock sees it set and skips (`topup_in_flight`). This is the
    // single write in the otherwise read-only Phase-1 txn; it commits with the lock release.
    //
    // BAL-515 — the marker is armed WITH its crossing correlation, in this same statement and
    // this same locked transaction, so the two can never diverge. A bare timestamp said a reload
    // was in flight but not WHICH one, so nothing downstream could derive
    // `auto_topup:{walletId}:{triggeringEntryId}` and test the ledger for its absence — which is
    // exactly why a charged-but-uncredited reload left no trace to reconcile from.
    // ⚠⚠ BAL-515 — RECORD THE CROSSING THIS RE-ARM IS ABOUT TO ERASE. Reaching this line with a
    // marker still SET means guard (e) let a STALE one through, and the arm below is about to
    // OVERWRITE `pending_topup_triggering_entry_id` — the reconcile's remaining handle on the
    // crossing that was in flight. After this statement that crossing is unreconcilable by any
    // automated path, and it is unreconcilable whether or not the new charge succeeds: this runs
    // in PHASE 1, BEFORE the Stripe call, so even a re-fire that immediately hard-declines still
    // erases the evidence.
    //
    // ⚠ SINCE THE GUARD-(e) FIX THIS IS REACHABLE ONLY WITH `pending_topup_payment_intent_id`
    // NULL — a known PaymentIntent now blocks the re-arm outright at any age. So the crossings
    // that reach here are precisely the ones the reconcile ALSO could not resolve: nothing ever
    // told us a PaymentIntent id, and its idempotency-key scan was inconclusive (`alarm`) rather
    // than exhaustive (which would have drained the marker). A charge may or may not exist. That
    // is the residual, and this log is what remains of it: `error` (not `warn`) so it is
    // alertable, carrying the abandoned entry id and the wallet's Stripe customer so a responder
    // can search the Dashboard and decide between crediting it by hand and refunding it.
    if (wallet.pendingTopupAt !== null) {
      log.error(
        {
          op: 'evaluateAutoTopup',
          walletId,
          companyId: wallet.companyId,
          abandonedTriggeringEntryId: wallet.pendingTopupTriggeringEntryId,
          abandonedPaymentIntentId: wallet.pendingTopupPaymentIntentId,
          abandonedPendingSince: wallet.pendingTopupAt,
          replacedByTriggeringEntryId: triggeringEntryId,
        },
        "Auto-top-up in-flight marker is being OVERWRITTEN past its TTL — no PaymentIntent id was ever stamped on it, so the previous crossing was never resolved and its correlation is now LOST; search this wallet's Stripe customer for a charge before assuming none was made"
      );
    }

    // BAL-714 — pin the tax for THIS crossing (once per idempotency key). A re-fire of the same
    // crossing reuses the pin — including the reload amount it was pinned with — so Stripe sees
    // identical params. A company with no covering tax rule is charged the credit alone.
    const idempotencyKey = crossingKey(walletId, triggeringEntryId);
    const pinned = await pinTopupTax(
      {
        idempotencyKey,
        walletId,
        companyId: wallet.companyId,
        creditMinor: wallet.topupReloadMinor,
        persistNoRule: true,
      },
      tx
    );
    if ('refused' in pinned) {
      // Unreachable with `persistNoRule: true`; narrows the union without an assertion.
      throw new Error(`Auto-top-up tax pin refused for ${idempotencyKey}`);
    }

    await creditWalletsRepository.armPendingTopup({ walletId, at: now, triggeringEntryId }, tx);

    return {
      kind: 'charge',
      params: {
        customerId: wallet.stripeCustomerId,
        paymentMethodId: wallet.stripePaymentMethodId,
        companyId: wallet.companyId,
        pin: pinned.pin,
        pinCreated: pinned.created,
        triggerBalanceMinor: wallet.balanceMinor,
        triggeringEntryId,
        idempotencyKey,
      },
    };
  });
}

/**
 * Evaluate + (if eligible) fire a between-session auto-top-up for a wallet. Best-effort: it never
 * throws — a hard decline is caught, published, and swallowed so it can never break the settlement
 * path that triggered it. On `processing`, the credit + executed notice + `auto_topup_fired`
 * analytics land later via the `payment_intent.succeeded` webhook (this engine applies/notifies
 * NOTHING on the success path).
 */
export async function evaluateAutoTopup(walletId: string): Promise<AutoTopupOutcome> {
  const decision = await loadAndDecide(walletId);
  if (decision.kind === 'skip') {
    log.info({ op: 'evaluateAutoTopup', walletId, reason: decision.reason }, 'Auto-top-up skipped');
    return { outcome: 'skipped', reason: decision.reason };
  }

  const { params } = decision;
  const reloadMinor = params.pin.creditMinor;
  // BAL-714 — a company no tax rule covers is charged without tax; staff are told once, when the
  // pin is first written, before the charge goes out.
  if (params.pin.kind === 'no_rule' && params.pinCreated) {
    await raiseTopupNoTaxRuleAlert({
      companyId: params.companyId,
      walletId,
      chargeKind: 'auto_topup',
      pin: params.pin,
    });
  }
  // BAL-515 — hoisted so BOTH catch arms can name the PaymentIntent this evaluation created. On
  // the indeterminate arm especially, the id is the difference between "a charge may be in
  // flight somewhere" and an actionable log the reconcile can be checked against.
  let inFlightPaymentIntentId: string | null = null;
  try {
    // Phase 2 — charge OUTSIDE the lock. The card is charged the pinned credit + tax.
    const result = await createOffSessionCharge({
      reason: 'auto_topup',
      walletId,
      customerId: params.customerId,
      paymentMethodId: params.paymentMethodId,
      currency: 'aud',
      tax: params.pin,
      idempotencyKey: params.idempotencyKey,
      triggeringEntryId: params.triggeringEntryId,
    });

    if (result.status === 'processing') {
      // BAL-515 — persist the in-flight PaymentIntent id NOW: it does not exist until this
      // moment, and until it is on the wallet the reconcile has to recover it from Stripe by
      // idempotency key. GUARDED on the crossing (`recordPendingTopupPaymentIntent` matches on
      // `pending_topup_triggering_entry_id`), so a marker cleared by a webhook that already
      // landed — or re-armed for a DIFFERENT crossing — is never mislabelled with this PI.
      //
      // No extra `try`. A throw here falls to the existing catch, is not a `card_error`, and
      // lands on the INDETERMINATE arm: marker left set, `log.error`, nothing customer-facing.
      // That is exactly right — the reconcile then resolves this PI from Stripe.
      inFlightPaymentIntentId = result.paymentIntentId;
      const stamped = await creditWalletsRepository.recordPendingTopupPaymentIntent({
        walletId,
        triggeringEntryId: params.triggeringEntryId,
        paymentIntentId: result.paymentIntentId,
      });
      if (!stamped) {
        log.warn(
          {
            op: 'evaluateAutoTopup',
            walletId,
            paymentIntentId: result.paymentIntentId,
            triggeringEntryId: params.triggeringEntryId,
          },
          'In-flight marker moved on before the PaymentIntent id could be stamped — the reconcile will resolve this PI from Stripe'
        );
      }
      log.info(
        {
          op: 'evaluateAutoTopup',
          walletId,
          paymentIntentId: result.paymentIntentId,
          reloadMinor,
          taxMinor: params.pin.taxMinor,
          triggeringEntryId: params.triggeringEntryId,
        },
        'Auto-top-up processing — credit + executed notice land via the webhook'
      );
      return {
        outcome: 'charged',
        paymentIntentId: result.paymentIntentId,
        triggeringEntryId: params.triggeringEntryId,
        reloadMinor,
      };
    }

    // requires_action (SCA) — a DEFINITE non-completion: an off-session intent cannot complete SCA,
    // and no async payment_failed webhook is relied upon, so the SYNC path is the sole publisher
    // (emitAnalytics: true). Clear the in-flight marker (no PI will complete) before notifying.
    log.warn(
      {
        op: 'evaluateAutoTopup',
        walletId,
        paymentIntentId: result.paymentIntentId,
        triggeringEntryId: params.triggeringEntryId,
      },
      'Auto-top-up requires authentication (SCA) — notifying billing admins'
    );
    // BAL-515 — UNGUARDED deliberately, and this is the one caller that may be. Phase 1 armed
    // this very marker one Stripe round-trip ago, far inside `TOPUP_IN_FLIGHT_TTL_MS`, so no
    // later crossing can have re-armed it in between; there is no stale read to guard against.
    await creditWalletsRepository.clearPendingTopup({ walletId });
    await publishAutoTopupFailed({
      walletId,
      companyId: params.companyId,
      triggeringEntryId: params.triggeringEntryId,
      reason: 'requires_action',
      attemptedMinor: reloadMinor,
      attemptedTaxMinor: params.pin.taxMinor,
      ...pinTaxLabel(params.pin),
      triggerBalanceMinor: params.triggerBalanceMinor,
      emitAnalytics: true,
    });
    return {
      outcome: 'failed',
      reason: 'requires_action',
      triggeringEntryId: params.triggeringEntryId,
    };
  } catch (error) {
    const failureCode = extractFailureCode(error);

    // A GENUINE card decline is a DEFINITE non-completion: clear the marker (unblock future
    // reloads), publish the failure notice + analytics, then SWALLOW the throw (best-effort —
    // auto-top-up must never break the settlement path). The async payment_intent.payment_failed
    // webhook publishes the SAME notice (jobId-deduped) and also clears the marker.
    if (isCardDeclineError(error)) {
      log.warn(
        {
          op: 'evaluateAutoTopup',
          walletId,
          triggeringEntryId: params.triggeringEntryId,
          paymentIntentId: inFlightPaymentIntentId,
          failureCode,
          ...errorFields(error),
        },
        'Auto-top-up card declined — notifying billing admins (swallowed)'
      );
      // BAL-515 — UNGUARDED for the same reason as the SCA arm above: phase 1 armed this marker
      // moments ago in this same invocation.
      await creditWalletsRepository.clearPendingTopup({ walletId });
      await publishAutoTopupFailed({
        walletId,
        companyId: params.companyId,
        triggeringEntryId: params.triggeringEntryId,
        reason: 'declined',
        attemptedMinor: reloadMinor,
        attemptedTaxMinor: params.pin.taxMinor,
        ...pinTaxLabel(params.pin),
        triggerBalanceMinor: params.triggerBalanceMinor,
        failureCode,
        emitAnalytics: true,
      });
      return { outcome: 'failed', reason: 'declined', triggeringEntryId: params.triggeringEntryId };
    }

    // INDETERMINATE (connection / api / rate_limit / idempotency-in-progress / invalid_request):
    // the charge MAY have succeeded — the `payment_intent.succeeded` webhook is the sole authority.
    // Do NOT publish a customer-facing failure, do NOT emit analytics, and LEAVE the marker set
    // (the success webhook clears it, or the TTL self-heals a truly-lost webhook). log.error so we
    // investigate (this also catches our-bug cases like invalid_request).
    log.error(
      {
        op: 'evaluateAutoTopup',
        walletId,
        triggeringEntryId: params.triggeringEntryId,
        // BAL-515 — non-null when the throw came AFTER the charge (e.g. the marker stamp failed),
        // which is the case where a real PaymentIntent is in flight and this log is the only
        // record of it. The reconcile can also recover it from Stripe, but a responder should
        // not have to.
        paymentIntentId: inFlightPaymentIntentId,
        failureCode,
        ...errorFields(error),
      },
      'Auto-top-up charge indeterminate (non-card error) — webhook is authoritative; marker left set'
    );
    return { outcome: 'indeterminate', triggeringEntryId: params.triggeringEntryId };
  }
}

/**
 * Best-effort trigger for the two inline settlement-completion sites (in-credit end +
 * overdraft-settled webhook). `evaluateAutoTopup` already swallows charge failures internally;
 * this additionally guards a PHASE-1 fault (e.g. a DB read error / lock failure raised OUTSIDE
 * the internal try) so a throw can NEVER roll back — or make Stripe retry — the committed
 * settlement that triggered it. Logs + never rethrows. Extracted so both sites share ONE
 * best-effort wrapper (no duplicated inline `.catch`).
 */
export async function triggerAutoTopupBestEffort(
  walletId: string,
  context: Record<string, unknown>
): Promise<void> {
  try {
    await evaluateAutoTopup(walletId);
  } catch (error) {
    log.error(
      { ...context, walletId, ...errorFields(error) },
      'Auto-top-up trigger failed (best-effort)'
    );
  }
}

/**
 * Publish the `credit.auto_topup.executed` notice + emit `AUTO_TOPUP_FIRED` (money-in truth).
 * Called ONLY from the webhook's FRESH (non-deduped) credit branch ⇒ exactly once per crossing.
 * `correlationId` IS the ledger key ⇒ per-crossing BullMQ jobId dedup. Best-effort: a publish
 * failure is logged, NEVER thrown (the money is committed; re-throwing would make Stripe retry the
 * whole webhook for a notification hiccup — matches `publishTopupReceipt`).
 */
export async function publishAutoTopupExecuted(input: AutoTopupExecutedInput): Promise<void> {
  const correlationId = crossingKey(input.walletId, input.triggeringEntryId);
  try {
    trackServer(CREDIT_SERVER_EVENTS.AUTO_TOPUP_FIRED, {
      amount_minor: input.reloadedMinor,
      trigger_balance_minor: input.triggerBalanceMinor,
      tax_minor: input.taxMinor,
      billing_entity: input.billingEntityCode,
      company_id: input.companyId,
      wallet_id: input.walletId,
      distinct_id: input.companyId,
    });
    await notificationEvents.publish('credit.auto_topup.executed', {
      correlationId,
      walletId: input.walletId,
      companyId: input.companyId,
      reloadedMinor: input.reloadedMinor,
      balanceAfterMinor: input.balanceAfterMinor,
      expiresAt: input.expiresAt,
      ...(input.taxMinor > 0
        ? {
            taxMinor: input.taxMinor,
            ...(input.taxLabel === null ? {} : { taxLabel: input.taxLabel }),
            ...(input.taxDocumentId === null ? {} : { taxDocumentId: input.taxDocumentId }),
          }
        : {}),
    });
  } catch (error) {
    log.error(
      {
        op: 'publishAutoTopupExecuted',
        correlationId,
        walletId: input.walletId,
        ...errorFields(error),
      },
      'Failed to publish credit.auto_topup.executed (money committed; notification best-effort)'
    );
  }
}

/**
 * Publish the `credit.auto_topup.failed` notice + (SYNC path only) emit `AUTO_TOPUP_FAILED`. The
 * SYNC engine and the ASYNC `payment_intent.payment_failed` belt call this with the SAME
 * `…:failed` correlationId ⇒ the notice delivers exactly once (BullMQ jobId dedup); analytics fire
 * from the sync path only (`emitAnalytics`). NO receivable / NO account hold — an auto-top-up
 * failure is not money owed. Best-effort: a publish failure is logged, never thrown.
 */
export async function publishAutoTopupFailed(input: AutoTopupFailedInput): Promise<void> {
  const correlationId = `${crossingKey(input.walletId, input.triggeringEntryId)}:failed`;
  try {
    if (input.emitAnalytics) {
      trackServer(CREDIT_SERVER_EVENTS.AUTO_TOPUP_FAILED, {
        amount_minor: input.attemptedMinor,
        trigger_balance_minor: input.triggerBalanceMinor,
        failure_reason: input.reason,
        ...(input.failureCode === undefined ? {} : { failure_code: input.failureCode }),
        company_id: input.companyId,
        wallet_id: input.walletId,
        distinct_id: input.companyId,
      });
    }
    await notificationEvents.publish('credit.auto_topup.failed', {
      correlationId,
      walletId: input.walletId,
      companyId: input.companyId,
      reason: input.reason,
      attemptedMinor: input.attemptedMinor,
      ...(input.attemptedTaxMinor !== undefined && input.attemptedTaxMinor > 0
        ? {
            attemptedTaxMinor: input.attemptedTaxMinor,
            ...(input.taxLabel === undefined ? {} : { taxLabel: input.taxLabel }),
          }
        : {}),
    });
  } catch (error) {
    log.error(
      {
        op: 'publishAutoTopupFailed',
        correlationId,
        walletId: input.walletId,
        ...errorFields(error),
      },
      'Failed to publish credit.auto_topup.failed (best-effort)'
    );
  }
}
