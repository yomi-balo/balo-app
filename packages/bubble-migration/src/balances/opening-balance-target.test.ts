import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBalanceTarget, type BalanceDb } from './opening-balance-target';

const mocks = vi.hoisted(() => {
  class ConflictError extends Error {}
  return {
    ConflictError,
    closeDb: vi.fn(async () => undefined),
    transaction: vi.fn(),
    readCompanyIdMap: vi.fn(),
    ensureForCompany: vi.fn(),
    applyLedgerEntry: vi.fn(),
    deriveIdempotencyKey: vi.fn(),
  };
});

vi.mock('@balo/db', () => ({
  db: { transaction: mocks.transaction },
  bubbleMigrationAccountsRepository: { readCompanyIdMap: mocks.readCompanyIdMap },
  creditWalletsRepository: { ensureForCompany: mocks.ensureForCompany },
  applyLedgerEntry: mocks.applyLedgerEntry,
  deriveIdempotencyKey: mocks.deriveIdempotencyKey,
  LedgerIdempotencyConflictError: mocks.ConflictError,
  closeDb: mocks.closeDb,
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const TX = { tx: true };
const LOAD = { bubbleCompanyId: 'b1', companyId: 'balo-1', amountMinor: 500 };

function fakeDb(overrides: Partial<BalanceDb> = {}): BalanceDb {
  return {
    db: { transaction: async (fn: (tx: never) => Promise<unknown>) => fn(TX as never) },
    bubbleMigrationAccountsRepository: { readCompanyIdMap: mocks.readCompanyIdMap },
    creditWalletsRepository: { ensureForCompany: mocks.ensureForCompany },
    applyLedgerEntry: mocks.applyLedgerEntry,
    deriveIdempotencyKey: mocks.deriveIdempotencyKey,
    LedgerIdempotencyConflictError: mocks.ConflictError as never,
    ...overrides,
  } as BalanceDb;
}

describe('createBalanceTarget', () => {
  it('delegates readCompanyIdMap to the repository', async () => {
    const map = new Map([['b1', 'balo-1']]);
    mocks.readCompanyIdMap.mockResolvedValueOnce(map);
    expect(await createBalanceTarget(fakeDb()).readCompanyIdMap(['b1'])).toBe(map);
    expect(mocks.readCompanyIdMap).toHaveBeenCalledWith(['b1']);
  });

  it.each([
    [false, 'created'],
    [true, 'deduped'],
  ])(
    'posts one adjustment entry in the wallet transaction (deduped %s)',
    async (deduped, outcome) => {
      mocks.ensureForCompany.mockResolvedValueOnce({ id: 'wallet-1' });
      mocks.deriveIdempotencyKey.mockReturnValueOnce('adjustment:bubble-opening:b1');
      mocks.applyLedgerEntry.mockResolvedValueOnce({ deduped });

      expect(await createBalanceTarget(fakeDb()).postOpeningBalance(LOAD)).toBe(outcome);

      expect(mocks.ensureForCompany).toHaveBeenCalledWith(TX, 'balo-1');
      expect(mocks.deriveIdempotencyKey).toHaveBeenCalledWith({
        reason: 'adjustment',
        token: 'bubble-opening:b1',
      });
      expect(mocks.applyLedgerEntry).toHaveBeenCalledWith(TX, {
        walletId: 'wallet-1',
        entryType: 'adjustment',
        reason: 'adjustment',
        memberId: null,
        amountMinor: 500,
        idempotencyKey: 'adjustment:bubble-opening:b1',
      });
    }
  );

  it('reports a changed amount as a conflict', async () => {
    mocks.ensureForCompany.mockResolvedValueOnce({ id: 'wallet-1' });
    mocks.applyLedgerEntry.mockRejectedValueOnce(new mocks.ConflictError('changed'));
    expect(await createBalanceTarget(fakeDb()).postOpeningBalance(LOAD)).toBe('conflict');
  });

  it('lets any other error through', async () => {
    mocks.ensureForCompany.mockRejectedValueOnce(new Error('db down'));
    await expect(createBalanceTarget(fakeDb()).postOpeningBalance(LOAD)).rejects.toThrow('db down');
  });
});

describe('openBalanceTarget', () => {
  it('hands back a target on the @balo/db exports, and closes the pool through closeDb', async () => {
    const { openBalanceTarget } = await import('./opening-balance-target');
    const handle = await openBalanceTarget();
    const map = new Map<string, string>();
    mocks.readCompanyIdMap.mockResolvedValueOnce(map);
    expect(await handle.target.readCompanyIdMap(['b1'])).toBe(map);
    await handle.close();
    expect(mocks.closeDb).toHaveBeenCalledTimes(1);
  });
});
