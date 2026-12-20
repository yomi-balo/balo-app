import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { creditWalletsRepository } from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { isWalletCardReusableOnSession, TOP_UP_LIMITS_MINOR } from '@balo/shared/credit';
import { requireInternalAuth } from '../../lib/internal-auth.js';
import { pinTopupTax } from '../../services/tax/topup-tax.js';
import { resolveAppUrl } from '../../lib/app-url.js';
import {
  ensureCustomer,
  createOnSessionPurchaseIntent,
  createOnSessionSavedCardCharge,
} from '../../services/stripe/index.js';

const log = createLogger('credit');

/**
 * Body for `POST /credit/purchase-intent` (BAL-377). The web Server Action has already
 * resolved the session + gated MANAGE_BILLING + resolved the wallet; this internal route
 * trusts that across the `requireInternalAuth` secret boundary (same trust model as
 * `/notifications/publish`). `clientRequestId` is a UUID minted client-side, STABLE across
 * double-submits of the same configuration → the Stripe idempotency key
 * `purchase:{walletId}:{paymentMethodSource}:{clientRequestId}` makes a double-click return the
 * SAME PaymentIntent (never a second charge). `promoCode` is optional (unadvertised); it rides
 * into PI metadata so the webhook grants the bonus best-effort on successful payment.
 *
 * ⚠ THE PAYMENT-METHOD SOURCE IS IN THAT KEY, AND IT IS DERIVED SERVER-SIDE (BAL-515 — see the
 * construction in the handler). The two sources build PaymentIntents with DIFFERENT params —
 * `saved_card` carries `payment_method` + `confirm: true` + `return_url`, `new_card` carries none
 * of them — and Stripe 400s a key replayed with different params. Before BAL-515 the key was
 * `purchase:{walletId}:{clientRequestId}` and the two were kept apart only by a CLIENT-side
 * convention: the web composer includes `paymentMethodSource` in its config signature and
 * re-mints `clientRequestId` when the buyer switches. That made a SERVER-side guarantee depend on
 * a browser behaving, and any other caller reusing one request id across a switch got a 400 on
 * the money path. Deriving the source here makes the separation structural: a client that reuses
 * one request id across a switch now gets two distinct keys instead of an error.
 *
 * BAL-714 — THE AMOUNT IS THE CREDIT, TAX IS ON TOP. `presentmentAmountMinor` is the ex-tax credit
 * the wallet receives (the wire name is kept so the web contract is stable); the card is charged
 * credit + the tax pinned for this charge. The tax is resolved ONCE per Stripe idempotency key
 * (`pinTopupTax`), so a retry or replay sends Stripe identical params. `expectedTaxMinor` is the
 * figure the buyer's rail showed (absent = 0): a pinned tax that differs is refused with
 * `409 tax_changed` BEFORE Stripe is called, so a buyer is never charged tax they were not shown.
 * A company no tax rule covers cannot buy by hand: `422 no_tax_rule`, nothing pinned or charged.
 *
 * DEFENCE-IN-DEPTH (behind `requireInternalAuth`): the amount + currency are re-asserted here,
 * independently of the web limits, so a compromised/misused internal caller can't mint an
 * arbitrary charge. Bounds mirror the web slider (A$300 … A$10,000) and apply to the credit;
 * the currency is AUD only — a non-AUD charge cannot carry an AUD credit + tax that sums to the
 * settled amount.
 */
const MIN_CREDIT_MINOR = TOP_UP_LIMITS_MINOR.min; // A$300 — the same limits the web top-up page reads
const MAX_CREDIT_MINOR = TOP_UP_LIMITS_MINOR.max; // A$10,000 — the same limits the web top-up page reads
const SUPPORTED_PRESENTMENT_CURRENCIES = ['aud'] as const;

const purchaseIntentBodySchema = z.object({
  walletId: z.uuid(),
  presentmentCurrency: z
    .string()
    .length(3)
    .transform((c) => c.toLowerCase())
    .refine(
      (c): c is (typeof SUPPORTED_PRESENTMENT_CURRENCIES)[number] =>
        (SUPPORTED_PRESENTMENT_CURRENCIES as readonly string[]).includes(c),
      { message: 'unsupported_currency' }
    ),
  presentmentAmountMinor: z.number().int().min(MIN_CREDIT_MINOR).max(MAX_CREDIT_MINOR),
  /** The tax the buyer's rail showed, in AUD minor units; absent counts as 0 (no tax shown). */
  expectedTaxMinor: z.number().int().min(0).optional(),
  initiatingMemberId: z.uuid(),
  clientRequestId: z.uuid(),
  promoCode: z.string().min(1).max(64).optional(),
  /**
   * Which card to charge. `new_card` (default) keeps the shipped deferred flow — the browser
   * confirms the returned client secret against its Payment Element. `saved_card` charges the
   * wallet's stored payment method, created AND confirmed here, because there is no Element to
   * submit and the browser must never learn the payment-method id.
   *
   * ⚠ The two sources build PaymentIntents with DIFFERENT params, so they must never share a
   * Stripe idempotency key — the web composer mints a fresh `clientRequestId` on a source
   * switch (its config signature includes `paymentMethodSource`). Reusing one would 400.
   */
  paymentMethodSource: z.enum(['new_card', 'saved_card']).default('new_card'),
});

