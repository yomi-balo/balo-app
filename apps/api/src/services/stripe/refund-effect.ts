import type Stripe from 'stripe';
import {
  creditLedgerRepository,
  taxDocumentsRepository,
  type db,
  type TaxDocument,
} from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { splitTopupRefund } from '@balo/shared/tax';
import { getStripeClient } from '../../lib/stripe.js';
import { mapWithConcurrency } from '../../lib/map-with-concurrency.js';
import { enqueueTaxDocumentIssue } from '../tax/issue-tax-documents.js';
import { StripeRefundBeforeCreditError } from './errors.js';
import type { PostCommitEffect, StripeEffect } from './types.js';

const log = createLogger('stripe');

/** Active transaction handle (matches `dispatch.ts`). */
type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

type TopupRefundedEffect = Extract<StripeEffect, { kind: 'topup_refunded' }>;

/**
 * How long a refund that beat its credit keeps failing the webhook so Stripe redelivers it. Past
 * this the credit is not coming through the webhook, and a 500 for ever would get the endpoint
 * disabled; the refund is logged as an error and acked.
 */
export const REFUND_BEFORE_CREDIT_RETRY_WINDOW_MS = 6 * 60 * 60 * 1000;

/** What the PaymentIntent behind a refunded charge says about whose it is and what happens next. */
export interface RefundedChargePaymentIntent {
  walletId: string | null;
  /** The PaymentIntent has succeeded. */
  succeeded: boolean;
}

/** The most refunds one charge can list in a single page; more than this is not handled. */
const REFUND_PAGE_LIMIT = 100;

/**
 * The refunds that returned money on a charge (`succeeded` or `pending`; a `failed` or `canceled`
 * one never did), ordered by creation then id so the cumulative split is the same on every read.
 * `null` (logged as an error) when the charge lists more than one page, because a cumulative split
 * over a partial list would be wrong. READS Stripe, writes nothing.
 */
export async function listChargeRefunds(
  chargeId: string
): Promise<TopupRefundedEffect['refunds'] | null> {
  const page = await getStripeClient().refunds.list({
    charge: chargeId,
    limit: REFUND_PAGE_LIMIT,
  });
  if (page.has_more) {
    log.error(
      { op: 'resolveStripeEffect', eventType: 'charge.refunded', stripeId: chargeId },
      `charge.refunded lists more than ${REFUND_PAGE_LIMIT} refunds — not applied, a cumulative split would be wrong`
    );
    return null;
  }
  return page.data
    .filter((refund) => refund.status === 'succeeded' || refund.status === 'pending')
    .sort((a, b) => a.created - b.created || a.id.localeCompare(b.id))
    .map((refund) => ({ refundId: refund.id, amountMinor: refund.amount }));
}

/**
 * BAL-714 — `charge.refunded`. Lists the charge's refunds (the event carries only the charge, and
 * a charge can be refunded more than once) and describes them for the applier. READS Stripe,
 * writes nothing. `null` (acked with no effect) when the charge cannot be attributed to a wallet
 * or is not AUD — both logged as errors, because money went back to a customer that the ledger
 * cannot follow.
 *
 * A `pending` refund that later fails is not reversed (follow-up).
 */
export async function resolveChargeRefunded(
  charge: Stripe.Charge,
  resolvePaymentIntent: (paymentIntentId: string) => Promise<RefundedChargePaymentIntent>
): Promise<StripeEffect | null> {
  const paymentIntentId =
    typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
  if (paymentIntentId === undefined || paymentIntentId === null) {
    log.error(
      { op: 'resolveStripeEffect', eventType: 'charge.refunded', stripeId: charge.id },
      'charge.refunded has no payment_intent — cannot attribute the refund to a wallet'
    );
    return null;
  }
  if (charge.currency.toLowerCase() !== 'aud') {
    log.error(
      {
        op: 'resolveStripeEffect',
        eventType: 'charge.refunded',
        stripeId: charge.id,
        currency: charge.currency,
      },
      'charge.refunded is not in AUD — a wallet only holds AUD, so the refund is not applied'
    );
    return null;
  }
  const { walletId, succeeded } = await resolvePaymentIntent(paymentIntentId);
  if (walletId === null) {
    log.error(
      { op: 'resolveStripeEffect', eventType: 'charge.refunded', stripeId: charge.id },
      'charge.refunded PaymentIntent has no walletId metadata — cannot attribute the refund to a wallet'
    );
    return null;
  }

  const refunds = await listChargeRefunds(charge.id);
  if (refunds === null) {
    return null;
  }

  return {
    kind: 'topup_refunded',
    walletId,
    chargeId: charge.id,
    paymentIntentId,
    refunds,
    chargeCreatedSec: charge.created,
    creditExpected: succeeded,
  };
}

