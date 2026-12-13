import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockListAllProfileIds, mockPlan, mockCommit, mockEmit, mockLogError } = vi.hoisted(() => ({
  mockListAllProfileIds: vi.fn(),
  mockPlan: vi.fn(),
  mockCommit: vi.fn(),
  mockEmit: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  expertSearchabilityRepository: { listAllProfileIds: mockListAllProfileIds },
}));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: mockLogError }),
}));
vi.mock('./searchability.js', () => ({
  planSearchabilityReconciliation: mockPlan,
  commitSearchabilityPlan: mockCommit,
  emitSearchabilityChange: mockEmit,
}));

import { runListingFlagsBackfill } from './backfill-listing-flags.js';

function plan(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    expertProfileId: id,
    currentSearchable: false,
    targetSearchable: true,
    currentBookable: false,
    targetBookable: true,
    needsWrite: true,
    ...overrides,
  };
}

describe('runListingFlagsBackfill', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListAllProfileIds.mockResolvedValue(['p1', 'p2']);
    mockPlan.mockImplementation(({ expertProfileId }: { expertProfileId: string }) =>
      Promise.resolve(plan(expertProfileId))
    );
    mockCommit.mockResolvedValue({
      changed: true,
      searchableTransition: { auditEventId: 'a', previousSearchable: false },
      bookableTransition: { previousBookable: false },
    });
  });

  it('a dry run reports both flags per profile and never commits or emits', async () => {
    const { rows, failed } = await runListingFlagsBackfill({ apply: false });

    expect(failed).toBe(0);
    expect(rows).toEqual([
      {
        mode: 'dry_run',
        expertProfileId: 'p1',
        currentSearchable: false,
        targetSearchable: true,
        currentBookable: false,
        targetBookable: true,
      },
      expect.objectContaining({ mode: 'dry_run', expertProfileId: 'p2' }),
    ]);
    expect(mockCommit).not.toHaveBeenCalled();
    expect(mockEmit).not.toHaveBeenCalled();
  });

  it('plans every profile with the backfill source', async () => {
    await runListingFlagsBackfill({ apply: false });

    expect(mockPlan).toHaveBeenCalledWith({
      expertProfileId: 'p1',
      source: 'listing_flags_backfill',
    });
    expect(mockPlan).toHaveBeenCalledWith({
      expertProfileId: 'p2',
      source: 'listing_flags_backfill',
    });
  });

  it('--apply commits each profile with the backfill source and emits without notifying', async () => {
    const { rows } = await runListingFlagsBackfill({ apply: true });

    expect(mockCommit).toHaveBeenCalledTimes(2);
    expect(mockCommit).toHaveBeenCalledWith(expect.objectContaining({ expertProfileId: 'p1' }), {
      source: 'listing_flags_backfill',
      actorUserId: null,
    });
    expect(mockEmit).toHaveBeenCalledTimes(2);
    expect(mockEmit).toHaveBeenCalledWith(
      expect.objectContaining({
        expertProfileId: 'p1',
        source: 'listing_flags_backfill',
        publishNotification: false,
      })
    );
    expect(rows.every((row) => row.mode === 'applied' && row.changed)).toBe(true);
  });

  it('--apply skips the commit for a profile already at its targets', async () => {
    mockListAllProfileIds.mockResolvedValue(['p1']);
    mockPlan.mockResolvedValue(
      plan('p1', {
        currentSearchable: true,
        currentBookable: true,
        needsWrite: false,
      })
    );

    const { rows } = await runListingFlagsBackfill({ apply: true });

    expect(mockCommit).not.toHaveBeenCalled();
    expect(rows).toEqual([expect.objectContaining({ mode: 'applied', changed: false })]);
  });

  it('counts a failing profile, logs it, and still reconciles the rest', async () => {
    mockCommit.mockImplementation((p: { expertProfileId: string }) =>
      p.expertProfileId === 'p1'
        ? Promise.reject(new Error('deadlock detected'))
        : Promise.resolve({
            changed: true,
            searchableTransition: null,
            bookableTransition: { previousBookable: false },
          })
    );

    const { rows, failed } = await runListingFlagsBackfill({ apply: true });

    expect(failed).toBe(1);
    expect(rows[0]).toEqual({
      mode: 'failed',
      expertProfileId: 'p1',
      error: 'deadlock detected',
    });
    expect(rows[1]).toEqual(expect.objectContaining({ mode: 'applied', expertProfileId: 'p2' }));
    expect(mockLogError).toHaveBeenCalledWith(
      expect.objectContaining({ expertProfileId: 'p1', error: 'deadlock detected' }),
      'listing_flags_backfill_failed'
    );
  });

  it('records a profile whose plan is null as failed', async () => {
    mockListAllProfileIds.mockResolvedValue(['gone']);
    mockPlan.mockResolvedValue(null);

    const { rows, failed } = await runListingFlagsBackfill({ apply: true });

    expect(failed).toBe(1);
    expect(rows).toEqual([expect.objectContaining({ mode: 'failed', expertProfileId: 'gone' })]);
    expect(mockCommit).not.toHaveBeenCalled();
  });

  it('returns no rows for an empty database', async () => {
    mockListAllProfileIds.mockResolvedValue([]);

    expect(await runListingFlagsBackfill({ apply: true })).toEqual({ rows: [], failed: 0 });
  });
});
