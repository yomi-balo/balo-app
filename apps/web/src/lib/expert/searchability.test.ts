import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockApplySearchable, mockPublish, mockTrackServerAndFlush, mockLog, mockNotifyBookable } =
  vi.hoisted(() => ({
    mockNotifyBookable: vi.fn(),
    mockApplySearchable: vi.fn(),
    mockPublish: vi.fn(),
    mockTrackServerAndFlush: vi.fn(),
    mockLog: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }));

vi.mock('@balo/db', () => ({
  expertSearchabilityRepository: { applySearchable: mockApplySearchable },
}));

vi.mock('@/lib/logging', () => ({
  log: mockLog,
}));

vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: mockTrackServerAndFlush,
  EXPERT_SETUP_SERVER_EVENTS: {
    SEARCHABILITY_CHANGED: 'expert_searchability_changed',
    BOOKABILITY_CHANGED: 'expert_bookability_changed',
  },
}));

vi.mock('@/lib/expert/bookable-notice', () => ({
  notifyClientsExpertBookableAfterResponse: mockNotifyBookable,
}));

vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: mockPublish,
}));

const { reconcileFromRead } = await import('./searchability');

function completeDerivation(overrides: Record<string, unknown> = {}) {
  return {
    items: {
      profile: true,
      phone: true,
      rate: true,
      calendar: true,
      availability: true,
      payouts: true,
    },
    completedCount: 6,
    allComplete: true,
    failingItems: [],
    searchable: true,
    bookable: true,
    searchableFailingItems: [],
    bookableFailingItems: [],
    ...overrides,
  };
}

