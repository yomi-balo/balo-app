import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockFindOwner, mockPending } = vi.hoisted(() => ({
  mockFindOwner: vi.fn(),
  mockPending: vi.fn(),
}));
vi.mock('@balo/db', () => ({
  partyDomainsStaffRepository: { findLiveOwnerForStaff: (...a: unknown[]) => mockFindOwner(...a) },
  partyInvitesRepository: { findPendingOwnerInvite: (...a: unknown[]) => mockPending(...a) },
}));

import { loadClientSetupDomainCheck } from './load-domain-check';

function owner(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    partyType: 'company',
    partyId: 'co-1',
    partyName: 'Acme',
    memberCount: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFindOwner.mockResolvedValue(undefined);
  mockPending.mockResolvedValue(undefined);
});

describe('loadClientSetupDomainCheck', () => {
  it('returns null for an unusable address without reading', async () => {
    expect(await loadClientSetupDomainCheck('nope')).toBeNull();
    expect(mockFindOwner).not.toHaveBeenCalled();
  });

  it('answers personal for freemail without reading', async () => {
    expect(await loadClientSetupDomainCheck('dana@gmail.com')).toEqual({
      state: 'personal',
      domain: 'gmail.com',
    });
    expect(mockFindOwner).not.toHaveBeenCalled();
  });

  it('answers new when no live party owns the domain', async () => {
    expect(await loadClientSetupDomainCheck('dana@acme.com')).toEqual({
      state: 'new',
      domain: 'acme.com',
    });
  });

  it('answers unclaimed with the pending contact for a company with no members', async () => {
    mockFindOwner.mockResolvedValue(owner());
    mockPending.mockResolvedValue({
      inviteId: 'inv-1',
      email: 'dana@acme.com',
      firstName: 'Dana',
      lastName: 'Lee',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(await loadClientSetupDomainCheck('sam@acme.com')).toEqual({
      state: 'unclaimed',
      domain: 'acme.com',
      companyId: 'co-1',
      companyName: 'Acme',
      contact: { name: 'Dana Lee', setUpOnIso: '2026-12-01T00:00:00.000Z' },
    });
    expect(mockPending).toHaveBeenCalledWith('co-1');
  });

  it('answers unclaimed with a null contact when no owner invite is waiting', async () => {
    mockFindOwner.mockResolvedValue(owner());
    const check = await loadClientSetupDomainCheck('sam@acme.com');
    expect(check).toMatchObject({ state: 'unclaimed', contact: null });
  });

  it('answers on_balo for a company with members, without reading invites', async () => {
    mockFindOwner.mockResolvedValue(owner({ memberCount: 4 }));
    expect(await loadClientSetupDomainCheck('sam@acme.com')).toMatchObject({
      state: 'on_balo',
      partyType: 'company',
      memberCount: 4,
    });
    expect(mockPending).not.toHaveBeenCalled();
  });

  it('answers on_balo for an agency', async () => {
    mockFindOwner.mockResolvedValue(owner({ partyType: 'agency', partyName: 'CloudPeak' }));
    expect(await loadClientSetupDomainCheck('sam@cloudpeak.com')).toMatchObject({
      state: 'on_balo',
      partyType: 'agency',
      partyName: 'CloudPeak',
    });
  });
});
