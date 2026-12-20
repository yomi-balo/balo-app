'use server';

import { z } from 'zod';
import {
  db,
  companiesRepository,
  creditWalletsRepository,
  creditLedgerRepository,
  creditSessionsRepository,
  promoRedemptionsRepository,
  deriveIdempotencyKey,
  type CreditWallet,
  type PromoValidationReason,
} from '@balo/db';
import {
  isCardBackedLowBalanceMode,
  isAbsentPaymentMethodId,
  isWalletMandateActive,
  type CardBackedModeWriteGuard,
} from '@balo/shared/credit';
import { requireOnboardedUser, getCompanyContext } from '@/lib/auth/session';
import {
  refuseMoneyActionUnderImpersonation,
  type ImpersonationGuard,
} from '@/lib/auth/impersonation';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import {
  createPurchaseIntent,
  createMandateSetupIntent,
  confirmSavedCardMandate,
  detachSavedCardPaymentMethod,
  setCompanyBillingEmail,
  CreditApiError,
  type PaymentMethodSource,
} from './api-client';
import {
  MIN_AMOUNT_MINOR,
  MAX_AMOUNT_MINOR,
  MIN_RELOAD_MINOR,
  MAX_RELOAD_MINOR,
  MAX_THRESHOLD_MINOR,
} from './display-constants';

/**
 * BAL-377 top-up Server Actions (ADR-1040 Lane 1). apps/web owns authz + wallet resolution +
 * config persistence; Stripe intent-creation is delegated to apps/api over the internal
 * secret hop. EVERY mutation gates on `hasCapability(MANAGE_BILLING)` — capability, never
 * role/activeMode (ADR-1029) — EXCEPT `nudgeBillingAdminAction` (the member path, gated only
 * on session membership). Analytics are CLIENT-fired via `track()` in the composer/receipt
 * (the webhook is the money source of truth), so these actions emit no `trackServer`.
 *
 * FEE NON-LEAK (BAL-357): a top-up buys AUD at FACE VALUE — the wallet is credited the amount
 * chosen (`presentmentCurrency: 'aud'`, `presentmentAmountMinor` = the chosen AUD amount) and the
 * Balo fee (which lives in the per-minute consume rate) never appears here. BAL-714: for an AU
 * company GST is charged on top, and `expectedTaxMinor` is the figure the rail showed, which the
 * api re-checks before it charges. The "≈ US$…" figure is display-FX only.
 */

const lowBalanceModeSchema = z.enum(['auto_topup', 'keep_going', 'notify_only']);
export type LowBalanceMode = z.infer<typeof lowBalanceModeSchema>;

/**
 * Config the composer persists regardless of payment outcome (a preference).
 *
 * BAL-524 — this does NOT enforce "a card-backed mode needs a card on file". `safeParse` runs
 * before `requireBillingActor()` / `ensureWallet()`, so the wallet — and therefore the card — is
 * not in scope at parse time. That rule lives after wallet resolution, in
 * `saveLowBalanceConfigAction` and `persistLowBalanceConfig` / `updateConfig` beneath it.
 */
const configSchema = z
  .object({
    lowBalanceMode: lowBalanceModeSchema,
    topupReloadMinor: z.number().int().min(MIN_RELOAD_MINOR).max(MAX_RELOAD_MINOR),
    topupThresholdMinor: z.number().int().nonnegative().max(MAX_THRESHOLD_MINOR),
  })
  // "Add" (reload) must be ≥ "When below" (threshold) — only meaningful for auto_topup, but
  // harmless to enforce whenever the two figures are supplied together.
  .refine((v) => v.lowBalanceMode !== 'auto_topup' || v.topupReloadMinor >= v.topupThresholdMinor, {
    message: 'Add amount must be at least the "when below" amount',
    path: ['topupReloadMinor'],
  });

/**
 * Promo-code input bound — 1..64 chars. Applied at BOTH entry points (validate + purchase) so
 * an over-long or empty code is rejected structurally before it ever reaches the repo/DB lookup;
 * mirrors the API's `promoRedeemedPayload.code` bound.
 */
const promoCodeSchema = z.string().min(1).max(64);

const startPurchaseSchema = z
  .object({
    amountMinor: z.number().int().min(MIN_AMOUNT_MINOR).max(MAX_AMOUNT_MINOR),
    /**
     * BAL-714 — the GST the buyer's rail showed for `amountMinor`. Required, never defaulted: a
     * caller that omits it would be quoting a total it never displayed.
     */
    expectedTaxMinor: z.number().int().nonnegative(),
    clientRequestId: z.uuid(),
    promoCode: promoCodeSchema.optional(),
    /** The low-balance preference to persist. Required unless `lowBalance` is `'keep'`. */
    config: configSchema.optional(),
    /**
     * What this purchase does to the wallet's low-balance setting. `persist` (the default, and
     * every billing-page caller) writes `config` and may arm an off-session mandate. `keep` is a
     * PURE top-up: it writes no config and leaves the setting as it was. Its only mandate work is
     * re-arming an EXISTING active mandate when a new card replaces the one it was captured
     * against (see `resolvePurchaseMandate`).
     */
    lowBalance: z.enum(['persist', 'keep']).default('persist'),
    /**
     * Which card to charge (top-up redesign). `new_card` keeps the shipped deferred flow;
     * `saved_card` charges the wallet's stored payment method, created AND confirmed on the api
     * side (the browser never learns the payment-method id).
     */
    paymentMethodSource: z.enum(['new_card', 'saved_card']).default('new_card'),
  })
  .refine((v) => v.lowBalance === 'keep' || v.config !== undefined, {
    message: 'config is required unless lowBalance is "keep"',
    path: ['config'],
  });

export type StartPurchaseInput = z.input<typeof startPurchaseSchema>;

/**
 * What happened to the card-backed mandate on this purchase — STATED, never inferred.
 *
 * ⚠ THE OUTCOME IS EXPLICIT BECAUSE A NULLABLE SECRET CANNOT CARRY IT. Three very different
 * results all produce "no client secret": the mandate confirmed server-side, the confirmation
 * FAILED, and a `requires_action` that came back without a secret. Collapsing them meant a
 * failed mandate was reported to the buyer as captured — the receipt suppressed its "we
 * couldn't finish setting up automatic charging" warning and `MANDATE_CAPTURED` fired, while
 * the wallet sat at `mandate_status: 'pending'` forever with nothing to ever tell them.
 *
 *  · `not_required`    — no mandate work was done for this purchase. Either the mode is not
 *                        card-backed, or an existing mandate belongs to a card the buyer is
 *                        replacing (the webhook revokes it), so nothing was captured here.
 *  · `captured`        — the mandate is confirmed for the card being charged; nothing left for
 *                        the browser (the webhook flips the wallet to `active`).
 *  · `requires_action` — the browser must finish it: `confirmSetup` on a fresh card, or
 *                        `handleNextAction` for 3DS on the stored card.
 *  · `failed`          — the confirmation did not complete. The PURCHASE still succeeds; only
 *                        the automatic-charging setup did not, and the receipt says so.
 *
 * BAL-529 §G — `requires_action` also carries `setupIntentId: string | null`, REQUIRED-BUT-
 * NULLABLE rather than optional. Two arms produce `requires_action` and only one can name an
 * id: `new_card` (via `createMandateSetupIntent` → `SetupIntentResult`, which carries one) and
 * `saved_card` (via `confirmSavedCardMandate` → `SavedCardMandateResult`, which has no id at
 * all). A required field forces the saved-card arm to say `null` OUT LOUD instead of silently
 * omitting it — the same "STATED, never inferred" discipline this type's whole design follows.
 * `PayAction`'s `new_card` mandate arm needs the id to bind the SetupIntent redirect return
 * (`@/lib/stripe/setup-intent-return`) before calling `confirmSetup`.
 */
export type MandateOutcome =
  | { outcome: 'not_required' }
  | { outcome: 'captured' }
  | { outcome: 'requires_action'; clientSecret: string; setupIntentId: string | null }
  | { outcome: 'failed' };

export type StartPurchaseResult =
  | {
      ok: true;
      /** New card: the browser confirms this PaymentIntent secret against its Payment Element. */
      outcome: 'needs_client_confirmation';
      clientSecret: string;
      paymentIntentId: string;
      mandate: MandateOutcome;
      walletId: string;
    }
  | {
      ok: true;
      /** Stored card: already confirmed server-side. The webhook credits, as always. */
      outcome: 'complete';
      paymentIntentId: string;
      mandate: MandateOutcome;
      walletId: string;
    }
  | {
      ok: true;
      /** Stored card: the browser must run 3DS with `stripe.handleNextAction`. */
      outcome: 'requires_action';
      clientSecret: string;
      paymentIntentId: string;
      mandate: MandateOutcome;
      walletId: string;
    }
  | {
      ok: false;
      error:
        | 'unauthorized'
        | 'invalid_input'
        | 'stripe_error'
        | 'saved_card_error'
        | 'no_saved_card'
        | 'card_declined'
        /** BAL-714 — the tax the buyer was shown no longer matches; nothing was charged. */
        | 'tax_changed'
        /** BAL-714 — no tax rule covers the company, so a manual top-up is paused; nothing was charged. */
        | 'tax_unavailable'
        /**
         * FIX ROUND 2 (R4, security) — the composer asked to move the wallet OUT of a card-backed
         * `low_balance_mode` while a consultation is live, and `persistLowBalanceConfig` refused.
         * Returned BEFORE `createPurchaseIntent`, so NO CHARGE WAS MADE and the copy may say so.
         * The buyer's recovery is to leave the low-balance setting alone and press Pay again —
         * topping up mid-call is never itself blocked.
         */
        | 'settlement_outstanding'
        /**
         * The composer asked to enter a NEW card while the wallet already holds one and a
         * consultation is live on it. Returned BEFORE any write or `createPurchaseIntent`, so NO
         * CHARGE WAS MADE. Distinct from `settlement_outstanding`, whose copy blames the
         * low-balance setting. A first card (no stored payment method) is never refused.
         */
        | 'card_change_refused';
      /** Stripe's specific refusal reason, when it gave one (`card_declined` only). */
      declineCode?: string;
    };

