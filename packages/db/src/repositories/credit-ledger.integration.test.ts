import { describe, it, expect } from 'vitest';
import { and, asc, eq } from 'drizzle-orm';
import { creditCoversOutstandingDebt } from '@balo/shared/credit';
import { db } from '../client';
import {
  auditEvents,
  creditLedger,
  creditSessions,
  creditWallets,
  type AuditEvent,
} from '../schema';
import {
  creditWalletFactory,
  expertFactory,
  seededAuGst,
  taxedCashInFactory,
  userFactory,
} from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import {
  applyLedgerEntry,
  creditLedgerRepository,
  WalletNotFoundError,
  LedgerIdempotencyConflictError,
  type ApplyLedgerEntryInput,
} from './credit-ledger';
import { creditWalletsRepository } from './credit-wallets';
import { deriveIdempotencyKey } from './_shared/credit-idempotency';
import { acquireWalletLock } from './_shared/wallet-lock';

/**
 * Integration tests for the atomic ledger-write primitive (BAL-376). Covers invariants
 * #3 (cache == ledger sum), #4 (idempotent replay is a no-op), #7 (consume/settlement
 * carry member attribution + a same-txn audit row), #8 (only amount_minor is in balance
 * math), plus the ADR concurrency criterion and same-txn rollback atomicity. Exercises
 * `_shared/credit-audit.ts` and `_shared/wallet-lock.ts` indirectly. Factories only.
 *
 * CONCURRENCY CAVEAT: the harness test-client is a `max:1` pool inside a single per-test
 * transaction, so TRUE parallel connections aren't available. The "single-in-flight"
 * guarantee is modelled DETERMINISTICALLY by sequential replays of the same key behind
 * the advisory lock + idempotency backstop (see the auto-top-up test).
 */

/**
 * Seed a minimal real `credit_sessions` row for a wallet — the `credit_ledger.session_id`
 * FK (BAL-378) now RESTRICTs to a live session, so `session_consume` / `overdraft_settlement`
 * entries can no longer point at a bare random uuid. Returns the new session id.
 */
async function seedSessionId(
  wallet: { id: string; companyId: string },
  memberId: string
): Promise<string> {
  const expert = await expertFactory();
  const [session] = await db
    .insert(creditSessions)
    .values({
      walletId: wallet.id,
      companyId: wallet.companyId,
      expertProfileId: expert.id,
      initiatingMemberId: memberId,
      estimatedMinutes: 10,
      expertRateMinorPerHour: 12_000,
      clientRateMinorPerMinute: 250,
      expertRateMinorPerMinute: 200,
      effectiveCeilingMinor: 15_000,
    })
    .returning();
  if (session === undefined) {
    throw new Error('failed to seed credit session');
  }
  return session.id;
}

/**
 * Read credit audit rows for a wallet + action, oldest first.
 *
 * Ordered by the BAL-426 trail contract — `created_at` then `seq`, both ascending. NEVER `id`:
 * it is `defaultRandom()`, and `created_at` is the TRANSACTION timestamp, so `(created_at, id)`
 * is a coin flip for rows written in one `db.transaction`.
 */
async function auditRowsFor(walletId: string, action: string): Promise<AuditEvent[]> {
  return db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.entityId, walletId), eq(auditEvents.action, action)))
    .orderBy(asc(auditEvents.createdAt), asc(auditEvents.seq));
}

describe('applyLedgerEntry — invariant #3 (cache == ledger sum)', () => {
  it('keeps balance_minor == SUM(amount_minor) and each balance_after_minor on the running sum', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();
    const sessionId = await seedSessionId(wallet, member.id);

    const posts: ApplyLedgerEntryInput[] = [
      {
        walletId: wallet.id,
        entryType: 'purchase',
        reason: 'manual_purchase',
        amountMinor: 5000,
        idempotencyKey: 'k1',
        memberId: member.id, // manual_purchase is member-attributed (BAL-382 / Decision C)
      },
      {
        walletId: wallet.id,
        entryType: 'consume',
        reason: 'session_consume',
        amountMinor: -1200,
        idempotencyKey: 'k2',
        memberId: member.id,
        sessionId,
      },
      {
        walletId: wallet.id,
        entryType: 'purchase',
        reason: 'auto_topup',
        amountMinor: 2000,
        idempotencyKey: 'k3',
      },
      {
        walletId: wallet.id,
        entryType: 'consume',
        reason: 'session_consume',
        amountMinor: -300,
        idempotencyKey: 'k4',
        memberId: member.id,
        sessionId,
      },
    ];

    let running = 0;
    for (const input of posts) {
      running += input.amountMinor;
      const { entry, wallet: after } = await creditLedgerRepository.postEntry(input);
      expect(entry.balanceAfterMinor).toBe(running);
      expect(after.balanceMinor).toBe(running);
    }

    // Final cache == ledger sum.
    const finalWallet = await db.query.creditWallets.findFirst({
      where: eq(creditWallets.id, wallet.id),
    });
    const ledgerSum = await creditLedgerRepository.sumAmountByWallet(wallet.id);
    expect(finalWallet?.balanceMinor).toBe(5500);
    expect(ledgerSum).toBe(5500);
    expect(finalWallet?.balanceMinor).toBe(ledgerSum);

    // Every row's snapshot lies on the running sum, in insertion order.
    const rows = await creditLedgerRepository.listByWallet(wallet.id);
    expect(rows.map((r) => r.balanceAfterMinor)).toEqual([5000, 3800, 5800, 5500]);
  });

  it('permits a negative balance (overdraft grace — the primitive is mechanism, not policy)', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();
    const { wallet: after } = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'consume',
      reason: 'session_consume',
      amountMinor: -4200,
      idempotencyKey: 'overdraft_1',
      memberId: member.id,
      sessionId: await seedSessionId(wallet, member.id),
    });
    expect(after.balanceMinor).toBe(-4200);
  });
});

