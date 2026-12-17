import { describe, expect, it, vi, beforeEach } from 'vitest';

const { mockGetCurrentUser, mockWarn } = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockWarn: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('@/lib/logging', () => ({ log: { warn: mockWarn, error: vi.fn(), info: vi.fn() } }));

import { resolveIsLoggedIn } from './resolve-is-logged-in';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('resolveIsLoggedIn', () => {
  it('is false for an anonymous visitor', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(resolveIsLoggedIn()).resolves.toBe(false);
    expect(mockWarn).not.toHaveBeenCalled();
  });

  it('is true when a user is signed in', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u1' });
    await expect(resolveIsLoggedIn()).resolves.toBe(true);
  });

  it('fails open to false and warns when the session read rejects', async () => {
    mockGetCurrentUser.mockRejectedValue(new Error('session store unavailable'));
    await expect(resolveIsLoggedIn()).resolves.toBe(false);
    expect(mockWarn).toHaveBeenCalledWith(
      'Marketing home session read failed; rendering the signed-out hero',
      { error: 'session store unavailable' }
    );
  });

  it('stringifies a non-Error rejection', async () => {
    mockGetCurrentUser.mockRejectedValue('boom');
    await expect(resolveIsLoggedIn()).resolves.toBe(false);
    expect(mockWarn).toHaveBeenCalledWith(expect.any(String), { error: 'boom' });
  });
});
