import { describe, it, expect, vi, beforeEach } from 'vitest';

// BAL-568 — the seams re-read the LIVE `users` row; this suite is not about that gate.
vi.mock('@/lib/auth/live-user', async () => (await import('@/test/live-user-double')).mock);

vi.mock('server-only', () => ({}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

const mockSave = vi.fn();
let mockSessionObj: Record<string, unknown>;

vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

const { mockLog } = vi.hoisted(() => ({
  mockLog: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/lib/logging', () => ({ log: mockLog }));

const mockCalendarApiFetch = vi.fn();
vi.mock('../_lib/calendar-api', () => ({
  calendarApiFetch: (...args: unknown[]) => mockCalendarApiFetch(...args),
}));

const mockSetCalendarConnectNonceCookie = vi.fn();
vi.mock('../_lib/calendar-connect-cookie', () => ({
  setCalendarConnectNonceCookie: (...args: unknown[]) => mockSetCalendarConnectNonceCookie(...args),
}));

import { initiateCalendarConnectAction } from './initiate-calendar-connect';

const EXPERT_SESSION = {
  user: {
    onboardingCompleted: true,
    id: 'user-1',
    email: 'expert@example.com',
    activeMode: 'expert',
    expertProfileId: 'profile-1',
  },
  save: mockSave,
};

describe('initiateCalendarConnectAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionObj = { ...EXPERT_SESSION };
  });

  it('throws when no session user', async () => {
    mockSessionObj = { save: mockSave };
    await expect(initiateCalendarConnectAction('google')).rejects.toThrow('Unauthorized');
  });

  it('returns error when no expert profile', async () => {
    mockSessionObj = {
      user: { id: 'user-1', onboardingCompleted: true, email: 'e@e.com', activeMode: 'expert' },
      save: mockSave,
    };
    const result = await initiateCalendarConnectAction('google');
    expect(result).toEqual({ success: false, error: 'No expert profile found' });
  });

  it('returns connectUrl on success', async () => {
    mockCalendarApiFetch.mockResolvedValueOnce({
      authUrl: 'https://apiroc.example.com/oauth/authorize/abc',
      nonce: 'nonce-abc',
    });

    const result = await initiateCalendarConnectAction('google');

    expect(result).toEqual({
      success: true,
      connectUrl: 'https://apiroc.example.com/oauth/authorize/abc',
    });
    expect(mockCalendarApiFetch).toHaveBeenCalledWith('/api/calendar/connect', {
      method: 'POST',
      body: JSON.stringify({ expertProfileId: 'profile-1', provider: 'google' }),
    });
  });

  describe('returnTo (BAL-706)', () => {
    const CASE_PATH = '/cases/0b8a5f3c-1d2e-4f6a-9b7c-8d9e0f1a2b3c';

    beforeEach(() => {
      mockCalendarApiFetch.mockResolvedValue({
        authUrl: 'https://apiroc.example.com/x',
        nonce: 'n',
      });
    });

    it('forwards an allowed return path in the connect body and logs it', async () => {
      await initiateCalendarConnectAction('google', CASE_PATH);

      expect(mockCalendarApiFetch).toHaveBeenCalledWith('/api/calendar/connect', {
        method: 'POST',
        body: JSON.stringify({
          expertProfileId: 'profile-1',
          provider: 'google',
          returnTo: CASE_PATH,
        }),
      });
      expect(mockLog.info).toHaveBeenCalledWith(
        'Calendar connect initiated',
        expect.objectContaining({ returnTo: CASE_PATH })
      );
    });

    it('drops a non-string return value without throwing and warns', async () => {
      const result = await initiateCalendarConnectAction('google', [
        CASE_PATH,
      ] as unknown as string);

      expect(result.success).toBe(true);
      expect(mockCalendarApiFetch).toHaveBeenCalledWith('/api/calendar/connect', {
        method: 'POST',
        body: JSON.stringify({ expertProfileId: 'profile-1', provider: 'google' }),
      });
      expect(mockLog.warn).toHaveBeenCalledWith('Calendar connect returnTo rejected', {
        userId: 'user-1',
      });
    });

    it.each([
      '//evil.example.com',
      '/projects/abc',
      `${CASE_PATH}?x=1`,
      'https://evil.example.com',
    ])('drops a disallowed return path (%s) and warns', async (returnTo) => {
      const result = await initiateCalendarConnectAction('google', returnTo);

      expect(result.success).toBe(true);
      expect(mockCalendarApiFetch).toHaveBeenCalledWith('/api/calendar/connect', {
        method: 'POST',
        body: JSON.stringify({ expertProfileId: 'profile-1', provider: 'google' }),
      });
      expect(mockLog.warn).toHaveBeenCalledWith('Calendar connect returnTo rejected', {
        userId: 'user-1',
      });
    });
  });

  it('binds the connect attempt to the browser via the CSRF nonce cookie (BAL-396 fix round, Finding 1)', async () => {
    mockCalendarApiFetch.mockResolvedValueOnce({
      authUrl: 'https://apiroc.example.com/oauth/authorize',
      nonce: 'nonce-abc',
    });

    await initiateCalendarConnectAction('google');

    expect(mockSetCalendarConnectNonceCookie).toHaveBeenCalledWith('nonce-abc', 'google');
  });

  it('returns error when API call fails', async () => {
    mockCalendarApiFetch.mockRejectedValueOnce(new Error('Network error'));

    const result = await initiateCalendarConnectAction('microsoft');

    expect(result).toEqual({
      success: false,
      error: 'Failed to initiate calendar connection',
    });
  });
});