describe('applyLedgerEntry — invariant #4 (idempotent replay is a no-op)', () => {
  it('a replayed idempotency key returns deduped:true, one row, balance unchanged', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();
    const key = deriveIdempotencyKey({ reason: 'manual_purchase', paymentIntentId: 'pi_dup' });

    const first = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 9000,
      idempotencyKey: key,
      memberId: member.id,
      stripePaymentIntentId: 'pi_dup',
    });
    expect(first.deduped).toBe(false);
    expect(first.wallet.balanceMinor).toBe(9000);

    const second = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 9000,
      idempotencyKey: key,
      memberId: member.id,
      stripePaymentIntentId: 'pi_dup',
    });
    expect(second.deduped).toBe(true);
    expect(second.entry.id).toBe(first.entry.id); // same row returned
    expect(second.wallet.balanceMinor).toBe(9000); // NOT double-credited

    const rows = await creditLedgerRepository.listByWallet(wallet.id);
    expect(rows).toHaveLength(1);
  });

  it('ADR concurrency criterion: sequential replays of one auto-top-up key credit exactly once', async () => {
    // Models "two near-simultaneous consumes each below threshold": the second attempt
    // (same threshold-crossing key) serializes behind the advisory lock and no-ops. Under
    // max:1 this is deterministic sequential replay (see file header caveat).
    const { wallet } = await creditWalletFactory();
    const reloadKey = deriveIdempotencyKey({
      reason: 'auto_topup',
      walletId: wallet.id,
      triggeringEntryId: 'led_trigger',
    });

    const a = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor: 10_000,
      idempotencyKey: reloadKey,
    });
    const b = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor: 10_000,
      idempotencyKey: reloadKey,
    });

    expect(a.deduped).toBe(false);
    expect(b.deduped).toBe(true);
    expect(await creditLedgerRepository.sumAmountByWallet(wallet.id)).toBe(10_000); // one reload only
  });

  it('rejects a replayed key with a DIFFERENT payload (no silent dedup onto the wrong write)', async () => {
    const { wallet } = await creditWalletFactory();

    const first = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'adjustment',
      reason: 'adjustment',
      amountMinor: 5000,
      idempotencyKey: 'adj_conflict',
    });
    expect(first.deduped).toBe(false);

    // Same key, DIFFERENT amount ⇒ conflict, not a silent no-op.
    await expect(
      creditLedgerRepository.postEntry({
        walletId: wallet.id,
        entryType: 'adjustment',
        reason: 'adjustment',
        amountMinor: -9999,
        idempotencyKey: 'adj_conflict',
      })
    ).rejects.toBeInstanceOf(LedgerIdempotencyConflictError);

    // The original write is untouched: one row, balance still 5000.
    const rows = await creditLedgerRepository.listByWallet(wallet.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.amountMinor).toBe(5000);
    const w = await db.query.creditWallets.findFirst({ where: eq(creditWallets.id, wallet.id) });
    expect(w?.balanceMinor).toBe(5000);
  });

  it('rejects the same key reused across a DIFFERENT wallet (global-unique token collision)', async () => {
    const a = await creditWalletFactory();
    const b = await creditWalletFactory();

    await creditLedgerRepository.postEntry({
      walletId: a.wallet.id,
      entryType: 'adjustment',
      reason: 'adjustment',
      amountMinor: 3000,
      idempotencyKey: 'adj_shared_token',
    });

    // The same token on wallet B would otherwise dedup onto A's row and credit B nothing —
    // now surfaced as a conflict (security review L-2).
    await expect(
      creditLedgerRepository.postEntry({
        walletId: b.wallet.id,
        entryType: 'adjustment',
        reason: 'adjustment',
        amountMinor: 3000,
        idempotencyKey: 'adj_shared_token',
      })
    ).rejects.toBeInstanceOf(LedgerIdempotencyConflictError);

    expect(await creditLedgerRepository.sumAmountByWallet(b.wallet.id)).toBe(0);
    expect(await creditLedgerRepository.sumAmountByWallet(a.wallet.id)).toBe(3000);
  });
});

describe('applyLedgerEntry — invariant #7 (attribution + same-txn audit)', () => {
  it('a session_consume writes member_id AND exactly one credit_wallet.consumed audit row', async () => {
    const { wallet, companyId } = await creditWalletFactory();
    const member = await userFactory();
    const sessionId = await seedSessionId(wallet, member.id);

    const { entry } = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'consume',
      reason: 'session_consume',
      amountMinor: -750,
      idempotencyKey: 'consume_1',
      memberId: member.id,
      sessionId,
    });

    expect(entry.memberId).toBe(member.id);

    const rows = await auditRowsFor(wallet.id, 'credit_wallet.consumed');
    expect(rows).toHaveLength(1);
    const [audit] = rows;
    expect(audit?.actorUserId).toBe(member.id);
    expect(audit?.entityType).toBe('credit_wallet');
    expect(audit?.entityId).toBe(wallet.id);
    expect(audit?.metadata).toMatchObject({
      companyId,
      ledgerEntryId: entry.id,
      sessionId,
      entryType: 'consume',
      reason: 'session_consume',
      amountMinor: -750,
      balanceAfterMinor: -750,
    });
    // Fee-boundary: the audit metadata carries NO margin/markup/fee/quote (invariant #2).
    expect(JSON.stringify(audit?.metadata)).not.toContain('baloFeeBps');
    expect(JSON.stringify(audit?.metadata)).not.toContain('markup');
  });

  it('an overdraft_settlement writes a credit_wallet.settled audit row attributed to the member', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();
    const sessionId = await seedSessionId(wallet, member.id);

    await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'overdraft_settlement',
      amountMinor: 3000,
      idempotencyKey: deriveIdempotencyKey({ reason: 'overdraft_settlement', sessionId }),
      memberId: member.id,
      sessionId,
    });

    const rows = await auditRowsFor(wallet.id, 'credit_wallet.settled');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actorUserId).toBe(member.id);
  });

  it('a system entry (auto_topup) writes NO audit row and NO member attribution', async () => {
    const { wallet } = await creditWalletFactory();
    await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor: 10_000,
      idempotencyKey: 'topup_sys',
    });
    const consumed = await auditRowsFor(wallet.id, 'credit_wallet.consumed');
    const settled = await auditRowsFor(wallet.id, 'credit_wallet.settled');
    expect(consumed).toHaveLength(0);
    expect(settled).toHaveLength(0);
  });

  it('rolls back BOTH the ledger row and the audit row when the txn throws AFTER the write', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();
    // Seed the session OUTSIDE the rolled-back txn (the FK must resolve to a live row).
    const sessionId = await seedSessionId(wallet, member.id);

    await expect(
      db.transaction(async (tx) => {
        await applyLedgerEntry(tx, {
          walletId: wallet.id,
          entryType: 'consume',
          reason: 'session_consume',
          amountMinor: -500,
          idempotencyKey: 'rollback_1',
          memberId: member.id,
          sessionId,
        });
        throw new Error('force rollback');
      })
    ).rejects.toThrow('force rollback');

    // Nothing persisted: no ledger row, no audit row, balance untouched.
    const rows = await creditLedgerRepository.listByWallet(wallet.id);
    expect(rows).toHaveLength(0);
    const audits = await auditRowsFor(wallet.id, 'credit_wallet.consumed');
    expect(audits).toHaveLength(0);
    const w = await db.query.creditWallets.findFirst({ where: eq(creditWallets.id, wallet.id) });
    expect(w?.balanceMinor).toBe(0);
  });

  it('throws (before any write) when a session_consume arrives without a memberId', async () => {
    const { wallet } = await creditWalletFactory();
    await expect(
      creditLedgerRepository.postEntry({
        walletId: wallet.id,
        entryType: 'consume',
        reason: 'session_consume',
        amountMinor: -100,
        idempotencyKey: 'missing_member',
      })
    ).rejects.toThrow(/requires a memberId/i);
    expect(await creditLedgerRepository.listByWallet(wallet.id)).toHaveLength(0);
  });
});