/**
 * A refund whose charge has no ledger credit. The credit path applies the refunds Stripe holds
 * when it lands, but it read them BEFORE its transaction: a refund created after that read, whose
 * event commits before the credit takes the wallet lock, would be acked here and then missing
 * from the credit. So while the credit is still expected and the charge is young, fail the
 * webhook and let Stripe redeliver after the credit has landed; the retried event re-lists every
 * refund and applies them. Otherwise the refund is logged as an error and acked.
 */
function skipRefundWithNoCredit(effect: TopupRefundedEffect): TopupRefundApplication {
  const ageMs =
    effect.chargeCreatedSec === undefined
      ? Number.POSITIVE_INFINITY
      : Date.now() - effect.chargeCreatedSec * 1000;
  const logFields = {
    op: 'applyStripeEffect',
    kind: 'topup_refunded',
    walletId: effect.walletId,
    stripeId: effect.chargeId,
  };
  if (effect.creditExpected === true && ageMs < REFUND_BEFORE_CREDIT_RETRY_WINDOW_MS) {
    log.warn(
      logFields,
      'charge.refunded arrived before the credit for its charge — failing the webhook so Stripe redelivers it'
    );
    throw new StripeRefundBeforeCreditError(effect.chargeId);
  }
  log.error(
    logFields,
    'charge.refunded for a charge with no ledger credit — skipped; the credit applies the charge refunds when it lands'
  );
  return { postCommit: [], balanceAfterMinor: null };
}

/**
 * BAL-714 — apply a refunded charge inside the webhook transaction.
 *
 * Each refund is split into the credit and the tax it returned (`splitTopupRefund`, cumulative so
 * repeated partial refunds never drift past the credit). The FULL credit portion is debited, even
 * into a negative balance (user ruling "Allow negative wallet"; a session settles only its own
 * usage, so that debt clears at the client's next top-up), and — only when the charge has a tax invoice — a pending adjustment note is written
 * for the refunded credit and tax. Every write is idempotent per refund id, so each event can
 * re-list every refund of the charge and a replay writes nothing twice.
 *
 * A charge with no ledger row means the refund landed before the credit. The credit path
 * (`applyCredit`) re-reads the charge's refunds and applies them in the same transaction as the
 * credit, so a refund Stripe already held is not lost; one created after that read is covered by
 * the retryable failure in `skipRefundWithNoCredit`.
 */
export async function applyTopupRefunded(
  tx: DbTx,
  effect: TopupRefundedEffect
): Promise<PostCommitEffect[]> {
  return (await applyTopupRefundedWithBalance(tx, effect)).postCommit;
}

/** What applying a refunded charge produced: the post-commit work and the wallet's final balance. */
export interface TopupRefundApplication {
  postCommit: PostCommitEffect[];
  /**
   * The wallet balance after the last refund debit this call wrote, or `null` when it wrote none
   * (a skipped charge, a replay, or refunds that were all tax). A caller that goes on to judge the
   * wallet's balance (the credit path) uses this in place of its own pre-refund figure.
   */
  balanceAfterMinor: number | null;
}

/**
 * `applyTopupRefunded`, also reporting the wallet balance the debits left. The credit path needs
 * it: only cash the wallet actually still holds may clear a debt (ADR-1040 Amendment 6 §F), and a
 * charge refunded in full holds none.
 */