/**
 * Did the webhook actually credit THIS purchase yet, and what does the actor's own wallet say?
 *
 *  · `unauthorized` — no MANAGE_BILLING (or no session). Terminal; the poll stops.
 *  · `error`        — a fault we could not read through (invalid input, DB blip). Carries NO
 *                     balance, deliberately: reporting a transport failure as `0` would be the
 *                     same class of lie the receipt's client arithmetic was.
 *  · `pending`      — the wallet is readable but the `manual_purchase:{piId}` ledger entry is
 *                     not (yet) against it. `balanceMinor` is a real read of the actor's wallet.
 *  · `credited`     — that entry exists AND belongs to the actor's own wallet.
 */
export type TopUpCreditStatusResult =
  | { status: 'unauthorized' }
  | { status: 'error' }
  | { status: 'pending'; balanceMinor: number }
  | {
      status: 'credited';
      balanceMinor: number;
      /**
       * Whether THIS purchase's promo grant is in the ledger — `null` when no promo was asked
       * about. The webhook's `grantPromoBestEffort` re-validates at settlement and can skip the
       * grant while the base credit lands, so the receipt must ASK rather than render
       * "Promo bonus +A$X" off the composer's apply-time state. Same class of lie this whole
       * surface exists to remove; smaller scope.
       */
      promoGranted: boolean | null;
      /**
       * Whether the wallet's off-session mandate is live at this read (`isWalletMandateActive`,
       * the predicate the booking gate reads). A purchase that re-arms a mandate on a new card
       * can be credited before the SetupIntent's webhook re-activates it, so a caller about to
       * book on that mandate waits for this as well as for the credit.
       */
      mandateActive: boolean;
    };

export type ValidatePromoResult =
  | { ok: true; grantMinor: number; promoCodeId: string }
  | { ok: false; reason: PromoValidationReason | 'unauthorized' | 'error' };

/**
 * TWO refusal arms, from two different tickets, and NEITHER may collapse into `invalid_input` or
 * into the UI's generic "please try again" toast — a retry fixes neither, and each names a
 * different next move. Same name and same shape as the two economic siblings
 * (`StartCardCaptureResult`, `RemoveSavedCardResult`).
 */
export type SaveConfigResult =
  | { ok: true }
  /**
   * `no_saved_card` (BAL-524) — the selection is a CARD-BACKED mode (`auto_topup` / `keep_going`)
   * and the wallet holds no `stripe_payment_method_id`. The client's next move is a specific
   * control one section down the page.
   *
   * `settlement_outstanding` (BAL-523) — the save moves the wallet OUT of a card-backed mode
   * while a session is live on the wallet. The client's next move is to wait: the session ends
   * on its own.
   *
   * The two are disjoint in practice but NOT mutually exclusive as states (a wallet can have no
   * card AND a live session). `saveLowBalanceConfigAction` states its ordering explicitly.
   */
  | {
      ok: false;
      error: 'unauthorized' | 'invalid_input' | 'no_saved_card' | 'settlement_outstanding';
    };

export type WalletMandateStatusResult = {
  status: 'active' | 'pending' | 'failed' | 'unauthorized' | 'error';
};

export type NudgeResult = { ok: true } | { ok: false; error: 'error' };

/**
 * Which of this file's actions is asking. Named as a union rather than a bare `string` so a typo
 * fails `tsc` and adding another billing-gated action is a deliberate edit here — a small,
 * deliberate speed bump in front of the fail-closed default below.
 */
type BillingActorCaller =
  | 'startPurchaseAction'
  | 'getTopUpCreditStatusAction'
  | 'validatePromoAction'
  | 'saveLowBalanceConfigAction'
  | 'armSavedCardMandateAction'
  | 'startCardCaptureAction'
  | 'getWalletMandateStatusAction'
  | 'removeSavedCardAction'
  | 'saveBillingEmailAction';

/**
 * BAL-528 (fix round 3, human pre-merge review, "belt-and-braces") — the two callers documented as
 * READS on this gate, and ONLY these two. Split out of {@link BillingActorCaller} so the overloads
 * on `requireBillingActor` below can bind `'billing_read_permitted_under_impersonation'` to this
 * exact caller set AT THE TYPE LEVEL: a mutation passing the exemption is a `tsc` error, not merely
 * a fact the invariant scan discovers after the fact. This is belt-and-braces alongside the
 * source-scan invariant (`invariants/impersonation-money-guard.test.ts`), not a replacement for
 * it — the invariant still catches a *rename* of the literal or a *body-scoped* misuse the compiler
 * cannot see (e.g. a caller that copies the literal into its OWN code without ever calling this
 * function with it).
 */
type BillingReadCaller = 'getTopUpCreditStatusAction' | 'validatePromoAction';

/** What `requireBillingActor` resolves to, or `null` on any refusal (capability or impersonation). */
type BillingActor = { userId: string; companyId: string; name: string | null } | null;

/**
 * Resolve the acting MANAGE_BILLING holder + their company scope, or `null` when the actor
 * lacks the capability. Shared by the billing-gated actions (capability-based, ADR-1029 —
 * never role/activeMode). Fail-closed on onboarding (requireOnboardedUser, BAL-365): these
 * are privileged mutations, so an un-onboarded session must not pass. Throws propagate to each
 * action's own catch boundary.
 *
 * BAL-522 — widened to also return the session's own display `name` (`null` when empty), so
 * `saveBillingEmailAction` can attribute a just-saved provenance line WITHOUT a second session
 * read — the session is already in hand here.
 *
 * BAL-528 — DESTRUCTIVE MONEY ACTIONS REFUSE UNDER AN IMPERSONATED SESSION, AND THE DEFAULT IS
 * REFUSAL. The `workos-auth` skill blocks purchases, credit spend and payment-method changes under
 * impersonation, and explicitly PERMITS billing *reads*. Both halves are expressed here rather than
 * at each call site, so a new billing-gated action inherits the refusal by writing nothing.
 * `null` is returned — never a throw — because every caller wraps this in a `try` whose `catch`
 * renders generic retry copy, and a permanent refusal reported as "please try again" is the exact
 * defect BAL-523/BAL-524 spent two rounds removing. The two callers naming
 * `'billing_read_permitted_under_impersonation'` are the only READS on this gate and neither writes
 * anything (`findByCompanyId` / `promoRedemptionsRepository.validate`).
 * INERT TODAY: no impersonation entry point exists, so `isImpersonating` is always `undefined`
 * and this branch never fires in production. That is deliberate — the guard precedes the feature.
 *
 * BAL-528 (fix round 3, "belt-and-braces") — THE EXEMPTION IS COMPILER-BOUND TO THE TWO READ
 * CALLERS. The overloads below make `'billing_read_permitted_under_impersonation'` acceptable ONLY
 * when `caller` is a {@link BillingReadCaller} — a mutation naming the exemption is a `tsc` error,
 * not merely a fact this file's source-scan invariant would otherwise discover after the fact.
 */
function requireBillingActor(
  caller: Exclude<BillingActorCaller, BillingReadCaller>
): Promise<BillingActor>;
function requireBillingActor(
  caller: BillingReadCaller,
  impersonationGuard: 'billing_read_permitted_under_impersonation'
): Promise<BillingActor>;
async function requireBillingActor(
  caller: BillingActorCaller,
  impersonationGuard: ImpersonationGuard = 'refuse_under_impersonation'
): Promise<BillingActor> {
  const user = await requireOnboardedUser();
  const { companyId } = await getCompanyContext();

  // BAL-528 — see the docblock: default REFUSE, two named READ exemptions.
  if (
    impersonationGuard === 'refuse_under_impersonation' &&
    refuseMoneyActionUnderImpersonation(user, { action: caller, companyId, actorUserId: user.id })
  ) {
    return null;
  }

  if (!(await hasCapability(user, CAPABILITIES.MANAGE_BILLING, { companyId }))) {
    return null;
  }
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return { userId: user.id, companyId, name: name.length > 0 ? name : null };
}

/**
 * Resolve the company's wallet, CREATING it if this is the company's first credit event.
 * A company that has never held credit has no `credit_wallets` row, and every path to one is
 * a money event — so the purchase path has to be able to bootstrap it, or a client who never
 * redeemed a promo code can never buy credit at all (the shipped BAL-377 flow dead-ended on
 * `no_wallet` here). `ensureForCompany` is race-safe, so two concurrent first purchases
 * converge on one row rather than colliding on the one-wallet-per-company unique.
 *
 * Faults deliberately PROPAGATE to each action's catch boundary. Absence is no longer a
 * possible outcome, so anything thrown here is infrastructure (pool exhausted, statement
 * timeout, the corruption case `ensureForCompany` guards) — reporting that to the buyer as
 * "we couldn't find your balance" would be a lie about a system they cannot act on.
 */
async function ensureWallet(companyId: string): Promise<CreditWallet> {
  return creditWalletsRepository.ensureForCompany(db, companyId);
}

/**
 * What `persistLowBalanceConfig` did. A STATED outcome rather than a thrown error or a bare
 * boolean, because both callers have to map it onto their OWN result union and a silent no-op
 * would tell the client their preference was saved when it was not.
 *
 * THREE outcomes, from TWO tickets' guards — and the two refusals are provably disjoint on the
 * TARGET mode, so neither shadows the other: `refused_no_card_on_file` (BAL-524) can only arise
 * when the write NAMES a card-backed mode, and `refused_live_session` (BAL-523) only when it
 * names `notify_only`. `notify_only` is not card-backed, so no single write can trip both.
 */
type PersistLowBalanceConfigOutcome =
  | 'persisted'
  | 'refused_live_session'
  | 'refused_no_card_on_file';