describe('applyLedgerEntry — invariant #8 (only amount_minor moves the balance)', () => {
  it('records charged_currency/charged_amount/fx_rate but moves balance by amount_minor only', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();

    const { entry, wallet: after } = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'overdraft_settlement',
      amountMinor: 1000, // AUD 10.00 — the ONLY balance-affecting figure
      chargedCurrency: 'GBP',
      chargedAmountMinor: 520, // what the card was billed
      fxRate: '0.52000000',
      idempotencyKey: 'fx_1',
      memberId: member.id,
      sessionId: await seedSessionId(wallet, member.id),
    });

    // The charged fields are recorded…
    expect(entry.chargedCurrency).toBe('GBP');
    expect(entry.chargedAmountMinor).toBe(520);
    expect(entry.fxRate).toBe('0.52000000');
    // …but the balance moved by amount_minor (1000), never the charged 520.
    expect(entry.balanceAfterMinor).toBe(1000);
    expect(after.balanceMinor).toBe(1000);
  });
});

describe('applyLedgerEntry — BAL-382 reconciliation columns + manual_purchase audit', () => {
  it('round-trips stripe_charge_id + stripe_balance_transaction_id on an insert (Decision A)', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();

    const { entry } = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 5000,
      idempotencyKey: 'recon_1',
      memberId: member.id,
      stripePaymentIntentId: 'pi_recon',
      stripeChargeId: 'ch_recon',
      stripeBalanceTransactionId: 'txn_recon',
    });

    expect(entry.stripePaymentIntentId).toBe('pi_recon');
    expect(entry.stripeChargeId).toBe('ch_recon');
    expect(entry.stripeBalanceTransactionId).toBe('txn_recon');

    // Re-read from the DB — confirms real persistence, not just the returning() row.
    const persisted = await creditLedgerRepository.findByIdempotencyKey('recon_1');
    expect(persisted?.stripeChargeId).toBe('ch_recon');
    expect(persisted?.stripeBalanceTransactionId).toBe('txn_recon');
  });

  it('leaves the reconciliation columns null when omitted', async () => {
    const { wallet } = await creditWalletFactory();
    const { entry } = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor: 4000,
      idempotencyKey: 'recon_null',
    });
    expect(entry.stripeChargeId).toBeNull();
    expect(entry.stripeBalanceTransactionId).toBeNull();
  });

  it('a manual_purchase (with memberId) writes exactly one credit_wallet.purchased audit row', async () => {
    const { wallet, companyId } = await creditWalletFactory();
    const member = await userFactory();

    const { entry } = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 12_000,
      idempotencyKey: 'purchase_audit_1',
      memberId: member.id,
      stripePaymentIntentId: 'pi_audit',
      stripeChargeId: 'ch_audit',
      stripeBalanceTransactionId: 'txn_audit',
    });

    const rows = await auditRowsFor(wallet.id, 'credit_wallet.purchased');
    expect(rows).toHaveLength(1);
    const [audit] = rows;
    expect(audit?.actorUserId).toBe(member.id);
    expect(audit?.entityType).toBe('credit_wallet');
    expect(audit?.entityId).toBe(wallet.id);
    expect(audit?.metadata).toMatchObject({
      companyId,
      ledgerEntryId: entry.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 12_000,
      balanceAfterMinor: 12_000,
    });
    // The Stripe reference ids live on the ledger row, NOT in the audit metadata.
    expect(JSON.stringify(audit?.metadata)).not.toContain('ch_audit');
  });

  it('an auto_topup writes NO audit row (system entry — Decision C)', async () => {
    const { wallet } = await creditWalletFactory();
    await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor: 10_000,
      idempotencyKey: 'topup_no_audit',
    });
    expect(await auditRowsFor(wallet.id, 'credit_wallet.purchased')).toHaveLength(0);
    expect(await auditRowsFor(wallet.id, 'credit_wallet.consumed')).toHaveLength(0);
    expect(await auditRowsFor(wallet.id, 'credit_wallet.settled')).toHaveLength(0);
  });

  it('throws (before any write) when a manual_purchase arrives without a memberId', async () => {
    const { wallet } = await creditWalletFactory();
    await expect(
      creditLedgerRepository.postEntry({
        walletId: wallet.id,
        entryType: 'purchase',
        reason: 'manual_purchase',
        amountMinor: 100,
        idempotencyKey: 'purchase_missing_member',
      })
    ).rejects.toThrow(/requires a memberId/i);
    expect(await creditLedgerRepository.listByWallet(wallet.id)).toHaveLength(0);
  });
});

describe('applyLedgerEntry — expiry & missing wallet', () => {
  it('rolls expires_at forward on a normal entry but NOT on a dormancy-expiry entry', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();

    // A normal purchase stamps expires_at ~ now + 12 months.
    const { wallet: afterPurchase } = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 10_000,
      idempotencyKey: 'exp_purchase',
      memberId: member.id,
    });
    expect(afterPurchase.expiresAt).not.toBeNull();
    const stamped = afterPurchase.expiresAt as Date;
    const monthsAhead = (stamped.getTime() - Date.now()) / (1000 * 60 * 60 * 24 * 30);
    expect(monthsAhead).toBeGreaterThan(11);
    expect(monthsAhead).toBeLessThan(13);

    // A dormancy-expiry entry debits but must NOT extend the wallet's own life.
    const { wallet: afterExpiry } = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'expiry',
      reason: 'dormancy_expiry',
      amountMinor: -10_000,
      idempotencyKey: 'exp_sweep',
    });
    expect(afterExpiry.expiresAt?.getTime()).toBe(stamped.getTime());
    expect(afterExpiry.balanceMinor).toBe(0);
  });

  it('throws WalletNotFoundError for an unknown wallet (whole txn rolls back)', async () => {
    const member = await userFactory();
    await expect(
      creditLedgerRepository.postEntry({
        walletId: '00000000-0000-0000-0000-000000000000',
        entryType: 'purchase',
        reason: 'manual_purchase',
        amountMinor: 100,
        idempotencyKey: 'ghost',
        memberId: member.id, // manual_purchase requires attribution (Decision C); wallet lookup still throws
      })
    ).rejects.toBeInstanceOf(WalletNotFoundError);
  });

  it('rejects a zero-amount entry (CHECK amount_minor <> 0)', async () => {
    const { wallet } = await creditWalletFactory();
    await expect(
      creditLedgerRepository.postEntry({
        walletId: wallet.id,
        entryType: 'adjustment',
        reason: 'adjustment',
        amountMinor: 0,
        idempotencyKey: 'zero',
      })
    ).rejects.toThrow();
  });
});

