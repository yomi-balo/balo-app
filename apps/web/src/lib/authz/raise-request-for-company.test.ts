import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockLive, mockGetParty } = vi.hoisted(() => ({
  mockLive: vi.fn(),
  mockGetParty: vi.fn(),
}));

vi.mock('./live-platform-capability', () => ({
  actorHoldsPlatformCapability: (...a: unknown[]) => mockLive(...a),
}));
vi.mock('@balo/db', () => ({
  partyDomainsStaffRepository: { getPartyForStaff: (...a: unknown[]) => mockGetParty(...a) },
}));

import type { SessionUser } from '@/lib/auth/session';
import { PLATFORM_CAPABILITIES } from '@balo/shared/authz';
import { canRaiseRequestForCompany, sessionMayRaiseRequests } from './raise-request-for-company';

const STAFF = { id: 'staff-1', platformRole: 'admin' } as unknown as SessionUser;
const PLAIN = { id: 'user-1', platformRole: 'user' } as unknown as SessionUser;
const IMPERSONATED = { ...STAFF, isImpersonating: true } as unknown as SessionUser;

beforeEach(() => {
  vi.clearAllMocks();
  mockLive.mockResolvedValue(true);
  mockGetParty.mockResolvedValue({ name: 'Acme', isPersonal: false, memberCount: 0 });
});

describe('canRaiseRequestForCompany', () => {
  it('refuses a non-holder without reading anything', async () => {
    expect(await canRaiseRequestForCompany(PLAIN, null)).toBe(false);
    expect(mockLive).not.toHaveBeenCalled();
    expect(mockGetParty).not.toHaveBeenCalled();
  });

  it('refuses an impersonated session before the capability is consulted', async () => {
    expect(await canRaiseRequestForCompany(IMPERSONATED, null)).toBe(false);
    expect(mockLive).not.toHaveBeenCalled();
  });

  it('refuses when the live read says the capability was revoked', async () => {
    mockLive.mockResolvedValue(false);
    expect(await canRaiseRequestForCompany(STAFF, null)).toBe(false);
    expect(mockLive).toHaveBeenCalledWith(
      'staff-1',
      PLATFORM_CAPABILITIES.PROVISION_CLIENT_COMPANY
    );
  });

  it('allows a holder for a company about to be set up (null) with no party read', async () => {
    expect(await canRaiseRequestForCompany(STAFF, null)).toBe(true);
    expect(mockGetParty).not.toHaveBeenCalled();
  });

  it('allows a holder for an unclaimed, non-personal company', async () => {
    expect(await canRaiseRequestForCompany(STAFF, 'co-1')).toBe(true);
    expect(mockGetParty).toHaveBeenCalledWith('company', 'co-1');
  });

  it('refuses a company with members', async () => {
    mockGetParty.mockResolvedValue({ name: 'Acme', isPersonal: false, memberCount: 2 });
    expect(await canRaiseRequestForCompany(STAFF, 'co-1')).toBe(false);
  });

  it('refuses a personal company', async () => {
    mockGetParty.mockResolvedValue({ name: 'Solo', isPersonal: true, memberCount: 0 });
    expect(await canRaiseRequestForCompany(STAFF, 'co-1')).toBe(false);
  });

  it('refuses a company that does not exist', async () => {
    mockGetParty.mockResolvedValue(undefined);
    expect(await canRaiseRequestForCompany(STAFF, 'co-1')).toBe(false);
  });
});

describe('sessionMayRaiseRequests', () => {
  it('is true for a holder and false for a non-holder', () => {
    expect(sessionMayRaiseRequests(STAFF)).toBe(true);
    expect(sessionMayRaiseRequests(PLAIN)).toBe(false);
  });

  it('is false for an impersonated session', () => {
    expect(sessionMayRaiseRequests(IMPERSONATED)).toBe(false);
  });
});
