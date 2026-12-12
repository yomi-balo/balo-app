import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  hasCapability: vi.fn(),
  getSummaryById: vi.fn(),
  getExpertStanding: vi.fn(),
  findByAgencyId: vi.fn(),
  hasPayoutDetails: vi.fn(),
  getMemberRole: vi.fn(),
  listUserIdsWithCapability: vi.fn(),
  findUserById: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  agenciesRepository: {
    getSummaryById: (...a: unknown[]) => mocks.getSummaryById(...a),
    getExpertStanding: (...a: unknown[]) => mocks.getExpertStanding(...a),
  },
  payoutsRepository: {
    findByAgencyId: (...a: unknown[]) => mocks.findByAgencyId(...a),
    hasPayoutDetails: (...a: unknown[]) => mocks.hasPayoutDetails(...a),
  },
  partyMembershipsRepository: {
    getMemberRole: (...a: unknown[]) => mocks.getMemberRole(...a),
    listUserIdsWithCapability: (...a: unknown[]) => mocks.listUserIdsWithCapability(...a),
  },
  usersRepository: { findById: (...a: unknown[]) => mocks.findUserById(...a) },
}));
vi.mock('@/lib/authz', () => ({
  hasCapability: (...a: unknown[]) => mocks.hasCapability(...a),
  CAPABILITIES: { MANAGE_BILLING: 'manage_billing', MANAGE_ORG: 'manage_org' },
}));

import { resolvePayoutsTab } from './resolve-payouts-tab';

const USER = { id: 'user-1' };
const AGENCY_ID = 'agency-1';

function standing(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    liveMemberCount: 4,
    consultingMemberCount: 3,
    approvedCount: 2,
    inReviewCount: 1,
    firstApproved: null,
    ...over,
  };
}

const DETAILS_ROW = {
  countryCode: 'AU',
  currency: 'AUD',
  transferMethod: 'LOCAL',
  entityType: 'COMPANY',
  tradingName: null,
  formValues: { 'beneficiary.bank_details.account_name': 'Lattice Pty' },
  verifiedAt: new Date('2026-02-03T00:00:00Z'),
  beneficiaryStatus: 'verified',
  encryptedAccountNumber: 'cipher',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasCapability.mockResolvedValue(true);
  mocks.getExpertStanding.mockResolvedValue(standing());
  mocks.getSummaryById.mockResolvedValue({ id: AGENCY_ID, name: 'Lattice', memberCount: 4 });
  mocks.findByAgencyId.mockResolvedValue(DETAILS_ROW);
  mocks.hasPayoutDetails.mockResolvedValue(true);
  mocks.getMemberRole.mockResolvedValue('admin');
  mocks.listUserIdsWithCapability.mockImplementation((_t: string, _id: string, cap: string) =>
    Promise.resolve(cap === 'manage_org' ? ['owner-1'] : ['owner-1', 'admin-1'])
  );
  mocks.findUserById.mockResolvedValue({ firstName: 'Sam', lastName: 'Okafor' });
});