/**
 * Persist the low-balance mode (+ auto-top-up reload/threshold). NO capability gating here — the
 * caller resolves MANAGE_BILLING. Reload/threshold are written only for `auto_topup`; the other
 * modes persist just the mode.
 *
 * THE CARD RULE, STATED PROPERLY (BAL-524). A card-backed mode (`auto_topup` / `keep_going`)
 * remains safe to persist while `mandate_status` is `pending` — the enforcement lanes
 * (BAL-378/379) gate on `mandate_status === 'active'` at charge time, so a pending mandate simply
 * does not fire. That was always true, and it is NOT the same claim as "safe to persist with no
 * card at all", which the previous wording collapsed into it. A card-backed mode on a wallet with
 * no `stripe_payment_method_id` is a stated intent nothing can ever honour, and it is the exact
 * state `clearSavedCardAndReconcileMode` exists to prevent from the other direction.
 *
 * WHAT ACTUALLY PROTECTS MONEY TODAY — read this guard as defence-in-depth, not as the whole
 * story. The lanes that gate a real off-session charge key off the MANDATE, not this mode guard:
 * `apps/api/src/services/credit/auto-topup.ts:259-266` skips with `no_mandate` unless
 * `isWalletMandateActive(wallet)` (plus both Stripe ids) holds; `applyActiveTick`
 * (`packages/db/src/repositories/credit-sessions.ts:737`) hard-stops at `:780` rather than
 * opening grace on a crossed-zero tick; `creditSessionsRepository.open` (same file, `:991`,
 * `if (available < estimateMinor && !mandateActive)`) refuses to connect a session that cannot
 * fund its estimate without one; and `end-session.ts`'s `settleOverdraft` only attempts an
 * off-session charge when a mandate is active, opening a receivable instead when it is not.
 * (`drawdown.ts`'s `getSessionDrawdownState` is NOT one of these — it is a read-only in-call
 * display projection; its own docblock says "No money moves".)
 *
 * ⚠ REBASE, BAL-523 HAS NOW LANDED — three of those four stay indifferent to `low_balance_mode`,
 * but `applyActiveTick` no longer is. Its hard stop is `if (!params.overdraftGraceAllowed)`, and
 * `meterSessionToNow` feeds that flag from `walletAllowsOverdraftGrace(wallet)` — a CONJUNCTION
 * of `isWalletMandateActive` AND a card-backed mode. So the (mode, card) pair written here is now
 * genuinely read by a money path. A row this guard failed to prevent — a card-backed mode with no
 * card, via the exemption documented below — is STILL inert, and now for a stronger reason than
 * before: the conjunction's mandate half already requires `stripePaymentMethodId !== null`, so a
 * cardless card-backed row cannot open grace no matter what the mode says.
 *
 * So the requirement is the DEFAULT here and in `updateConfig` beneath it. A caller that passes
 * nothing is guarded. The single exemption is named at its call site.
 *
 * ⚠⚠ BAL-523 (FIX ROUND 2, R4, security) — THE LIVE-SESSION DISARM GUARD ALSO LIVES HERE, AT THE
 * CHOKEPOINT, NOT IN ONE CALLER. Fix round 1 (F3) put it in `saveLowBalanceConfigAction` only, and
 * `startPurchaseAction` — the OTHER caller — bypassed it completely: the shipped in-call
 * low-balance CTA opens the top-up composer, which renders `LowBalanceModePicker`, so a client
 * mid-consultation could flip to `notify_only` there (or call the Server Action directly, start a
 * purchase and never confirm the `clientSecret`) and the mode flip landed permanently with the
 * guard never running. Both callers now inherit it.
 *
 * ⚠ It is INDEPENDENT of the card guard above, not a variant of it, and the two cannot collide:
 * this one fires only on a write NAMING `notify_only`, that one only on a write naming a
 * card-backed mode. `startPurchaseAction`'s exemption is from the CARD guard alone — it stays
 * subject to this one (see {@link PersistLowBalanceConfigOutcome}).
 *
 * WHY IT MATTERS: BAL-523 is what creates this exposure. Before it, the mode was not read by the
 * money path, so flipping it mid-call did nothing. Now it stops the LIVE METER — on a
 * `live_capture` session `applyActiveTick` hard-stops WITHOUT posting the crossing tick, and
 * `end()` derives `expertAccruedMinor` from posted ticks only, so every minute from the flip to
 * the end of the call is unbilled AND unaccrued and the expert delivers free.
 *
 * ⚠⚠ WHAT IT MUST NEVER REFUSE — read before touching the predicate:
 *  · a TOP-UP. Buying credit mid-consultation is the in-call CTA's whole purpose; the guard is on
 *    the MODE TRANSITION only, and the composer seeds its picker from `wallet.lowBalanceMode`
 *    (`TopUpComposer`), so an untouched picker sends the mode back unchanged and never trips it.
 *  · a FIRST purchase. A brand-new wallet defaults to `notify_only`, so `notify_only` in ⇒ no
 *    transition. Deliberately NOT a card-PRESENCE guard, which is what BAL-524's pre-flight
 *    showed WOULD break this path (the wallet has no card yet) — and precisely why BAL-524's own
 *    card guard carries the `card_is_established_by_this_same_operation` exemption instead.
 *  · a mode change that is not a DISARM (`keep_going` → `auto_topup`, or anything → card-backed).
 *
 * The predicate is `hasActiveSessionForWallet`, reused verbatim from the two economic siblings
 * that already refuse the same class of mid-session move — card CHANGE (`startCardCaptureAction`)
 * and card REMOVE (`apps/api`'s `detachSavedCard`) — rather than a new rule. It is deliberately
 * the WIDER "a session is live or a settlement is in flight" predicate, not
 * `hasUnsettledOverdraftForWallet`: the harm starts the moment a session can still meter, well
 * before it crosses zero.
 *
 * ⚠ Polarity: the OUTGOING check is `!== 'notify_only'`, not an allow-list — deliberately the
 * opposite convention from `walletAllowsOverdraftGrace` (and from `isCardBackedLowBalanceMode`,
 * which that predicate now calls), and for the same fail-closed reason. An unknown future mode is
 * treated as card-backed here, so the save is REFUSED rather than silently permitted.
 */
async function persistLowBalanceConfig(
  wallet: Pick<CreditWallet, 'id' | 'lowBalanceMode'>,
  config: z.infer<typeof configSchema>,
  companyId: string,
  cardBackedModeGuard: CardBackedModeWriteGuard = 'require_card_on_file'
): Promise<PersistLowBalanceConfigOutcome> {
  const disarmsCardBackedMode =
    config.lowBalanceMode === 'notify_only' && wallet.lowBalanceMode !== 'notify_only';
  if (
    disarmsCardBackedMode &&
    (await creditSessionsRepository.hasActiveSessionForWallet(wallet.id))
  ) {
    log.warn('Low-balance disarm refused — a session is live on the wallet', {
      walletId: wallet.id,
      companyId,
    });
    return 'refused_live_session';
  }

  const result = await creditWalletsRepository.updateConfig(
    wallet.id,
    config.lowBalanceMode === 'auto_topup'
      ? {
          lowBalanceMode: config.lowBalanceMode,
          topupReloadMinor: config.topupReloadMinor,
          topupThresholdMinor: config.topupThresholdMinor,
        }
      : { lowBalanceMode: config.lowBalanceMode },
    cardBackedModeGuard
  );
  return result.outcome === 'written' ? 'persisted' : 'refused_no_card_on_file';
}

/**
 * BAL-524 — one place that both refusal arms of `saveLowBalanceConfigAction` go through, so the
 * log message exists once and the two arms differ only in `refusedBy`. That field is the point:
 * `action_guard` is the ordinary case (a stale tab, or a hand-rolled POST); `atomic_write` means
 * the wallet genuinely lost its card BETWEEN the read and the write, which is the race the
 * conditional WHERE exists for and the only way to measure how often it bites.
 */
function refuseCardBackedModeWithoutCard(context: {
  walletId: string;
  companyId: string;
  lowBalanceMode: LowBalanceMode;
  refusedBy: 'action_guard' | 'atomic_write';
}): Extract<SaveConfigResult, { ok: false }> {
  log.warn('Card-backed low-balance mode refused — no card on file', context);
  return { ok: false, error: 'no_saved_card' };
}

/**
 * Resolve what happens to the card-backed mandate on this purchase. Returns a stated
 * {@link MandateOutcome} — never a bare nullable secret, whose three meanings the composer
 * could not tell apart.
 *
 * AN ACTIVE MANDATE SHORT-CIRCUITS ONLY THE `saved_card` ARM. There, the live mandate was
 * captured against the very card being charged, so it is genuinely `captured` and opening a
 * SetupIntent would be pure churn.
 *
 * `new_card` with an active mandate MUST still open a SetupIntent — this is the arm that
 * previously said `not_required`, and that was a silent auto-top-up kill switch: the purchase
 * webhook revokes the old card's mandate (`applySavedCardDisplay`, a card CHANGE), no consent
 * was ever captured for the new card, and the wallet lands at `mandate_status = NULL` with
 * auto-top-up and overdraft settlement dead. The buyer's only clue was the receipt's small
 * "couldn't finish setting up automatic charging" note.
 *
 * The old guard's stated reason — "opening a SetupIntent flips the status to 'pending',
 * transiently downgrading a working mandate" — no longer holds: `applyMandateStatus` now
 * REFUSES `active` → `pending`, so the pending write is inert while the old mandate is live.
 * Either webhook order then converges on `active` for the NEW card: if `setup_intent.succeeded`
 * lands first, the purchase webhook sees the stored payment method already equals the charged
 * one and preserves the mandate; if the purchase webhook lands first, it nulls the old mandate
 * and the SetupIntent's success then writes `active` for the new card.
 *
 * Otherwise the two sources differ in WHICH card the mandate is captured against:
 *  · `new_card`   — return the secret; the browser confirms it with the PM the PaymentIntent
 *                   just saved.
 *  · `saved_card` — the api confirms server-side against the stored card. `succeeded` ⇒
 *                   `captured` (the webhook activates it, nothing for the browser to do);
 *                   `requires_action` WITH a secret ⇒ `requires_action`, for `handleNextAction`;
 *                   anything else — including a `requires_action` that came back without a
 *                   secret, which the browser cannot act on — ⇒ `failed`. The purchase still
 *                   completes; only the automatic-charging setup did not.
 *
 * ⚠ NEVER THROWS. A MANDATE HICCUP MUST NOT FAIL A COMPLETED PURCHASE — the same rule the
 * composer's `captureMandate` already follows on the client side. This runs AFTER
 * `createPurchaseIntent`, and on the saved-card path the money moved inside that call; letting
 * a transient failure of the second internal hop propagate to the action's catch boundary would
 * discard a successful purchase, report it as `saved_card_error`, and never render a receipt for
 * a wallet the webhook is about to credit. So the network arms degrade to `failed` and the
 * receipt's warning does the telling.
 */
