import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { TopupTaxPin } from '@balo/shared/tax';
import { db } from '../client';
import { topupTaxPins } from '../schema';
import { creditWalletFactory, seededAuGst } from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import { billingConfigRepository } from './billing-config';
import { topupTaxPinsRepository, TopupTaxPinWalletMismatchError } from './topup-tax-pins';

/** A Balo AU GST pin on a A$2,000 credit. */
async function auGstPin(creditMinor = 200_000): Promise<TopupTaxPin> {
  const gst = await seededAuGst();
  return {
    kind: 'rule',
    creditMinor,
    taxMinor: Math.round((creditMinor * gst.rateBps) / 10_000),
    rateBps: gst.rateBps,
    taxLabel: gst.taxLabel,
    taxRuleId: gst.taxRuleId,
    billingEntityId: gst.billingEntityId,
    billingEntityCode: 'AU',
  };
}

function purchaseKey(walletId: string): string {
  return `purchase:${walletId}:page:${randomUUID()}`;
}

describe('topupTaxPinsRepository.pinOnce', () => {
  it('writes a rule pin once and reads it back field for field', async () => {
    const { wallet } = await creditWalletFactory();
    const pin = await auGstPin();
    const key = purchaseKey(wallet.id);

    const result = await topupTaxPinsRepository.pinOnce({
      idempotencyKey: key,
      walletId: wallet.id,
      pin,
    });

    expect(result).toEqual({ pin, created: true });
    expect(await topupTaxPinsRepository.findByKey(key)).toEqual({ walletId: wallet.id, pin });
  });

  it('a second call for the same key returns the FIRST pin, created: false (replays charge the same amount)', async () => {
    const { wallet } = await creditWalletFactory();
    const key = purchaseKey(wallet.id);
    const first = await auGstPin(200_000);
    await topupTaxPinsRepository.pinOnce({ idempotencyKey: key, walletId: wallet.id, pin: first });

    // A rule edit between attempts would resolve a different pin; the stored one must win.
    const second = await topupTaxPinsRepository.pinOnce({
      idempotencyKey: key,
      walletId: wallet.id,
      pin: {
        kind: 'no_rule',
        creditMinor: 500_000,
        taxMinor: 0,
        reason: 'rule_disabled',
        billingEntityCode: 'AU',
      },
    });

    expect(second).toEqual({ pin: first, created: false });
    const rows = await db.select().from(topupTaxPins).where(eq(topupTaxPins.idempotencyKey, key));
    expect(rows).toHaveLength(1);
  });

  it('throws when the key is already pinned for ANOTHER wallet, and leaves the pin untouched', async () => {
    const { wallet } = await creditWalletFactory();
    const { wallet: other } = await creditWalletFactory();
    const key = purchaseKey(wallet.id);
    const pin = await auGstPin();
    await topupTaxPinsRepository.pinOnce({ idempotencyKey: key, walletId: wallet.id, pin });

    await expect(
      topupTaxPinsRepository.pinOnce({ idempotencyKey: key, walletId: other.id, pin })
    ).rejects.toBeInstanceOf(TopupTaxPinWalletMismatchError);
    expect(await topupTaxPinsRepository.findByKey(key)).toEqual({ walletId: wallet.id, pin });
  });

  it('round-trips a no-rule pin, with and without a routed billing company', async () => {
    const { wallet } = await creditWalletFactory();
    const routed: TopupTaxPin = {
      kind: 'no_rule',
      creditMinor: 50_000,
      taxMinor: 0,
      reason: 'rule_disabled',
      billingEntityCode: 'AU',
    };
    const unrouted: TopupTaxPin = {
      kind: 'no_rule',
      creditMinor: 50_000,
      taxMinor: 0,
      reason: 'no_route',
      billingEntityCode: null,
    };
    const routedKey = `auto_topup:${wallet.id}:${randomUUID()}`;
    const unroutedKey = `overdraft_settlement:${randomUUID()}`;

    await topupTaxPinsRepository.pinOnce({
      idempotencyKey: routedKey,
      walletId: wallet.id,
      pin: routed,
    });
    await topupTaxPinsRepository.pinOnce({
      idempotencyKey: unroutedKey,
      walletId: wallet.id,
      pin: unrouted,
    });

    expect((await topupTaxPinsRepository.findByKey(routedKey))?.pin).toEqual(routed);
    expect((await topupTaxPinsRepository.findByKey(unroutedKey))?.pin).toEqual(unrouted);
  });

  it('round-trips a 0% rule pin (an overseas company): rule recorded, no tax', async () => {
    const { wallet } = await creditWalletFactory();
    const { rules } = await billingConfigRepository.loadConfig();
    const foreign = rules.find(
      (r) =>
        r.billingEntityCode === 'AU' && r.clientScope === 'foreign' && r.taxIdCondition === 'any'
    );
    if (foreign?.rateBps !== 0) {
      throw new Error('seeded AU foreign 0% rule missing');
    }
    const pin: TopupTaxPin = {
      kind: 'rule',
      creditMinor: 30_000,
      taxMinor: 0,
      rateBps: 0,
      taxLabel: foreign.taxLabel,
      taxRuleId: foreign.id,
      billingEntityId: foreign.billingEntityId,
      billingEntityCode: 'AU',
    };
    const key = purchaseKey(wallet.id);

    await topupTaxPinsRepository.pinOnce({ idempotencyKey: key, walletId: wallet.id, pin });

    expect((await topupTaxPinsRepository.findByKey(key))?.pin).toEqual(pin);
  });

  it("composes under the caller's transaction: a rolled-back pin is gone", async () => {
    const { wallet } = await creditWalletFactory();
    const key = purchaseKey(wallet.id);
    const pin = await auGstPin();

    await expect(
      db.transaction(async (tx) => {
        const result = await topupTaxPinsRepository.pinOnce(
          { idempotencyKey: key, walletId: wallet.id, pin },
          tx
        );
        expect(result.created).toBe(true);
        expect(await topupTaxPinsRepository.findByKey(key, tx)).toEqual({
          walletId: wallet.id,
          pin,
        });
        throw new Error('abort after pin');
      })
    ).rejects.toThrow('abort after pin');

    expect(await topupTaxPinsRepository.findByKey(key)).toBeUndefined();
  });
});