describe('resolvePayoutsTab', () => {
  it('gives a profile with no agency the solo look and reads nothing', async () => {
    expect(await resolvePayoutsTab(USER, null)).toEqual({
      viewer: { kind: 'solo', agencyRole: null },
      initialPayoutDetails: null,
    });
    expect(mocks.hasCapability).not.toHaveBeenCalled();
    expect(mocks.findByAgencyId).not.toHaveBeenCalled();
  });

  it('gives an owner of an agency of one the solo viewer, with the details loaded', async () => {
    mocks.getSummaryById.mockResolvedValue({ id: AGENCY_ID, name: 'Priya Raman', memberCount: 1 });
    mocks.getExpertStanding.mockResolvedValue(
      standing({ liveMemberCount: 1, consultingMemberCount: 1, approvedCount: 1, inReviewCount: 0 })
    );
    mocks.getMemberRole.mockResolvedValue('owner');

    const result = await resolvePayoutsTab(USER, AGENCY_ID);

    expect(result.viewer).toEqual({ kind: 'solo', agencyRole: 'owner' });
    expect(result.initialPayoutDetails).toEqual({
      countryCode: 'AU',
      currency: 'AUD',
      transferMethod: 'LOCAL',
      entityType: 'COMPANY',
      tradingName: null,
      formValues: { 'beneficiary.bank_details.account_name': 'Lattice Pty' },
      verifiedAt: '2026-02-03T00:00:00.000Z',
      beneficiaryStatus: 'verified',
    });
    expect(mocks.findByAgencyId).toHaveBeenCalledWith(AGENCY_ID);
  });

  it('gives a billing manager on a larger agency the manager viewer and the details', async () => {
    const result = await resolvePayoutsTab(USER, AGENCY_ID);

    expect(result.viewer).toEqual({
      kind: 'manager',
      agencyName: 'Lattice',
      agencyRole: 'admin',
      locked: null,
    });
    expect(result.initialPayoutDetails).not.toBeNull();
    expect(mocks.hasCapability).toHaveBeenCalledWith(USER, 'manage_billing', {
      agencyId: AGENCY_ID,
    });
  });

  it('gives a solo expert whose own application is still in review the solo viewer, never locked', async () => {
    mocks.getSummaryById.mockResolvedValue({ id: AGENCY_ID, name: 'Priya Raman', memberCount: 1 });
    mocks.getExpertStanding.mockResolvedValue(
      standing({ liveMemberCount: 1, consultingMemberCount: 1, approvedCount: 0, inReviewCount: 1 })
    );
    expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toEqual({
      kind: 'solo',
      agencyRole: 'admin',
    });
  });

  it('locks a lone owner with no expert profile: a manager with nobody in review', async () => {
    mocks.getSummaryById.mockResolvedValue({ id: AGENCY_ID, name: 'Cloudline', memberCount: 1 });
    mocks.getExpertStanding.mockResolvedValue(
      standing({ liveMemberCount: 1, consultingMemberCount: 0, approvedCount: 0, inReviewCount: 0 })
    );
    mocks.getMemberRole.mockResolvedValue('owner');
    mocks.findByAgencyId.mockResolvedValue(undefined);

    expect(await resolvePayoutsTab(USER, AGENCY_ID)).toEqual({
      viewer: {
        kind: 'manager',
        agencyName: 'Cloudline',
        agencyRole: 'owner',
        locked: { inReviewCount: 0 },
      },
      initialPayoutDetails: null,
    });
  });

  it('locks a manager while every expert is still in review, counting those in review', async () => {
    mocks.getExpertStanding.mockResolvedValue(standing({ approvedCount: 0, inReviewCount: 2 }));
    expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toMatchObject({
      kind: 'manager',
      locked: { inReviewCount: 2 },
    });
  });

  it('unlocks a manager once an expert is approved', async () => {
    mocks.getExpertStanding.mockResolvedValue(standing({ approvedCount: 1 }));
    expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toMatchObject({
      kind: 'manager',
      locked: null,
    });
  });

  it('returns null details for a manager whose agency has none yet', async () => {
    mocks.findByAgencyId.mockResolvedValue(undefined);
    const result = await resolvePayoutsTab(USER, AGENCY_ID);
    expect(result.initialPayoutDetails).toBeNull();
    expect(result.viewer.kind).toBe('manager');
  });

  it('treats a manager whose agency summary is missing as solo', async () => {
    mocks.getSummaryById.mockResolvedValue(undefined);
    mocks.getMemberRole.mockResolvedValue(undefined);
    expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toEqual({
      kind: 'solo',
      agencyRole: null,
    });
  });

  describe('a member without manage_billing', () => {
    beforeEach(() => {
      mocks.hasCapability.mockResolvedValue(false);
    });

    it('never reads the bank details and returns null details', async () => {
      const result = await resolvePayoutsTab(USER, AGENCY_ID);

      expect(mocks.findByAgencyId).not.toHaveBeenCalled();
      expect(result.initialPayoutDetails).toBeNull();
      expect(JSON.stringify(result)).not.toContain('cipher');
    });

    it('names the owner, with more than one manager', async () => {
      expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toEqual({
        kind: 'member',
        agencyName: 'Lattice',
        ownerName: 'Sam Okafor',
        soleManager: false,
        agencyHasDetails: true,
        hasApprovedExpert: true,
        consults: false,
      });
    });

    it('marks a member with an expert profile as consulting, and one without as not', async () => {
      expect(
        (await resolvePayoutsTab({ ...USER, expertProfileId: 'profile-1' }, AGENCY_ID)).viewer
      ).toMatchObject({ kind: 'member', consults: true });
      expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toMatchObject({
        kind: 'member',
        consults: false,
      });
    });

    it('marks the owner as the sole manager when they are the only billing holder', async () => {
      mocks.listUserIdsWithCapability.mockImplementation((_t: string, _id: string, cap: string) =>
        Promise.resolve(cap === 'manage_org' ? ['owner-1'] : ['owner-1'])
      );
      expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toMatchObject({
        soleManager: true,
      });
    });

    it('reports whether the agency has an approved expert yet', async () => {
      mocks.getExpertStanding.mockResolvedValue(standing({ approvedCount: 0, inReviewCount: 1 }));
      expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toMatchObject({
        hasApprovedExpert: false,
      });

      mocks.getExpertStanding.mockResolvedValue(standing({ approvedCount: 1 }));
      expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toMatchObject({
        hasApprovedExpert: true,
      });
    });

    it('reports whether the agency has added details', async () => {
      mocks.hasPayoutDetails.mockResolvedValue(false);
      expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toMatchObject({
        agencyHasDetails: false,
      });
    });

    it('has no owner name when there is no owner holder or the owner has no name', async () => {
      mocks.listUserIdsWithCapability.mockResolvedValue([]);
      expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toMatchObject({
        ownerName: null,
        soleManager: false,
      });
      expect(mocks.findUserById).not.toHaveBeenCalled();

      mocks.listUserIdsWithCapability.mockImplementation((_t: string, _id: string, cap: string) =>
        Promise.resolve(cap === 'manage_org' ? ['owner-1'] : ['owner-1'])
      );
      mocks.findUserById.mockResolvedValue({ firstName: null, lastName: null });
      expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toMatchObject({ ownerName: null });
    });

    it('falls back to a generic agency name when the summary is missing', async () => {
      mocks.getSummaryById.mockResolvedValue(undefined);
      expect((await resolvePayoutsTab(USER, AGENCY_ID)).viewer).toMatchObject({
        agencyName: 'Your agency',
      });
    });
  });
});
