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

vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: () => mockGetCurrentUser(),
}));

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
  requirePartyOwnershipTransferrer,
  PARTY_OWNERSHIP_DENIED,
} from './require-party-ownership-transferrer';

const ADMIN = { id: 'admin-1', platformRole: 'admin' };
const SUPER_ADMIN = { id: 'super-1', platformRole: 'super_admin' };
const PLAIN_USER = { id: 'user-1', platformRole: 'user' };
const DENIED = { ok: false, error: PARTY_OWNERSHIP_DENIED };

beforeEach(() => {
  vi.clearAllMocks();
  mockActorHoldsLive.mockResolvedValue(true);
  mockHasPlatformCapability.mockImplementation(
    (user: { platformRole: 'user' | 'admin' | 'super_admin' }, capability: string) =>
      platformRoleHasCapability(user.platformRole, capability as never)
  );
});

describe('requirePartyOwnershipTransferrer', () => {
  it('denies a signed-out caller with the generic denial', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    expect(await requirePartyOwnershipTransferrer()).toEqual(DENIED);
    expect(mockActorHoldsLive).not.toHaveBeenCalled();
  });

  it('refuses an impersonated super_admin before either capability read', async () => {
    mockGetCurrentUser.mockResolvedValue({ ...SUPER_ADMIN, isImpersonating: true });
    expect(await requirePartyOwnershipTransferrer()).toEqual(DENIED);
    expect(mockHasPlatformCapability).not.toHaveBeenCalled();
    expect(mockActorHoldsLive).not.toHaveBeenCalled();
  });

  it('denies a plain user with the SAME string, before the live read', async () => {
    mockGetCurrentUser.mockResolvedValue(PLAIN_USER);
    expect(await requirePartyOwnershipTransferrer()).toEqual(DENIED);
    expect(mockActorHoldsLive).not.toHaveBeenCalled();
  });

  it('denies staff admin: the token is super_admin only', async () => {
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    expect(await requirePartyOwnershipTransferrer()).toEqual(DENIED);
    expect(mockActorHoldsLive).not.toHaveBeenCalled();
  });

  it('denies when the LIVE row has revoked the capability though the session still grants', async () => {
    mockGetCurrentUser.mockResolvedValue(SUPER_ADMIN);
    mockActorHoldsLive.mockResolvedValueOnce(false);

    expect(await requirePartyOwnershipTransferrer()).toEqual(DENIED);
    expect(mockActorHoldsLive).toHaveBeenCalledWith(SUPER_ADMIN.id, 'transfer_party_ownership');
  });

  it('grants super_admin', async () => {
    mockGetCurrentUser.mockResolvedValue(SUPER_ADMIN);
    expect(await requirePartyOwnershipTransferrer()).toEqual({ ok: true, user: SUPER_ADMIN });
  });

  it('resolves TRANSFER_PARTY_OWNERSHIP itself, not the layout gate token', async () => {
    mockGetCurrentUser.mockResolvedValue(SUPER_ADMIN);

    await requirePartyOwnershipTransferrer();

    expect(mockHasPlatformCapability).toHaveBeenCalledWith(
      SUPER_ADMIN,
      PLATFORM_CAPABILITIES.TRANSFER_PARTY_OWNERSHIP
    );
    expect(mockHasPlatformCapability).not.toHaveBeenCalledWith(
      expect.anything(),
      PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN
    );
  });

  it('denies the moment the capability seam says no', async () => {
    mockGetCurrentUser.mockResolvedValue(SUPER_ADMIN);
    mockHasPlatformCapability.mockReturnValue(false);
    expect(await requirePartyOwnershipTransferrer()).toEqual(DENIED);
  });
});
