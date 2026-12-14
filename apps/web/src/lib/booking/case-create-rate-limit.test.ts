import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCount = vi.fn();
const mockWarn = vi.fn();
const mockError = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('@balo/db', () => ({
  auditEventsRepository: { countByActorAndActionSince: (...a: unknown[]) => mockCount(...a) },
}));
vi.mock('@/lib/logging', () => ({
  log: {
    warn: (...a: unknown[]) => mockWarn(...a),
    error: (...a: unknown[]) => mockError(...a),
  },
}));

import { enforceCaseCreateRateLimit } from './case-create-rate-limit';

beforeEach(() => {
  vi.resetAllMocks();
});

describe('enforceCaseCreateRateLimit', () => {
  it('allows a user under the hourly cap and counts only case creations in the last hour', async () => {
    const now = new Date('2026-12-14T10:00:00Z');
    vi.useFakeTimers();
    vi.setSystemTime(now);
    mockCount.mockResolvedValue(29);

    expect(await enforceCaseCreateRateLimit('user-1')).toEqual({ ok: true });
    expect(mockCount).toHaveBeenCalledWith({
      actorUserId: 'user-1',
      action: 'engagement.created',
      engagementType: 'case',
      since: new Date(now.getTime() - 3_600_000),
    });
    vi.useRealTimers();
  });

  it('refuses a user at the cap with rate_limited', async () => {
    mockCount.mockResolvedValue(30);
    expect(await enforceCaseCreateRateLimit('user-1')).toEqual({
      ok: false,
      code: 'rate_limited',
    });
    expect(mockWarn).toHaveBeenCalledWith(
      'Case creation rate-limited at the case hop',
      expect.objectContaining({ userId: 'user-1', recent: 30 })
    );
  });

  it('fails closed with booking_failed when the count cannot be read', async () => {
    mockCount.mockRejectedValue(new Error('db down'));
    expect(await enforceCaseCreateRateLimit('user-1')).toEqual({
      ok: false,
      code: 'booking_failed',
    });
    expect(mockError).toHaveBeenCalledWith(
      'Case-creation rate-limit read failed — failing CLOSED',
      expect.objectContaining({ userId: 'user-1', error: 'db down' })
    );
  });
});
