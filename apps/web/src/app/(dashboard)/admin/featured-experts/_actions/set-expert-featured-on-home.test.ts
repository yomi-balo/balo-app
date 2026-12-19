import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const {
  mockRequireManager,
  mockSetFeatured,
  mockCountFlagged,
  mockTrack,
  mockRevalidateTag,
  mockRevalidatePath,
  mockLogInfo,
  mockLogError,
} = vi.hoisted(() => ({
  mockRequireManager: vi.fn(),
  mockSetFeatured: vi.fn(),
  mockCountFlagged: vi.fn(),
  mockTrack: vi.fn(),
  mockRevalidateTag: vi.fn(),
  mockRevalidatePath: vi.fn(),
  mockLogInfo: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  homeFeaturedExpertsRepository: {
    setFeatured: (...a: unknown[]) => mockSetFeatured(...a),
    countFlagged: () => mockCountFlagged(),
  },
}));
vi.mock('./_shared/require-home-featuring-manager', () => ({
  requireHomeFeaturingManager: () => mockRequireManager(),
}));
vi.mock('next/cache', () => ({
  revalidateTag: (...a: unknown[]) => mockRevalidateTag(...a),
  revalidatePath: (...a: unknown[]) => mockRevalidatePath(...a),
}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
  ADMIN_HOME_FEATURING_SERVER_EVENTS: {
    EXPERT_FEATURING_CHANGED: 'admin_home_featured_expert_changed',
  },
}));
vi.mock('@/lib/logging', () => ({
  log: { info: mockLogInfo, error: mockLogError, warn: vi.fn() },
}));

import { setExpertFeaturedOnHomeAction } from './set-expert-featured-on-home';

const PROFILE_ID = '11111111-1111-4111-8111-111111111111';
const STAFF = { id: 'staff-1', platformRole: 'admin' };

const input = (overrides: Record<string, unknown> = {}) =>
  ({ expertProfileId: PROFILE_ID, featured: true, source: 'search', ...overrides }) as Parameters<
    typeof setExpertFeaturedOnHomeAction
  >[0];

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireManager.mockResolvedValue({ ok: true, user: STAFF });
  mockSetFeatured.mockResolvedValue('updated');
  mockCountFlagged.mockResolvedValue(5);
});

describe('setExpertFeaturedOnHomeAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await setExpertFeaturedOnHomeAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockSetFeatured).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid profile', { expertProfileId: 'x' }],
    ['a non-boolean flag', { featured: 'yes' }],
    ['a missing flag', { featured: undefined }],
    ['a missing source', { source: undefined }],
    ['an unknown source', { source: 'other' }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await setExpertFeaturedOnHomeAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockSetFeatured).not.toHaveBeenCalled();
  });

  it('features an expert, recording the acting staff member', async () => {
    const result = await setExpertFeaturedOnHomeAction(input());

    expect(mockSetFeatured).toHaveBeenCalledWith({
      expertProfileId: PROFILE_ID,
      featured: true,
      actorUserId: 'staff-1',
      poolMax: 12,
    });
    expect(result).toEqual({ success: true, changed: true });
  });

  it('removes an expert', async () => {
    const result = await setExpertFeaturedOnHomeAction(input({ featured: false }));

    expect(mockSetFeatured).toHaveBeenCalledWith({
      expertProfileId: PROFILE_ID,
      featured: false,
      actorUserId: 'staff-1',
      poolMax: 12,
    });
    expect(result).toEqual({ success: true, changed: true });
  });

  it('after a change: logs, tracks the new state, and drops the pool cache and both home pages', async () => {
    await setExpertFeaturedOnHomeAction(input({ featured: false, source: 'list' }));

    expect(mockLogInfo).toHaveBeenCalledWith('Home featuring changed by staff', {
      actorUserId: 'staff-1',
      featured: false,
      source: 'list',
    });
    expect(mockTrack).toHaveBeenCalledWith('admin_home_featured_expert_changed', {
      featured: false,
      source: 'list',
      pool_size_after: 5,
      distinct_id: 'staff-1',
    });
    expect(mockRevalidateTag).toHaveBeenCalledWith('marketing-featured-experts', 'max');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/anon/[bucket]', 'page');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/admin/featured-experts');
  });

  it('never puts an expert id, name or username in the analytics event', async () => {
    await setExpertFeaturedOnHomeAction(input());

    const [, properties] = mockTrack.mock.calls[0] ?? [];
    expect(Object.keys(properties as object).sort()).toEqual([
      'distinct_id',
      'featured',
      'pool_size_after',
      'source',
    ]);
  });

  it.each([
    [true, 'That expert is already featured, so nothing changed.'],
    [false, 'That expert was not featured, so nothing changed.'],
  ])(
    'reports an unchanged state (featured=%s) as a success with no side effects',
    async (featured, message) => {
      mockSetFeatured.mockResolvedValue('unchanged');

      expect(await setExpertFeaturedOnHomeAction(input({ featured }))).toEqual({
        success: true,
        changed: false,
        message,
      });
      expect(mockTrack).not.toHaveBeenCalled();
      expect(mockCountFlagged).not.toHaveBeenCalled();
      expect(mockRevalidateTag).not.toHaveBeenCalled();
      expect(mockRevalidatePath).not.toHaveBeenCalled();
    }
  );

  it('refuses a flag beyond the cap with the full copy and no side effects', async () => {
    mockSetFeatured.mockResolvedValue('pool_full');

    expect(await setExpertFeaturedOnHomeAction(input())).toEqual({
      success: false,
      error: 'The list is full (12). Remove someone to add another.',
      code: 'pool_full',
    });
    expect(mockTrack).not.toHaveBeenCalled();
    expect(mockRevalidateTag).not.toHaveBeenCalled();
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  it('omits pool_size_after, logs the count failure and still succeeds when the count throws', async () => {
    mockCountFlagged.mockRejectedValue(new Error('count down'));

    const result = await setExpertFeaturedOnHomeAction(input({ source: 'undo' }));

    expect(result).toEqual({ success: true, changed: true });
    expect(mockLogError).toHaveBeenCalledWith(
      'A post-commit step failed after a staff home-featuring change',
      expect.objectContaining({ step: 'count pool', actorUserId: 'staff-1', error: 'count down' })
    );
    expect(mockTrack).toHaveBeenCalledWith('admin_home_featured_expert_changed', {
      featured: true,
      source: 'undo',
      distinct_id: 'staff-1',
    });
    expect(mockRevalidateTag).toHaveBeenCalled();
    expect(mockRevalidatePath).toHaveBeenCalledWith('/admin/featured-experts');
  });

  it('refuses to feature an expert who is not public, with no side effects', async () => {
    mockSetFeatured.mockResolvedValue('not_eligible');

    expect(await setExpertFeaturedOnHomeAction(input())).toEqual({
      success: false,
      error:
        "That expert isn't publicly visible right now, so they can't be featured. Refresh the list.",
      code: 'not_eligible',
    });
    expect(mockTrack).not.toHaveBeenCalled();
    expect(mockRevalidateTag).not.toHaveBeenCalled();
  });

  it('logs and reports a failed save without claiming anything changed', async () => {
    mockSetFeatured.mockRejectedValue(new Error('db down'));

    expect(await setExpertFeaturedOnHomeAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to change home featuring',
      expect.objectContaining({
        expertProfileId: PROFILE_ID,
        actorUserId: 'staff-1',
        error: 'db down',
      })
    );
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('still reports success when a post-commit step throws, and runs the later steps', async () => {
    mockTrack.mockImplementation(() => {
      throw new Error('posthog down');
    });

    const result = await setExpertFeaturedOnHomeAction(input());

    expect(result.success).toBe(true);
    expect(mockLogError).toHaveBeenCalledWith(
      'A post-commit step failed after a staff home-featuring change',
      expect.objectContaining({ step: 'analytics', error: 'posthog down' })
    );
    expect(mockRevalidateTag).toHaveBeenCalled();
  });
});