export async function purchaseIntentRoute(fastify: FastifyInstance): Promise<void> {
  fastify.post(
    '/credit/purchase-intent',
    { preHandler: [requireInternalAuth] },
    async (request, reply) => {
      const parsed = purchaseIntentBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: 'invalid_payload',
          details: parsed.error.issues.map((i) => i.message),
        });
      }

      const {
        walletId,
        presentmentAmountMinor: creditAmountMinor,
        expectedTaxMinor,
        initiatingMemberId,
        clientRequestId,
        promoCode,
        paymentMethodSource,
      } = parsed.data;

      const wallet = await creditWalletsRepository.findById(walletId);
      if (wallet === undefined) {
        return reply.status(404).send({ error: 'wallet_not_found' });
      }

      // BAL-515 — the payment-method source is part of the key STRUCTURALLY, on the server. The
      // two sources build PaymentIntents with DIFFERENT params (`saved_card` carries
      // `payment_method` + `confirm: true`), and Stripe 400s on one key reused with different
      // params. That used to hold only because the web composer includes `paymentMethodSource` in
      // its config signature and re-mints `clientRequestId` on a switch — a CLIENT-side convention
      // protecting a SERVER-side guarantee. Deriving it here makes it structural: a client that
      // reuses one request id across a switch now gets two distinct keys instead of a 400.
      const idempotencyKey = `purchase:${walletId}:${paymentMethodSource}:${clientRequestId}`;

      // BAL-714 — pin the tax for THIS charge before anything else can reach Stripe.
      const pinned = await pinTopupTax({
        idempotencyKey,
        walletId,
        companyId: wallet.companyId,
        creditMinor: creditAmountMinor,
        persistNoRule: false,
      });
      if ('refused' in pinned) {
        log.warn(
          { op: 'purchaseIntent', walletId, companyId: wallet.companyId, reason: pinned.refused },
          'Manual top-up refused — no tax rule applies to this company'
        );
        return reply.status(422).send({ error: 'no_tax_rule' });
      }
      const { pin } = pinned;
      if (pin.taxMinor !== (expectedTaxMinor ?? 0) || pin.creditMinor !== creditAmountMinor) {
        log.warn(
          {
            op: 'purchaseIntent',
            walletId,
            expectedTaxMinor: expectedTaxMinor ?? 0,
            taxMinor: pin.taxMinor,
          },
          'Manual top-up tax differs from the figure the buyer was shown'
        );
        return reply.status(409).send({ error: 'tax_changed', taxMinor: pin.taxMinor });
      }

      if (paymentMethodSource === 'saved_card') {
        const { stripeCustomerId, stripePaymentMethodId } = wallet;
        // The predicate is the single statement of "may we charge this on-session"; the two
        // explicit null checks alongside it are what actually NARROW the types (it returns a
        // boolean and does not narrow — the shape `auto-topup.ts` uses).
        if (
          !isWalletCardReusableOnSession(wallet) ||
          stripeCustomerId === null ||
          stripePaymentMethodId === null
        ) {
          log.warn(
            { op: 'purchaseIntent', walletId },
            'saved_card purchase requested for a wallet with no stored card'
          );
          return reply.status(400).send({ error: 'no_saved_card' });
        }

        const charge = await createOnSessionSavedCardCharge({
          walletId,
          customerId: stripeCustomerId,
          paymentMethodId: stripePaymentMethodId,
          tax: pin,
          initiatingMemberId,
          idempotencyKey,
          // SERVER-derived, never client-supplied — an open redirect otherwise (R15).
          returnUrl: resolveAppUrl('/billing/top-up'),
          promoCode,
        });

        if (charge.outcome === 'declined') {
          return reply.status(402).send({
            outcome: 'declined',
            code: charge.code,
            paymentIntentId: charge.paymentIntentId,
          });
        }
        if (charge.status === 'succeeded' || charge.status === 'processing') {
          // The wallet is credited by the webhook, never from this return value.
          return reply.send({ outcome: 'complete', paymentIntentId: charge.paymentIntentId });
        }
        if (charge.status === 'requires_action') {
          return reply.send({
            outcome: 'requires_action',
            clientSecret: charge.clientSecret,
            paymentIntentId: charge.paymentIntentId,
          });
        }
        // Any other terminal status (canceled, requires_capture, …) is not something the buyer
        // can complete here — report it as a decline with no specific code rather than
        // pretending the top-up landed.
        return reply
          .status(402)
          .send({ outcome: 'declined', code: null, paymentIntentId: charge.paymentIntentId });
      }

      // BAL-522 — `initiatingMemberId` is a legacy misnomer: despite the name it is already a
      // USER id (`apps/web`'s `startPurchaseAction` passes `actor.userId`), so it doubles as the
      // `ensureCustomer` actor with no schema change.
      const customerId = await ensureCustomer(wallet, { userId: initiatingMemberId });
      const { clientSecret, paymentIntentId } = await createOnSessionPurchaseIntent({
        walletId,
        customerId,
        tax: pin,
        initiatingMemberId,
        idempotencyKey,
        promoCode,
      });

      return reply.send({ outcome: 'needs_client_confirmation', clientSecret, paymentIntentId });
    }
  );
}
