import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockGetCurrentUser, mockCanRaise } = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockCanRaise: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: () => mockGetCurrentUser() }));
vi.mock('@/lib/authz/raise-request-for-company', () => ({
  canRaiseRequestForCompany: (...a: unknown[]) => mockCanRaise(...a),
}));

import { CLIENT_PROVISIONER_DENIED, requireClientProvisioner } from './require-client-provisioner';

const USER = { id: 'staff-1' };

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue(USER);
  mockCanRaise.mockResolvedValue(true);
});

describe('requireClientProvisioner', () => {
  it('denies a signed-out caller without asking the gate', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    expect(await requireClientProvisioner()).toEqual({
      ok: false,
      error: CLIENT_PROVISIONER_DENIED,
    });
    expect(mockCanRaise).not.toHaveBeenCalled();
  });

  it('denies when the gate refuses', async () => {
    mockCanRaise.mockResolvedValue(false);
    expect(await requireClientProvisioner()).toEqual({
      ok: false,
      error: CLIENT_PROVISIONER_DENIED,
    });
    expect(mockCanRaise).toHaveBeenCalledWith(USER, null);
  });

  it('returns the user when the gate allows', async () => {
    expect(await requireClientProvisioner()).toEqual({ ok: true, user: USER });
  });
});
