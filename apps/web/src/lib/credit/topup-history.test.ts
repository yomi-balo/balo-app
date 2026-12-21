import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockListTopupHistory, mockListByLedgerEntryIds } = vi.hoisted(() => ({
  mockListTopupHistory: vi.fn(),
  mockListByLedgerEntryIds: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  creditLedgerRepository: { listTopupHistory: mockListTopupHistory },
  taxDocumentsRepository: { listByLedgerEntryIds: mockListByLedgerEntryIds },
}));

import { loadTopupHistory } from './topup-history';

const NEWER = new Date('2026-12-10T01:00:00.000Z');
const OLDER = new Date('2026-12-01T01:00:00.000Z');

function summary(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'doc',
    kind: 'tax_invoice',
    number: 'AU-INV-000001',
    creditLedgerId: 'ledger-1',
    issuedAt: OLDER,
    amountExTaxMinor: 0,
    taxMinor: 0,
    totalMinor: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockListByLedgerEntryIds.mockResolvedValue([]);
});

describe('loadTopupHistory', () => {
  it('lists the wallet with each charge projected as credit, tax and total charged', async () => {
    mockListTopupHistory.mockResolvedValue([
      {
        id: 'ledger-2',
        reason: 'auto_topup',
        amountMinor: 50_000,
        chargedAmountMinor: 55_000,
        taxMinor: 5_000,
        createdAt: NEWER,
      },
      {
        id: 'ledger-3',
        reason: 'overdraft_settlement',
        amountMinor: 1_200,
        chargedAmountMinor: null,
        taxMinor: null,
        createdAt: OLDER,
      },
    ]);

    const items = await loadTopupHistory('wallet-1');

    expect(mockListTopupHistory).toHaveBeenCalledWith('wallet-1');
    expect(items).toEqual([
      {
        id: 'ledger-2',
        kind: 'auto_top_up',
        createdAtIso: NEWER.toISOString(),
        creditMinor: 50_000,
        taxMinor: 5_000,
        totalMinor: 55_000,
        documents: [],
      },
      {
        id: 'ledger-3',
        kind: 'end_of_call',
        createdAtIso: OLDER.toISOString(),
        creditMinor: 1_200,
        taxMinor: 0,
        totalMinor: 1_200,
        documents: [],
      },
    ]);
  });

  it('falls back to credit plus tax when the charged amount was not recorded', async () => {
    mockListTopupHistory.mockResolvedValue([
      {
        id: 'ledger-1',
        reason: 'manual_purchase',
        amountMinor: 100_000,
        chargedAmountMinor: null,
        taxMinor: 10_000,
        createdAt: OLDER,
      },
    ]);

    const [item] = await loadTopupHistory('wallet-1');

    expect(item?.kind).toBe('top_up');
    expect(item?.totalMinor).toBe(110_000);
  });

  it('attaches the invoice before its adjustment notes, whatever order they arrive in', async () => {
    mockListTopupHistory.mockResolvedValue([
      {
        id: 'ledger-1',
        reason: 'manual_purchase',
        amountMinor: 100_000,
        chargedAmountMinor: 110_000,
        taxMinor: 10_000,
        createdAt: OLDER,
      },
    ]);
    mockListByLedgerEntryIds.mockResolvedValue([
      summary({ id: 'note-1', kind: 'adjustment_note', number: 'AU-ADJ-000001' }),
      summary({ id: 'inv-1', kind: 'tax_invoice', number: null }),
    ]);

    const [item] = await loadTopupHistory('wallet-1');

    expect(mockListByLedgerEntryIds).toHaveBeenCalledWith(['ledger-1']);
    expect(item?.documents).toEqual([
      { id: 'inv-1', kind: 'tax_invoice', number: null },
      { id: 'note-1', kind: 'adjustment_note', number: 'AU-ADJ-000001' },
    ]);
  });

  it('returns an empty list for a wallet with no charges', async () => {
    mockListTopupHistory.mockResolvedValue([]);
    expect(await loadTopupHistory('wallet-1')).toEqual([]);
  });
});
