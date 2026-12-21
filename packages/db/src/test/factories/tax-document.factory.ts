import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { TAX_DOCUMENT_DESCRIPTION } from '@balo/shared/tax';
import { db } from '../../client';
import { billingEntities, taxRules } from '../../schema';
import type { CreditLedgerEntry, CreditWallet, TaxDocument } from '../../schema';
import { creditLedgerRepository } from '../../repositories/credit-ledger';
import { taxDocumentsRepository } from '../../repositories/tax-documents';
import { creditWalletFactory } from './credit-wallet.factory';

/** The live Balo AU company and its domestic GST rule, both seeded by migration 0146. */
export interface SeededAuGst {
  billingEntityId: string;
  taxRuleId: string;
  taxLabel: string;
  rateBps: number;
}

export async function seededAuGst(): Promise<SeededAuGst> {
  const [row] = await db
    .select({
      billingEntityId: billingEntities.id,
      taxRuleId: taxRules.id,
      taxLabel: taxRules.taxLabel,
      rateBps: taxRules.rateBps,
    })
    .from(taxRules)
    .innerJoin(billingEntities, eq(billingEntities.id, taxRules.billingEntityId))
    .where(
      and(
        eq(billingEntities.code, 'AU'),
        eq(taxRules.clientScope, 'domestic'),
        eq(taxRules.taxIdCondition, 'any'),
        isNull(taxRules.deletedAt),
        isNull(billingEntities.deletedAt)
      )
    )
    .limit(1);
  if (row === undefined) {
    throw new Error('seeded Balo AU domestic GST rule missing');
  }
  const { rateBps } = row;
  if (rateBps === null) {
    throw new Error('seeded Balo AU domestic GST rule has no rate');
  }
  return { ...row, rateBps };
}

interface TaxedCashInFactoryOverrides {
  /** Reuse an existing wallet instead of seeding one. */
  wallet?: CreditWallet;
  /** Credit to the wallet (ex tax). Default A$2,000. */
  creditMinor?: number;
  /** Tax charged on top. Default 10% of the credit. */
  taxMinor?: number;
  /** Stamped on the ledger row. Default a fresh `ch_…`. */
  stripeChargeId?: string;
}

export interface TaxedCashInFactoryResult extends SeededAuGst {
  wallet: CreditWallet;
  companyId: string;
  /** The `auto_topup` cash-in row, carrying the tax triplet. */
  entry: CreditLedgerEntry;
  stripeChargeId: string;
}

/**
 * Seeds a taxed cash-in through the real ledger primitive (BAL-714): an `auto_topup` credit
 * (a system reason, so no member is needed) with the Balo AU GST triplet and a Stripe charge
 * id, the shape the webhook writes. Seeds a wallet unless one is passed.
 */
export async function taxedCashInFactory(
  overrides: TaxedCashInFactoryOverrides = {}
): Promise<TaxedCashInFactoryResult> {
  const gst = await seededAuGst();
  const wallet = overrides.wallet ?? (await creditWalletFactory()).wallet;
  const creditMinor = overrides.creditMinor ?? 200_000;
  const taxMinor = overrides.taxMinor ?? Math.round((creditMinor * gst.rateBps) / 10_000);
  const stripeChargeId = overrides.stripeChargeId ?? `ch_${randomUUID()}`;

  const { entry } = await creditLedgerRepository.postEntry({
    walletId: wallet.id,
    entryType: 'purchase',
    reason: 'auto_topup',
    amountMinor: creditMinor,
    idempotencyKey: `auto_topup:${wallet.id}:${randomUUID()}`,
    chargedCurrency: 'AUD',
    chargedAmountMinor: creditMinor + taxMinor,
    stripePaymentIntentId: `pi_${randomUUID()}`,
    stripeChargeId,
    taxMinor,
    taxRuleId: gst.taxRuleId,
    billingEntityId: gst.billingEntityId,
  });

  return { ...gst, wallet, companyId: wallet.companyId, entry, stripeChargeId };
}

export interface PendingTaxInvoiceFactoryResult extends TaxedCashInFactoryResult {
  invoice: TaxDocument;
}

/** Seeds a taxed cash-in (above) and its pending tax invoice, via the repository. */
export async function pendingTaxInvoiceFactory(
  overrides: TaxedCashInFactoryOverrides = {}
): Promise<PendingTaxInvoiceFactoryResult> {
  const cashIn = await taxedCashInFactory(overrides);
  const taxMinor = cashIn.entry.taxMinor ?? 0;
  const id = await db.transaction((tx) =>
    taxDocumentsRepository.createPendingInvoice(tx, {
      billingEntityId: cashIn.billingEntityId,
      companyId: cashIn.companyId,
      creditLedgerId: cashIn.entry.id,
      amountExTaxMinor: cashIn.entry.amountMinor,
      taxMinor,
      taxLabel: cashIn.taxLabel,
      taxRateBps: cashIn.rateBps,
      description: TAX_DOCUMENT_DESCRIPTION,
    })
  );
  const invoice = await taxDocumentsRepository.findById(id);
  if (invoice === undefined) {
    throw new Error('pending tax invoice insert failed');
  }
  return { ...cashIn, invoice };
}
