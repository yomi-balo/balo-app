'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useElements, useStripe } from '@stripe/react-stripe-js';
import { ArrowRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { track, CREDIT_EVENTS, type CreditSurfaceProperty } from '@/lib/analytics';
import {
  startPurchaseAction,
  type StartPurchaseInput,
  type LowBalanceMode,
  type StartPurchaseResult,
  type MandateOutcome,
} from '@/lib/credit/actions';
import { formatAud } from '@/lib/credit/display-constants';
import type { PaymentMethodSource } from '@/lib/credit/api-client';
import { forgetSetupIntent, rememberSetupIntent } from '@/lib/stripe/setup-intent-return';
import { TAX_PREVIEW_NOTICES } from './tax-preview-copy';
import type { PurchaseCompletion } from './types';

interface PayActionProps {
  /** The credit the buyer chose, ex-tax. */
  readonly amountMinor: number;
  /** GST added on top of `amountMinor`, in AUD minor units; 0 when none applies. */
  readonly taxMinor: number;
  /** The billing entity that will invoice the charge, for the completion event. */
  readonly billingEntity?: string | null;
  readonly promoMinor: number;
  readonly promoCode: string | null;
  readonly promoCodeId: string | null;
  /**
   * The low-balance preference this purchase carries. Omitted by a pure top-up (the booking
   * surface), whose purchase event then carries no mode.
   */
  readonly lowBalanceMode?: LowBalanceMode;
  readonly paymentMethodSource: PaymentMethodSource;
  /**
   * Block Pay when the composer's configuration is invalid (e.g. an out-of-range auto-top-up
   * "Add"/"When below"). The offending field shows its own inline message in the mode picker,
   * so Pay is simply disabled here rather than surfacing a mis-attributed "amount" error.
   */
  readonly disabled?: boolean;
  /** Compact styling for the mobile pay bar (auto width, tighter padding). */
  readonly compact?: boolean;
  readonly buildStartInput: () => StartPurchaseInput;
  readonly onComplete: (completion: PurchaseCompletion) => void;
  /** Offer "Use a different card" after a decline — flips the composer to the new-card path. */
  readonly onUseDifferentCard: () => void;
  /**
   * Fired on `card_declined` so the OWNER of `clientRequestId` can rotate it. Without the
   * rotation, retrying the same configuration replays Stripe's CACHED 402 against the same
   * idempotency key for 24h — the issuer is never contacted again, so `insufficient_funds`
   * or a soft fraud decline becomes permanent for that amount/card until the buyer happens
   * to change something. The composer owns the key, so the composer does the rotating.
   */
  readonly onCardDeclined: () => void;
  /** Button label while idle. Defaults to `Pay {amount}`. */
  readonly idleLabel?: string;
  /** Button label while a payment is in flight. Defaults to `Processing…`. */
  readonly processingLabel?: string;
  /** Which surface hosts this Pay; stamped on the purchase events it fires. Defaults to `billing`. */
  readonly surface?: CreditSurfaceProperty;
  /**
   * Runs on a Pay press before anything is tracked or charged. Returning `false` abandons the
   * press — no event, no `startPurchaseAction`.
   */
  readonly beforeStart?: () => boolean;
  /**
   * Fired once per failed attempt, with the outcome class. `declined` and `auth_failed` PROVE
   * nothing was charged; `error` is everything else, including outcomes that are ambiguous about
   * the charge. A failure of the Payment Element's own validation (`elements.submit`) fires nothing.
   */
  readonly onFailure?: (reason: PayActionFailureReason) => void;
  /**
   * Fired with `true` while a payment is in flight and `false` once the button is idle again, so
   * a host can lock the controls around it. A host that unmounts this button mid-flight owns the
   * idle state from then on.
   */
  readonly onProcessingChange?: (processing: boolean) => void;
  /**
   * Overrides the buyer-facing message for the listed outcomes only. `declined` replaces the
   * message of a `card_declined` refusal alone (any other card error keeps Stripe's own message),
   * `auth_failed` replaces the message of any authentication failure, and `settlement_outstanding`
   * and `card_change_refused` replace the start error of that name. Every other failure keeps its default copy, including the ambiguous
   * saved-card copy that must never claim nothing was charged.
   */
  readonly errorCopy?: PayActionErrorCopy;
}

export type PayActionFailureReason = 'declined' | 'auth_failed' | 'error';

export type PayActionErrorCopy = Partial<
  Record<'declined' | 'auth_failed' | 'settlement_outstanding' | 'card_change_refused', string>
>;

/** The two halves of the Server Action's result, named so the charge helpers can take one. */
type StartSuccess = Extract<StartPurchaseResult, { ok: true }>;
type StartFailure = Extract<StartPurchaseResult, { ok: false }>;

/**
 * ⚠ THE ONLY COPY THE SAVED-CARD PATH MAY SHOW ON AN AMBIGUOUS OUTCOME — and a named constant
 * rather than a bare record entry because every arm in `confirmSavedCard` has to reach it WITHOUT
 * a `START_ERROR_COPY[...]` lookup, which is `string | undefined` under `noUncheckedIndexedAccess`
 * and whose `?? null` fallback renders the "no charge was made" default.
 *
 * On this path the api creates AND CONFIRMS the PaymentIntent (`confirm: true`), so by the time
 * the browser sees anything the card may already have been charged. "No charge was made" is then
 * a lie about the buyer's money — and it is the lie that invites the second Pay press.
 */
const SAVED_CARD_ERROR_COPY =
  'Something went wrong finishing your top-up — check your balance before trying again.';

/** The default message for a failure that carries none of its own. Only true where nothing was charged. */
export const GENERIC_NO_CHARGE_COPY =
  "That didn't go through — no charge was made. Want to try again?";

/**
 * The ONLY Stripe.js error types that PROVE the 3DS step did not complete — the client-side twin
 * of `isCardDeclineError` in `apps/api/src/services/credit/auto-topup.ts`, held to the same rule
 * that docblock states: "The ONLY thrown error that is a definite non-completion … Every OTHER
 * thrown error (connection / api / rate_limit / idempotency-in-progress / invalid_request) is
 * INDETERMINATE: the PI may still have succeeded."
 *
 * ⚠⚠ WHY THE DISTINCTION IS REAL MONEY HERE. Any error at all used to call `onCardDeclined()`,
 * which rotates `clientRequestId` and therefore the server-side purchase idempotency key
 * (`purchase:{walletId}:{source}:{clientRequestId}`). On the saved-card path the api CONFIRMS the
 * PaymentIntent, so an `api_connection_error` raised AFTER the challenge actually completed — the
 * socket dropped on the way back, the charge landed — rotated the key against a card that HAD
 * been charged, arming the next Pay press to mint a SECOND real PaymentIntent while the buyer was
 * being told the payment had not gone through.
 *
 * `card_error` is the genuine issuer refusal the rotation exists for (an unrotated key replays the
 * cached answer for its 24h lifetime and the issuer is never contacted again). `validation_error`
 * is Stripe.js refusing the call client-side, before any request leaves the browser. Every other
 * type routes through `resolveNextActionOutcome`, which asks Stripe what actually happened.
 */
const DEFINITE_NON_COMPLETION_ERROR_TYPES: ReadonlySet<string> = new Set([
  'card_error',
  'validation_error',
]);

/**
 * Copy per failure code. `stripe_error` and `saved_card_error` are DELIBERATELY different and
 * must never be merged: on the new-card path nothing was charged, but on the saved-card path
 * the charge is attempted inside the Server Action, so "no charge was made" would be a lie
 * about the buyer's money.
 */
const START_ERROR_COPY: Record<string, string> = {
  unauthorized: "You don't have permission to top up this balance.",
  invalid_input: 'Something looks off with the amount. Please adjust and try again.',
  tax_changed: 'Tax for this top-up changed — check the new total and pay again.',
  tax_unavailable: TAX_PREVIEW_NOTICES.blocked,
  stripe_error: "We couldn't start the payment just now — no charge was made. Give it another go?",
  saved_card_error: SAVED_CARD_ERROR_COPY,
  no_saved_card: "We couldn't find your saved card. Enter a card to continue.",
  card_declined: 'Your card was declined. Try a different card?',
  // BAL-523 FIX ROUND 2 (R4) — the low-balance picker in this composer tried to move the wallet
  // out of a card-backed mode while a consultation is live, and the server refused. The action
  // returns before the PaymentIntent is created, so "no charge was made" is literally true, and
  // the top-up itself is never what was blocked — the buyer just has to leave the setting alone.
  settlement_outstanding:
    "We can't change your low-balance setting while a consultation is running — no charge was made. Leave it as it is and your top-up will go through.",
  // UNCLEARED MJ — placeholder copy. A new card was refused while a consultation runs on the
  // card on file; the action returns before the PaymentIntent exists, so no charge was made.
  card_change_refused:
    "We can't swap the card on file while a consultation on it is running — no charge was made. Pay with your saved card, or try again after the call.",
};

/**
 * The Pay button and the whole charge orchestration.
 *
 * ⚠ MUST RENDER INSIDE `<Elements>`: `useStripe()` / `useElements()` only resolve there, and a
 * `useStripe()` that returns `null` silently disables Pay forever. Because this control lives in
 * the summary rail — a SIBLING column of the payment section, not a descendant — the provider is
 * hoisted to the composer root. That hoist is the reason this component exists.
 *
 * Two charge paths, one button:
 *  · NEW CARD  — `elements.submit()` → `startPurchaseAction` → `stripe.confirmPayment`. This is
 *    the shipped flow, lifted verbatim.
 *  · SAVED CARD — no Element to submit and the browser never learns the payment-method id, so
 *    the api creates AND confirms the PaymentIntent. `complete` goes straight to the receipt;
 *    `requires_action` runs 3DS via `handleNextAction`; a decline surfaces inline with a
 *    "use a different card" escape. A 3DS challenge that PROVABLY did not complete rotates the
 *    idempotency key too (BAL-515); an ambiguous one asks Stripe first — see `confirmSavedCard`
 *    and `DEFINITE_NON_COMPLETION_ERROR_TYPES`.
 *
 * The wallet is credited by the shipped BAL-382 webhook — NEVER from any return value here.
 */
export function PayAction({
  amountMinor,
  taxMinor,
  billingEntity = null,
  promoMinor,
  promoCode,
  promoCodeId,
  lowBalanceMode,
  paymentMethodSource,
  disabled = false,
  compact = false,
  buildStartInput,
  onComplete,
  onUseDifferentCard,
  onCardDeclined,
  idleLabel,
  processingLabel = 'Processing…',
  surface = 'billing',
  beforeStart,
  onFailure,
  onProcessingChange,
  errorCopy,
}: Readonly<PayActionProps>) {
  const router = useRouter();
  const stripe = useStripe();
  const elements = useElements();
  const [status, setStatus] = useState<'idle' | 'processing'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [declined, setDeclined] = useState(false);
  // One-shot shake on a charge error (reset on animationend); motion-reduce viewers get the
  // straight red highlight (the error line) instead of the shake.
  const [shake, setShake] = useState(false);
  const stopShake = useCallback(() => setShake(false), []);

  const usingSavedCard = paymentMethodSource === 'saved_card';

  // Keep the PaymentElement's displayed amount in sync as the slider moves (deferred flow).
  useEffect(() => {
    if (elements) void elements.update({ amount: amountMinor + taxMinor });
  }, [elements, amountMinor, taxMinor]);

  useEffect(() => {
    onProcessingChange?.(status === 'processing');
  }, [status, onProcessingChange]);

  /**
   * `overridable` is `false` for a decline that is not a plain `card_declined` (an incorrect CVC,
   * an expired card): `errorCopy.declined` names a refused card, so those keep Stripe's message.
   */
  const fail = useCallback(
    (message: string | null, reason?: PayActionFailureReason, overridable = true) => {
      const override =
        overridable && (reason === 'declined' || reason === 'auth_failed')
          ? errorCopy?.[reason]
          : undefined;
      setShake(true);
      setError(override ?? message ?? GENERIC_NO_CHARGE_COPY);
      setStatus('idle');
      if (reason) onFailure?.(reason);
    },
    [errorCopy, onFailure]
  );

  /**
   * Finish the card-backed mandate and report whether it is genuinely captured.
   *
   * ⚠ THE ANSWER COMES FROM THE STATED OUTCOME, NEVER FROM A NULLABLE SECRET. `succeeded`,
   * `failed` and a secret-less `requires_action` all used to arrive as `null`, and treating any
   * null on the saved-card path as "captured" told a buyer whose mandate had just been REFUSED
   * that automatic charging was on — the receipt's warning suppressed, `MANDATE_CAPTURED` fired,
   * the wallet stuck at `pending` with nothing to ever tell them.
   *
   * A hiccup in the browser step still never fails the purchase — the money is already charged;
   * the mode simply stays uncaptured and the receipt surfaces its warning.
   */
  const captureMandate = useCallback(
    async (mandate: MandateOutcome, savedPaymentMethodId: string | null): Promise<boolean> => {
      if (mandate.outcome !== 'requires_action') {
        return mandate.outcome === 'captured';
      }
      if (!stripe) return false;
      if (usingSavedCard) {
        // 3DS on a mandate the api already confirmed server-side against the stored card.
        try {
          const { setupIntent, error: actionError } = await stripe.handleNextAction({
            clientSecret: mandate.clientSecret,
          });
          // An ABANDONED challenge comes back with NO error and the intent still
          // `requires_action`; counting that as captured tells a buyer automatic charging is on
          // when it is not — the exact lie this function's docblock exists to prevent.
          return !actionError && setupIntent?.status === 'succeeded';
        } catch {
          // `handleNextAction` REJECTS when the intent is not in `requires_action`. Nothing here
          // may fail the purchase — the money is already charged — so the mode simply stays
          // uncaptured and the receipt surfaces its warning.
          return false;
        }
      }
      if (savedPaymentMethodId === null) return false;
      /**
       * BAL-529 §G — BIND BEFORE CONFIRMING. This is the last `confirmSetup` in the app whose
       * `return_url` was `globalThis.location.href` with no binding. Nothing is exploitable
       * today — every composer render site was chased and none hosts a `setup_intent*`
       * reader — but that held for an UNENFORCED reason ("the composer never renders on a page
       * hosting a redirect-return reader"), and nothing stopped a future ticket from breaking
       * it. Origin + pathname only: with `location.href`, a crafted `?setup_intent=` already in
       * the address bar would be baked into the redirect and Stripe would append a SECOND,
       * genuine pair after it — `URLSearchParams.get` reads the FIRST, so the buyer's own
       * return would go unmatched (the A2 shape, #277).
       *
       * FIX ROUND 1 F11(a) (review MINOR-1 / security S9) — ⚠ ORIGIN + PATHNAME ONLY ALSO
       * DISCARDS ANY QUERY STATE the host page carried across the 3DS round trip — the exact
       * opposite of what §F's `clearSetupIntentReturnParams` was built to preserve (it deletes
       * only Stripe's three params and keeps everything else). Harmless today: nothing that
       * renders this composer puts state in the query string. But it is a latent trap for the
       * surface §F was opened for — a future composer host that DOES carry query state (a
       * `?step=` wizard param, a `?ref=` attribution tag) loses it silently on return. Ticket if
       * it comes up; do not "fix" by switching back to `location.href` (that reopens the A2 shape
       * above).
       *
       * FIX ROUND 1 F11(b) (review MINOR-1 / security S9) — ⚠ THIS IS A THIRD WRITER TO THE
       * SINGLE-SLOT BINDING (`SETUP_INTENT_BINDING_STORAGE_KEY`), alongside
       * `card-capture-panel.tsx` and `continue-to-mandate.tsx`. Those two mount
       * `useSetupIntentRedirectReturn` on the SAME page that starts the capture; this composer
       * (`/billing/top-up`) does not — nothing here ever calls the hook. Two consequences, both
       * UI-only (the value itself is server-originated and only ever compared browser-locally,
       * per the docblock above):
       *   1. ⚠⚠ FIX ROUND 3 R3 — CORRECTED. A mandate started here can overwrite a live binding
       *      from a `/settings/billing` capture begun earlier IN THE SAME TAB, and ONLY that —
       *      `sessionStorage` is tab-scoped, so a capture running concurrently in a DIFFERENT
       *      tab has its own separate store and cannot be overwritten by this one; the
       *      "concurrent capture in another tab" scenario this point previously described is
       *      not possible. When the same-tab overwrite does happen, the earlier capture's later
       *      return does NOT read `id_mismatch` (that outcome fires only when the stored id
       *      still matches the URL's `?setup_intent=` but the RETRIEVED intent disagrees — the
       *      A1 attack shape, see `use-setup-intent-redirect-return.ts`). With a DIFFERENT id
       *      now in the slot, `matchSetupIntentReturn()` instead returns `null` — the return is
       *      UNBOUND — and an unbound return is COMPLETELY INERT per that hook's own contract:
       *      no callback fires, no state changes, the URL is not rewritten. It fires only the
       *      §D `stripe_redirect_return_unbound` analytics event. There is no retry-copy paint
       *      and no false failure; the buyer simply sees nothing happen on that other surface.
       *   2. On the actual REDIRECT path (3DS required, `confirmSetup` navigates away rather
       *      than resolving inline), no hook is mounted here to consume or clear the binding it
       *      just wrote — it sits as an inert orphan until the next capture overwrites the slot
       *      (the same "orphan is cheap" reasoning `use-setup-intent-redirect-return.ts`'s
       *      `id_mismatch`/`unresolved` branch already relies on). The INLINE path (no redirect)
       *      is unaffected — `forgetSetupIntent()` below still clears it before this function
       *      returns.
       */
      if (mandate.setupIntentId !== null) rememberSetupIntent(mandate.setupIntentId);
      const { error: setupError } = await stripe.confirmSetup({
        clientSecret: mandate.clientSecret,
        confirmParams: {
          payment_method: savedPaymentMethodId,
          return_url: `${globalThis.location.origin}${globalThis.location.pathname}`,
        },
        redirect: 'if_required',
      });
      /**
       * THE WRITER IS THE CLEARER. Reaching this line at all means `confirmSetup` resolved
       * INLINE — no redirect happened, so no redirect-return hook will ever consume the
       * binding written above and it would otherwise sit as an inert orphan. Same rule
       * `CardCapturePanel.handleCaptured` follows. (On the redirect path this line is never
       * reached: the page navigates away.)
       */
      forgetSetupIntent();
      return !setupError;
    },
    [stripe, usingSavedCard]
  );

  /**
   * NEW CARD — confirm the PaymentIntent against the mounted Payment Element. Resolves to the
   * payment-method id Stripe saved (the mandate SetupIntent must be confirmed against the SAME
   * card), or `null` when the charge did not go through, with the buyer-facing error already set.
   */
  const confirmNewCard = useCallback(
    async (clientSecret: string): Promise<{ paymentMethodId: string | null } | null> => {
      if (!stripe || !elements) {
        fail(null, 'error');
        return null;
      }
      // BAL-529 §G — origin + pathname, matching `captureMandate`'s `confirmSetup` above. NOT
      // bound: the binding mechanism is SetupIntent-shaped (one slot, `?setup_intent=`
      // matcher), and a PaymentIntent return carries `?payment_intent=`, for which no reader
      // exists — binding it would be a second binding slot, a second matcher, a second hook,
      // which is a feature, not a residual, and out of scope. Its params ARE still redacted:
      // §B's path-independent registry covers `payment_intent` / `payment_intent_client_secret`.
      const { error: payError, paymentIntent } = await stripe.confirmPayment({
        elements,
        clientSecret,
        confirmParams: {
          return_url: `${globalThis.location.origin}${globalThis.location.pathname}`,
        },
        redirect: 'if_required',
      });
      if (payError) {
        let reason: PayActionFailureReason = 'error';
        if (payError.type === 'card_error') {
          reason =
            payError.code === 'payment_intent_authentication_failure' ? 'auth_failed' : 'declined';
        }
        fail(
          payError.message ?? null,
          reason,
          reason !== 'declined' || payError.code === 'card_declined'
        );
        return null;
      }
      if (
        paymentIntent &&
        paymentIntent.status !== 'succeeded' &&
        paymentIntent.status !== 'processing'
      ) {
        fail(null, 'error');
        return null;
      }
      const method = paymentIntent?.payment_method;
      return { paymentMethodId: typeof method === 'string' ? method : (method?.id ?? null) };
    },
    [stripe, elements, fail]
  );

  /**
   * The AMBIGUOUS arms of `confirmSavedCard`, resolved rather than guessed. Reached from BOTH the
   * rejection (`catch`) and any `{ error }` return whose type is not a definite non-completion.
   *
   * ⚠ ROTATING BLIND HERE IS A DUPLICATE CHARGE. `handleNextAction` REJECTS whenever the intent is
   * not in `requires_action` — and the commonest reason by far is that it ALREADY SUCCEEDED (a
   * replay of a settled purchase). It also RETURNS an `api_connection_error` when the challenge
   * completed but the answer never made it back. Rotating `clientRequestId` on either changes the
   * server-side purchase idempotency key (`purchase:{walletId}:{source}:{clientRequestId}`), so one
   * further Pay press creates a SECOND PaymentIntent — and on the saved-card path the api confirms
   * it, so that is a second real charge, taken from a buyer who was simultaneously told "no charge
   * was made".
   *
   * So ask Stripe what actually happened. `succeeded` / `processing` ⇒ the purchase is done; hand
   * it to the normal completion path and rotate NOTHING. Only a provably-unpaid intent rotates.
   *
   * ⚠ AN UNREADABLE INTENT FAILS CLOSED FOR MONEY: ambiguous-outcome copy, and NO rotation. The
   * two failure modes are not symmetric — a stale replayed key costs the buyer a repeated no-op
   * they can retry after a refresh; a rotated key on an already-paid intent costs them real money.
   */
  const resolveNextActionOutcome = useCallback(
    async (clientSecret: string): Promise<boolean> => {
      if (!stripe) {
        fail(SAVED_CARD_ERROR_COPY, 'error');
        return false;
      }
      try {
        const { paymentIntent, error: retrieveError } =
          await stripe.retrievePaymentIntent(clientSecret);
        if (retrieveError || !paymentIntent) {
          fail(SAVED_CARD_ERROR_COPY, 'error');
          return false;
        }
        if (paymentIntent.status === 'succeeded' || paymentIntent.status === 'processing') {
          // Already paid. `onComplete` still fires below, so the receipt polls the wallet exactly
          // as it does on a first-time purchase — the webhook remains the sole crediting authority.
          return true;
        }
        // Provably still unpaid (`requires_payment_method` / `canceled` / a stale
        // `requires_action`): the cached answer on this key is worthless, so rotate.
        onCardDeclined();
        fail(SAVED_CARD_ERROR_COPY, 'error');
        return false;
      } catch {
        fail(SAVED_CARD_ERROR_COPY, 'error');
        return false;
      }
    },
    [stripe, fail, onCardDeclined]
  );

  /**
   * SAVED CARD — the api already created AND confirmed the PaymentIntent; the browser only
   * answers the 3DS challenge. `handleNextAction` never needs the payment-method id, which is
   * why the browser is never told it.
   *
   * ⚠ NO ARM HERE MAY SAY "no charge was made" — see `SAVED_CARD_ERROR_COPY`.
   */
  const confirmSavedCard = useCallback(
    async (clientSecret: string): Promise<boolean> => {
      if (!stripe) return false;
      try {
        const { paymentIntent, error: actionError } = await stripe.handleNextAction({
          clientSecret,
        });
        if (actionError) {
          // ⚠ ROTATE THE KEY — BUT ONLY WHEN THE ERROR PROVES NOTHING WAS CHARGED. A
          // `requires_action` answer is a CACHED 200 against the purchase idempotency key exactly
          // as a 402 decline is: failing or abandoning the challenge leaves the key holding a
          // stale `requires_action` that the next Pay press REPLAYS for the key's 24h lifetime —
          // the issuer is never contacted again. That is the bug the rotation fixes, and a
          // `card_error` (or a client-side `validation_error`) is exactly that case, so it keeps
          // rotating. Stripe's own message is kept because it is specific and true ("We are unable
          // to authenticate your payment method"); only the message-less fallback changes, to the
          // ambiguous-outcome copy — never the "no charge was made" default, which this path may
          // not show.
          //
          // ⚠⚠ EVERY OTHER ERROR TYPE IS INDETERMINATE, AND ROTATING ON ONE IS A SECOND REAL
          // CHARGE. An `api_connection_error` / `api_error` / `rate_limit_error` can be raised
          // AFTER the challenge completed and the api's `confirm: true` PaymentIntent succeeded;
          // "Stripe returned an error" is not "the card was not charged". Those go to the
          // resolver, which retrieves the intent and lets its REAL status decide. Same rule the
          // `catch` below follows, and the same rule `isCardDeclineError` states server-side.
          if (!DEFINITE_NON_COMPLETION_ERROR_TYPES.has(actionError.type)) {
            return resolveNextActionOutcome(clientSecret);
          }
          onCardDeclined();
          fail(actionError.message ?? SAVED_CARD_ERROR_COPY, 'auth_failed');
          return false;
        }
        if (
          paymentIntent &&
          paymentIntent.status !== 'succeeded' &&
          paymentIntent.status !== 'processing'
        ) {
          // Mirrors `confirmNewCard`'s guard above. An abandoned challenge can come back with NO
          // error and the intent still in `requires_action`; reading only `error` counted that
          // as a completed purchase. Every status reachable here is PROVABLY unpaid, so rotating
          // is safe — but the copy still must not claim nothing was charged.
          onCardDeclined();
          fail(SAVED_CARD_ERROR_COPY, 'error');
          return false;
        }
        return true;
      } catch {
        // `handleNextAction` THROWS when the intent is not in `requires_action` — which is
        // precisely what a REPLAYED, already-succeeded intent is. Unhandled, this rejection
        // escaped `onPay` into `handlePayClick`'s `.catch(() => undefined)` and left Pay stuck on
        // "Processing…" with no error and no completion. Resolve the real status before deciding.
        return resolveNextActionOutcome(clientSecret);
      }
    },
    [stripe, fail, onCardDeclined, resolveNextActionOutcome]
  );

  /** Take the Server Action's outcome to a settled charge, whichever arm it came back on. */
  const confirmCharge = useCallback(
    async (start: StartSuccess): Promise<{ paymentMethodId: string | null } | null> => {
      if (start.outcome === 'needs_client_confirmation') {
        return confirmNewCard(start.clientSecret);
      }
      if (start.outcome === 'requires_action') {
        return (await confirmSavedCard(start.clientSecret)) ? { paymentMethodId: null } : null;
      }
      // 'complete' — settled server-side, nothing for the browser to do.
      return { paymentMethodId: null };
    },
    [confirmNewCard, confirmSavedCard]
  );

  /** Surface a start-time failure, with the decline escape hatch when the card was refused. */
  const reportStartFailure = useCallback(
    (start: StartFailure) => {
      if (start.error === 'card_declined') {
        setDeclined(true);
        // Rotate the idempotency key NOW, not at retry time: the decline is already cached
        // against the current key, so the very next Pay press must carry a fresh one.
        onCardDeclined();
        track(CREDIT_EVENTS.PURCHASE_DECLINED, {
          amount_minor: amountMinor,
          decline_code: start.declineCode ?? null,
          surface,
        });
      }
      if (start.error === 'tax_changed') {
        // The refused attempt is keyed to the stale preview. Rotate the key and re-render the
        // server-fed preview so the rail, the Pay label and `expectedTaxMinor` all move to the
        // new figure; this component stays mounted, so the message below survives the refresh.
        onCardDeclined();
        router.refresh();
      }
      const message =
        (start.error === 'settlement_outstanding' || start.error === 'card_change_refused'
          ? errorCopy?.[start.error]
          : undefined) ??
        START_ERROR_COPY[start.error] ??
        START_ERROR_COPY.stripe_error ??
        null;
      fail(message, start.error === 'card_declined' ? 'declined' : 'error');
    },
    [amountMinor, surface, errorCopy, fail, onCardDeclined, router]
  );

  const onPay = useCallback(async () => {
    if (!stripe || status === 'processing') return;
    // The new-card path needs an Elements instance to submit; the saved-card path does not.
    if (!usingSavedCard && !elements) return;
    if (beforeStart && !beforeStart()) return;

    track(CREDIT_EVENTS.PURCHASE_STARTED, {
      amount_minor: amountMinor,
      promo_applied: promoMinor > 0,
      funding_method: 'card',
      ...(lowBalanceMode === undefined ? {} : { low_balance_mode: lowBalanceMode }),
      payment_method_source: paymentMethodSource,
      surface,
    });

    setStatus('processing');
    setError(null);
    setDeclined(false);

    if (!usingSavedCard && elements) {
      const { error: submitError } = await elements.submit();
      if (submitError) {
        fail(submitError.message ?? null);
        return;
      }
    }

    const start = await startPurchaseAction(buildStartInput());
    if (!start.ok) {
      reportStartFailure(start);
      return;
    }

    const charged = await confirmCharge(start);
    if (charged === null) return;

    const mandateCaptured = await captureMandate(start.mandate, charged.paymentMethodId);

    // ⚠ `paymentIntentId` RIDES ALONG ON EVERY `ok` ARM — it is present on all three by
    // construction, and dropping it here is exactly what left the receipt unable to ask the
    // wallet whether the credit landed. It is the poll's terminal key, not a credit grant.
    onComplete({
      amountMinor,
      taxMinor,
      billingEntity,
      promoMinor,
      promoCode,
      promoCodeId,
      // Only the billing receipt reads this; a pure top-up has no receipt.
      lowBalanceMode: lowBalanceMode ?? 'notify_only',
      mandateCaptured,
      paymentIntentId: start.paymentIntentId,
    });
  }, [
    beforeStart,
    surface,
    stripe,
    elements,
    status,
    usingSavedCard,
    amountMinor,
    taxMinor,
    billingEntity,
    promoMinor,
    promoCode,
    promoCodeId,
    lowBalanceMode,
    paymentMethodSource,
    buildStartInput,
    onComplete,
    confirmCharge,
    captureMandate,
    reportStartFailure,
    fail,
  ]);

  const handlePayClick = useCallback(() => {
    onPay().catch(() => undefined);
  }, [onPay]);

  return (
    <div>
      <style>{`
        @keyframes topupShake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-6px)}40%,80%{transform:translateX(6px)}}
      `}</style>

      {error && (
        <p role="alert" className="text-destructive mb-2.5 text-sm font-medium">
          {error}
        </p>
      )}

      {declined && (
        <div className="mb-2.5">
          <button
            type="button"
            onClick={onUseDifferentCard}
            className="text-primary focus-visible:ring-ring relative rounded text-sm font-semibold before:absolute before:-inset-2 before:content-[''] hover:opacity-80 focus-visible:ring-2 focus-visible:outline-none"
          >
            Use a different card
          </button>
        </div>
      )}

      <Button
        type="button"
        size="lg"
        onClick={handlePayClick}
        onAnimationEnd={stopShake}
        disabled={status === 'processing' || !stripe || disabled}
        className={cn(
          'transition-transform active:scale-[0.98] motion-reduce:active:scale-100',
          compact ? 'w-auto whitespace-nowrap' : 'w-full',
          shake && 'motion-safe:animate-[topupShake_0.4s_ease-in-out] motion-reduce:animate-none'
        )}
      >
        {status === 'processing' ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> {processingLabel}
          </>
        ) : (
          <>
            {idleLabel ?? `Pay ${formatAud(amountMinor + taxMinor)}`}{' '}
            <ArrowRight className="size-4" strokeWidth={2.6} aria-hidden="true" />
          </>
        )}
      </Button>
    </div>
  );
}
