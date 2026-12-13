import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockListForSettings, mockGetMemberRole } = vi.hoisted(() => ({
  mockListForSettings: vi.fn(),
  mockGetMemberRole: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@balo/db', () => ({
  partyMembershipsRepository: {
    listForSettings: mockListForSettings,
    getMemberRole: mockGetMemberRole,
  },
}));

const { mockLogError } = vi.hoisted(() => ({ mockLogError: vi.fn() }));
vi.mock('@/lib/logging', () => ({
  log: { error: mockLogError, info: vi.fn(), warn: vi.fn() },
}));

import { loadAgencyTeamMembers, loadTeamMembers, resolveTeamViewer } from './load-team-members';

const ACTOR = { id: 'user-1' };
const SCOPE = { companyId: 'company-1' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('resolveTeamViewer', () => {
  it.each([
    ['owner', ['manage_members', 'manage_org']],
    ['admin', ['manage_members']],
    ['member', []],
  ])('resolves the live %s role to its capabilities', async (role, expected) => {
    mockGetMemberRole.mockResolvedValue(role);
    const viewer = await resolveTeamViewer(ACTOR, SCOPE);
    expect(viewer).toEqual({ userId: 'user-1', capabilities: expected });
  });

  it('resolves to no capabilities for a non-member', async () => {
    mockGetMemberRole.mockResolvedValue(undefined);
    const viewer = await resolveTeamViewer(ACTOR, { agencyId: 'agency-1' });
    expect(viewer.capabilities).toEqual([]);
    expect(mockGetMemberRole).toHaveBeenCalledWith('agency', 'agency-1', 'user-1');
  });
});

describe('loadTeamMembers', () => {
  it('maps repository rows into card views', async () => {
    mockListForSettings.mockResolvedValue([
      {
        membershipId: 'm-1',
        userId: 'u-1',
        firstName: 'Dana',
        lastName: 'Reyes',
        email: 'dana@x.example',
        avatarUrl: null,
        role: 'owner',
        joinMethod: 'owner',
        joinedAt: new Date('2026-03-01T00:00:00.000Z'),
        approval: null,
        expert: null,
      },
    ]);
    const members = await loadTeamMembers('company', 'company-1');
    expect(mockListForSettings).toHaveBeenCalledWith('company', 'company-1');
    expect(members).toHaveLength(1);
    expect(members?.[0]).toMatchObject({ userId: 'u-1', name: 'Dana Reyes', role: 'owner' });
    expect(members?.[0]?.origin.kind).toBe('founded');
  });

  it('returns null and logs when the read fails', async () => {
    mockListForSettings.mockRejectedValue(new Error('db down'));
    await expect(loadTeamMembers('agency', 'agency-1')).resolves.toBeNull();
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load team members',
      expect.objectContaining({ partyType: 'agency', partyId: 'agency-1', error: 'db down' })
    );
  });
});

describe('loadAgencyTeamMembers', () => {
  const approvedRow = {
    membershipId: 'm-1',
    userId: 'u-1',
    firstName: 'Ana',
    lastName: 'Ruiz',
    email: 'ana@x.example',
    avatarUrl: null,
    role: 'expert',
    joinMethod: 'invite',
    joinedAt: new Date('2026-07-03T12:00:00Z'),
    approval: null,
    invitedBy: null,
    hasExpertProfile: true,
    expert: { ratingAverage: null, ratingCount: 0, applicationStatus: 'approved', rateCents: 1000 },
  };

  it('returns the members and their client rates from one repository read', async () => {
    mockListForSettings.mockResolvedValue([approvedRow]);

    const team = await loadAgencyTeamMembers('agency-1');

    expect(mockListForSettings).toHaveBeenCalledTimes(1);
    expect(mockListForSettings).toHaveBeenCalledWith('agency', 'agency-1');
    expect(team?.members.map((member) => member.userId)).toEqual(['u-1']);
    expect(team?.clientRates).toEqual({ 'u-1': 1250 });
  });

  it('is null, and logged, when the read fails', async () => {
    mockListForSettings.mockRejectedValue(new Error('db down'));

    expect(await loadAgencyTeamMembers('agency-1')).toBeNull();
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load team members',
      expect.objectContaining({ partyType: 'agency', partyId: 'agency-1', error: 'db down' })
    );
  });
});
