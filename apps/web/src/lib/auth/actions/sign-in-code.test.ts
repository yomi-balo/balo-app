import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';
import { AccountExistsError } from '@/lib/auth/errors';

const mocks = vi.hoisted(() => ({
  createMagicAuth: vi.fn(),
  authMagic: vi.fn(),
  findCandidate: vi.fn(),
  findByWorkosId: vi.fn(),
  findByEmail: vi.fn(),
  touch: vi.fn(),
  resolveExisting: vi.fn(),
  establish: vi.fn(),
  limited: vi.fn(),
  track: vi.fn(),
  afterCallbacks: [] as Array<() => unknown>,
}));

vi.mock('next/headers', () => ({ headers: () => Promise.resolve({ get: () => null }) }));
vi.mock('next/server', () => ({
  after: (cb: () => unknown) => {
    mocks.afterCallbacks.push(cb);
  },
}));
vi.mock('@/lib/auth/config', () => ({
  clientId: 'client-1',
  getWorkOS: () => ({
    userManagement: {
      createMagicAuth: mocks.createMagicAuth,
      authenticateWithMagicAuth: mocks.authMagic,
    },
  }),
}));
vi.mock('@balo/db', () => ({
  usersRepository: {
    findSignInCandidateByEmail: mocks.findCandidate,
    findByWorkosId: mocks.findByWorkosId,
    findByEmail: mocks.findByEmail,
    touch: mocks.touch,
  },
}));
vi.mock('@/lib/auth/create-account', () => ({ resolveExistingAccount: mocks.resolveExisting }));
vi.mock('@/lib/auth/establish-session', () => ({ establishSession: mocks.establish }));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: mocks.track,
  AUTH_SERVER_EVENTS: { AUTH_RELINK: 'auth_relink', AUTH_CONFLICT: 'auth_conflict' },
}));
vi.mock('@/lib/proposal-contact/contact-rate-limit', () => ({
  contactLimitExceeded: mocks.limited,
  contactSubjectId: (value: string) => `subject:${value}`,
}));
vi.mock('@/lib/proposal-contact/resolve-contact-link', () => ({
  contactRequestIp: () => '1.2.3.4',
}));

import { sendSignInCodeAction, verifySignInCodeAction } from './sign-in-code';

const CASE_PATH = '/cases/11111111-1111-4111-8111-111111111111';

function account(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    user: {
      id: 'user-1',
      email: 'dana@gmail.com',
      status: 'active',
      onboardingCompleted: true,
      activeMode: 'client',
      platformRole: 'user',
    },
    companyId: 'co-1',
    companyName: 'Acme',
    companyRole: 'owner',
    claimed: null,
    isNewUser: false,
    didRelink: false,
    ...overrides,
  };
}

function authResponse(email = 'dana@gmail.com'): Record<string, unknown> {
  return {
    user: {
      id: 'workos-1',
      email,
      firstName: 'Dana',
      lastName: null,
      profilePictureUrl: null,
    },
    accessToken: 'access',
    refreshToken: 'refresh',
  };
}

async function runAfter(): Promise<void> {
  const callbacks = mocks.afterCallbacks.splice(0);
  await Promise.all(callbacks.map((cb) => cb()));
}

function refuseBucket(bucket: string): void {
  mocks.limited.mockImplementation((checks: Array<{ bucket: string }>) =>
    Promise.resolve(checks.some((check) => check.bucket === bucket))
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.afterCallbacks.length = 0;
  mocks.limited.mockReset();
  mocks.limited.mockResolvedValue(false);
  mocks.createMagicAuth.mockResolvedValue({ code: '123456' });
  mocks.findCandidate.mockResolvedValue({ id: 'user-1', email: 'dana@gmail.com' });
  mocks.touch.mockResolvedValue(undefined);
  mocks.findByWorkosId.mockResolvedValue({ id: 'user-1', status: 'active' });
  mocks.findByEmail.mockResolvedValue(undefined);
  mocks.authMagic.mockResolvedValue(authResponse());
  mocks.resolveExisting.mockResolvedValue(account());
  mocks.establish.mockResolvedValue({ session: {}, sessionUser: {} });
});

