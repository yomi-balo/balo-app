import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  findClaimable: vi.fn(),
  acceptInvite: vi.fn(),
  switchWorkspace: vi.fn(),
  updateUser: vi.fn(),
  track: vi.fn(),
  resolveOrCreate: vi.fn(),
  runNewEffects: vi.fn(),
  establish: vi.fn(),
}));

vi.mock('@balo/db', () => ({ usersRepository: { update: mocks.updateUser } }));
vi.mock('@/lib/party-invites/claimable-contact-invite', () => ({
  findClaimableContactInvite: mocks.findClaimable,
}));
vi.mock('@/lib/party-invites/accept-company-invite', () => ({
  acceptCompanyInvite: mocks.acceptInvite,
}));
vi.mock('@/lib/workspaces/switch-workspace', () => ({ switchWorkspace: mocks.switchWorkspace }));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mocks.track(...a),
  AUTH_SERVER_EVENTS: { AUTH_CONFLICT: 'auth_conflict', AUTH_RELINK: 'auth_relink' },
  PROPOSAL_SHARING_SERVER_EVENTS: { CONTACT_SIGNED_IN: 'proposal_contact_signed_in' },
}));
vi.mock('@/lib/auth/create-account', () => ({
  resolveOrCreateAccount: mocks.resolveOrCreate,
  runNewAccountEffects: mocks.runNewEffects,
}));
vi.mock('@/lib/auth/establish-session', () => ({ establishSession: mocks.establish }));
vi.mock('@/lib/auth/session', () => ({ getSession: vi.fn() }));

import { AccountExistsError } from '@/lib/auth/errors';
import {
  applyContactIntent,
  completeContactSignIn,
  type ApplyContactIntentInput,
} from './complete-contact-sign-in';
import type { ContactIntent } from './contact-intent';

const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const REL_ID = '33333333-3333-4333-8333-333333333333';
const ACCEPT_PATH = `/projects/${REQUEST_ID}/proposal/${REL_ID}?accept=1&from=contact`;

const INTENT: ContactIntent = {
  v: 1,
  linkId: '11111111-1111-4111-8111-111111111111',
  requestId: REQUEST_ID,
  relationshipId: REL_ID,
  companyId: '44444444-4444-4444-8444-444444444444',
  recipientEmail: 'dana@gmail.com',
  action: 'accept',
  timezone: 'Australia/Sydney',
};

const SESSION = { save: vi.fn() };
const SESSION_USER = { id: 'user-1', email: 'dana@gmail.com' };

function input(over: Partial<ApplyContactIntentInput> = {}): ApplyContactIntentInput {
  return {
    user: { id: 'user-1', email: 'dana@gmail.com', timezone: 'UTC', onboardingCompleted: true },
    sessionUser: SESSION_USER as unknown as ApplyContactIntentInput['sessionUser'],
    session: SESSION as unknown as ApplyContactIntentInput['session'],
    intent: INTENT,
    method: 'google',
    firstTime: false,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findClaimable.mockResolvedValue({ invite: { id: 'invite-1' }, companyName: 'Northwind' });
  mocks.acceptInvite.mockResolvedValue({
    ok: true,
    joined: true,
    companyId: 'co-9',
    companyName: 'Northwind',
  });
  mocks.switchWorkspace.mockResolvedValue({ ok: true });
  mocks.updateUser.mockResolvedValue({});
});

