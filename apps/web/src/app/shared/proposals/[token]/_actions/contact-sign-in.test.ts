import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  setIntent: vi.fn(),
  initGoogle: vi.fn(),
  initMicrosoft: vi.fn(),
  createMagicAuth: vi.fn(),
  authMagic: vi.fn(),
  complete: vi.fn(),
  limited: vi.fn(),
  headerGet: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: () => Promise.resolve({ get: mocks.headerGet }) }));
vi.mock('@/lib/auth/config', () => ({
  clientId: 'client-1',
  getWorkOS: () => ({
    userManagement: {
      createMagicAuth: mocks.createMagicAuth,
      authenticateWithMagicAuth: mocks.authMagic,
    },
  }),
}));
vi.mock('@/lib/auth/actions/oauth', () => ({
  initiateGoogleOAuth: mocks.initGoogle,
  initiateMicrosoftOAuth: mocks.initMicrosoft,
}));
vi.mock('@/lib/proposal-contact/contact-rate-limit', () => ({
  contactLimitExceeded: mocks.limited,
  contactSubjectId: (value: string) => `subject:${value}`,
}));
vi.mock('@/lib/proposal-contact/contact-intent', () => ({ setContactIntent: mocks.setIntent }));
vi.mock('@/lib/proposal-contact/complete-contact-sign-in', () => ({
  completeContactSignIn: mocks.complete,
}));
vi.mock('@/lib/proposal-contact/resolve-contact-link', () => ({
  resolveLiveContactLink: mocks.resolve,
  contactRequestIp: () => '1.2.3.4',
}));

import {
  sendContactSignInCode,
  startContactOAuth,
  verifyContactSignInCode,
} from './contact-sign-in';

const TOKEN = 'a'.repeat(43);
const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const REL_ID = '33333333-3333-4333-8333-333333333333';
const LINK_ID = '11111111-1111-4111-8111-111111111111';
const COMPANY_ID = '44444444-4444-4444-8444-444444444444';
const ACCEPT_PATH = `/projects/${REQUEST_ID}/proposal/${REL_ID}?accept=1&from=contact`;

function resolved(status = 'submitted'): Record<string, unknown> {
  return {
    link: { id: LINK_ID, recipientEmail: 'Dana@Gmail.com' },
    request: { id: REQUEST_ID, companyId: COMPANY_ID },
    relationship: { id: REL_ID },
    proposal: { status },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue(resolved());
  mocks.setIntent.mockResolvedValue(undefined);
  mocks.initGoogle.mockResolvedValue(undefined);
  mocks.initMicrosoft.mockResolvedValue(undefined);
  mocks.limited.mockResolvedValue(false);
  mocks.createMagicAuth.mockResolvedValue({ code: '123456' });
});