describe('creditLedgerRepository reads', () => {
  it('findByIdempotencyKey returns the entry; listByWallet is created_at asc', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();
    await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 100,
      idempotencyKey: 'read_1',
      memberId: member.id,
    });
    const found = await creditLedgerRepository.findByIdempotencyKey('read_1');
    expect(found?.amountMinor).toBe(100);

    const missing = await creditLedgerRepository.findByIdempotencyKey('nope');
    expect(missing).toBeUndefined();
  });

  it('sumAmountByWallet returns 0 for a wallet with no entries', async () => {
    const { wallet } = await creditWalletFactory();
    expect(await creditLedgerRepository.sumAmountByWallet(wallet.id)).toBe(0);
  });
});

describe('creditLedgerRepository.getLatestEntryId (BAL-379 auto-top-up)', () => {
  it('returns undefined for a wallet with no ledger rows', async () => {
    const { wallet } = await creditWalletFactory();
    expect(await creditLedgerRepository.getLatestEntryId(wallet.id, db)).toBeUndefined();
  });

  it('returns the max-seq (latest) entry id, stable across repeated reads', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();
    const first = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 5000,
      idempotencyKey: 'gle_1',
      memberId: member.id,
    });
    const second = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 3000,
      idempotencyKey: 'gle_2',
      memberId: member.id,
    });

    const latest = await creditLedgerRepository.getLatestEntryId(wallet.id, db);
    expect(latest).toBe(second.entry.id);
    expect(latest).not.toBe(first.entry.id);
    // Stable across repeated reads (no interleaving write).
    expect(await creditLedgerRepository.getLatestEntryId(wallet.id, db)).toBe(second.entry.id);
  });

  it('exactly once per crossing: the reload changes the latest entry (re-eval inert) and credits once', async () => {
    const { wallet } = await creditWalletFactory({ values: { balanceMinor: 1000 } });
    const member = await userFactory();

    // The entry that produced the below-threshold resting balance = the trigger. The engine
    // pins it as `triggeringEntryId` under the wallet lock.
    const trigger = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 1000,
      idempotencyKey: 'crossing_trigger',
      memberId: member.id,
    });
    const triggeringEntryId = await creditLedgerRepository.getLatestEntryId(wallet.id, db);
    expect(triggeringEntryId).toBe(trigger.entry.id);

    // The reload the webhook credits, keyed on the pinned trigger entry.
    const reloadKey = deriveIdempotencyKey({
      reason: 'auto_topup',
      walletId: wallet.id,
      triggeringEntryId: triggeringEntryId as string,
    });
    const reload = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor: 10_000,
      idempotencyKey: reloadKey,
    });
    expect(reload.deduped).toBe(false);

    // The latest entry is now the reload → a re-evaluation pins a DIFFERENT entry ⇒ a
    // different key ⇒ this crossing can never re-fire.
    expect(await creditLedgerRepository.getLatestEntryId(wallet.id, db)).toBe(reload.entry.id);
    expect(await creditLedgerRepository.getLatestEntryId(wallet.id, db)).not.toBe(
      triggeringEntryId
    );

    // A replayed webhook (same crossing key) dedups → one reload row, credited once.
    const replay = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor: 10_000,
      idempotencyKey: reloadKey,
    });
    expect(replay.deduped).toBe(true);

    const autoTopupRows = (await creditLedgerRepository.listByWallet(wallet.id)).filter(
      (r) => r.reason === 'auto_topup'
    );
    expect(autoTopupRows).toHaveLength(1);
    expect(await creditLedgerRepository.sumAmountByWallet(wallet.id)).toBe(11_000); // 1000 + one reload
  });

  // Models the engine's Phase-1 read-under-lock. The single-in-flight guarantee (two
  // concurrent evaluations pin the SAME entry id ⇒ one Stripe key) is validated
  // DETERMINISTICALLY here: the max:1 test pool has no true parallel connection (see the
  // header CONCURRENCY CAVEAT), so we assert two SEQUENTIAL locked reads agree with no
  // interleaving writer — the property the advisory lock provides between real evaluations.
  it('two sequential locked reads of the crossing agree (single-in-flight, deterministic)', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();
    const trigger = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 1000,
      idempotencyKey: 'locked_read_trigger',
      memberId: member.id,
    });

    const lockedRead = (): Promise<string | undefined> =>
      db.transaction(async (tx) => {
        await acquireWalletLock(tx, wallet.id);
        return creditLedgerRepository.getLatestEntryId(wallet.id, tx);
      });

    const first = await lockedRead();
    const second = await lockedRead();
    expect(first).toBe(trigger.entry.id);
    expect(second).toBe(first);
  });
});

