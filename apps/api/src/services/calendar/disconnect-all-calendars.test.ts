import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';

const {
  mockListConnections,
  mockSoftDeleteConnection,
  mockDisconnectProvider,
  mockEnqueueRebuild,
  mockReconcile,
  mockTrackServer,
} = vi.hoisted(() => ({
  mockListConnections: vi.fn(),
  mockSoftDeleteConnection: vi.fn(),
  mockDisconnectProvider: vi.fn(),
  mockEnqueueRebuild: vi.fn(),
  mockReconcile: vi.fn(),
  mockTrackServer: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  calendarRepository: {
    listConnectionsByExpertProfileId: mockListConnections,
    softDeleteConnection: mockSoftDeleteConnection,
  },
}));
vi.mock('./apiroc-connection.js', () => ({ disconnectProvider: mockDisconnectProvider }));
vi.mock('../../jobs/availability-cache.js', () => ({
  enqueueAvailabilityCacheRebuild: mockEnqueueRebuild,
}));
vi.mock('../experts/searchability.js', () => ({ reconcileExpertSearchability: mockReconcile }));
vi.mock('@balo/analytics/server', () => ({
  trackServer: mockTrackServer,
  CALENDAR_SERVER_EVENTS: { DISCONNECTED: 'calendar_disconnected' },
}));

const { disconnectAllExpertCalendars, reconcileAfterDisconnect } =
  await import('./disconnect-all-calendars.js');

const EXPERT = 'expert-1';

function fakeLog(): { error: ReturnType<typeof vi.fn>; logger: FastifyBaseLogger } {
  const error = vi.fn();
  return { error, logger: { error } as unknown as FastifyBaseLogger };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockListConnections.mockResolvedValue([{ provider: 'first' }, { provider: 'second' }]);
  mockDisconnectProvider.mockResolvedValue(undefined);
  mockSoftDeleteConnection.mockResolvedValue(undefined);
  mockEnqueueRebuild.mockResolvedValue(undefined);
  mockReconcile.mockResolvedValue({ changed: false });
});

describe('disconnectAllExpertCalendars', () => {
  it('disconnects each live connection in order, then soft-deletes, rebuilds, de-lists and tracks', async () => {
    const { logger } = fakeLog();

    await disconnectAllExpertCalendars(EXPERT, logger);

    expect(mockDisconnectProvider.mock.calls).toEqual([
      [EXPERT, 'first'],
      [EXPERT, 'second'],
    ]);
    expect(mockSoftDeleteConnection).toHaveBeenCalledWith(EXPERT);
    expect(mockEnqueueRebuild).toHaveBeenCalledWith(EXPERT, logger);
    expect(mockReconcile).toHaveBeenCalledWith({
      expertProfileId: EXPERT,
      source: 'calendar_disconnected',
      actorUserId: null,
      publishNotification: true,
    });
    expect(mockTrackServer).toHaveBeenCalledWith('calendar_disconnected', {
      distinct_id: EXPERT,
    });
  });

  it('still soft-deletes and tracks when the expert holds no live connection', async () => {
    mockListConnections.mockResolvedValue([]);

    await disconnectAllExpertCalendars(EXPERT, fakeLog().logger);

    expect(mockDisconnectProvider).not.toHaveBeenCalled();
    expect(mockSoftDeleteConnection).toHaveBeenCalledWith(EXPERT);
    expect(mockTrackServer).toHaveBeenCalledTimes(1);
  });

  it('throws on a failed vendor disconnect, before any post-commit work, so the job retries', async () => {
    mockDisconnectProvider.mockRejectedValueOnce(new Error('vendor down'));

    await expect(disconnectAllExpertCalendars(EXPERT, fakeLog().logger)).rejects.toThrow(
      'vendor down'
    );

    expect(mockSoftDeleteConnection).not.toHaveBeenCalled();
    expect(mockReconcile).not.toHaveBeenCalled();
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  it('does not fail when the searchability reconcile throws', async () => {
    mockReconcile.mockRejectedValueOnce(new Error('queue unavailable'));
    const { logger, error } = fakeLog();

    await expect(disconnectAllExpertCalendars(EXPERT, logger)).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ expertProfileId: EXPERT, error: 'queue unavailable' }),
      'searchability_reconcile_failed'
    );
    expect(mockTrackServer).toHaveBeenCalledTimes(1);
  });
});

describe('reconcileAfterDisconnect', () => {
  it('logs a non-Error rejection as a string', async () => {
    mockReconcile.mockRejectedValueOnce('boom');
    const { logger, error } = fakeLog();

    await reconcileAfterDisconnect(EXPERT, 'first', logger);

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'first', error: 'boom', stack: undefined }),
      'searchability_reconcile_failed'
    );
  });
});
