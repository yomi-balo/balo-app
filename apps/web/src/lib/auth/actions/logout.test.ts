import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mocks ───────────────────────────────────────────────────────
// `redirect` throws (mirroring Next's NEXT_REDIRECT control-flow throw) so the target can be
// asserted and so nothing runs after it.

const { mockRedirect } = vi.hoisted(() => ({
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
vi.mock('next/navigation', () => ({ redirect: mockRedirect }));

const { mockDestroy, mockGetSession } = vi.hoisted(() => ({
  mockDestroy: vi.fn(),
  mockGetSession: vi.fn(),
}));
vi.mock('../session', () => ({ getSession: mockGetSession }));

import { logoutAction } from './logout';

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { id: 'user-1' }, destroy: mockDestroy });
});

describe('logoutAction', () => {
  it('destroys the session and goes home by default', async () => {
    await expect(logoutAction()).rejects.toThrow('REDIRECT:/');
    expect(mockDestroy).toHaveBeenCalledTimes(1);
  });

  it('goes to sign-in carrying a valid returnTo', async () => {
    await expect(logoutAction('/onboarding/invite/abc')).rejects.toThrow(
      `REDIRECT:/login?returnTo=${encodeURIComponent('/onboarding/invite/abc')}`
    );
    expect(mockDestroy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a protocol-relative URL', '//evil.example'],
    ['an absolute URL', 'https://evil.example/x'],
    ['a scheme inside the path', '/next?u=https://evil.example'],
    ['a backslash path', '/\\evil.example'],
    ['the login page', '/login?returnTo=/x'],
    ['an auth API route', '/api/auth/callback'],
    ['a relative path', 'onboarding/invite/abc'],
    ['an empty string', ''],
  ])('falls back to / for %s', async (_label, value) => {
    await expect(logoutAction(value)).rejects.toThrow('REDIRECT:/');
    expect(mockRedirect).toHaveBeenCalledTimes(1);
    expect(mockRedirect).toHaveBeenCalledWith('/');
    expect(mockDestroy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a number', 42],
    ['an object', { returnTo: '/dashboard' }],
    ['an array', ['/dashboard']],
    ['null', null],
  ])('falls back to / for %s, since the endpoint is POST-addressable', async (_label, value) => {
    await expect(logoutAction(value)).rejects.toThrow('REDIRECT:/');
    expect(mockRedirect).toHaveBeenCalledTimes(1);
    expect(mockRedirect).toHaveBeenCalledWith('/');
  });
});
