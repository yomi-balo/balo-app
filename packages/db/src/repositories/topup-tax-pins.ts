import { eq } from 'drizzle-orm';
import type { TopupTaxPin } from '@balo/shared/tax';
import { db } from '../client';
import { topupTaxPins, type NewTopupTaxPinRecord, type TopupTaxPinRecord } from '../schema';
import type { DbExecutor } from './_shared/db-executor';

/**
 * Thrown when a charge's idempotency key is already pinned for a DIFFERENT wallet. Every key
 * embeds its wallet or its session, so this means an upstream key-derivation bug; the charge
 * must not go ahead on another wallet's pin.
 */
export class TopupTaxPinWalletMismatchError extends Error {
  constructor(
    public readonly idempotencyKey: string,
    public readonly pinnedWalletId: string
  ) {
    super(`Tax pin '${idempotencyKey}' belongs to another wallet (${pinnedWalletId})`);
    this.name = 'TopupTaxPinWalletMismatchError';
  }
}

/** A stored pin and the wallet it was pinned for. */
export interface StoredTopupTaxPin {
  walletId: string;
  pin: TopupTaxPin;
}

export interface PinTopupTaxOnceInput {
  /** The charge's Stripe idempotency key, verbatim. */
  idempotencyKey: string;
  walletId: string;
  pin: TopupTaxPin;
}

export interface PinTopupTaxOnceResult {
  /** The pin to charge with: the one just written, or the one written first. */
  pin: TopupTaxPin;
  /** `true` only for the call that wrote it. */
  created: boolean;
}

function toRecord(input: PinTopupTaxOnceInput): NewTopupTaxPinRecord {
  const { idempotencyKey, walletId, pin } = input;
  const base = { idempotencyKey, walletId, creditMinor: pin.creditMinor, taxMinor: pin.taxMinor };
  if (pin.kind === 'rule') {
    return {
      ...base,
      taxRateBps: pin.rateBps,
      taxLabel: pin.taxLabel,
      taxRuleId: pin.taxRuleId,
      billingEntityId: pin.billingEntityId,
      billingEntityCode: pin.billingEntityCode,
      noRuleReason: null,
    };
  }
  return {
    ...base,
    taxRateBps: null,
    taxLabel: null,
    taxRuleId: null,
    billingEntityId: null,
    billingEntityCode: pin.billingEntityCode,
    noRuleReason: pin.reason,
  };
}

/**
 * Rebuild the domain pin from its row. The table's CHECKs make the two shapes the only ones a
 * row can hold; the throws below are the type-level proof of that, not a reachable path.
 */
function toPin(row: TopupTaxPinRecord): TopupTaxPin {
  if (row.taxRuleId !== null) {
    const { billingEntityId, billingEntityCode, taxRateBps, taxLabel } = row;
    if (
      billingEntityId === null ||
      billingEntityCode === null ||
      taxRateBps === null ||
      taxLabel === null
    ) {
      throw new Error(`topup_tax_pins ${row.id}: a rule pin is missing its rule fields`);
    }
    return {
      kind: 'rule',
      creditMinor: row.creditMinor,
      taxMinor: row.taxMinor,
      rateBps: taxRateBps,
      taxLabel,
      taxRuleId: row.taxRuleId,
      billingEntityId,
      billingEntityCode,
    };
  }
  if (row.noRuleReason === null || row.taxMinor !== 0) {
    throw new Error(`topup_tax_pins ${row.id}: a no-rule pin must carry a reason and no tax`);
  }
  return {
    kind: 'no_rule',
    creditMinor: row.creditMinor,
    taxMinor: 0,
    reason: row.noRuleReason,
    billingEntityCode: row.billingEntityCode,
  };
}

async function selectByKey(
  idempotencyKey: string,
  exec: DbExecutor
): Promise<TopupTaxPinRecord | undefined> {
  const [row] = await exec
    .select()
    .from(topupTaxPins)
    .where(eq(topupTaxPins.idempotencyKey, idempotencyKey))
    .limit(1);
  return row;
}

/**
 * topup_tax_pins (BAL-714) — the ONLY access path. A pin is written once per charge and never
 * changed, so every retry or replay of a charge sends Stripe the same amount and metadata.
 */
export const topupTaxPinsRepository = {
  /**
   * Pin a charge's tax, or return the pin already written for its key. Insert on conflict do
   * nothing, then read back on a miss: two racing callers both get the first pin, and only the
   * writer sees `created: true` (the no-rule alert keys off it).
   *
   * Throws `TopupTaxPinWalletMismatchError` when the key is pinned for another wallet.
   * Tx-composable.
   */
  async pinOnce(
    input: PinTopupTaxOnceInput,
    exec: DbExecutor = db
  ): Promise<PinTopupTaxOnceResult> {
    const [inserted] = await exec
      .insert(topupTaxPins)
      .values(toRecord(input))
      .onConflictDoNothing({ target: topupTaxPins.idempotencyKey })
      .returning();
    if (inserted !== undefined) {
      return { pin: toPin(inserted), created: true };
    }

    const existing = await selectByKey(input.idempotencyKey, exec);
    if (existing === undefined) {
      throw new Error(
        `topup_tax_pins insert conflicted on '${input.idempotencyKey}' but no row was found`
      );
    }
    if (existing.walletId !== input.walletId) {
      throw new TopupTaxPinWalletMismatchError(input.idempotencyKey, existing.walletId);
    }
    return { pin: toPin(existing), created: false };
  },

  /** The pin written for a charge's idempotency key, if any. Tx-composable. */
  async findByKey(
    idempotencyKey: string,
    exec: DbExecutor = db
  ): Promise<StoredTopupTaxPin | undefined> {
    const row = await selectByKey(idempotencyKey, exec);
    return row === undefined ? undefined : { walletId: row.walletId, pin: toPin(row) };
  },
};