describe('creditLedgerRepository.expireDormantBalance (BAL-380 dormancy expiry)', () => {
  const now = new Date('2027-06-01T00:00:00.000Z');
  const pastExpiry = new Date('2027-05-01T00:00:00.000Z');

  it('expires a positive balance to 0 via one expiry entry, leaving expires_at unrolled', async () => {
    const { wallet, companyId } = await creditWalletFactory({
      values: { balanceMinor: 5000, expiresAt: pastExpiry },
    });

    const result = await creditLedgerRepository.expireDormantBalance({ walletId: wallet.id, now });

    expect(result.outcome).toBe('expired');
    if (result.outcome !== 'expired') throw new Error('expected expired');
    expect(result.expiredMinor).toBe(5000);
    expect(result.companyId).toBe(companyId);
    expect(result.expiresAt.getTime()).toBe(pastExpiry.getTime());
    // The posted entry is a system dormancy-expiry entry that zeroes the balance.
    expect(result.entry.entryType).toBe('expiry');
    expect(result.entry.reason).toBe('dormancy_expiry');
    expect(result.entry.amountMinor).toBe(-5000);
    expect(result.entry.balanceAfterMinor).toBe(0);
    expect(result.entry.memberId).toBeNull();
    expect(result.entry.idempotencyKey).toBe(`dormancy_expiry:${wallet.id}:2027-06-01`);

    // Wallet cache is 0 and expires_at was NOT rolled forward (an expiry entry must not
    // extend the wallet's own life — the `entry_type='expiry'` arm of applyLedgerEntry).
    const after = await creditWalletsRepository.findById(wallet.id);
    expect(after?.balanceMinor).toBe(0);
    expect(after?.expiresAt?.getTime()).toBe(pastExpiry.getTime());

    // Non-consumable: it drops out of the eligibility set even though expires_at stays <= now.
    const expirable = await creditWalletsRepository.findExpirableWallets(now);
    expect(expirable.map((w) => w.id)).not.toContain(wallet.id);
  });

  it('a retry is already_expired — no double debit, balance stays 0, one entry only', async () => {
    const { wallet } = await creditWalletFactory({
      values: { balanceMinor: 4000, expiresAt: pastExpiry },
    });

    const first = await creditLedgerRepository.expireDormantBalance({ walletId: wallet.id, now });
    expect(first.outcome).toBe('expired');
    if (first.outcome !== 'expired') throw new Error('expected expired');

    const second = await creditLedgerRepository.expireDormantBalance({ walletId: wallet.id, now });
    expect(second.outcome).toBe('already_expired');
    if (second.outcome !== 'already_expired') throw new Error('expected already_expired');
    // The SAME ledger entry is surfaced so the sweep re-publishes the notice idempotently.
    expect(second.entry.id).toBe(first.entry.id);
    expect(second.companyId).toBe(first.companyId);
    expect(second.expiresAt.getTime()).toBe(pastExpiry.getTime());

    // No double-debit: exactly one expiry entry (a second post would add another row and
    // drive the balance to -4000), balance still 0. (Note: the factory seeds balanceMinor
    // directly without a matching credit entry, so SUM(amount_minor) intentionally does NOT
    // reconcile to the cache here — invariant #3 is asserted elsewhere with real entries.)
    const rows = await creditLedgerRepository.listByWallet(wallet.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.entryType).toBe('expiry');
    const w = await creditWalletsRepository.findById(wallet.id);
    expect(w?.balanceMinor).toBe(0);
  });

  it('skips not_expired when the re-read expiry is in the future (top-up race guard, D5)', async () => {
    const { wallet } = await creditWalletFactory({
      values: { balanceMinor: 5000, expiresAt: new Date('2027-07-01T00:00:00.000Z') },
    });

    const result = await creditLedgerRepository.expireDormantBalance({ walletId: wallet.id, now });
    expect(result).toEqual({ outcome: 'skipped', reason: 'not_expired' });
    // Nothing posted; balance untouched.
    expect(await creditLedgerRepository.listByWallet(wallet.id)).toHaveLength(0);
    const w = await creditWalletsRepository.findById(wallet.id);
    expect(w?.balanceMinor).toBe(5000);
  });

  it('skips not_expired when expires_at is null (never transacted)', async () => {
    const { wallet } = await creditWalletFactory({
      values: { balanceMinor: 5000, expiresAt: null },
    });

    const result = await creditLedgerRepository.expireDormantBalance({ walletId: wallet.id, now });
    expect(result).toEqual({ outcome: 'skipped', reason: 'not_expired' });
  });

  it('skips no_balance for a past-expiry wallet with no positive balance and no expiry entry', async () => {
    const { wallet } = await creditWalletFactory({
      values: { balanceMinor: 0, expiresAt: pastExpiry },
    });

    const result = await creditLedgerRepository.expireDormantBalance({ walletId: wallet.id, now });
    expect(result).toEqual({ outcome: 'skipped', reason: 'no_balance' });
    expect(await creditLedgerRepository.listByWallet(wallet.id)).toHaveLength(0);
  });

  it('skips not_found for an unknown wallet', async () => {
    const result = await creditLedgerRepository.expireDormantBalance({
      walletId: '00000000-0000-0000-0000-000000000000',
      now,
    });
    expect(result).toEqual({ outcome: 'skipped', reason: 'not_found' });
  });
});

/**
 * BAL-535 fix round B1 (ADR-1040 Amendment 6 §F) — `sumPromoGrantedSince`, the discount that
 * makes the promo exclusion real. Every case here is one the shipped predicate got wrong.
 */
