import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockGetPartyForStaff, mockFindIdsByPlatformRoles } = vi.hoisted(() => ({
  mockGetPartyForStaff: vi.fn(),
  mockFindIdsByPlatformRoles: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyDomainsStaffRepository: { getPartyForStaff: mockGetPartyForStaff },
  usersRepository: { findIdsByPlatformRoles: mockFindIdsByPlatformRoles },
}));

import { hydrateOwnerElseAdmins } from './owner-else-admins.js';

const PROPOSAL_EVENTS = ['project.proposal_submitted', 'project.proposal_resubmitted'] as const;

const awaitingParty = { name: 'Northwind', isPersonal: false, memberCount: 0 };

function payloadFor(baloOwnerUserId: string | null): Record<string, unknown> {
  return { companyId: 'company-1', baloOwnerUserId };
}

describe('hydrateOwnerElseAdmins', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'owner-1']);
  });

  describe.each(PROPOSAL_EVENTS)('%s', (event) => {
    it('alerts only the Balo owner while the company is awaiting claim and they are still an admin', async () => {
      mockGetPartyForStaff.mockResolvedValue(awaitingParty);
      const data: Record<string, unknown> = {};

      await hydrateOwnerElseAdmins(event, payloadFor('owner-1'), data);

      expect(mockGetPartyForStaff).toHaveBeenCalledWith('company', 'company-1');
      expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
      expect(data).toEqual({ awaitingClientClaim: true, adminUserIds: ['owner-1'] });
    });

    it('alerts every admin when there is no owner', async () => {
      mockGetPartyForStaff.mockResolvedValue(awaitingParty);
      const data: Record<string, unknown> = {};

      await hydrateOwnerElseAdmins(event, payloadFor(null), data);

      expect(data).toEqual({ awaitingClientClaim: true, adminUserIds: ['admin-1', 'owner-1'] });
    });

    it('alerts every admin when the owner has been demoted', async () => {
      mockGetPartyForStaff.mockResolvedValue(awaitingParty);
      const data: Record<string, unknown> = {};

      await hydrateOwnerElseAdmins(event, payloadFor('former-owner'), data);

      expect(data.adminUserIds).toEqual(['admin-1', 'owner-1']);
    });

    it('does not alert anyone once the company has members', async () => {
      mockGetPartyForStaff.mockResolvedValue({ ...awaitingParty, memberCount: 2 });
      const data: Record<string, unknown> = {};

      await hydrateOwnerElseAdmins(event, payloadFor('owner-1'), data);

      expect(data).toEqual({ awaitingClientClaim: false });
      expect(mockFindIdsByPlatformRoles).not.toHaveBeenCalled();
    });

    it('does not alert anyone for a personal company', async () => {
      mockGetPartyForStaff.mockResolvedValue({ ...awaitingParty, isPersonal: true });
      const data: Record<string, unknown> = {};

      await hydrateOwnerElseAdmins(event, payloadFor('owner-1'), data);

      expect(data).toEqual({ awaitingClientClaim: false });
    });

    it('does not alert anyone when the company is unknown', async () => {
      mockGetPartyForStaff.mockResolvedValue(undefined);
      const data: Record<string, unknown> = {};

      await hydrateOwnerElseAdmins(event, payloadFor('owner-1'), data);

      expect(data).toEqual({ awaitingClientClaim: false });
    });

    it('treats a payload with no companyId (an in-flight job) as not awaiting claim', async () => {
      const data: Record<string, unknown> = {};

      await hydrateOwnerElseAdmins(event, { baloOwnerUserId: 'owner-1' }, data);

      expect(data).toEqual({ awaitingClientClaim: false });
      expect(mockGetPartyForStaff).not.toHaveBeenCalled();
      expect(mockFindIdsByPlatformRoles).not.toHaveBeenCalled();
    });
  });

  describe('project.track_passed', () => {
    it('always hydrates the owner, never reading the company', async () => {
      const data: Record<string, unknown> = {};

      await hydrateOwnerElseAdmins('project.track_passed', payloadFor('owner-1'), data);

      expect(mockGetPartyForStaff).not.toHaveBeenCalled();
      expect(data).toEqual({ adminUserIds: ['owner-1'] });
    });

    it('falls back to every admin when there is no owner', async () => {
      const data: Record<string, unknown> = {};

      await hydrateOwnerElseAdmins('project.track_passed', payloadFor(null), data);

      expect(data.adminUserIds).toEqual(['admin-1', 'owner-1']);
    });
  });

  it('leaves every other event untouched', async () => {
    const data: Record<string, unknown> = {};

    await hydrateOwnerElseAdmins('project.track_declined', payloadFor('owner-1'), data);

    expect(data).toEqual({});
    expect(mockGetPartyForStaff).not.toHaveBeenCalled();
    expect(mockFindIdsByPlatformRoles).not.toHaveBeenCalled();
  });
});