async function resolveMandateOutcome(
  wallet: CreditWallet,
  lowBalanceMode: z.infer<typeof lowBalanceModeSchema>,
  paymentMethodSource: PaymentMethodSource,
  clientRequestId: string,
  actorUserId: string
): Promise<MandateOutcome> {
  const cardBacked = isCardBackedLowBalanceMode(lowBalanceMode);
  if (!cardBacked) {
    return { outcome: 'not_required' };
  }
  if (wallet.mandateStatus === 'active' && paymentMethodSource === 'saved_card') {
    return { outcome: 'captured' };
  }
  try {
    if (paymentMethodSource === 'new_card') {
      const { clientSecret, setupIntentId } = await createMandateSetupIntent(
        wallet.id,
        actorUserId
      );
      return { outcome: 'requires_action', clientSecret, setupIntentId };
    }
    const result = await confirmSavedCardMandate(wallet.id, clientRequestId, actorUserId);
    if (result.status === 'requires_action' && result.clientSecret !== null) {
      // The api confirms this mandate against the STORED card server-side and never returns an
      // id — `handleNextAction` needs only the secret, so there is nothing to bind. Stated null.
      return { outcome: 'requires_action', clientSecret: result.clientSecret, setupIntentId: null };
    }
    return result.status === 'succeeded' ? { outcome: 'captured' } : { outcome: 'failed' };
  } catch (error) {
    log.warn('Mandate capture failed — the top-up itself is unaffected', {
      walletId: wallet.id,
      lowBalanceMode,
      paymentMethodSource,
      error: error instanceof Error ? error.message : String(error),
    });
    return { outcome: 'failed' };
  }
}

/**
 * Recognise the two api failures the buyer can ACT on, and return `null` for everything else
 * (which the catch boundary then reports as a generic fault). A card DECLINE is a user outcome,
 * not a system fault: it gets its own arm — and its own copy — so the buyer learns their card
 * was refused instead of being told to "try again".
 */
function mapPurchaseFailure(
  error: unknown
): Extract<StartPurchaseResult, { ok: false }> | undefined {
  if (!(error instanceof CreditApiError)) return undefined;
  if (error.body?.outcome === 'declined') {
    const declineCode = error.body.code;
    return { ok: false, error: 'card_declined', ...(declineCode ? { declineCode } : {}) };
  }
  if (error.body?.error === 'no_saved_card') {
    return { ok: false, error: 'no_saved_card' };
  }
  if (error.status === 409 && error.body?.error === 'tax_changed') {
    return { ok: false, error: 'tax_changed' };
  }
  if (error.status === 422 && error.body?.error === 'no_tax_rule') {
    return { ok: false, error: 'tax_unavailable' };
  }
  return undefined;
}

/** The preference a purchase writes: none for a `keep` (pure top-up) purchase. */
function purchaseConfigToPersist(
  input: z.infer<typeof startPurchaseSchema>
): z.infer<typeof configSchema> | undefined {
  return input.lowBalance === 'keep' ? undefined : input.config;
}

/**
 * Persist the purchase's low-balance preference, if it has one. `refused` is BAL-523's
 * live-session disarm refusal, returned before any charge is made. Exempt from BAL-524's
 * card-presence guard because this same operation establishes the card (see the call site in
 * `startPurchaseAction`).
 */
async function persistPurchaseConfig(
  wallet: CreditWallet,
  config: z.infer<typeof configSchema> | undefined,
  companyId: string
): Promise<'persisted' | 'refused'> {
  if (config === undefined) {
    return 'persisted';
  }
  const outcome = await persistLowBalanceConfig(
    wallet,
    config,
    companyId,
    'card_is_established_by_this_same_operation'
  );
  return outcome === 'refused_live_session' ? 'refused' : 'persisted';
}

/**
 * The mandate result for a purchase. A `persist` purchase follows {@link resolveMandateOutcome}
 * for the mode it writes.
 *
 * A `keep` purchase (no config) writes no preference and is `not_required` — with ONE exception:
 * a NEW card on a wallet whose card-backed mode has an ACTIVE mandate (`isWalletMandateActive`,
 * the same predicate the booking gate reads). The purchase webhook
 * (`applySavedCardDisplay`) clears a mandate whose card has changed, so without a fresh consent
 * the standing mode would go inert and anything relying on it (a booking whose shortfall assumed
 * the mandate covers it, teammates' sessions) would be refused. That arm re-arms the EXISTING
 * mode on the new card: it opens a SetupIntent the browser confirms against the card just
 * charged, the consent step, and still writes no config. Every other `keep` purchase — a saved
 * card (the mandate already belongs to it), no active mandate, or a non-card-backed mode — has
 * nothing to re-arm.
 */
async function resolvePurchaseMandate(
  wallet: CreditWallet,
  config: z.infer<typeof configSchema> | undefined,
  paymentMethodSource: PaymentMethodSource,
  clientRequestId: string,
  actorUserId: string
): Promise<MandateOutcome> {
  if (config === undefined) {
    const rearmsExistingMandate =
      paymentMethodSource === 'new_card' &&
      isWalletMandateActive(wallet) &&
      isCardBackedLowBalanceMode(wallet.lowBalanceMode);
    if (!rearmsExistingMandate) {
      return { outcome: 'not_required' };
    }
    return resolveMandateOutcome(
      wallet,
      wallet.lowBalanceMode,
      paymentMethodSource,
      clientRequestId,
      actorUserId
    );
  }
  return resolveMandateOutcome(
    wallet,
    config.lowBalanceMode,
    paymentMethodSource,
    clientRequestId,
    actorUserId
  );
}

/**
 * A NEW card would replace the one on file while a consultation is live on it — the same swap
 * `startCardCaptureAction` refuses. A first card (nothing stored) is never refused, and the
 * session read is skipped unless both other conditions hold.
 */
async function refusesLiveCardSwap(
  wallet: CreditWallet,
  paymentMethodSource: PaymentMethodSource
): Promise<boolean> {
  if (paymentMethodSource !== 'new_card' || wallet.stripePaymentMethodId === null) {
    return false;
  }
  return creditSessionsRepository.hasActiveSessionForWallet(wallet.id);
}

/** The success result for a started purchase; only a non-`complete` outcome carries a client secret. */
function purchaseStarted(
  purchase: Awaited<ReturnType<typeof createPurchaseIntent>>,
  mandate: MandateOutcome,
  walletId: string
): StartPurchaseResult {
  if (purchase.outcome === 'complete') {
    return {
      ok: true,
      outcome: 'complete',
      paymentIntentId: purchase.paymentIntentId,
      mandate,
      walletId,
    };
  }
  return {
    ok: true,
    outcome: purchase.outcome,
    clientSecret: purchase.clientSecret,
    paymentIntentId: purchase.paymentIntentId,
    mandate,
    walletId,
  };
}

/**
 * The result for a purchase that threw. A decline and a tax refusal are USER outcomes (warn, and
 * nothing was charged for the tax ones); everything else is logged as a fault.
 */
