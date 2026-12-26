import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PlatformCapability } from '@balo/shared/authz';

const mockActorHoldsLive = vi.fn<
  (userId: string, capability: PlatformCapability) => Promise<boolean>
>(async () => true);
vi.mock('@/lib/authz/live-platform-capability', () => ({
  actorHoldsPlatformCapability: (userId: string, capability: PlatformCapability) =>
    mockActorHoldsLive(userId, capability),
}));

vi.mock('server-only', () => ({}));

const { mockGetCurrentUser, mockHasPlatformCapability } = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockHasPlatformCapability: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getCurrentUser: () => mockGetCurrentUser() }));
vi.mock('@/lib/authz/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/authz/platform')>();
  return {
    ...actual,
    hasPlatformCapability: (...args: Parameters<typeof actual.hasPlatformCapability>): boolean =>
      mockHasPlatformCapability(...args),
  };
});

import { PLATFORM_CAPABILITIES, platformRoleHasCapability } from '@balo/shared/authz';
import {
  requireRequestStartersManager,
  REQUEST_STARTERS_DENIED,
} from './require-request-starters-manager';

const ADMIN = { id: 'admin-1', platformRole: 'admin' };
const SUPER_ADMIN = { id: 'super-1', platformRole: 'super_admin' };
const PLAIN_USER = { id: 'user-1', platformRole: 'user' };
const DENIED = { ok: false, error: REQUEST_STARTERS_DENIED };

beforeEach(() => {
  vi.clearAllMocks();
  mockActorHoldsLive.mockResolvedValue(true);
  mockHasPlatformCapability.mockImplementation(
    (user: { platformRole: 'user' | 'admin' | 'super_admin' }, capability: string) =>
      platformRoleHasCapability(user.platformRole, capability as never)
  );
});

describe('requireRequestStartersManager', () => {
  it('denies a signed-out caller with the generic denial', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    expect(await requireRequestStartersManager()).toEqual(DENIED);
    expect(mockActorHoldsLive).not.toHaveBeenCalled();
  });

  it('refuses an impersonated session before either capability read', async () => {
    mockGetCurrentUser.mockResolvedValue({ ...SUPER_ADMIN, isImpersonating: true });
    expect(await requireRequestStartersManager()).toEqual(DENIED);
    expect(mockHasPlatformCapability).not.toHaveBeenCalled();
    expect(mockActorHoldsLive).not.toHaveBeenCalled();
  });

  it('denies a plain user with the SAME string, before the live read', async () => {
    mockGetCurrentUser.mockResolvedValue(PLAIN_USER);
    expect(await requireRequestStartersManager()).toEqual(DENIED);
    expect(mockActorHoldsLive).not.toHaveBeenCalled();
  });

  it('denies when the LIVE row has revoked the capability though the session still grants', async () => {
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    mockActorHoldsLive.mockResolvedValueOnce(false);
    expect(await requireRequestStartersManager()).toEqual(DENIED);
    expect(mockActorHoldsLive).toHaveBeenCalledWith(ADMIN.id, 'manage_request_starters');
  });

  it.each([ADMIN, SUPER_ADMIN])('grants %o: both staff roles hold the token', async (user) => {
    mockGetCurrentUser.mockResolvedValue(user);
    expect(await requireRequestStartersManager()).toEqual({ ok: true, user });
  });

  it('resolves MANAGE_REQUEST_STARTERS itself, not the layout gate token', async () => {
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    await requireRequestStartersManager();
    expect(mockHasPlatformCapability).toHaveBeenCalledWith(
      ADMIN,
      PLATFORM_CAPABILITIES.MANAGE_REQUEST_STARTERS
    );
    expect(mockHasPlatformCapability).not.toHaveBeenCalledWith(
      expect.anything(),
      PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN
    );
  });
});
