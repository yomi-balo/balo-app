import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';

vi.mock('server-only', () => ({}));

const { mockFetch, mockHasCap, mockWarn, mockRunAfter, pending } = vi.hoisted(() => ({
  mockFetch: vi.fn(),
  mockHasCap: vi.fn(),
  mockWarn: vi.fn(),
  mockRunAfter: vi.fn(),
  pending: [] as Promise<void>[],
}));
vi.mock('@/lib/api/internal-api', () => ({
  internalApiFetch: (...a: unknown[]) => mockFetch(...a),
}));
vi.mock('@/lib/after-response', () => ({
  runAfterResponse: (label: string, work: () => Promise<void>) => mockRunAfter(label, work),
}));
vi.mock('@/lib/authz/platform', () => ({
  PLATFORM_CAPABILITIES: { VIEW_PLATFORM_ADMIN: 'view_platform_admin' },
  hasPlatformCapability: (...a: unknown[]) => mockHasCap(...a),
}));
vi.mock('@/lib/logging', () => ({ log: { warn: (...a: unknown[]) => mockWarn(...a) } }));

import {
  queueRequestStarterMatch,
  queueRequestStarterMatchForClientSubmit,
} from './request-starter-match';

const USER = { platformRole: 'user' } as unknown as SessionUser;

describe('request starter match enqueue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pending.length = 0;
    mockFetch.mockResolvedValue({ enqueued: true });
    mockHasCap.mockReset();
    mockHasCap.mockReturnValue(false);
    mockRunAfter.mockReset();
    mockRunAfter.mockImplementation((_label: string, work: () => Promise<void>) => {
      pending.push(work());
    });
  });

  it('posts only the request id to the internal route', async () => {
    queueRequestStarterMatch('req-1');
    await Promise.all(pending);
    expect(mockFetch).toHaveBeenCalledWith(
      '/request-starters/match',
      { method: 'POST', body: JSON.stringify({ projectRequestId: 'req-1' }) },
      'request-starter-match'
    );
  });

  it('swallows an enqueue failure and logs a warning', async () => {
    mockFetch.mockRejectedValue(new Error('503'));
    queueRequestStarterMatch('req-1');
    await expect(Promise.all(pending)).resolves.toBeDefined();
    expect(mockWarn).toHaveBeenCalledWith(
      'Request starter match enqueue failed',
      expect.objectContaining({ projectRequestId: 'req-1', error: '503' })
    );
  });

  it('stringifies a non-Error rejection', async () => {
    mockFetch.mockRejectedValue('boom');
    queueRequestStarterMatch('req-1');
    await Promise.all(pending);
    expect(mockWarn).toHaveBeenCalledWith(
      'Request starter match enqueue failed',
      expect.objectContaining({ error: 'boom' })
    );
  });

  it('does not throw when scheduling the deferred work itself throws', () => {
    mockRunAfter.mockImplementationOnce(() => {
      throw new Error('no request scope');
    });
    expect(() => queueRequestStarterMatch('req-1')).not.toThrow();
    expect(mockWarn).toHaveBeenCalledOnce();
  });

  it('does not throw, and does not enqueue, when the capability check throws', () => {
    mockHasCap.mockImplementation(() => {
      throw new Error('bad session');
    });
    expect(() => queueRequestStarterMatchForClientSubmit(USER, 'req-4')).not.toThrow();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockWarn).toHaveBeenCalledOnce();
  });

  it('enqueues for a client submit', async () => {
    queueRequestStarterMatchForClientSubmit(USER, 'req-2');
    await Promise.all(pending);
    expect(mockHasCap).toHaveBeenCalledWith(USER, 'view_platform_admin');
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it('skips a holder of VIEW_PLATFORM_ADMIN (staff submitting for themselves)', async () => {
    mockHasCap.mockReturnValue(true);
    queueRequestStarterMatchForClientSubmit(USER, 'req-3');
    await Promise.all(pending);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