function purchaseFailureResult(
  error: unknown,
  input: z.infer<typeof startPurchaseSchema>
): Extract<StartPurchaseResult, { ok: false }> {
  const mapped = mapPurchaseFailure(error);
  if (mapped?.error === 'card_declined') {
    // A decline is a USER outcome, not a system fault — warn, not error.
    log.warn('Top-up card declined', {
      amountMinor: input.amountMinor,
      paymentMethodSource: input.paymentMethodSource,
      declineCode: mapped.declineCode,
    });
    return mapped;
  }
  if (mapped?.error === 'tax_changed' || mapped?.error === 'tax_unavailable') {
    // The api refused BEFORE calling Stripe — a user outcome (the rule moved, or none covers the
    // company), not a system fault. Nothing was charged.
    log.warn('Top-up refused on tax', {
      amountMinor: input.amountMinor,
      expectedTaxMinor: input.expectedTaxMinor,
      reason: mapped.error,
    });
    return mapped;
  }
  log.error('Top-up purchase intent creation failed', {
    amountMinor: input.amountMinor,
    hasPromo: Boolean(input.promoCode),
    paymentMethodSource: input.paymentMethodSource,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  if (mapped?.error === 'no_saved_card') {
    return mapped;
  }
  // ⚠ R14: the saved-card branch must NOT reuse the new-card "no charge was made" copy —
  // on that path the charge is attempted inside the call above.
  return {
    ok: false,
    error: input.paymentMethodSource === 'saved_card' ? 'saved_card_error' : 'stripe_error',
  };
}

/**
 * Start a card top-up: gate MANAGE_BILLING, resolve the wallet, persist low-balance config
 * (unless `lowBalance: 'keep'`, a pure top-up that writes no config, so
 * `settlement_outstanding` cannot arise, and attempts no mandate beyond re-arming an existing one
 * on a new card — see {@link resolvePurchaseMandate}), then charge. `new_card` creates the on-session
 * PaymentIntent (deferred flow) and returns its `clientSecret` for the client to confirm with Stripe.js; `saved_card` has the api create AND
 * confirm the PaymentIntent against the wallet's stored payment method, so the browser only runs
 * 3DS if asked. The wallet is credited by the shipped BAL-382 webhook — this NEVER writes the
 * ledger. `clientRequestId` (stable per configuration, and REGENERATED when the payment-method
 * source changes) keys Stripe idempotency, so a double-submit returns the same PI while a card
 * swap never reuses a key against different PI params.
 */
export async function startPurchaseAction(
  rawInput: StartPurchaseInput
): Promise<StartPurchaseResult> {
  const parsed = startPurchaseSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, error: 'invalid_input' };
  }
  const input = parsed.data;

  try {
    const actor = await requireBillingActor('startPurchaseAction');
    if (actor === null) {
      return { ok: false, error: 'unauthorized' };
    }

    const wallet = await ensureWallet(actor.companyId);

    if (await refusesLiveCardSwap(wallet, input.paymentMethodSource)) {
      log.warn('Card swap refused on purchase — consultation live on the stored card', {
        walletId: wallet.id,
        companyId: actor.companyId,
      });
      return { ok: false, error: 'card_change_refused' };
    }

    // Config is a preference — persist it regardless of payment outcome. A `keep` purchase has no
    // config to persist (see `startPurchaseSchema`), so it skips this block entirely: the
    // wallet's low-balance setting is left exactly as it was.
    //
    // ⚠ TWO GUARDS, ONE CALL. This call site is EXEMPT from BAL-524's card-presence guard (the
    // third argument, below) and SUBJECT to BAL-523's live-session disarm guard (the
    // `refused_live_session` arm, below that). They are different predicates on different halves
    // of the write, and the exemption is deliberately not a blanket one — see
    // `persistLowBalanceConfig`'s docblock. BAL-523's guard is safe here for the reason BAL-524's
    // was not: a brand-new wallet defaults to `notify_only`, so a FIRST purchase performs no
    // disarm transition and is never refused; only a mid-consultation flip OUT of a card-backed
    // mode is, and that returns BEFORE `createPurchaseIntent`, so no charge is made and the buyer
    // can leave the picker alone and press Pay again.
    //
    // D3 EXEMPTION — the ONLY one, and from the CARD guard only. FIX ROUND (security MEDIUM-1 /
    // review WARNING) — stated
    // honestly: this is an INTENT to establish the card, not a guarantee that it will exist.
    // The config write below commits UNCONDITIONALLY, before `createPurchaseIntent` even runs
    // and regardless of its outcome. If the buyer abandons the Payment Element, closes the tab
    // during 3DS, or the card declines, this write still landed — the wallet is left at a
    // card-backed mode with `stripe_payment_method_id IS NULL`, PERMANENTLY. Nothing sweeps it:
    // `clearSavedCardAndReconcileMode` only reconciles on card REMOVAL, which cannot fire when
    // there was never a card, and `TopUpComposer.tsx` re-seeds the next composer visit from that
    // same stated mode — an abandoned purchase is self-REINFORCING, not self-healing.
    //
    // This is INERT today, not a live money hole: every unattended charge gates on
    // `isWalletMandateActive` (`@balo/shared/credit`, `settlement.ts:46`), a conjunction of an
    // ACTIVE mandate AND a payment method — a card-backed mode with no card and no mandate fires
    // nothing. ⚠ It is not PERMANENTLY inert, though: a LATER "Add card" in Settings
    // (`startCardCaptureAction` → Stripe `setup_intent.succeeded` → `applyMandate`) arms an
    // active mandate on this same wallet directly, at which point the standing card-backed mode
    // set here goes LIVE — without anyone ever pressing Save on the low-balance control itself.
    //
    // So BAL-524 constrains one DIRECTION OF WRITE (a mode write must prove a card, unless
    // exempted), never the CONTENTS OF THE TABLE — this exemption is exactly why a card-backed
    // mode with no card can still exist after BAL-524, deliberately, on the purchase path.
    const configToPersist = purchaseConfigToPersist(input);
    if ((await persistPurchaseConfig(wallet, configToPersist, actor.companyId)) === 'refused') {
      return { ok: false, error: 'settlement_outstanding' };
    }

    const purchase = await createPurchaseIntent({
      walletId: wallet.id,
      // The charge is in AUD at face value — the card network converts to the local currency
      // (the "≈ US$…" honest estimate); the wallet is credited exactly the chosen AUD amount.
      presentmentCurrency: 'aud',
      presentmentAmountMinor: input.amountMinor,
      expectedTaxMinor: input.expectedTaxMinor,
      initiatingMemberId: actor.userId,
      clientRequestId: input.clientRequestId,
      promoCode: input.promoCode,
      paymentMethodSource: input.paymentMethodSource,
    });

    // Never throws (see its docblock): on the saved-card path the money has already moved above,
    // so a mandate hiccup degrades to `{ outcome: 'failed' }` rather than discarding a completed
    // purchase at the catch boundary below.
    const mandate = await resolvePurchaseMandate(
      wallet,
      configToPersist,
      input.paymentMethodSource,
      input.clientRequestId,
      actor.userId
    );

    return purchaseStarted(purchase, mandate, wallet.id);
  } catch (error) {
    return purchaseFailureResult(error, input);
  }
}

/**
 * Bound the polled PaymentIntent id before it reaches the key derivation. Stripe ids are short
 * opaque `pi_…` strings; anything outside 1..255 chars is structurally invalid and never worth
 * a DB round-trip.
 */
const paymentIntentIdSchema = z.string().min(1).max(255);

/**
 * READ-ONLY: has the webhook credited this purchase to the ACTOR'S OWN wallet yet, and what is
 * that wallet's real balance? Polled by the receipt (`use-topup-credit-poll`).
 *
 * ⚠ THIS EXISTS BECAUSE THE RECEIPT USED TO ASSERT A BALANCE IT NEVER READ. It computed
 * `previous + amount + promo` client-side, so a purchase the webhook never credited rendered
 * "Your balance is now A$1,000.00" beside a top-bar chip reading A$0.00. Nothing on the client
 * ever asked the wallet. This is that question — and its answer is always a READ, never
 * arithmetic. The webhook stays the only writer (BAL-382); this writes nothing.
 *
 * ⚠⚠ `findByCompanyId`, NEVER `ensureForCompany`. A POLLED READ MUST NOT MINT A WALLET ROW.
 * `ensureForCompany` is a write, it runs up to ~13 times per receipt, and a company that never
 * bought anything would end up with a wallet conjured by a status check. Absence is a legitimate
 * answer here (`pending`, balance 0) precisely because the purchase path provisions the row.
 *
 * ⚠⚠ THE IDOR GUARD IS `entry.walletId === wallet.id`. The ledger key is
 * `manual_purchase:{paymentIntentId}` — derived entirely from a value the caller supplies, so it
 * is GUESSABLE. Answering "that key exists" for a key that resolves to somebody else's wallet
 * would confirm another company's purchase to whoever can reach this action. The answer is
 * scoped to the actor's own wallet, and a foreign entry is reported to nobody: it reads exactly
 * like the entry not existing.
 *
 * Auth is `requireBillingActor()` → `requireOnboardedUser()` (the fail-closed sibling), so this
 * needs no `READ_ONLY_ALLOWLIST` entry — that invariant only catches bare `requireUser()`.
 */
const promoCodeIdSchema = z.uuid();

/**
 * Whether the promo grant is in the ledger — the same question asked of the GRANT's own key,
 * `promo:{walletId}:{promoCodeId}`, inherently scoped to the actor's wallet because the wallet
 * id is half the key. `null` = no promo asked about; a malformed id is answered `false`, not an
 * error — the receipt then simply doesn't claim a bonus it cannot prove.
 */
async function resolvePromoGranted(
  walletId: string,
  promoCodeId: string | null | undefined
): Promise<boolean | null> {
  if (promoCodeId === null || promoCodeId === undefined) {
    return null;
  }
  const parsedPromoId = promoCodeIdSchema.safeParse(promoCodeId);
  if (!parsedPromoId.success) {
    return false;
  }
  const grant = await creditLedgerRepository.findByIdempotencyKey(
    deriveIdempotencyKey({ reason: 'promo', walletId, promoCodeId: parsedPromoId.data })
  );
  return grant !== undefined;
}

/**
 * Where the wallet's off-session mandate stands, for the booking surface's "wait until it is
 * ACTIVE" poll. `active` is `isWalletMandateActive` (the webhook-written state, never the
 * client's return); `failed` is a terminal setup failure; every other state, and an absent
 * wallet row, is `pending`. `findByCompanyId`, never `ensureWallet`: a polled read must not mint
 * a wallet. Carries no card facts and no Stripe ids.
 */