export async function applyTopupRefundedWithBalance(
  tx: DbTx,
  effect: TopupRefundedEffect
): Promise<TopupRefundApplication> {
  const cashIn = await creditLedgerRepository.findCashInByStripeChargeId(effect.chargeId, tx);
  if (cashIn === undefined) {
    return skipRefundWithNoCredit(effect);
  }
  if (cashIn.walletId !== effect.walletId) {
    log.error(
      {
        op: 'applyStripeEffect',
        kind: 'topup_refunded',
        stripeId: effect.chargeId,
        ledgerWalletId: cashIn.walletId,
        metadataWalletId: effect.walletId,
      },
      'charge.refunded wallet differs from the wallet the charge credited — refund not applied'
    );
    return { postCommit: [], balanceAfterMinor: null };
  }

  const chargedMinor = cashIn.chargedAmountMinor ?? cashIn.amountMinor;
  const invoice = await taxDocumentsRepository.findInvoiceForLedgerEntry(cashIn.id, tx);

  // Each refund's "already refunded" figure is the sum of the refunds listed before it.
  const withCumulative = effect.refunds.map((refund, index) => ({
    ...refund,
    refundedBeforeMinor: effect.refunds
      .slice(0, index)
      .reduce((sum, earlier) => sum + earlier.amountMinor, 0),
  }));

  // ORDER IS LOAD-BEARING: the debits are ledger rows on one wallet, written under its lock, and
  // each refund's split was computed against the ones before it. One at a time, in list order.
  let balanceAfterMinor: number | null = null;
  const noteIds = await mapWithConcurrency(withCumulative, 1, async (refund) => {
    const split = splitTopupRefund({
      chargedMinor,
      creditMinor: cashIn.amountMinor,
      refundedBeforeMinor: refund.refundedBeforeMinor,
      refundMinor: refund.amountMinor,
    });
    const debit = await creditLedgerRepository.applyTopupRefund(tx, {
      walletId: cashIn.walletId,
      stripeRefundId: refund.refundId,
      creditPortionMinor: split.creditMinor,
      stripeChargeId: effect.chargeId,
    });
    log.info(
      {
        op: 'applyStripeEffect',
        kind: 'topup_refunded',
        walletId: cashIn.walletId,
        stripeId: refund.refundId,
        chargeId: effect.chargeId,
        outcome: debit.outcome,
        debitedMinor: debit.outcome === 'applied' ? debit.debitedMinor : 0,
        refundedTaxMinor: split.taxMinor,
      },
      'Applied refund to the ledger'
    );
    if (debit.outcome === 'applied') {
      balanceAfterMinor = debit.balanceAfterMinor;
    }
    if (debit.outcome === 'applied' && debit.balanceAfterMinor < 0) {
      log.warn(
        {
          op: 'applyStripeEffect',
          kind: 'topup_refunded',
          walletId: cashIn.walletId,
          stripeId: refund.refundId,
          balanceAfterMinor: debit.balanceAfterMinor,
        },
        'Refund left the wallet balance negative — the debt clears at the next top-up'
      );
    }
    return writeAdjustmentNote(tx, invoice, refund.refundId, split);
  });

  return {
    postCommit: noteIds.flatMap((noteId) =>
      noteId === null ? [] : [(): Promise<void> => enqueueTaxDocumentIssue(noteId)]
    ),
    balanceAfterMinor,
  };
}

/** A pending adjustment note for one refund, or `null` when there is no invoice or it already exists. */
async function writeAdjustmentNote(
  tx: DbTx,
  invoice: TaxDocument | undefined,
  stripeRefundId: string,
  split: { creditMinor: number; taxMinor: number }
): Promise<string | null> {
  if (invoice === undefined) {
    return null;
  }
  return taxDocumentsRepository.createPendingAdjustmentNote(tx, {
    original: invoice,
    stripeRefundId,
    amountExTaxMinor: split.creditMinor,
    taxMinor: split.taxMinor,
  });
}