describe('creditLedgerRepository.sumPromoGrantedSince', () => {
  /** Post one entry and force its `created_at` (append-only ⇒ set it by direct update). */
  async function postAt(
    walletId: string,
    input: Pick<ApplyLedgerEntryInput, 'entryType' | 'reason' | 'amountMinor' | 'idempotencyKey'>,
    createdAt: Date
  ): Promise<void> {
    const result = await db.transaction((tx) =>
      applyLedgerEntry(tx, { walletId, memberId: null, ...input })
    );
    await db.update(creditLedger).set({ createdAt }).where(eq(creditLedger.id, result.entry.id));
  }

  const BEFORE = new Date('2026-08-01T00:00:00.000Z');
  const ANCHOR = new Date('2026-09-01T00:00:00.000Z');
  const AFTER = new Date('2026-09-02T00:00:00.000Z');

  it('returns 0 for a wallet with no promo entries at all', async () => {
    const { wallet } = await creditWalletFactory();
    expect(
      await creditLedgerRepository.sumPromoGrantedSince({ walletId: wallet.id, since: ANCHOR })
    ).toBe(0);
  });

  it('sums promo grants at or after the anchor and IGNORES ones that predate it', async () => {
    const { wallet } = await creditWalletFactory();
    await postAt(
      wallet.id,
      { entryType: 'adjustment', reason: 'promo', amountMinor: 2_500, idempotencyKey: 'promo:old' },
      BEFORE
    );
    await postAt(
      wallet.id,
      { entryType: 'adjustment', reason: 'promo', amountMinor: 5_000, idempotencyKey: 'promo:new' },
      AFTER
    );
    // A promo that funded the wallet BEFORE the debt existed was legitimately consumed by the
    // session; only what landed while the debt was outstanding is discounted back out.
    expect(
      await creditLedgerRepository.sumPromoGrantedSince({ walletId: wallet.id, since: ANCHOR })
    ).toBe(5_000);
  });

  it('includes a grant landing EXACTLY on the anchor (the window is inclusive)', async () => {
    const { wallet } = await creditWalletFactory();
    await postAt(
      wallet.id,
      { entryType: 'adjustment', reason: 'promo', amountMinor: 700, idempotencyKey: 'promo:exact' },
      ANCHOR
    );
    expect(
      await creditLedgerRepository.sumPromoGrantedSince({ walletId: wallet.id, since: ANCHOR })
    ).toBe(700);
  });

  it('counts PROMO only — a cash purchase in the same window is not discounted', async () => {
    const { wallet } = await creditWalletFactory();
    await postAt(
      wallet.id,
      {
        entryType: 'purchase',
        reason: 'auto_topup',
        amountMinor: 10_000,
        idempotencyKey: 'auto_topup:cash',
      },
      AFTER
    );
    expect(
      await creditLedgerRepository.sumPromoGrantedSince({ walletId: wallet.id, since: ANCHOR })
    ).toBe(0);
  });

  it("is scoped to the wallet — another wallet's promo is not discounted here", async () => {
    const { wallet } = await creditWalletFactory();
    const other = await creditWalletFactory();
    await postAt(
      other.wallet.id,
      {
        entryType: 'adjustment',
        reason: 'promo',
        amountMinor: 9_000,
        idempotencyKey: 'promo:other-wallet',
      },
      AFTER
    );
    expect(
      await creditLedgerRepository.sumPromoGrantedSince({ walletId: wallet.id, since: ANCHOR })
    ).toBe(0);
  });

  it("composes under the caller's transaction (the clear reads it under the wallet lock)", async () => {
    const { wallet } = await creditWalletFactory();
    await postAt(
      wallet.id,
      { entryType: 'adjustment', reason: 'promo', amountMinor: 1_500, idempotencyKey: 'promo:tx' },
      AFTER
    );
    const sum = await db.transaction(async (tx) => {
      await acquireWalletLock(tx, wallet.id);
      return creditLedgerRepository.sumPromoGrantedSince(
        { walletId: wallet.id, since: ANCHOR },
        tx
      );
    });
    expect(sum).toBe(1_500);
  });

  /**
   * ⚠⚠ FIX ROUND 2 (F2) — the discount must reflect promo credit STILL REPRESENTED IN THE LIVE
   * BALANCE. `expireDormantBalance` posts one `entry_type='expiry'` entry that takes value the
   * wallet no longer holds back out of `balance_minor`; a grant-only sum then subtracts that same
   * promo a SECOND time and refuses a clear the client's own cash paid for. The first case below
   * fails on the grant-only sum, and so does the clamp case.
   */
  describe('nets EXPIRY out of the grant (fix round 2, F2)', () => {
    const EXPIRED_AT = new Date('2026-09-03T00:00:00.000Z');

    it('⚠⚠ the worked example — an expiry that removed the promo is not charged to the client twice', async () => {
      const { wallet } = await creditWalletFactory();
      // −100 debt → promo +200 (=+100) → dormancy_expiry −100 (=0) → cash top-up +100 (=+100).
      await postAt(
        wallet.id,
        {
          entryType: 'adjustment',
          reason: 'promo',
          amountMinor: 20_000,
          idempotencyKey: 'promo:worked',
        },
        AFTER
      );
      await postAt(
        wallet.id,
        {
          entryType: 'expiry',
          reason: 'dormancy_expiry',
          amountMinor: -10_000,
          idempotencyKey: 'dormancy_expiry:worked',
        },
        EXPIRED_AT
      );

      const discount = await creditLedgerRepository.sumPromoGrantedSince({
        walletId: wallet.id,
        since: ANCHOR,
      });
      // Grant-only: 20_000 → coverage asks 10_000 − 20_000 = −10_000 and REFUSES, holding a
      // company that supplied the full 10_000 in cash. Netted: 20_000 − 10_000 = 10_000 → 0 ≥ 0.
      expect(discount).toBe(10_000);
      expect(creditCoversOutstandingDebt(10_000, discount)).toBe(true);
    });

    it('nets only the expiry INSIDE the window — one that predates the anchor is out of scope', async () => {
      const { wallet } = await creditWalletFactory();
      await postAt(
        wallet.id,
        {
          entryType: 'expiry',
          reason: 'dormancy_expiry',
          amountMinor: -4_000,
          idempotencyKey: 'dormancy_expiry:old',
        },
        BEFORE
      );
      await postAt(
        wallet.id,
        {
          entryType: 'adjustment',
          reason: 'promo',
          amountMinor: 6_000,
          idempotencyKey: 'promo:window',
        },
        AFTER
      );
      // Grant and expiry share ONE window — the same `gte(created_at, since)` both arms ride —
      // so an expiry from before the debt existed nets nothing back.
      expect(
        await creditLedgerRepository.sumPromoGrantedSince({ walletId: wallet.id, since: ANCHOR })
      ).toBe(6_000);
    });

    it('CLAMPS at zero — an expiry that also burned cash can never make the discount negative', async () => {
      const { wallet } = await creditWalletFactory();
      await postAt(
        wallet.id,
        {
          entryType: 'adjustment',
          reason: 'promo',
          amountMinor: 5_000,
          idempotencyKey: 'promo:clamp',
        },
        AFTER
      );
      await postAt(
        wallet.id,
        {
          entryType: 'expiry',
          reason: 'dormancy_expiry',
          amountMinor: -15_000,
          idempotencyKey: 'dormancy_expiry:clamp',
        },
        EXPIRED_AT
      );
      // Un-clamped this is −10_000, and a NEGATIVE discount would LOOSEN the predicate below its
      // no-discount baseline — the one direction §F forbids, because marketing money could then
      // discharge a real receivable.
      const discount = await creditLedgerRepository.sumPromoGrantedSince({
        walletId: wallet.id,
        since: ANCHOR,
      });
      expect(discount).toBe(0);
      expect(creditCoversOutstandingDebt(-1, discount)).toBe(false);
    });

    it('an expiry with NO promo in the window discounts nothing (never below zero)', async () => {
      const { wallet } = await creditWalletFactory();
      await postAt(
        wallet.id,
        {
          entryType: 'expiry',
          reason: 'dormancy_expiry',
          amountMinor: -8_000,
          idempotencyKey: 'dormancy_expiry:alone',
        },
        AFTER
      );
      expect(
        await creditLedgerRepository.sumPromoGrantedSince({ walletId: wallet.id, since: ANCHOR })
      ).toBe(0);
    });
  });
});

// ── BAL-714 — tax on cash-in rows, refunds, history ──────────────────────────────────────