describe('applyContactIntent — the claim', () => {
  it('accepts the invite through the shared core and switches to the company workspace', async () => {
    const redirectTo = await applyContactIntent(input());

    expect(mocks.findClaimable).toHaveBeenCalledWith('dana@gmail.com', expect.any(Date), {
      companyId: INTENT.companyId,
    });
    expect(mocks.acceptInvite).toHaveBeenCalledWith({ id: 'user-1' }, 'invite-1', 'accept_screen');
    expect(mocks.switchWorkspace).toHaveBeenCalledWith(
      SESSION_USER,
      'company:co-9',
      'invite_accepted',
      SESSION
    );
    expect(redirectTo).toBe(ACCEPT_PATH);
  });

  it('claims nothing when the account is not the address the link is bound to', async () => {
    const redirectTo = await applyContactIntent(
      input({
        user: {
          id: 'user-2',
          email: 'other@gmail.com',
          timezone: 'UTC',
          onboardingCompleted: true,
        },
      })
    );

    expect(mocks.findClaimable).not.toHaveBeenCalled();
    expect(mocks.acceptInvite).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith('Contact sign-in identity mismatch', {
      linkId: INTENT.linkId,
      userId: 'user-2',
    });
    expect(redirectTo).toBe(ACCEPT_PATH);
  });

  it('matches the bound address case-insensitively', async () => {
    await applyContactIntent(
      input({
        user: { id: 'user-1', email: 'Dana@Gmail.com', timezone: 'UTC', onboardingCompleted: true },
      })
    );

    expect(mocks.acceptInvite).toHaveBeenCalledTimes(1);
  });

  it('just lands when no owner invite is left to claim', async () => {
    mocks.findClaimable.mockResolvedValue(null);

    const redirectTo = await applyContactIntent(input());

    expect(mocks.acceptInvite).not.toHaveBeenCalled();
    expect(redirectTo).toBe(ACCEPT_PATH);
  });

  it('does not switch workspace when the person was already a member', async () => {
    mocks.acceptInvite.mockResolvedValue({
      ok: true,
      joined: false,
      companyId: 'co-9',
      companyName: 'Northwind',
    });

    await applyContactIntent(input());

    expect(mocks.switchWorkspace).not.toHaveBeenCalled();
  });

  it('logs a refused claim and still lands', async () => {
    mocks.acceptInvite.mockResolvedValue({ ok: false, error: 'closed' });

    const redirectTo = await applyContactIntent(input());

    expect(mocks.switchWorkspace).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith('Contact invite claim refused', {
      linkId: INTENT.linkId,
      userId: 'user-1',
    });
    expect(redirectTo).toBe(ACCEPT_PATH);
  });

  it('logs a thrown claim and still lands', async () => {
    mocks.findClaimable.mockRejectedValue(new Error('db down'));

    const redirectTo = await applyContactIntent(input());

    expect(log.error).toHaveBeenCalledWith(
      'Contact invite claim failed',
      expect.objectContaining({ linkId: INTENT.linkId, error: 'db down' })
    );
    expect(redirectTo).toBe(ACCEPT_PATH);
  });
});