describe('topupTaxPinsRepository.findByKey', () => {
  it('returns undefined for a key that was never pinned', async () => {
    expect(await topupTaxPinsRepository.findByKey(`purchase:${randomUUID()}`)).toBeUndefined();
  });
});

describe('topup_tax_pins CHECK backstops', () => {
  it('refuses tax on a no-rule pin', async () => {
    const { wallet } = await creditWalletFactory();
    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx.insert(topupTaxPins).values({
          idempotencyKey: purchaseKey(wallet.id),
          walletId: wallet.id,
          creditMinor: 10_000,
          taxMinor: 1_000,
          noRuleReason: 'rule_disabled',
        }),
      'topup_tax_pins_no_rule_untaxed'
    );
  });

  it('refuses a rule pin missing its label', async () => {
    const { wallet } = await creditWalletFactory();
    const gst = await seededAuGst();
    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx.insert(topupTaxPins).values({
          idempotencyKey: purchaseKey(wallet.id),
          walletId: wallet.id,
          creditMinor: 10_000,
          taxMinor: 1_000,
          taxRateBps: gst.rateBps,
          taxRuleId: gst.taxRuleId,
          billingEntityId: gst.billingEntityId,
          billingEntityCode: 'AU',
        }),
      'topup_tax_pins_rule_fields_together'
    );
  });

  it('refuses a pin that names both a rule and a no-rule reason', async () => {
    const { wallet } = await creditWalletFactory();
    const gst = await seededAuGst();
    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx.insert(topupTaxPins).values({
          idempotencyKey: purchaseKey(wallet.id),
          walletId: wallet.id,
          creditMinor: 10_000,
          taxMinor: 1_000,
          taxRateBps: gst.rateBps,
          taxLabel: gst.taxLabel,
          taxRuleId: gst.taxRuleId,
          billingEntityId: gst.billingEntityId,
          billingEntityCode: 'AU',
          noRuleReason: 'rule_disabled',
        }),
      'topup_tax_pins_rule_xor_reason'
    );
  });

  it('refuses a zero credit', async () => {
    const { wallet } = await creditWalletFactory();
    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx.insert(topupTaxPins).values({
          idempotencyKey: purchaseKey(wallet.id),
          walletId: wallet.id,
          creditMinor: 0,
          taxMinor: 0,
          noRuleReason: 'no_route',
        }),
      'topup_tax_pins_credit_positive'
    );
  });
});