describe('applyLedgerEntry — BAL-714 tax triplet (record-only)', () => {
  it('records the tax triplet but moves the balance by amount_minor only', async () => {
    const { wallet } = await creditWalletFactory();
    const gst = await seededAuGst();

    const { entry, wallet: after } = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor: 200_000, // the credit — the ONLY balance-affecting figure
      chargedCurrency: 'AUD',
      chargedAmountMinor: 220_000, // what the card paid: credit + GST
      taxMinor: 20_000,
      taxRuleId: gst.taxRuleId,
      billingEntityId: gst.billingEntityId,
      idempotencyKey: 'tax_1',
    });

    expect(entry).toMatchObject({
      taxMinor: 20_000,
      taxRuleId: gst.taxRuleId,
      billingEntityId: gst.billingEntityId,
      balanceAfterMinor: 200_000,
    });
    expect(after.balanceMinor).toBe(200_000);
    expect(await creditLedgerRepository.sumAmountByWallet(wallet.id)).toBe(200_000);
  });

  it('a replay with DIFFERENT tax fields dedups (tax is not part of the idempotent identity)', async () => {
    const { wallet } = await creditWalletFactory();
    const gst = await seededAuGst();
    const base: ApplyLedgerEntryInput = {
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor: 50_000,
      idempotencyKey: 'tax_replay',
    };
    await creditLedgerRepository.postEntry({
      ...base,
      taxMinor: 5_000,
      taxRuleId: gst.taxRuleId,
      billingEntityId: gst.billingEntityId,
    });

    const replay = await creditLedgerRepository.postEntry(base);

    expect(replay.deduped).toBe(true);
    expect(replay.entry.taxMinor).toBe(5_000);
    expect(replay.wallet.balanceMinor).toBe(50_000);
  });

  it('refuses a partial triplet (CHECK credit_ledger_tax_triplet)', async () => {
    const { wallet } = await creditWalletFactory();
    await expectConstraintViolation(
      '23514',
      (tx) =>
        applyLedgerEntry(tx, {
          walletId: wallet.id,
          entryType: 'purchase',
          reason: 'auto_topup',
          amountMinor: 1_000,
          taxMinor: 100,
          idempotencyKey: 'tax_partial',
        }),
      'credit_ledger_tax_triplet'
    );
  });

  it('leaves the triplet null when omitted', async () => {
    const { wallet } = await creditWalletFactory();
    const { entry } = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor: 1_000,
      idempotencyKey: 'tax_none',
    });
    expect(entry).toMatchObject({ taxMinor: null, taxRuleId: null, billingEntityId: null });
  });
});

describe('creditLedgerRepository.applyTopupRefund (BAL-714, "Allow negative wallet")', () => {
  async function seedBalance(walletId: string, amountMinor: number): Promise<void> {
    await creditLedgerRepository.postEntry({
      walletId,
      entryType: 'purchase',
      reason: 'auto_topup',
      amountMinor,
      idempotencyKey: `seed:${walletId}`,
    });
  }

  it('debits the FULL credit portion even past zero: balance 50000, refund 100000 → −50000', async () => {
    const { wallet } = await creditWalletFactory();
    await seedBalance(wallet.id, 50_000);

    const result = await db.transaction((tx) =>
      creditLedgerRepository.applyTopupRefund(tx, {
        walletId: wallet.id,
        stripeRefundId: 're_full',
        creditPortionMinor: 100_000,
        stripeChargeId: 'ch_refunded',
      })
    );

    if (result.outcome !== 'applied') {
      throw new Error(`expected applied, got ${result.outcome}`);
    }
    expect(result.debitedMinor).toBe(100_000);
    expect(result.balanceAfterMinor).toBe(-50_000);
    const rows = await creditLedgerRepository.listByWallet(wallet.id);
    expect(rows).toHaveLength(2);
    const refund = rows.find((r) => r.id === result.refundEntryId);
    expect(refund).toMatchObject({
      entryType: 'refund',
      reason: 'topup_refund',
      amountMinor: -100_000,
      balanceAfterMinor: -50_000,
      idempotencyKey: 'topup_refund:re_full',
      stripeChargeId: 'ch_refunded',
      memberId: null,
    });
    const [after] = await db.select().from(creditWallets).where(eq(creditWallets.id, wallet.id));
    expect(after?.balanceMinor).toBe(-50_000);
    expect(await creditLedgerRepository.sumAmountByWallet(wallet.id)).toBe(-50_000);
  });

  it('writes exactly one credit_wallet.refunded audit row with a null actor', async () => {
    const { wallet, companyId } = await creditWalletFactory();
    await seedBalance(wallet.id, 30_000);

    const result = await db.transaction((tx) =>
      creditLedgerRepository.applyTopupRefund(tx, {
        walletId: wallet.id,
        stripeRefundId: 're_audit',
        creditPortionMinor: 10_000,
      })
    );

    const audits = await auditRowsFor(wallet.id, 'credit_wallet.refunded');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBeNull();
    expect(audits[0]?.metadata).toMatchObject({
      ledgerEntryId: result.outcome === 'applied' ? result.refundEntryId : 'none',
      companyId,
      entryType: 'refund',
      reason: 'topup_refund',
      amountMinor: -10_000,
      balanceAfterMinor: 20_000,
    });
  });

  it('a replay of the same refund is deduped: no second row, balance and audit unchanged', async () => {
    const { wallet } = await creditWalletFactory();
    await seedBalance(wallet.id, 30_000);
    const input = { walletId: wallet.id, stripeRefundId: 're_replay', creditPortionMinor: 10_000 };

    await db.transaction((tx) => creditLedgerRepository.applyTopupRefund(tx, input));
    const replay = await db.transaction((tx) => creditLedgerRepository.applyTopupRefund(tx, input));

    expect(replay).toEqual({ outcome: 'deduped' });
    expect(await creditLedgerRepository.listByWallet(wallet.id)).toHaveLength(2);
    expect(await creditLedgerRepository.sumAmountByWallet(wallet.id)).toBe(20_000);
    expect(await auditRowsFor(wallet.id, 'credit_wallet.refunded')).toHaveLength(1);
  });

  it('a replay with a different amount is a conflict, not a silent dedup', async () => {
    const { wallet } = await creditWalletFactory();
    await seedBalance(wallet.id, 30_000);
    await db.transaction((tx) =>
      creditLedgerRepository.applyTopupRefund(tx, {
        walletId: wallet.id,
        stripeRefundId: 're_conflict',
        creditPortionMinor: 10_000,
      })
    );

    await expect(
      db.transaction((tx) =>
        creditLedgerRepository.applyTopupRefund(tx, {
          walletId: wallet.id,
          stripeRefundId: 're_conflict',
          creditPortionMinor: 9_000,
        })
      )
    ).rejects.toBeInstanceOf(LedgerIdempotencyConflictError);
  });

  it('a zero credit portion is nothing_to_debit and writes nothing', async () => {
    const { wallet } = await creditWalletFactory();
    await seedBalance(wallet.id, 30_000);

    const result = await db.transaction((tx) =>
      creditLedgerRepository.applyTopupRefund(tx, {
        walletId: wallet.id,
        stripeRefundId: 're_zero',
        creditPortionMinor: 0,
      })
    );

    expect(result).toEqual({ outcome: 'nothing_to_debit' });
    expect(await creditLedgerRepository.listByWallet(wallet.id)).toHaveLength(1);
  });

  it('refuses a negative or fractional portion before any write', async () => {
    const { wallet } = await creditWalletFactory();
    for (const creditPortionMinor of [-1, 1.5]) {
      await expect(
        db.transaction((tx) =>
          creditLedgerRepository.applyTopupRefund(tx, {
            walletId: wallet.id,
            stripeRefundId: `re_bad_${creditPortionMinor}`,
            creditPortionMinor,
          })
        )
      ).rejects.toBeInstanceOf(RangeError);
    }
    expect(await creditLedgerRepository.listByWallet(wallet.id)).toHaveLength(0);
  });

  it('does not roll expires_at forward (a refund is not wallet activity)', async () => {
    const { wallet } = await creditWalletFactory();
    await seedBalance(wallet.id, 30_000);
    const stamped = new Date('2027-03-01T00:00:00Z');
    await db
      .update(creditWallets)
      .set({ expiresAt: stamped })
      .where(eq(creditWallets.id, wallet.id));

    await db.transaction((tx) =>
      creditLedgerRepository.applyTopupRefund(tx, {
        walletId: wallet.id,
        stripeRefundId: 're_expiry',
        creditPortionMinor: 10_000,
      })
    );

    const [after] = await db.select().from(creditWallets).where(eq(creditWallets.id, wallet.id));
    expect(after?.expiresAt?.getTime()).toBe(stamped.getTime());
  });

  it('rolls back with the caller: a refund in an aborted transaction leaves no row', async () => {
    const { wallet } = await creditWalletFactory();
    await seedBalance(wallet.id, 30_000);

    await expect(
      db.transaction(async (tx) => {
        await creditLedgerRepository.applyTopupRefund(tx, {
          walletId: wallet.id,
          stripeRefundId: 're_abort',
          creditPortionMinor: 10_000,
        });
        throw new Error('abort after refund');
      })
    ).rejects.toThrow('abort after refund');

    expect(await creditLedgerRepository.listByWallet(wallet.id)).toHaveLength(1);
    expect(await auditRowsFor(wallet.id, 'credit_wallet.refunded')).toHaveLength(0);
  });
});