export async function getWalletMandateStatusAction(): Promise<WalletMandateStatusResult> {
  try {
    const actor = await requireBillingActor('getWalletMandateStatusAction');
    if (actor === null) {
      return { status: 'unauthorized' };
    }
    const wallet = await creditWalletsRepository.findByCompanyId(actor.companyId);
    if (wallet === undefined) {
      return { status: 'pending' };
    }
    if (isWalletMandateActive(wallet)) {
      return { status: 'active' };
    }
    return { status: wallet.mandateStatus === 'failed' ? 'failed' : 'pending' };
  } catch (error) {
    log.error('Wallet mandate status read failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { status: 'error' };
  }
}

export async function getTopUpCreditStatusAction(
  paymentIntentId: string,
  promoCodeId?: string | null
): Promise<TopUpCreditStatusResult> {
  const parsed = paymentIntentIdSchema.safeParse(paymentIntentId);
  if (!parsed.success) {
    return { status: 'error' };
  }

  try {
    // BAL-528: a billing READ. The skill permits reading billing state under impersonation
    // (references/webhooks-sessions.md:292-297), and this action writes nothing —
    // `findByCompanyId`, never `ensureForCompany` (see this action's own docblock). Polled ~13×
    // per receipt.
    const actor = await requireBillingActor(
      'getTopUpCreditStatusAction',
      'billing_read_permitted_under_impersonation'
    );
    if (actor === null) {
      return { status: 'unauthorized' };
    }

    const wallet = await creditWalletsRepository.findByCompanyId(actor.companyId);
    if (wallet === undefined) {
      // No row yet ⇒ nothing has been credited to this company, and its balance genuinely is 0.
      return { status: 'pending', balanceMinor: 0 };
    }

    const entry = await creditLedgerRepository.findByIdempotencyKey(
      deriveIdempotencyKey({ reason: 'manual_purchase', paymentIntentId: parsed.data })
    );
    const credited = entry?.walletId === wallet.id;

    if (entry !== undefined && !credited) {
      // Someone asked about a PaymentIntent whose credit landed on a DIFFERENT wallet. Benign
      // in the normal flow (nothing hands the browser a foreign id), so warn rather than error —
      // but never silent: this is the one signal that the guessable key is being guessed at.
      log.warn('Top-up credit status asked about a PaymentIntent from another wallet', {
        companyId: actor.companyId,
        walletId: wallet.id,
      });
    }

    if (!credited) {
      return { status: 'pending', balanceMinor: wallet.balanceMinor };
    }

    // ⚠ ALWAYS THE WALLET'S OWN `balanceMinor`, NEVER A SUM. The promo grant commits in the SAME
    // webhook transaction as the base credit, so once the purchase key is visible this balance
    // already includes any bonus — and it is still right when the promo was SKIPPED at
    // settlement, which a sum would not be.
    //
    return {
      status: 'credited',
      balanceMinor: wallet.balanceMinor,
      promoGranted: await resolvePromoGranted(wallet.id, promoCodeId),
      mandateActive: isWalletMandateActive(wallet),
    };
  } catch (error) {
    log.error('Top-up credit status read failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { status: 'error' };
  }
}

/**
 * Validate an unadvertised promo code (Apply-time, READ-ONLY). Gated MANAGE_BILLING. Returns
 * the bonus grant on success, or the specific reason it cannot be applied so the UI can show
 * a per-reason line. The authoritative grant happens ONLY on successful payment (webhook) —
 * this never credits anything.
 */
export async function validatePromoAction(code: string): Promise<ValidatePromoResult> {
  try {
    // BAL-528: a billing READ. `promoRedemptionsRepository.validate` is a SELECT; the
    // authoritative grant happens only in the settlement webhook.
    const actor = await requireBillingActor(
      'validatePromoAction',
      'billing_read_permitted_under_impersonation'
    );
    if (actor === null) {
      return { ok: false, reason: 'unauthorized' };
    }

    // Bound the raw string before the repo lookup (an over-long/empty code is structurally
    // invalid, not a DB miss) — same 1..64 bound the purchase schema applies.
    const parsedCode = promoCodeSchema.safeParse(code);
    if (!parsedCode.success) {
      return { ok: false, reason: 'invalid' };
    }

    const validation = await promoRedemptionsRepository.validate({
      code: parsedCode.data,
      companyId: actor.companyId,
      now: new Date(),
    });
    if (validation.ok) {
      // `promoCodeId` rides along so the RECEIPT can later ask whether the grant actually
      // landed — the grant's ledger key is `promo:{walletId}:{promoCodeId}`, keyed on the
      // promo's UUID, and the settlement webhook can legitimately SKIP the grant
      // (re-validation fails: expired or cap-exhausted between Apply and charge). Holding the
      // id authorises nothing; the status action still scopes every answer to the actor's
      // own wallet.
      return { ok: true, grantMinor: validation.grantMinor, promoCodeId: validation.promoCodeId };
    }
    return { ok: false, reason: validation.reason };
  } catch (error) {
    log.error('Promo validation failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, reason: 'error' };
  }
}

/**
 * Persist the low-balance mode + auto-top-up bounds standalone (the billing-settings picker's
 * Save). Gated MANAGE_BILLING.
 *
 * ⚠ BAL-524 — A CARD-BACKED MODE REQUIRES A CARD ON FILE, and this is where the client hears
 * about it. The refusal is enforced TWICE, deliberately, and the two are not redundant:
 *   · here, from the wallet already in hand, so the client gets a specific error naming the
 *     control that fixes it rather than a generic failure; and
 *   · inside `creditWalletsRepository.updateConfig`, as a conditional WHERE — the write is the
 *     real invariant, because this read and that write are not one transaction and a concurrent
 *     `clearSavedCardAndReconcileMode` (the Remove button, or Stripe's `payment_method.detached`)
 *     can land between them.
 * The card-presence test is necessarily spelled twice (once in TypeScript, once in SQL — SQL
 * cannot call a TS predicate). The MODE half has exactly one definition,
 * `isCardBackedLowBalanceMode` in `@balo/shared/credit`, which the card-removal reconcile reads
 * too. The CARD half (R4, external review) has exactly one definition too —
 * `isAbsentPaymentMethodId`, same module — so this guard and `updateConfig`'s conditional `WHERE`
 * can never disagree about what "no card" means (a stored `''` could otherwise pass a bare
 * `=== null` here while SQL's `isNotNull(...)` WHERE vouched for that same row forever after).
 *
 * The bar is CARD PRESENCE (`stripe_payment_method_id`), never `mandate_status === 'active'`:
 * `armSavedCardMandateAction` exists to move a pending mandate to active during THIS SAME Save,
 * so refusing the mode for a not-yet-active mandate would refuse the thing being armed. And never
 * `stripe_customer_id`, which deliberately SURVIVES a card clear (`clearSavedCard`).
 *
 * ⚠ BAL-523 (FIX ROUND 1 F3 / FIX ROUND 2 R4) — A SECOND, INDEPENDENT REFUSAL lives on this same
 * Save: a save that moves the mode OUT of a card-backed value while a session is live on the
 * wallet is refused as `settlement_outstanding`. The guard itself is in `persistLowBalanceConfig`
 * (R4 moved it to the chokepoint, because `startPurchaseAction` is a second caller and bypassed
 * it entirely); this function only MAPS its refusal onto `SaveConfigResult`. See that helper's
 * docblock for the reasoning and for the three things the guard must never refuse.
 *
 * ⚠ THE TWO REFUSALS CANNOT BOTH FIRE ON ONE SAVE, so the order they are written in below is not
 * a policy choice: BAL-524's arm needs a CARD-BACKED target mode, BAL-523's needs a `notify_only`
 * target mode, and `notify_only` is not card-backed. (A wallet can certainly be in both hazardous
 * STATES at once — no card AND a live session — but a single Save names exactly one target mode,
 * and that mode selects which arm is even reachable.) The card guard is written first only
 * because it is the cheaper check: it reads the wallet already in hand, while the disarm guard
 * costs a `hasActiveSessionForWallet` round trip.
 */
export async function saveLowBalanceConfigAction(
  rawInput: z.infer<typeof configSchema>
): Promise<SaveConfigResult> {
  const parsed = configSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, error: 'invalid_input' };
  }

  try {
    const actor = await requireBillingActor('saveLowBalanceConfigAction');
    if (actor === null) {
      return { ok: false, error: 'unauthorized' };
    }

    // Same provisioning rule as the purchase path — saving a preference must not depend on a
    // row that only a money event would otherwise create. (A cardless company that lands on the
    // refusal below keeps the row `ensureForCompany` just minted: idempotent, and exactly the
    // row a `notify_only` save would have created anyway.)
    const wallet = await ensureWallet(actor.companyId);

    if (
      isCardBackedLowBalanceMode(parsed.data.lowBalanceMode) &&
      isAbsentPaymentMethodId(wallet.stripePaymentMethodId)
    ) {
      return refuseCardBackedModeWithoutCard({
        walletId: wallet.id,
        companyId: actor.companyId,
        lowBalanceMode: parsed.data.lowBalanceMode,
        refusedBy: 'action_guard',
      });
    }

    // Both remaining refusals come back through the ONE chokepoint (BAL-523's R4 moved the
    // live-session disarm guard into it, so `startPurchaseAction` — the in-call top-up composer,
    // which renders the same mode picker — cannot bypass it). These arms MAP the shared outcome;
    // neither is the guard itself.
    const outcome = await persistLowBalanceConfig(wallet, parsed.data, actor.companyId);
    if (outcome === 'refused_live_session') {
      return { ok: false, error: 'settlement_outstanding' };
    }
    if (outcome === 'refused_no_card_on_file') {
      // The write's own guard refused: the card went away between the read above and this
      // statement. 0 rows affected — surfaced, never reported as a successful save.
      return refuseCardBackedModeWithoutCard({
        walletId: wallet.id,
        companyId: actor.companyId,
        lowBalanceMode: parsed.data.lowBalanceMode,
        refusedBy: 'atomic_write',
      });
    }
    return { ok: true };
  } catch (error) {
    log.error('Low-balance config save failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: 'invalid_input' };
  }
}

// ── BAL-516: billing-settings-only actions (Save-time mandate arm, Add/Change, Remove) ──────

const armMandateSchema = z.object({ clientRequestId: z.uuid() });

/** Outcome of arming the mandate against the wallet's ALREADY-STORED card, from Save. */
export type ArmSavedCardMandateResult =
  | { ok: true; outcome: 'captured' }
  | { ok: true; outcome: 'requires_action'; clientSecret: string }
  | { ok: false; error: 'unauthorized' | 'invalid_input' | 'no_saved_card' | 'failed' };

/**
 * Settings-only Save-time step (design "Arming the mandate from Save" — the invariant's home):
 * when the picker's outgoing selection is card-backed and the stored card's mandate is not yet
 * `active`, Save also captures the mandate against the card ALREADY on file — never a new card
 * entry. `requireBillingActor` → `findByCompanyId` (**never `ensureWallet`** — arming needs an
 * existing card, which needs an existing wallet). `mandateStatus === 'active'` short-circuits
 * `captured` (same rule `resolveMandateOutcome`'s saved-card arm follows mid-purchase) so a
 * client who already armed the mandate never re-opens a SetupIntent. `clientRequestId` is minted
 * CLIENT-side (fresh per Save attempt, fresh per Retry) so a replayed/retried POST reuses the
 * same Stripe idempotency key inside `confirmSavedCardMandate` instead of minting duplicates.
 */
export async function armSavedCardMandateAction(
  rawInput: z.infer<typeof armMandateSchema>
): Promise<ArmSavedCardMandateResult> {
  const parsed = armMandateSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, error: 'invalid_input' };
  }

  let companyId: string | undefined;
  try {
    const actor = await requireBillingActor('armSavedCardMandateAction');
    if (actor === null) {
      return { ok: false, error: 'unauthorized' };
    }
    companyId = actor.companyId;

    const wallet = await creditWalletsRepository.findByCompanyId(actor.companyId);
    // R4 (external review, BAL-524) — DELIBERATELY NOT `isAbsentPaymentMethodId` here. That
    // predicate is the WRITE-invariant's shared definition (this file's `saveLowBalanceConfigAction`
    // above, and `creditWalletsRepository.updateConfig`'s conditional `WHERE`): it exists so a
    // stored `''` can never pass a lenient TS guard and then be vouched for by SQL's
    // `isNotNull(...)` on every later write. This check answers a DIFFERENT question — "is there
    // a stored card to arm a mandate against right now" — and it never WRITES
    // `stripe_payment_method_id`, so there is no SQL `WHERE` downstream for a bare `=== null` to
    // fall out of step with. A stray `''` here (unreachable today — no shipped caller sends one,
    // per `isAbsentPaymentMethodId`'s own docblock) would still fail SAFE: `confirmSavedCardMandate`
    // below would reject it at Stripe, caught by this function's own try/catch, surfacing
    // `error: 'failed'` instead of the friendlier `no_saved_card` — a worse message, never a
    // wrong mandate arm or a bypassed guard. Reusing the write predicate here would couple two
    // call sites that check the same columns for unrelated reasons, for a case that cannot
    // currently occur; left as `=== null` on purpose, not by oversight.
    if (wallet?.stripeCustomerId == null || wallet.stripePaymentMethodId === null) {
      return { ok: false, error: 'no_saved_card' };
    }

    if (wallet.mandateStatus === 'active') {
      return { ok: true, outcome: 'captured' };
    }

    const result = await confirmSavedCardMandate(
      wallet.id,
      parsed.data.clientRequestId,
      actor.userId
    );
    if (result.status === 'succeeded') {
      return { ok: true, outcome: 'captured' };
    }
    if (result.status === 'requires_action' && result.clientSecret !== null) {
      return { ok: true, outcome: 'requires_action', clientSecret: result.clientSecret };
    }
    return { ok: false, error: 'failed' };
  } catch (error) {
    // FIX ROUND (security LOW) — `companyId` (never card facts, never a Stripe id) so the one
    // window that genuinely needs fast forensics is namable from THIS log line alone.
    log.error('Save-time mandate arm failed', {
      companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: 'failed' };
  }
}

/** Outcome of starting the settings Add/Change card capture panel. */
export type StartCardCaptureResult =
  | { ok: true; clientSecret: string; setupIntentId: string; publishableKey: string }
  | { ok: false; error: 'unauthorized' | 'unconfigured' | 'settlement_outstanding' | 'error' };

/**
 * Start the settings Add/Change card capture panel: open a fresh off-session mandate
 * SetupIntent for a card the client is about to enter. Zero-arg — this never carries a
 * client-supplied wallet id. `ensureWallet` (not `findByCompanyId`) — a company that never held
 * credit can add a card FIRST (the design's empty-state flow); `ensureForCompany` is race-safe
 * and this is a deliberate user act, the same provisioning rule `saveLowBalanceConfigAction`
 * follows. Deliberately NO `mandateStatus === 'active'` short-circuit: unlike the Save-time arm
 * above, "Change" must open a fresh SetupIntent even over an already-active mandate.
 *
 * FIX ROUND 2 (security MEDIUM — NEW-1) — refuses a card **CHANGE** while the wallet has a live
 * overdraft-grace session, the same `hasActiveSessionForWallet` guard `detachSavedCard` already
 * runs (`apps/api`'s `mandate.ts`), reused rather than reinvented. Without this, F6's removal
 * guard was symmetric only in one direction: a client on `keep_going`/`auto_topup` who burns the
 * 30-minute overdraft grace could not REMOVE the card mid-session, but could still PRESS CHANGE
 * in a second tab and swap in a card that passes a $0 SetupIntent verification but declines on
 * the real off-session settlement charge — `settleOverdraft` re-reads the wallet at session end
 * and charges whatever card is on the row THEN, so the swap has the same economics as the closed
 * removal exploit.
 *
 * Two deliberate asymmetries with the removal guard, do not "fix" these:
 *  - A first **Add** (`stripePaymentMethodId === null`) is NEVER blocked — a client with no card
 *    on file is not evading anything, and blocking it would make the empty-state Add flow
 *    unusable the moment a session is live.
 *  - This is NOT gated on `hasOpenReceivable`, unlike removal. Adding or replacing a card is
 *    exactly how a client with an open receivable REMEDIATES it (there is no other in-product
 *    path — see `SETTLEMENT_OUTSTANDING_MESSAGE`'s docblock); blocking Change on an open
 *    receivable would strand such a client permanently.
 */
export async function startCardCaptureAction(): Promise<StartCardCaptureResult> {
  let companyId: string | undefined;
  try {
    const actor = await requireBillingActor('startCardCaptureAction');
    if (actor === null) {
      return { ok: false, error: 'unauthorized' };
    }
    companyId = actor.companyId;

    const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
    if (!publishableKey) {
      return { ok: false, error: 'unconfigured' };
    }

    const wallet = await ensureWallet(actor.companyId);

    if (wallet.stripePaymentMethodId !== null) {
      const activeSession = await creditSessionsRepository.hasActiveSessionForWallet(wallet.id);
      if (activeSession) {
        log.warn('Card change refused — settlement outstanding on the wallet', {
          walletId: wallet.id,
          companyId,
        });
        return { ok: false, error: 'settlement_outstanding' };
      }
    }

    // FIX ROUND 2 (F-F) — unlike `startContinueToMandate` (redeem), this does NOT fail closed
    // when `setupIntentId` is missing from this (unvalidated `as T`-cast) response. A deliberate
    // divergence, not an oversight.
    //
    // What actually happens in that degraded case: `rememberSetupIntent` no-ops on a non-string,
    // so no binding is written; the 3DS return then arrives UNBOUND and the redirect hook is
    // correctly inert. The card IS still saved — `setup_intent.succeeded` remains the sole writer
    // of mandate state — but the client sees no acknowledgement until the next server render.
    //
    // ⚠ Do NOT justify this with the `syncing` sync-poll fallback: that path is unreachable here.
    // Without a binding the hook never calls `enterSyncing()`, so `phase` never becomes
    // `'syncing'` and the poll effect returns at its first line. The real trade is: a silently
    // unacknowledged capture (recoverable — the card is on file) beats refusing a capture the
    // client can otherwise complete. Redeem refuses instead because it has no equivalent
    // next-render surface to recover on.
    const { clientSecret, setupIntentId } = await createMandateSetupIntent(wallet.id, actor.userId);
    return { ok: true, clientSecret, setupIntentId, publishableKey };
  } catch (error) {
    // FIX ROUND (security LOW) — see `armSavedCardMandateAction`'s catch for why `companyId` and
    // nothing card-shaped belongs here.
    log.error('Start card capture failed', {
      companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: 'error' };
  }
}

/** Outcome of removing the wallet's saved card (BAL-516). */
export type RemoveSavedCardResult =
  | { ok: true; lowBalanceMode: LowBalanceMode; modeReconciled: boolean }
  | { ok: false; error: 'unauthorized' | 'no_wallet' | 'settlement_outstanding' | 'error' }
  /**
   * BAL-474 owner ruling D10.6 — the card is backing upcoming bookings the credit does not cover.
   * The figures are the api's (`reserved − available`, and how many consultations); the company
   * name is read here, server-side, because the dialog's copy names it. `null` ⇒ the name read
   * failed and the dialog says "your team's".
   */
  | {
      ok: false;
      error: 'upcoming_bookings_uncovered';
      topUpNeededMinor: number;
      reservedBookingCount: number;
      companyName: string | null;
    };

/** A figure the api sent that the dialog may quote: a positive whole number. */
function isPositiveWholeNumber(value: number | undefined): value is number {
  return value !== undefined && Number.isInteger(value) && value > 0;
}

/**
 * BAL-474 D10.6 — map the api's 409 `upcoming_bookings_uncovered` to its own result arm, or `null`
 * when the error is anything else. A refusal is expected and user-actionable, so it is a warn, not
 * an error. A body missing either figure is a contract break and also answers `null`, so it falls
 * through to the generic error rather than render a made-up figure.
 */
async function mapUncoveredBookingsRefusal(
  error: unknown,
  walletId: string | undefined,
  companyId: string | undefined
): Promise<RemoveSavedCardResult | null> {
  if (!(error instanceof CreditApiError) || error.body?.error !== 'upcoming_bookings_uncovered') {
    return null;
  }
  const { topUpNeededMinor, reservedBookingCount } = error.body;
  if (
    companyId === undefined ||
    !isPositiveWholeNumber(topUpNeededMinor) ||
    !isPositiveWholeNumber(reservedBookingCount)
  ) {
    return null;
  }
  log.warn('Saved card removal refused — upcoming bookings are not covered by the balance', {
    walletId,
    companyId,
    topUpNeededMinor,
    reservedBookingCount,
  });
  return {
    ok: false,
    error: 'upcoming_bookings_uncovered',
    topUpNeededMinor,
    reservedBookingCount,
    companyName: await readCompanyNameSoft(companyId),
  };
}

/**
 * The company's display name for the D10.6 refusal copy. Fail-soft: a failed read must never turn
 * a determined refusal into a generic error, so it degrades to `null` (the dialog then says
 * "your team's").
 */
async function readCompanyNameSoft(companyId: string): Promise<string | null> {
  try {
    const company = await companiesRepository.findNameById(companyId);
    return company?.name ?? null;
  } catch (error) {
    log.warn('Saved card removal refusal — company name read failed, using the neutral label', {
      companyId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * Remove the wallet's saved card: detach at Stripe, clear locally, and reconcile a card-backed
 * low-balance mode to `notify_only` — all inside ONE transaction on the `apps/api` side
 * (`detachSavedCard` → `clearSavedCardAndReconcileMode`). Zero-arg — takes NO client-supplied
 * ids; the wallet is resolved from the SESSION's company (`requireBillingActor` →
 * `findByCompanyId`), never from anything the browser sends. **Never `ensureWallet`** — removal
 * must not mint a wallet. Returns the EFFECTIVE `lowBalanceMode` the transaction committed, so
 * the settings UI repaints from server truth, not local optimism.
 *
 * FIX ROUND (security MEDIUM) — `detachSavedCard` now refuses (409 `settlement_outstanding`)
 * when the wallet has a live overdraft-grace session or an open receivable, so a client cannot
 * pull their card mid-consultation to dodge an already-incurred debt. That refusal surfaces here
 * as its own error arm — never folded into the generic `error` case — so the dialog can render
 * blocking copy instead of "please try again".
 *
 * BAL-474 owner ruling D10.6 — it also refuses (409 `upcoming_bookings_uncovered`) while the
 * wallet has an active mandate and its upcoming Case bookings are not covered by its credit; that
 * arm carries the api's figures plus the company name the dialog's copy needs.
 */
export async function removeSavedCardAction(): Promise<RemoveSavedCardResult> {
  let walletId: string | undefined;
  let companyId: string | undefined;
  try {
    const actor = await requireBillingActor('removeSavedCardAction');
    if (actor === null) {
      return { ok: false, error: 'unauthorized' };
    }
    companyId = actor.companyId;

    const wallet = await creditWalletsRepository.findByCompanyId(actor.companyId);
    if (wallet === undefined) {
      return { ok: false, error: 'no_wallet' };
    }
    walletId = wallet.id;

    // FIX ROUND 3 (N2) — `actor.userId` is resolved server-side by `requireBillingActor()` above,
    // never client-supplied; threaded across the internal hop so `apps/api` can record who
    // detached the card in the same transaction as the clear.
    const result = await detachSavedCardPaymentMethod(wallet.id, actor.userId);
    log.info('Saved card removed', {
      walletId: wallet.id,
      companyId: actor.companyId,
      modeReconciled: result.modeReconciled,
    });
    return {
      ok: true,
      lowBalanceMode: result.lowBalanceMode,
      modeReconciled: result.modeReconciled,
    };
  } catch (error) {
    if (error instanceof CreditApiError && error.body?.error === 'settlement_outstanding') {
      log.warn('Saved card removal refused — settlement outstanding on the wallet', {
        walletId,
        companyId,
      });
      return { ok: false, error: 'settlement_outstanding' };
    }
    const uncovered = await mapUncoveredBookingsRefusal(error, walletId, companyId);
    if (uncovered !== null) {
      return uncovered;
    }
    // FIX ROUND (security LOW) — `walletId` + `companyId`, no card facts, no `mandateRef`, no
    // Stripe ids. This is the one window that genuinely needs fast forensics (detached at
    // Stripe, local write failed) and the web-side log previously couldn't name the wallet.
    log.error('Saved card removal failed', {
      walletId,
      companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: 'error' };
  }
}

/** Notification-dedup window for member nudges — one dispatch per (member, company) per hour. */
const NUDGE_WINDOW_MS = 60 * 60 * 1000;

/**
 * The MEMBER path (BAL-381): a company member WITHOUT MANAGE_BILLING nudges the billing
 * holder(s) to top up. NOT gated on MANAGE_BILLING — any onboarded company member may nudge;
 * the session's company scope is the membership proof. Publishes `credit.topup.requested`,
 * which fans out to the company's MANAGE_BILLING holders.
 *
 * SELF-INCLUSION EDGE: the fan-out targets ALL MANAGE_BILLING holders, so it excludes the
 * caller only when the caller LACKS the capability — which is the sole case the UI surfaces
 * this action (the member-variant nudge renders only for non-billing members; a holder sees
 * the composer, not the nudge). Were a holder to invoke it directly they'd receive their own
 * nudge — harmless (a single self-notification, hour-bucketed below), never a leak or a loop —
 * so this is left as a UI-reliance rather than a redundant capability check.
 *
 * ABUSE GUARD: the `correlationId` is WINDOW-BUCKETED per (company, requester, hour) rather than
 * a fresh UUID per click. The notification engine's BullMQ jobId embeds the correlationId
 * (`{template}--{recipientId}--{correlationId}`), so repeated nudges inside the same hour
 * collapse to the same job and can't email-bomb the billing admins — while a genuine re-nudge in
 * a later window is still delivered. (Plain server clock; this is app code, not a stable-across-
 * retries idempotency key.)
 */
export async function nudgeBillingAdminAction(): Promise<NudgeResult> {
  try {
    // BAL-528 — deliberately NOT run through requireBillingActor()/the impersonation guard: this
    // publishes a notification to the company's own billing holders, moves no money, changes no
    // payment instrument, and refusing it under impersonation would block a staff member from the
    // one harmless "ask your admin" affordance.
    const user = await requireOnboardedUser();
    const { companyId } = await getCompanyContext();

    const hourBucket = Math.floor(Date.now() / NUDGE_WINDOW_MS);
    await publishNotificationEvent('credit.topup.requested', {
      correlationId: `topup-nudge:${companyId}:${user.id}:${hourBucket}`,
      companyId,
      requestedByUserId: user.id,
    });
    return { ok: true };
  } catch (error) {
    log.error('Top-up nudge failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: 'error' };
  }
}

// ── BAL-522: the company billing-email field ──────────────────────────────────────────────

const billingEmailSchema = z.object({
  billingEmail: z.string().trim().min(1).max(254).pipe(z.email()),
});

/**
 * Outcome of an explicit billing-email change from `/settings/billing`.
 *
 * ⚠ `status` DISCRIMINATES THE PROVENANCE FIELDS, and only the `updated` arm carries them. On an
 * `unchanged` reply nothing was written: the stored row still says whatever it said before —
 * possibly `seeded`, possibly attributed to somebody else, on a date this actor had nothing to do
 * with. Reporting `source: 'set'` + this actor's name there would repaint a provenance screen
 * with a claim the database contradicts.
 */
export type SaveBillingEmailResult =
  | {
      ok: true;
      status: 'updated';
      billingEmail: string;
      source: 'set';
      setAt: string;
      setByName: string | null;
    }
  | { ok: true; status: 'unchanged'; billingEmail: string }
  | { ok: false; error: 'unauthorized' | 'invalid_input' | 'error' };

/**
 * BAL-522 (D1) — the WEB half of the billing-email mutation: a thin, session-gated client over
 * `POST /credit/billing-email` (`apps/api` owns the whole write — value, attribution, audit,
 * Stripe sync, notification, analytics; see `set-billing-email.ts`). `companyId` / `actorUserId`
 * are resolved SERVER-SIDE by `requireBillingActor()` and NEVER taken from `rawInput` — the same
 * trust model as every other credit action in this file.
 *
 * Auth is `requireBillingActor()` (→ `requireOnboardedUser()`, the fail-closed sibling): this is
 * a privileged mutation, so `apps/web/src/invariants/onboarding-mutation-gate.test.ts` requires
 * exactly this gate, never a bare `requireUser()`.
 *
 * The success provenance (`setByName`) is the SESSION's own display name — `requireBillingActor`
 * already resolved it, so this needs no second read and no round trip back through the api for a
 * value already in hand. `setAt` prefers the api's own timestamp; a same-instant fallback covers
 * only the theoretical case of a malformed/absent response field, never a normal path. It is
 * carried on the `updated` arm ONLY — see `SaveBillingEmailResult`.
 */
export async function saveBillingEmailAction(
  rawInput: z.infer<typeof billingEmailSchema>
): Promise<SaveBillingEmailResult> {
  const parsed = billingEmailSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, error: 'invalid_input' };
  }

  let companyId: string | undefined;
  try {
    const actor = await requireBillingActor('saveBillingEmailAction');
    if (actor === null) {
      return { ok: false, error: 'unauthorized' };
    }
    companyId = actor.companyId;

    const response = await setCompanyBillingEmail({
      companyId: actor.companyId,
      actorUserId: actor.userId,
      billingEmail: parsed.data.billingEmail,
    });

    if (response.status === 'unchanged') {
      // Nothing was written, so this actor authored nothing — say so and let the caller keep the
      // provenance it already has (its `router.refresh()` re-reads server truth).
      return { ok: true, status: 'unchanged', billingEmail: response.billingEmail };
    }

    return {
      ok: true,
      status: 'updated',
      billingEmail: response.billingEmail,
      source: 'set',
      setAt: response.setAt ?? new Date().toISOString(),
      setByName: actor.name,
    };
  } catch (error) {
    if (error instanceof CreditApiError && error.body?.error === 'forbidden') {
      return { ok: false, error: 'unauthorized' };
    }
    // ⚠ Never the address — companyId only (CLAUDE.md: the billing address is never a log field).
    log.error('Billing email save failed', {
      companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: 'error' };
  }
}
