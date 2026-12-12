import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';

vi.mock('server-only', () => ({}));

const mockGetSummaryById = vi.fn();
const mockGetExpertStanding = vi.fn();
const mockListWaitingForParty = vi.fn();
const mockHasPayoutDetails = vi.fn();
const mockCountLiveByAgency = vi.fn();
const mockFindApplicationByUserId = vi.fn();
vi.mock('@balo/db', () => ({
  agenciesRepository: {
    getSummaryById: (...args: unknown[]) => mockGetSummaryById(...args),
    getExpertStanding: (...args: unknown[]) => mockGetExpertStanding(...args),
  },
  expertsRepository: {
    findApplicationByUserId: (...args: unknown[]) => mockFindApplicationByUserId(...args),
  },
  partyInvitesRepository: {
    listWaitingForParty: (...args: unknown[]) => mockListWaitingForParty(...args),
  },
  payoutsRepository: { hasPayoutDetails: (...args: unknown[]) => mockHasPayoutDetails(...args) },
  projectEngagementsRepository: {
    countLiveByAgency: (...args: unknown[]) => mockCountLiveByAgency(...args),
  },
}));

const mockHasCapability = vi.fn();
vi.mock('@/lib/authz', () => ({
  CAPABILITIES: {
    MANAGE_MEMBERS: 'manage_members',
    MANAGE_BILLING: 'manage_billing',
  },
  hasCapability: (...args: unknown[]) => mockHasCapability(...args),
}));

const mockLoadOversightAgencies = vi.fn();
vi.mock('@/lib/projects-inbox/agency-oversight', () => ({
  loadOversightAgencies: (...args: unknown[]) => mockLoadOversightAgencies(...args),
}));

import { loadAgencyDashboard } from './load-agency-dashboard';

const USER = {
  id: 'user-1',
  email: 'elena@cloudline.example',
  firstName: 'Elena',
} as SessionUser;

function arrange(opts: { manages: boolean; managesBilling?: boolean }): void {
  mockGetSummaryById.mockResolvedValue({
    id: 'agency-1',
    name: 'Cloudline Partners',
    memberCount: 4,
  });
  mockGetExpertStanding.mockResolvedValue({
    liveMemberCount: 4,
    consultingMemberCount: 3,
    approvedCount: 1,
    inReviewCount: 2,
    firstApproved: { firstName: 'Sam', lastName: 'Ortiz' },
  });
  mockHasCapability.mockImplementation(async (_actor: unknown, capability: string) =>
    capability === 'manage_members' ? opts.manages : (opts.managesBilling ?? opts.manages)
  );
  mockHasPayoutDetails.mockResolvedValue(false);
  mockCountLiveByAgency.mockResolvedValue(new Map([['agency-1', 2]]));
  mockLoadOversightAgencies.mockResolvedValue([{ id: 'agency-1' }]);
  mockListWaitingForParty.mockResolvedValue([{ id: 'i-1' }, { id: 'i-2' }, { id: 'i-3' }]);
}

describe('loadAgencyDashboard (BAL-699)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('a manager gets the waiting invites', async () => {
    arrange({ manages: true });

    const view = await loadAgencyDashboard(USER, 'agency-1');

    expect(view).toEqual({
      firstName: 'Elena',
      agencyName: 'Cloudline Partners',
      domain: 'cloudline.example',
      manages: true,
      managesBilling: true,
      memberCount: 4,
      approvedCount: 1,
      inReviewCount: 2,
      waitingInviteCount: 3,
      firstApprovedName: 'Sam Ortiz',
      liveProjectCount: 2,
      hasPayoutDetails: false,
      ownApplication: 'none',
      canOpenProjects: true,
    });
    expect(mockListWaitingForParty).toHaveBeenCalledWith('agency', 'agency-1');
  });

  it('a member reads no invites and carries none', async () => {
    arrange({ manages: false });

    const view = await loadAgencyDashboard(USER, 'agency-1');

    expect(view).toMatchObject({ manages: false, managesBilling: false, waitingInviteCount: 0 });
    expect(mockListWaitingForParty).not.toHaveBeenCalled();
  });

  it('reads no application for a viewer with no profile', async () => {
    arrange({ manages: true });

    await expect(loadAgencyDashboard(USER, 'agency-1')).resolves.toMatchObject({
      ownApplication: 'none',
    });
    expect(mockFindApplicationByUserId).not.toHaveBeenCalled();
  });

  it.each([
    ['draft', 'draft'],
    ['submitted', 'in_review'],
    ['under_review', 'in_review'],
    ['rejected', 'rejected'],
  ])('reads a %s application as %s', async (applicationStatus, expected) => {
    arrange({ manages: true });
    mockFindApplicationByUserId.mockResolvedValue({ applicationStatus });

    await expect(
      loadAgencyDashboard({ ...USER, expertProfileId: 'profile-1', verticalId: 'v-1' }, 'agency-1')
    ).resolves.toMatchObject({ ownApplication: expected });
    expect(mockFindApplicationByUserId).toHaveBeenCalledWith('user-1', 'v-1');
  });

  it('reads a profile row that cannot be found as none', async () => {
    arrange({ manages: true });
    mockFindApplicationByUserId.mockResolvedValue(undefined);

    await expect(
      loadAgencyDashboard({ ...USER, expertProfileId: 'profile-1', verticalId: 'v-1' }, 'agency-1')
    ).resolves.toMatchObject({ ownApplication: 'none' });
  });

  it('shows no prompt when the session carries a profile but no vertical', async () => {
    arrange({ manages: true });

    await expect(
      loadAgencyDashboard({ ...USER, expertProfileId: 'profile-1' }, 'agency-1')
    ).resolves.toMatchObject({ ownApplication: 'in_review' });
    expect(mockFindApplicationByUserId).not.toHaveBeenCalled();
  });

  it('reports no live projects, no first approver and no Projects link when there are none', async () => {
    arrange({ manages: true });
    mockCountLiveByAgency.mockResolvedValue(new Map());
    mockLoadOversightAgencies.mockResolvedValue([]);
    mockGetExpertStanding.mockResolvedValue({
      liveMemberCount: 1,
      consultingMemberCount: 0,
      approvedCount: 0,
      inReviewCount: 0,
      firstApproved: null,
    });

    await expect(loadAgencyDashboard(USER, 'agency-1')).resolves.toMatchObject({
      liveProjectCount: 0,
      firstApprovedName: null,
      canOpenProjects: false,
    });
  });

  it('a first approver with no name on record reads as null', async () => {
    arrange({ manages: true });
    mockGetExpertStanding.mockResolvedValue({
      liveMemberCount: 2,
      consultingMemberCount: 1,
      approvedCount: 1,
      inReviewCount: 0,
      firstApproved: { firstName: null, lastName: null },
    });

    await expect(loadAgencyDashboard(USER, 'agency-1')).resolves.toMatchObject({
      firstApprovedName: null,
    });
  });

  it('falls back to "there" for a viewer with no first name and null for an unusable email', async () => {
    arrange({ manages: true });

    await expect(
      loadAgencyDashboard({ ...USER, firstName: null, email: 'no-at-sign' }, 'agency-1')
    ).resolves.toMatchObject({ firstName: 'there', domain: null });
  });

  it('throws when the agency row is gone, so the slot can show its error state', async () => {
    arrange({ manages: true });
    mockGetSummaryById.mockResolvedValue(undefined);

    await expect(loadAgencyDashboard(USER, 'agency-1')).rejects.toThrow(
      'Agency agency-1 not found'
    );
  });
});