describe('startContactOAuth', () => {
  const base = { token: TOKEN, action: 'accept', provider: 'google', termsAgreed: true } as const;

  it('seals the intent then redirects to Google with the landing path', async () => {
    await startContactOAuth({ ...base, timezone: 'Australia/Sydney' });

    expect(mocks.setIntent).toHaveBeenCalledWith({
      v: 1,
      linkId: LINK_ID,
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      companyId: COMPANY_ID,
      recipientEmail: 'dana@gmail.com',
      action: 'accept',
      timezone: 'Australia/Sydney',
      token: TOKEN,
    });
    expect(mocks.initGoogle).toHaveBeenCalledWith(ACCEPT_PATH);
    expect(mocks.initMicrosoft).not.toHaveBeenCalled();
  });

  it('redirects to Microsoft for that provider', async () => {
    await startContactOAuth({ ...base, provider: 'microsoft' });

    expect(mocks.initMicrosoft).toHaveBeenCalledWith(ACCEPT_PATH);
    expect(mocks.initGoogle).not.toHaveBeenCalled();
  });

  it('refuses an accept without the terms ticked, writing and redirecting nothing', async () => {
    for (const termsAgreed of [false, undefined]) {
      const result = await startContactOAuth({ ...base, termsAgreed });
      expect(result).toMatchObject({ ok: false, error: 'terms_required' });
    }
    expect(mocks.setIntent).not.toHaveBeenCalled();
    expect(mocks.initGoogle).not.toHaveBeenCalled();
  });

  it('refuses an accept once the proposal is no longer open', async () => {
    mocks.resolve.mockResolvedValue(resolved('accepted'));

    expect(await startContactOAuth(base)).toMatchObject({ ok: false, error: 'not_open' });
  });

  it.each(['changes', 'message', 'call', 'share', 'project'] as const)(
    'starts a %s sign-in without the terms',
    async (action) => {
      await startContactOAuth({ ...base, action, termsAgreed: undefined });

      expect(mocks.initGoogle).toHaveBeenCalledTimes(1);
      expect(mocks.setIntent).toHaveBeenCalledWith(expect.objectContaining({ action }));
    }
  );

  it('refuses a link that is not live', async () => {
    mocks.resolve.mockResolvedValue(null);

    expect(await startContactOAuth(base)).toMatchObject({ ok: false, error: 'link_not_active' });
    expect(mocks.initGoogle).not.toHaveBeenCalled();
  });

  it.each([
    ['a short token', { ...base, token: 'short' }],
    ['an unknown action', { ...base, action: 'delete' }],
    ['an unknown provider', { ...base, provider: 'github' }],
  ])('refuses %s as invalid', async (_label, input) => {
    expect(
      await startContactOAuth(input as unknown as Parameters<typeof startContactOAuth>[0])
    ).toMatchObject({ ok: false, error: 'validation' });
    expect(mocks.resolve).not.toHaveBeenCalled();
  });

  it('logs and refuses when sealing the intent fails, without redirecting', async () => {
    mocks.setIntent.mockRejectedValue(new Error('cookie boom'));

    expect(await startContactOAuth(base)).toMatchObject({ ok: false, error: 'failed' });
    expect(log.error).toHaveBeenCalledWith(
      'Contact OAuth start failed',
      expect.objectContaining({ error: 'cookie boom' })
    );
    expect(mocks.initGoogle).not.toHaveBeenCalled();
  });

  it('lets the redirect thrown by the provider hand-off propagate', async () => {
    mocks.initGoogle.mockRejectedValue(new Error('NEXT_REDIRECT'));

    await expect(startContactOAuth(base)).rejects.toThrow('NEXT_REDIRECT');
  });
});

describe('sendContactSignInCode', () => {
  it('asks WorkOS to email a code to the bound address and returns ok without the code', async () => {
    const result = await sendContactSignInCode({ token: TOKEN });

    expect(mocks.createMagicAuth).toHaveBeenCalledWith({ email: 'Dana@Gmail.com' });
    expect(result).toEqual({ ok: true });
  });

  it('limits per address, then per link, on the shared counter', async () => {
    await sendContactSignInCode({ token: TOKEN });

    expect(mocks.limited).toHaveBeenNthCalledWith(1, [
      { bucket: 'contact-code-send-ip', subject: 'subject:1.2.3.4' },
    ]);
    expect(mocks.limited).toHaveBeenNthCalledWith(2, [
      { bucket: 'contact-code-send-link', subject: LINK_ID },
    ]);
  });

  it('refuses when the address limit is hit, before touching the link', async () => {
    mocks.limited.mockResolvedValue(true);

    expect(await sendContactSignInCode({ token: TOKEN })).toMatchObject({
      ok: false,
      error: 'rate_limited',
    });
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.createMagicAuth).not.toHaveBeenCalled();
  });

  it('refuses when the per-link limit is hit', async () => {
    mocks.limited.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    expect(await sendContactSignInCode({ token: TOKEN })).toMatchObject({
      ok: false,
      error: 'rate_limited',
    });
    expect(mocks.createMagicAuth).not.toHaveBeenCalled();
  });

  it('refuses a link that is not live', async () => {
    mocks.resolve.mockResolvedValue(null);

    expect(await sendContactSignInCode({ token: TOKEN })).toMatchObject({
      ok: false,
      error: 'link_not_active',
    });
  });

  it('refuses an invalid token', async () => {
    expect(await sendContactSignInCode({ token: 'x' })).toMatchObject({
      ok: false,
      error: 'validation',
    });
  });

  it('logs the failure without the address and refuses', async () => {
    mocks.createMagicAuth.mockRejectedValue(new Error('workos down'));

    expect(await sendContactSignInCode({ token: TOKEN })).toMatchObject({
      ok: false,
      error: 'failed',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Contact sign-in code send failed',
      expect.objectContaining({ error: 'workos down' })
    );
    expect(JSON.stringify(vi.mocked(log.error).mock.calls)).not.toContain('gmail');
  });
});

