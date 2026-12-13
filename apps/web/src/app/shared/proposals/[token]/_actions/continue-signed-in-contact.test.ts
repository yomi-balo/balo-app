import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  apply: vi.fn(),
  requireOnboarded: vi.fn(),
  getSession: vi.fn(),
  findUser: vi.fn(),
}));

vi.mock('@balo/db', () => ({ usersRepository: { findById: mocks.findUser } }));
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: mocks.requireOnboarded,
  getSession: mocks.getSession,
}));
vi.mock('@/lib/proposal-contact/complete-contact-sign-in', () => ({
  applyContactIntent: mocks.apply,
}));
vi.mock('@/lib/proposal-contact/resolve-contact-link', () => ({
  resolveLiveContactLink: mocks.resolve,
}));

import { continueSignedInContact } from './continue-signed-in-contact';

const TOKEN = 'a'.repeat(43);
const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const REL_ID = '33333333-3333-4333-8333-333333333333';
const LINK_ID = '11111111-1111-4111-8111-111111111111';
const COMPANY_ID = '44444444-4444-4444-8444-444444444444';

function resolved(): Record<string, unknown> {
  return {
    link: { id: LINK_ID, recipientEmail: 'Dana@Gmail.com' },
    request: { id: REQUEST_ID, companyId: COMPANY_ID },
    relationship: { id: REL_ID },
    proposal: { status: 'submitted' },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue(resolved());
});

describe('continueSignedInContact', () => {
  const SESSION_USER = { id: 'user-1', email: 'dana@gmail.com' };
  const SESSION = { save: vi.fn() };
  const base = { token: TOKEN, action: 'changes' } as const;

  beforeEach(() => {
    mocks.requireOnboarded.mockResolvedValue(SESSION_USER);
    mocks.getSession.mockResolvedValue(SESSION);
    mocks.findUser.mockResolvedValue({ id: 'user-1', email: 'dana@gmail.com', timezone: null });
    mocks.apply.mockResolvedValue(`/projects/${REQUEST_ID}/proposal/${REL_ID}?changes=1`);
  });

  it('applies the intent for the signed-in account and returns the landing', async () => {
    const result = await continueSignedInContact({ ...base, timezone: 'Australia/Sydney' });

    expect(mocks.apply).toHaveBeenCalledWith({
      user: { id: 'user-1', email: 'dana@gmail.com', timezone: null, onboardingCompleted: true },
      sessionUser: SESSION_USER,
      session: SESSION,
      intent: expect.objectContaining({
        action: 'changes',
        timezone: 'Australia/Sydney',
        token: TOKEN,
      }),
      firstTime: false,
    });
    expect(result).toEqual({
      ok: true,
      redirectTo: `/projects/${REQUEST_ID}/proposal/${REL_ID}?changes=1`,
    });
  });

  it('asks for sign-in when there is no onboarded session', async () => {
    mocks.requireOnboarded.mockRejectedValue(new Error('Unauthorized'));

    expect(await continueSignedInContact(base)).toMatchObject({
      ok: false,
      error: 'sign_in_required',
    });
    expect(mocks.resolve).not.toHaveBeenCalled();
  });

  it('asks for sign-in when the account row is gone', async () => {
    mocks.findUser.mockResolvedValue(undefined);

    expect(await continueSignedInContact(base)).toMatchObject({
      ok: false,
      error: 'sign_in_required',
    });
  });

  it('claims nothing under impersonation but still lands', async () => {
    mocks.requireOnboarded.mockResolvedValue({ ...SESSION_USER, isImpersonating: true });

    const result = await continueSignedInContact(base);

    expect(mocks.apply).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      redirectTo: `/projects/${REQUEST_ID}/proposal/${REL_ID}?changes=1`,
    });
  });

  it('lands on the project for the project action, with no terms', async () => {
    mocks.apply.mockResolvedValue(`/projects/${REQUEST_ID}?thread=${REL_ID}`);

    const result = await continueSignedInContact({ token: TOKEN, action: 'project' });

    expect(mocks.apply).toHaveBeenCalledWith(
      expect.objectContaining({ intent: expect.objectContaining({ action: 'project' }) })
    );
    expect(result).toEqual({ ok: true, redirectTo: `/projects/${REQUEST_ID}?thread=${REL_ID}` });
  });

  it('refuses a link that is not live', async () => {
    mocks.resolve.mockResolvedValue(null);

    expect(await continueSignedInContact(base)).toMatchObject({
      ok: false,
      error: 'link_not_active',
    });
  });

  it('refuses invalid input', async () => {
    expect(await continueSignedInContact({ token: 'x', action: 'changes' })).toMatchObject({
      ok: false,
      error: 'validation',
    });
  });

  it('logs and refuses when applying the intent throws', async () => {
    mocks.apply.mockRejectedValue(new Error('db down'));

    expect(await continueSignedInContact(base)).toMatchObject({ ok: false, error: 'failed' });
    expect(log.error).toHaveBeenCalledWith(
      'Contact continue failed',
      expect.objectContaining({ userId: 'user-1' })
    );
  });
});