describe('creditLedgerRepository.findCashInByStripeChargeId (BAL-714)', () => {
  it('returns the cash-in row a charge credited, never the refund row carrying the same charge id', async () => {
    const { entry, wallet, stripeChargeId } = await taxedCashInFactory();
    await db.transaction((tx) =>
      creditLedgerRepository.applyTopupRefund(tx, {
        walletId: wallet.id,
        stripeRefundId: 're_lookup',
        creditPortionMinor: 1_000,
        stripeChargeId,
      })
    );

    expect((await creditLedgerRepository.findCashInByStripeChargeId(stripeChargeId))?.id).toBe(
      entry.id
    );
  });

  it('returns undefined for a charge that has not been credited', async () => {
    expect(await creditLedgerRepository.findCashInByStripeChargeId('ch_unknown')).toBeUndefined();
  });

  it("composes under the caller's transaction", async () => {
    const { entry, stripeChargeId } = await taxedCashInFactory();
    const found = await db.transaction((tx) =>
      creditLedgerRepository.findCashInByStripeChargeId(stripeChargeId, tx)
    );
    expect(found?.id).toBe(entry.id);
  });
});

describe('creditLedgerRepository.listTopupHistory (BAL-714)', () => {
  it('lists only cash-in rows, newest first, with the charge and tax but no Stripe ids', async () => {
    const { wallet } = await creditWalletFactory();
    const member = await userFactory();
    const manual = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'manual_purchase',
      amountMinor: 30_000,
      chargedAmountMinor: 30_000,
      memberId: member.id,
      stripeChargeId: 'ch_manual',
      idempotencyKey: 'hist_manual',
    });
    await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'adjustment',
      reason: 'promo',
      amountMinor: 5_000,
      idempotencyKey: 'hist_promo',
    });
    const taxed = await taxedCashInFactory({ wallet, creditMinor: 200_000, taxMinor: 20_000 });
    const settlement = await creditLedgerRepository.postEntry({
      walletId: wallet.id,
      entryType: 'purchase',
      reason: 'overdraft_settlement',
      amountMinor: 7_000,
      memberId: member.id,
      sessionId: await seedSessionId(wallet, member.id),
      idempotencyKey: 'hist_settlement',
    });
    await db.transaction((tx) =>
      creditLedgerRepository.applyTopupRefund(tx, {
        walletId: wallet.id,
        stripeRefundId: 're_hist',
        creditPortionMinor: 1_000,
      })
    );

    const history = await creditLedgerRepository.listTopupHistory(wallet.id);

    expect(history.map((r) => r.id)).toEqual([
      settlement.entry.id,
      taxed.entry.id,
      manual.entry.id,
    ]);
    expect(history[1]).toEqual({
      id: taxed.entry.id,
      reason: 'auto_topup',
      amountMinor: 200_000,
      chargedAmountMinor: 220_000,
      taxMinor: 20_000,
      createdAt: taxed.entry.createdAt,
    });
    expect(history[0]).toMatchObject({ reason: 'overdraft_settlement', taxMinor: null });
  });

  it('honours the limit and is scoped to the wallet', async () => {
    const { wallet } = await creditWalletFactory();
    const { wallet: other } = await creditWalletFactory();
    const first = await taxedCashInFactory({ wallet });
    const second = await taxedCashInFactory({ wallet });
    await taxedCashInFactory({ wallet: other });

    expect(
      (await creditLedgerRepository.listTopupHistory(wallet.id, { limit: 1 })).map((r) => r.id)
    ).toEqual([second.entry.id]);
    expect((await creditLedgerRepository.listTopupHistory(wallet.id)).map((r) => r.id)).toEqual([
      second.entry.id,
      first.entry.id,
    ]);
  });

  it('is empty for a wallet with no charges', async () => {
    const { wallet } = await creditWalletFactory();
    expect(await creditLedgerRepository.listTopupHistory(wallet.id)).toEqual([]);
  });
});