describe('sendSignInCodeAction', () => {
  it('rejects a malformed address', async () => {
    expect(await sendSignInCodeAction({ email: 'not-an-email' })).toEqual({
      ok: false,
      error: 'validation',
    });
    expect(mocks.limited).not.toHaveBeenCalled();
  });

  it('sends the code inside after() for a known address, answering ok first', async () => {
    expect(await sendSignInCodeAction({ email: 'dana@gmail.com' })).toEqual({ ok: true });
    expect(mocks.createMagicAuth).not.toHaveBeenCalled();

    await runAfter();

    expect(mocks.findCandidate).toHaveBeenCalledWith('dana@gmail.com');
    expect(mocks.createMagicAuth).toHaveBeenCalledWith({ email: 'dana@gmail.com' });
  });

  it.each([
    ['an unknown, suspended or deleted address (no candidate)', undefined],
    ['a second unknown address', undefined],
  ])('answers the same ok and sends nothing for %s', async (_label, candidate) => {
    mocks.findCandidate.mockResolvedValue(candidate);

    expect(await sendSignInCodeAction({ email: 'ghost@example.com' })).toEqual({ ok: true });
    await runAfter();

    expect(mocks.createMagicAuth).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(
      'Sign-in code requested for an address with no active account'
    );
  });

  it('treats the address case- and space-insensitively when spending the per-email counter', async () => {
    await sendSignInCodeAction({ email: ' A@X.com ' });
    await sendSignInCodeAction({ email: 'a@x.com' });

    const [first, second] = mocks.limited.mock.calls;
    expect(first?.[0]).toEqual(second?.[0]);
    expect(first?.[0]).toContainEqual({
      bucket: 'sign-in-code-send-email',
      subject: 'subject:a@x.com',
    });
    expect(first?.[0]).toContainEqual({
      bucket: 'sign-in-code-send-email-day',
      subject: 'subject:a@x.com',
    });
  });

  it.each(['sign-in-code-send-ip', 'sign-in-code-send-email', 'sign-in-code-send-email-day'])(
    'answers rate_limited and calls no WorkOS when %s refuses',
    async (bucket) => {
      refuseBucket(bucket);

      expect(await sendSignInCodeAction({ email: 'dana@gmail.com' })).toEqual({
        ok: false,
        error: 'rate_limited',
      });
      await runAfter();

      expect(mocks.findCandidate).not.toHaveBeenCalled();
      expect(mocks.createMagicAuth).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith('Sign-in code request rate limited');
    }
  );

  it('logs a WorkOS failure without surfacing it', async () => {
    mocks.createMagicAuth.mockRejectedValue(new Error('workos down'));

    expect(await sendSignInCodeAction({ email: 'dana@gmail.com' })).toEqual({ ok: true });
    await runAfter();

    expect(log.error).toHaveBeenCalledWith('Sign-in code send failed', { error: 'workos down' });
  });

  it('never logs the address', async () => {
    mocks.findCandidate.mockResolvedValue(undefined);
    await sendSignInCodeAction({ email: 'ghost@example.com' });
    await runAfter();

    expect(JSON.stringify(vi.mocked(log.info).mock.calls)).not.toContain('ghost@example.com');
  });
});