describe('applyContactIntent — time zone', () => {
  it('stores the browser time zone for an account that has none', async () => {
    await applyContactIntent(
      input({
        user: { id: 'user-1', email: 'dana@gmail.com', timezone: null, onboardingCompleted: true },
      })
    );

    expect(mocks.updateUser).toHaveBeenCalledWith('user-1', { timezone: 'Australia/Sydney' });
  });

  it('leaves an existing time zone alone', async () => {
    await applyContactIntent(input());

    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('stores nothing when the intent carries no time zone or an invalid one', async () => {
    const empty = {
      id: 'user-1',
      email: 'dana@gmail.com',
      timezone: null,
      onboardingCompleted: true,
    };
    await applyContactIntent(input({ user: empty, intent: { ...INTENT, timezone: null } }));
    await applyContactIntent(input({ user: empty, intent: { ...INTENT, timezone: 'Not/AZone' } }));

    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('warns and carries on when the time zone write fails', async () => {
    mocks.updateUser.mockRejectedValue(new Error('db down'));

    const redirectTo = await applyContactIntent(
      input({
        user: { id: 'user-1', email: 'dana@gmail.com', timezone: null, onboardingCompleted: true },
      })
    );

    expect(log.warn).toHaveBeenCalledWith(
      'Contact sign-in could not store the time zone',
      expect.objectContaining({ userId: 'user-1' })
    );
    expect(redirectTo).toBe(ACCEPT_PATH);
  });
});

describe('applyContactIntent — record and destination', () => {
  it('records the sign-in without the address and logs it', async () => {
    await applyContactIntent(input({ firstTime: true }));

    expect(mocks.track).toHaveBeenCalledWith('proposal_contact_signed_in', {
      method: 'google',
      action: 'accept',
      first_time: true,
      distinct_id: 'user-1',
    });
    expect(log.info).toHaveBeenCalledWith('Contact signed in', {
      linkId: INTENT.linkId,
      method: 'google',
      action: 'accept',
      firstTime: true,
      claimed: true,
    });
  });

  it('records nothing when the contact already had a session (no method)', async () => {
    await applyContactIntent(input({ method: undefined }));

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it.each([
    ['changes', `/projects/${REQUEST_ID}/proposal/${REL_ID}?changes=1`],
    ['share', `/projects/${REQUEST_ID}/proposal/${REL_ID}?share=1`],
    ['message', `/projects/${REQUEST_ID}?thread=${REL_ID}&open=message`],
    ['call', `/projects/${REQUEST_ID}?thread=${REL_ID}&open=call`],
  ] as const)('lands on the %s path', async (action, path) => {
    expect(await applyContactIntent(input({ intent: { ...INTENT, action } }))).toBe(path);
  });

  it('carries the landing through onboarding for an account that has not finished it', async () => {
    const redirectTo = await applyContactIntent(
      input({
        user: {
          id: 'user-1',
          email: 'dana@gmail.com',
          timezone: 'UTC',
          onboardingCompleted: false,
        },
      })
    );

    expect(redirectTo).toBe(`/onboarding?returnTo=${encodeURIComponent(ACCEPT_PATH)}`);
  });
});

describe('completeContactSignIn', () => {
  const WORKOS_USER = {
    id: 'workos-1',
    email: 'dana@gmail.com',
    firstName: null,
    lastName: null,
    profilePictureUrl: null,
    emailVerified: true,
  };

  function account(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      user: { id: 'user-1', email: 'dana@gmail.com', timezone: 'UTC', onboardingCompleted: true },
      companyId: 'co-9',
      companyName: 'Northwind',
      companyRole: 'owner',
      claimed: null,
      isNewUser: false,
      didRelink: false,
      ...over,
    };
  }

  beforeEach(() => {
    mocks.resolveOrCreate.mockResolvedValue(account());
    mocks.establish.mockResolvedValue({ session: SESSION, sessionUser: SESSION_USER });
    mocks.runNewEffects.mockResolvedValue(undefined);
  });

  function run(): ReturnType<typeof completeContactSignIn> {
    return completeContactSignIn({
      workosUser: WORKOS_USER,
      accessToken: 'at',
      refreshToken: 'rt',
      method: 'email_code',
      intent: INTENT,
    });
  }

  it('reports a returning identity re-linked onto its verified row', async () => {
    mocks.resolveOrCreate.mockResolvedValue(account({ didRelink: true }));

    await run();

    expect(mocks.track).toHaveBeenCalledWith('auth_relink', {
      distinct_id: 'user-1',
      method: 'otp',
    });
  });

  it('reports no re-link for an identity that was not re-linked', async () => {
    await run();

    expect(mocks.track).not.toHaveBeenCalledWith('auth_relink', expect.anything());
  });

  it('resolves the account with the intent time zone, seals the session and applies the intent', async () => {
    const result = await run();

    expect(mocks.resolveOrCreate).toHaveBeenCalledWith(WORKOS_USER, {
      timezone: 'Australia/Sydney',
      preferredCompanyId: INTENT.companyId,
    });
    expect(mocks.establish).toHaveBeenCalledTimes(1);
    expect(mocks.establish.mock.calls[0]?.slice(1)).toEqual(['at', 'rt']);
    expect(mocks.track).toHaveBeenCalledWith(
      'proposal_contact_signed_in',
      expect.objectContaining({ method: 'email_code', first_time: false })
    );
    expect(result).toEqual({ ok: true, redirectTo: ACCEPT_PATH });
  });

  it('runs the new-account effects only for an account it created', async () => {
    await run();
    expect(mocks.runNewEffects).not.toHaveBeenCalled();

    mocks.resolveOrCreate.mockResolvedValue(account({ isNewUser: true }));
    await run();

    expect(mocks.runNewEffects).toHaveBeenCalledWith(
      expect.objectContaining({ isNewUser: true }),
      true
    );
    expect(mocks.track).toHaveBeenLastCalledWith(
      'proposal_contact_signed_in',
      expect.objectContaining({ first_time: true })
    );
  });

  it('refuses cleanly when the address is owned under another identity', async () => {
    mocks.resolveOrCreate.mockRejectedValue(new AccountExistsError('user-7'));

    expect(await run()).toEqual({ ok: false, reason: 'account_exists' });
    expect(mocks.track).toHaveBeenCalledWith('auth_conflict', {
      distinct_id: 'user-7',
      method: 'otp',
    });
    expect(mocks.establish).not.toHaveBeenCalled();
  });

  it('rethrows any other failure for the caller to log', async () => {
    mocks.resolveOrCreate.mockRejectedValue(new Error('db down'));

    await expect(run()).rejects.toThrow('db down');
  });
});