describe('reconcileFromRead (BAL-414, D3.2 web read-path)', () => {
  beforeEach(() => vi.clearAllMocks());

  // ── CHEAP-4 — the advisory fast path ────────────────────────────

  it('CHEAP-4: skips the repository round trip entirely when both flags already match the derivation', async () => {
    const result = await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      derivation: completeDerivation(),
      currentSearchable: true,
      currentBookable: true,
    });

    expect(result).toEqual({ changed: false });
    expect(mockApplySearchable).not.toHaveBeenCalled();
    expect(mockLog.info).not.toHaveBeenCalled();
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('CHEAP-4: still calls the repository (the CAS is the correctness guarantee) when currentSearchable differs from the derivation', async () => {
    mockApplySearchable.mockResolvedValue({ changed: false });

    await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      derivation: completeDerivation(),
      currentSearchable: false,
      currentBookable: false,
    });

    expect(mockApplySearchable).toHaveBeenCalledTimes(1);
  });

  it('is a no-op — no log, no track, no publish — when the write does not change the row', async () => {
    mockApplySearchable.mockResolvedValue({ changed: false });

    const result = await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      derivation: completeDerivation(),
      currentSearchable: false,
      currentBookable: false,
    });

    expect(result).toEqual({ changed: false });
    expect(mockLog.info).not.toHaveBeenCalled();
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('passes source dashboard_read and the session actorUserId to the repository', async () => {
    mockApplySearchable.mockResolvedValue({ changed: false });

    await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      derivation: completeDerivation({ failingItems: [] }),
      currentSearchable: false,
      currentBookable: false,
    });

    expect(mockApplySearchable).toHaveBeenCalledWith({
      expertProfileId: 'profile-1',
      searchable: true,
      bookable: true,
      actorUserId: 'user-1',
      source: 'dashboard_read',
      failingItems: [],
      actorImpersonating: undefined,
    });
  });

  // ── S2 — impersonation audit metadata ───────────────────────────

  it('S2: forwards actorImpersonating to the repository when the viewing session is impersonated', async () => {
    mockApplySearchable.mockResolvedValue({ changed: false });

    await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      derivation: completeDerivation(),
      currentSearchable: false,
      currentBookable: false,
      actorImpersonating: true,
    });

    expect(mockApplySearchable).toHaveBeenCalledWith(
      expect.objectContaining({ actorImpersonating: true })
    );
  });

  // BAL-553 — the impersonating staff member's own id, threaded alongside the boolean.
  it('BAL-553: forwards actorImpersonatorUserId to the repository when present', async () => {
    mockApplySearchable.mockResolvedValue({ changed: false });

    await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      derivation: completeDerivation(),
      currentSearchable: false,
      currentBookable: false,
      actorImpersonating: true,
      actorImpersonatorUserId: 'admin-1',
    });

    expect(mockApplySearchable).toHaveBeenCalledWith(
      expect.objectContaining({ actorImpersonatorUserId: 'admin-1' })
    );
  });

  it('on a true transition: logs, tracks, and publishes expert.searchability_restored', async () => {
    mockApplySearchable.mockResolvedValue({
      changed: true,
      searchableTransition: { auditEventId: 'audit-1', previousSearchable: false },
      bookableTransition: null,
    });

    const result = await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      derivation: completeDerivation(),
      currentSearchable: false,
      currentBookable: false,
    });

    expect(result.changed).toBe(true);
    expect(mockLog.info).toHaveBeenCalledWith(
      'Expert searchability changed',
      expect.objectContaining({ expertProfileId: 'profile-1', searchable: true })
    );
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
      'expert_searchability_changed',
      expect.objectContaining({
        expert_id: 'profile-1',
        searchable: true,
        trigger: 'checklist_complete',
      })
    );
    expect(mockPublish).toHaveBeenCalledWith('expert.searchability_restored', {
      correlationId: 'audit-1',
      expertProfileId: 'profile-1',
    });
  });

  it('on a false transition: publishes expert.searchability_lost with failingItems', async () => {
    mockApplySearchable.mockResolvedValue({
      changed: true,
      searchableTransition: { auditEventId: 'audit-2', previousSearchable: true },
      bookableTransition: null,
    });

    await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      currentSearchable: true,
      currentBookable: true,
      derivation: completeDerivation({
        allComplete: false,
        completedCount: 4,
        failingItems: ['rate', 'payouts'],
        searchable: false,
        bookable: false,
        searchableFailingItems: ['rate'],
        bookableFailingItems: ['rate'],
        items: { ...completeDerivation().items, rate: false, payouts: false },
      }),
    });

    expect(mockPublish).toHaveBeenCalledWith('expert.searchability_lost', {
      correlationId: 'audit-2',
      expertProfileId: 'profile-1',
      failingItems: ['rate'],
    });
  });

  it('swallows and logs a publish failure rather than throwing', async () => {
    mockApplySearchable.mockResolvedValue({
      changed: true,
      searchableTransition: { auditEventId: 'audit-1', previousSearchable: false },
      bookableTransition: null,
    });
    mockPublish.mockRejectedValue(new Error('network error'));

    await expect(
      reconcileFromRead({
        expertProfileId: 'profile-1',
        actorUserId: 'user-1',
        derivation: completeDerivation(),
        currentSearchable: false,
        currentBookable: false,
      })
    ).resolves.toEqual({
      changed: true,
      searchableTransition: { auditEventId: 'audit-1', previousSearchable: false },
      bookableTransition: null,
    });

    expect(mockLog.error).toHaveBeenCalled();
  });

  it('CHEAP-4: calls the repository when only bookable differs', async () => {
    mockApplySearchable.mockResolvedValue({ changed: false });

    await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      derivation: completeDerivation(),
      currentSearchable: true,
      currentBookable: false,
    });

    expect(mockApplySearchable).toHaveBeenCalledTimes(1);
  });

  it('a bookable-only flip logs and tracks expert_bookability_changed and publishes nothing', async () => {
    mockApplySearchable.mockResolvedValue({
      changed: true,
      searchableTransition: null,
      bookableTransition: { previousBookable: true },
    });

    await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      currentSearchable: true,
      currentBookable: true,
      derivation: completeDerivation({
        bookable: false,
        bookableFailingItems: ['phone'],
        failingItems: ['phone'],
      }),
    });

    expect(mockLog.info).toHaveBeenCalledWith('Expert bookability changed', {
      expertProfileId: 'profile-1',
      bookable: false,
      previousBookable: true,
      source: 'dashboard_read',
      failingItems: ['phone'],
    });
    expect(mockTrackServerAndFlush).toHaveBeenCalledTimes(1);
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith('expert_bookability_changed', {
      expert_id: 'profile-1',
      bookable: false,
      previous_state: true,
      failing_items: ['phone'],
      source: 'dashboard_read',
      distinct_id: 'profile-1',
    });
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('BAL-707: a false to true bookable flip tells the waiting clients', async () => {
    mockApplySearchable.mockResolvedValue({
      changed: true,
      searchableTransition: null,
      bookableTransition: { previousBookable: false },
    });

    await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      currentSearchable: true,
      currentBookable: false,
      derivation: completeDerivation(),
    });

    expect(mockNotifyBookable).toHaveBeenCalledTimes(1);
    expect(mockNotifyBookable).toHaveBeenCalledWith('profile-1');
  });

  it('BAL-707: a true to false bookable flip tells nobody', async () => {
    mockApplySearchable.mockResolvedValue({
      changed: true,
      searchableTransition: null,
      bookableTransition: { previousBookable: true },
    });

    await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      currentSearchable: true,
      currentBookable: true,
      derivation: completeDerivation({ bookable: false, bookableFailingItems: ['phone'] }),
    });

    expect(mockNotifyBookable).not.toHaveBeenCalled();
  });

  it('a flip of both flags emits both arms', async () => {
    mockApplySearchable.mockResolvedValue({
      changed: true,
      searchableTransition: { auditEventId: 'audit-4', previousSearchable: false },
      bookableTransition: { previousBookable: false },
    });

    await reconcileFromRead({
      expertProfileId: 'profile-1',
      actorUserId: 'user-1',
      currentSearchable: false,
      currentBookable: false,
      derivation: completeDerivation(),
    });

    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
      'expert_searchability_changed',
      expect.objectContaining({ searchable: true })
    );
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
      'expert_bookability_changed',
      expect.objectContaining({ bookable: true, previous_state: false })
    );
    expect(mockPublish).toHaveBeenCalledWith('expert.searchability_restored', {
      correlationId: 'audit-4',
      expertProfileId: 'profile-1',
    });
  });
});
