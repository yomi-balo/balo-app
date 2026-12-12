import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  expertFindFirst: vi.fn(),
  save: vi.fn(),
  derive: vi.fn(),
  applyDerivation: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  db: { query: { expertProfiles: { findFirst: mocks.expertFindFirst } } },
}));

let sessionObj: Record<string, unknown>;
vi.mock('@/lib/auth/session', () => ({ getSession: () => Promise.resolve(sessionObj) }));
vi.mock('@/lib/workspaces/derive-workspaces', () => ({
  deriveWorkspacesForUser: (...a: unknown[]) => mocks.derive(...a),
}));
vi.mock('@/lib/workspaces/session-workspace', () => ({
  applyWorkspaceDerivationToSessionUser: (...a: unknown[]) => mocks.applyDerivation(...a),
}));

import { establishSession, type EstablishableUser } from './establish-session';

function account(): EstablishableUser {
  return {
    user: {
      id: 'user-1',
      email: 'dana@example.com',
      firstName: 'Dana',
      lastName: 'Lee',
      avatarUrl: null,
      activeMode: 'client',
      onboardingCompleted: true,
      platformRole: 'user',
      platformCapabilities: null,
    } as unknown as EstablishableUser['user'],
    companyId: 'co-1',
    companyName: 'Northwind',
    companyRole: 'owner',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionObj = { save: mocks.save };
  mocks.expertFindFirst.mockResolvedValue(undefined);
  mocks.derive.mockResolvedValue(null);
  mocks.save.mockResolvedValue(undefined);
});

describe('establishSession', () => {
  it('seals the user, company projection and WorkOS tokens, then saves once', async () => {
    await establishSession(account(), 'at', 'rt', 'GoogleOAuth');

    expect(sessionObj.user).toMatchObject({
      id: 'user-1',
      email: 'dana@example.com',
      onboardingCompleted: true,
      authMethod: 'oauth_google',
      companyId: 'co-1',
      companyName: 'Northwind',
      companyRole: 'owner',
    });
    expect(sessionObj.accessToken).toBe('at');
    expect(sessionObj.refreshToken).toBe('rt');
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('leaves the auth method unset for a method it does not map', async () => {
    await establishSession(account(), 'at', 'rt', 'MagicAuth');

    expect((sessionObj.user as { authMethod?: string }).authMethod).toBeUndefined();
  });

  it('includes the expert profile when the user has one', async () => {
    mocks.expertFindFirst.mockResolvedValue({ id: 'expert-1', verticalId: 'vertical-1' });

    await establishSession(account(), 'at', 'rt');

    expect(sessionObj.user).toMatchObject({
      expertProfileId: 'expert-1',
      verticalId: 'vertical-1',
    });
  });

  it('applies the workspace derivation when the user has a workspace', async () => {
    const derived = { activeWorkspace: { key: 'company:co-1' } };
    mocks.derive.mockResolvedValue(derived);

    await establishSession(account(), 'at', 'rt');

    expect(mocks.derive).toHaveBeenCalledWith('user-1');
    expect(mocks.applyDerivation).toHaveBeenCalledWith(sessionObj.user, derived);
  });

  it('leaves the projection as built when the derivation is null', async () => {
    await establishSession(account(), 'at', 'rt');

    expect(mocks.applyDerivation).not.toHaveBeenCalled();
  });

  it('returns the session and the user it sealed', async () => {
    const established = await establishSession(account(), 'at', 'rt');

    expect(established.session).toBe(sessionObj);
    expect(established.sessionUser).toBe(sessionObj.user);
  });
});