describe('verifySignInCodeAction', () => {
  const base = { email: 'dana@gmail.com', code: '123456' };

  it.each([
    ['a short code', { ...base, code: '12345' }],
    ['a long code', { ...base, code: '1234567' }],
    ['a bad address', { ...base, email: 'nope' }],
  ])('rejects %s without spending a counter', async (_label, input) => {
    expect(await verifySignInCodeAction(input)).toEqual({ ok: false, error: 'validation' });
    expect(mocks.limited).not.toHaveBeenCalled();
  });

  it('signs an onboarded account in and returns a safe returnTo', async () => {
    const result = await verifySignInCodeAction({ ...base, returnTo: CASE_PATH });

    expect(mocks.authMagic).toHaveBeenCalledWith({
      clientId: 'client-1',
      email: 'dana@gmail.com',
      code: '123456',
    });
    expect(mocks.resolveExisting).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'workos-1', email: 'dana@gmail.com', emailVerified: true })
    );
    expect(mocks.establish).toHaveBeenCalledWith(account(), 'access', 'refresh');
    expect(result).toEqual({
      ok: true,
      redirectTo: CASE_PATH,
      userId: 'user-1',
      email: 'dana@gmail.com',
      activeMode: 'client',
      platformRole: 'user',
      needsOnboarding: false,
    });
    expect(log.info).toHaveBeenCalledWith('Signed in with an email code', { userId: 'user-1' });
  });

  it('spends the daily and the 15-minute verify counters on the same address subject', async () => {
    await verifySignInCodeAction(base);

    const [checks] = mocks.limited.mock.calls[0] ?? [];
    expect(checks).toEqual(
      expect.arrayContaining([
        { bucket: 'sign-in-code-verify-email', subject: 'subject:dana@gmail.com' },
        { bucket: 'sign-in-code-verify-email-day', subject: 'subject:dana@gmail.com' },
      ])
    );
  });

  it('strips spaces from the code', async () => {
    await verifySignInCodeAction({ ...base, code: '123 456' });

    expect(mocks.authMagic).toHaveBeenCalledWith(expect.objectContaining({ code: '123456' }));
  });

  it.each(['//evil.com', 'https://evil.com', '/login', '/api/auth/callback'])(
    'drops the unsafe returnTo %s instead of refusing',
    async (returnTo) => {
      expect(await verifySignInCodeAction({ ...base, returnTo })).toMatchObject({
        ok: true,
        redirectTo: null,
      });
    }
  );

  it('returns a null redirect when no returnTo is given', async () => {
    expect(await verifySignInCodeAction(base)).toMatchObject({ ok: true, redirectTo: null });
  });

  it('sends an account that has not onboarded through onboarding, carrying only a return path onboarding accepts', async () => {
    mocks.resolveExisting.mockResolvedValue(
      account({ user: { ...(account().user as object), onboardingCompleted: false } })
    );

    expect(await verifySignInCodeAction({ ...base, returnTo: '/expert/apply' })).toMatchObject({
      ok: true,
      needsOnboarding: true,
      redirectTo: `/onboarding?returnTo=${encodeURIComponent('/expert/apply')}`,
    });
    expect(await verifySignInCodeAction({ ...base, returnTo: CASE_PATH })).toMatchObject({
      redirectTo: '/onboarding',
    });
    expect(await verifySignInCodeAction(base)).toMatchObject({ redirectTo: '/onboarding' });
  });

  it('records the sign-in time, and only warns when that write fails', async () => {
    await verifySignInCodeAction(base);
    expect(mocks.touch).toHaveBeenCalledWith('user-1');

    mocks.touch.mockRejectedValue(new Error('db blip'));
    expect(await verifySignInCodeAction(base)).toMatchObject({ ok: true });
    await Promise.resolve();
    expect(log.warn).toHaveBeenCalledWith('Failed to update last active timestamp', {
      userId: 'user-1',
      error: 'db blip',
    });
  });

  it('tracks a relink with method otp', async () => {
    mocks.resolveExisting.mockResolvedValue(account({ didRelink: true }));

    await verifySignInCodeAction(base);

    expect(mocks.track).toHaveBeenCalledWith('auth_relink', {
      distinct_id: 'user-1',
      method: 'otp',
    });
  });

  it('answers account_exists and tracks the conflict with method otp', async () => {
    mocks.resolveExisting.mockRejectedValue(new AccountExistsError('user-9'));

    expect(await verifySignInCodeAction(base)).toEqual({ ok: false, error: 'account_exists' });
    expect(mocks.track).toHaveBeenCalledWith('auth_conflict', {
      distinct_id: 'user-9',
      method: 'otp',
    });
    expect(mocks.establish).not.toHaveBeenCalled();
  });

  it('creates and seals nothing when the address has no account', async () => {
    mocks.resolveExisting.mockResolvedValue(null);

    expect(await verifySignInCodeAction(base)).toEqual({ ok: false, error: 'no_account' });
    expect(mocks.establish).not.toHaveBeenCalled();
    expect(mocks.touch).not.toHaveBeenCalled();
  });

  it.each(['suspended', 'inactive'])(
    'refuses a %s account as failed before resolving or writing to it',
    async (status) => {
      mocks.findByWorkosId.mockResolvedValue({ id: 'user-1', status });

      expect(await verifySignInCodeAction(base)).toEqual({ ok: false, error: 'failed' });
      expect(mocks.resolveExisting).not.toHaveBeenCalled();
      expect(mocks.establish).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith('Sign-in code refused for an inactive account', {
        userId: 'user-1',
        status,
      });
    }
  );

  it('checks the account matched by address when no identity is linked yet', async () => {
    mocks.findByWorkosId.mockResolvedValue(undefined);
    mocks.findByEmail.mockResolvedValue({ id: 'user-1', status: 'suspended' });

    expect(await verifySignInCodeAction(base)).toEqual({ ok: false, error: 'failed' });
    expect(mocks.findByEmail).toHaveBeenCalledWith('dana@gmail.com');
    expect(mocks.resolveExisting).not.toHaveBeenCalled();
  });

  it('proceeds to resolve when no account exists for the identity or the address', async () => {
    mocks.findByWorkosId.mockResolvedValue(undefined);
    mocks.resolveExisting.mockResolvedValue(null);

    expect(await verifySignInCodeAction(base)).toEqual({ ok: false, error: 'no_account' });
    expect(mocks.resolveExisting).toHaveBeenCalled();
  });

  it('refuses a code whose WorkOS user has a different address', async () => {
    mocks.authMagic.mockResolvedValue(authResponse('other@gmail.com'));

    expect(await verifySignInCodeAction(base)).toEqual({ ok: false, error: 'failed' });
    expect(mocks.resolveExisting).not.toHaveBeenCalled();
  });

  it.each([
    ['verify-ip', 'sign-in-code-verify-ip'],
    ['verify-email', 'sign-in-code-verify-email'],
    ['verify-email-day', 'sign-in-code-verify-email-day'],
  ])('answers rate_limited and calls no WorkOS when %s refuses', async (_label, bucket) => {
    refuseBucket(bucket);

    expect(await verifySignInCodeAction(base)).toEqual({ ok: false, error: 'rate_limited' });
    expect(mocks.authMagic).not.toHaveBeenCalled();
  });

  it.each([
    ['429', { status: 429 }, 'rate_limited'],
    ['400', { status: 400, code: 'invalid_one_time_code' }, 'invalid_code'],
    ['an account-state code', { status: 400, code: 'sso_required' }, 'failed'],
    ['500', { status: 500 }, 'failed'],
    ['a non-SDK error', new Error('network'), 'failed'],
  ])('maps a WorkOS %s to %s', async (_label, error, expected) => {
    mocks.authMagic.mockRejectedValue(error);

    expect(await verifySignInCodeAction(base)).toEqual({ ok: false, error: expected });
    expect(mocks.establish).not.toHaveBeenCalled();
  });

  it('warns for a refused code and logs an error for a failed exchange', async () => {
    mocks.authMagic.mockRejectedValueOnce({ status: 400, code: 'invalid_one_time_code' });
    await verifySignInCodeAction(base);
    expect(log.warn).toHaveBeenCalledWith('Sign-in code refused', {
      reason: 'invalid_code',
      workosCode: 'invalid_one_time_code',
    });

    mocks.authMagic.mockRejectedValueOnce({ status: 500 });
    await verifySignInCodeAction(base);
    expect(log.error).toHaveBeenCalledWith(
      'Sign-in code verification failed',
      expect.objectContaining({ workosCode: undefined })
    );
  });

  it('answers failed, logging an error, when sealing the session throws', async () => {
    mocks.establish.mockRejectedValue(new Error('cookie boom'));

    expect(await verifySignInCodeAction(base)).toEqual({ ok: false, error: 'failed' });
    expect(log.error).toHaveBeenCalledWith('Sign-in code completion failed', {
      error: 'cookie boom',
    });
  });
});
