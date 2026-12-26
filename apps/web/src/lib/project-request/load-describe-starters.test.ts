import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockVertical, mockListLive, mockWarn, mockError } = vi.hoisted(() => ({
  mockVertical: vi.fn(),
  mockListLive: vi.fn(),
  mockWarn: vi.fn(),
  mockError: vi.fn(),
}));
vi.mock('@balo/db', () => ({
  referenceDataRepository: { getSalesforceVertical: () => mockVertical() },
  requestStartersRepository: { listLiveForVertical: (...a: unknown[]) => mockListLive(...a) },
}));
vi.mock('@/lib/logging', () => ({
  log: { warn: (...a: unknown[]) => mockWarn(...a), error: (...a: unknown[]) => mockError(...a) },
}));

import { FALLBACK_DESCRIBE_STARTERS } from './describe-starters';
import { loadDescribeStarters } from './load-describe-starters';

function row(n: number, pin: { startDate: string; endDate: string } | null = null) {
  return { id: `id-${n}`, label: `Label ${n}`, text: `Text ${n}`, sortOrder: n, pin };
}

describe('loadDescribeStarters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    mockVertical.mockResolvedValue({ id: 'v1' });
  });

  it('returns the live starters in staff order, keyed by id', async () => {
    mockListLive.mockResolvedValue([row(2), row(1), row(3), row(4), row(5)]);
    const result = await loadDescribeStarters();
    expect(mockListLive).toHaveBeenCalledWith('v1');
    expect(result.source).toBe('db');
    expect(result.starters.map((s) => s.id)).toEqual(['id-1', 'id-2', 'id-3', 'id-4']);
    expect(result.starters[0]).toEqual({
      id: 'id-1',
      label: 'Label 1',
      text: 'Text 1',
      isPinned: false,
    });
  });

  it('puts a pin active today (Sydney) first and flags it', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-05T13:00:00Z'));
    mockListLive.mockResolvedValue([
      row(1),
      row(2),
      row(3),
      row(4),
      row(5, { startDate: '2027-01-06', endDate: '2027-01-31' }),
    ]);
    const result = await loadDescribeStarters();
    expect(result.starters.map((s) => s.id)).toEqual(['id-5', 'id-1', 'id-2', 'id-3']);
    expect(result.starters.map((s) => s.isPinned)).toEqual([true, false, false, false]);
  });

  it('ignores a pin that is not active yet', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-05T12:59:59Z'));
    mockListLive.mockResolvedValue([
      row(1),
      row(2),
      row(3),
      row(4),
      row(5, { startDate: '2027-01-06', endDate: '2027-01-31' }),
    ]);
    const result = await loadDescribeStarters();
    expect(result.starters.map((s) => s.id)).toEqual(['id-1', 'id-2', 'id-3', 'id-4']);
  });

  it('falls back with a warning when fewer than four are live', async () => {
    mockListLive.mockResolvedValue([row(1), row(2), row(3)]);
    const result = await loadDescribeStarters();
    expect(result).toEqual({ starters: [...FALLBACK_DESCRIBE_STARTERS], source: 'fallback' });
    expect(mockWarn).toHaveBeenCalledOnce();
  });

  it('falls back and logs an error when the read fails', async () => {
    mockListLive.mockRejectedValue(new Error('db down'));
    const result = await loadDescribeStarters();
    expect(result.source).toBe('fallback');
    expect(result.starters).toHaveLength(4);
    expect(mockError).toHaveBeenCalledOnce();
  });

  it('falls back when the vertical lookup fails', async () => {
    mockVertical.mockRejectedValue(new Error('no vertical'));
    const result = await loadDescribeStarters();
    expect(result.source).toBe('fallback');
    expect(mockListLive).not.toHaveBeenCalled();
  });
});