describe('verifyContactSignInCode', () => {
  const WORKOS_USER = {
    id: 'workos-1',
    email: 'dana@gmail.com',
    firstName: 'Dana',
    lastName: null,
    profilePictureUrl: null,
    emailVerified: false,
  };
  const base = { token: TOKEN, code: '123456', action: 'accept', termsAgreed: true } as const;

  beforeEach(() => {
    mocks.authMagic.mockResolvedValue({
      user: WORKOS_USER,
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mocks.complete.mockResolvedValue({ ok: true, redirectTo: ACCEPT_PATH });
  });

  it('verifies the code for the bound address and completes the sign-in as verified', async () => {
    const result = await verifyContactSignInCode({ ...base, timezone: 'Australia/Sydney' });

    expect(mocks.authMagic).toHaveBeenCalledWith({
      clientId: 'client-1',
      email: 'Dana@Gmail.com',
      code: '123456',
    });
    expect(mocks.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        workosUser: expect.objectContaining({ id: 'workos-1', emailVerified: true }),
        accessToken: 'at',
        refreshToken: 'rt',
        method: 'email_code',
        intent: expect.objectContaining({ action: 'accept', timezone: 'Australia/Sydney' }),
      })
    );
    expect(result).toEqual({ ok: true, redirectTo: ACCEPT_PATH });
  });

  it('spends the address window before the link lookup and the link window before the code', async () => {
    await verifyContactSignInCode(base);

    expect(mocks.limited).toHaveBeenNthCalledWith(1, [
      { bucket: 'contact-code-verify-ip', subject: 'subject:1.2.3.4' },
    ]);
    expect(mocks.limited).toHaveBeenNthCalledWith(2, [
      { bucket: 'contact-code-verify-link', subject: LINK_ID },
    ]);
  });

  it('refuses without looking up the link or spending the code when the address window is hit', async () => {
    mocks.limited.mockResolvedValue(true);

    expect(await verifyContactSignInCode(base)).toMatchObject({
      ok: false,
      error: 'rate_limited',
    });
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.authMagic).not.toHaveBeenCalled();
  });

  it('refuses without spending the code when the link window is hit', async () => {
    mocks.limited.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    expect(await verifyContactSignInCode(base)).toMatchObject({
      ok: false,
      error: 'rate_limited',
    });
    expect(mocks.authMagic).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith('Contact sign-in code verification rate limited', {
      linkId: LINK_ID,
    });
  });

  it('signs in for the project landing without the terms', async () => {
    const result = await verifyContactSignInCode({
      ...base,
      action: 'project',
      termsAgreed: undefined,
    });

    expect(mocks.complete).toHaveBeenCalledWith(
      expect.objectContaining({ intent: expect.objectContaining({ action: 'project' }) })
    );
    expect(result).toMatchObject({ ok: true });
  });

  it('strips spaces from the code', async () => {
    await verifyContactSignInCode({ ...base, code: '123 456' });

    expect(mocks.authMagic).toHaveBeenCalledWith(expect.objectContaining({ code: '123456' }));
  });

  it.each(['12345', '1234567', 'abcdef', ''])('refuses the malformed code %j', async (code) => {
    expect(await verifyContactSignInCode({ ...base, code })).toMatchObject({
      ok: false,
      error: 'validation',
    });
    expect(mocks.authMagic).not.toHaveBeenCalled();
  });

  it('refuses an accept without the terms before spending the code', async () => {
    expect(await verifyContactSignInCode({ ...base, termsAgreed: false })).toMatchObject({
      ok: false,
      error: 'terms_required',
    });
    expect(mocks.authMagic).not.toHaveBeenCalled();
  });

  it('refuses a link that is not live', async () => {
    mocks.resolve.mockResolvedValue(null);

    expect(await verifyContactSignInCode(base)).toMatchObject({
      ok: false,
      error: 'link_not_active',
    });
  });

  it('refuses when the link lookup throws', async () => {
    mocks.resolve.mockRejectedValue(new Error('db down'));

    expect(await verifyContactSignInCode(base)).toMatchObject({ ok: false, error: 'failed' });
    expect(log.error).toHaveBeenCalled();
  });

  it('says the code did not work for a 4xx from WorkOS', async () => {
    mocks.authMagic.mockRejectedValue(Object.assign(new Error('bad code'), { status: 400 }));

    expect(await verifyContactSignInCode(base)).toEqual({
      ok: false,
      error: 'invalid_code',
      message: "That code didn't work. Check it, or send a new one.",
    });
  });

  it('reads a 4xx about the account, not the code, as a failed sign-in and logs its WorkOS code', async () => {
    mocks.authMagic.mockRejectedValue(
      Object.assign(new Error('sso'), { status: 403, rawData: { code: 'sso_required' } })
    );

    expect(await verifyContactSignInCode(base)).toMatchObject({ ok: false, error: 'failed' });
    expect(log.error).toHaveBeenCalledWith(
      'Contact sign-in code verification failed',
      expect.objectContaining({ workosCode: 'sso_required' })
    );
  });

  it('says to wait for a 429 from WorkOS', async () => {
    mocks.authMagic.mockRejectedValue(Object.assign(new Error('slow down'), { status: 429 }));

    expect(await verifyContactSignInCode(base)).toEqual({
      ok: false,
      error: 'rate_limited',
      message: 'Too many tries. Wait a minute, then try again.',
    });
  });

  it('logs and refuses on any other WorkOS failure', async () => {
    mocks.authMagic.mockRejectedValue(new Error('network'));

    expect(await verifyContactSignInCode(base)).toMatchObject({ ok: false, error: 'failed' });
    expect(log.error).toHaveBeenCalledWith(
      'Contact sign-in code verification failed',
      expect.objectContaining({ error: 'network' })
    );
  });

  it('refuses when WorkOS returns a different address than the link is bound to', async () => {
    mocks.authMagic.mockResolvedValue({
      user: { ...WORKOS_USER, email: 'someone@else.com' },
      accessToken: 'at',
      refreshToken: 'rt',
    });

    expect(await verifyContactSignInCode(base)).toMatchObject({ ok: false, error: 'failed' });
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it('maps an address owned under another identity to account_exists', async () => {
    mocks.complete.mockResolvedValue({ ok: false, reason: 'account_exists' });

    expect(await verifyContactSignInCode(base)).toMatchObject({
      ok: false,
      error: 'account_exists',
    });
  });

  it('logs and refuses when completing the sign-in throws', async () => {
    mocks.complete.mockRejectedValue(new Error('db down'));

    expect(await verifyContactSignInCode(base)).toMatchObject({ ok: false, error: 'failed' });
    expect(log.error).toHaveBeenCalledWith(
      'Contact sign-in completion failed',
      expect.objectContaining({ linkId: LINK_ID })
    );
  });
});
