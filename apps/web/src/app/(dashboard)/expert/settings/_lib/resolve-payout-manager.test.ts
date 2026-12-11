import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  resolveViewerAgencyId: vi.fn(),
  getExpertStanding: vi.fn(),
  getSummaryById: vi.fn(),
  hasCapability: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  agenciesRepository: {
    getExpertStanding: (...a: unknown[]) => mocks.getExpertStanding(...a),
    getSummaryById: (...a: unknown[]) => mocks.getSummaryById(...a),
  },
}));
vi.mock('@/lib/agency/viewer-agency', () => ({
  resolveViewerAgencyId: (...a: unknown[]) => mocks.resolveViewerAgencyId(...a),
}));
vi.mock('@/lib/authz', () => ({
  hasCapability: (...a: unknown[]) => mocks.hasCapability(...a),
  CAPABILITIES: { MANAGE_BILLING: 'manage_billing' },
}));
vi.mock('@/lib/logging', () => ({
  log: { warn: (...a: unknown[]) => mocks.logWarn(...a), error: vi.fn(), info: vi.fn() },
}));

import { resolvePayoutManagerAgency } from './resolve-payout-manager';

const USER = { id: 'user-1', expertProfileId: 'profile-1' };
const NO_PROFILE_USER = { id: 'user-1' };
const AGENCY_ID = 'agency-1';

function standing(approvedCount: number): Record<string, unknown> {
  return {
    liveMemberCount: 3,
    consultingMemberCount: 2,
    approvedCount,
    inReviewCount: 0,
    firstApproved: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveViewerAgencyId.mockResolvedValue(AGENCY_ID);
  mocks.hasCapability.mockResolvedValue(true);
  mocks.getExpertStanding.mockResolvedValue(standing(1));
  mocks.getSummaryById.mockResolvedValue({ id: AGENCY_ID, name: 'Lattice', memberCount: 3 });
});

describe('resolvePayoutManagerAgency', () => {
  it('resolves the agency and its name for a manage_billing holder with an approved expert', async () => {
    expect(await resolvePayoutManagerAgency(USER)).toEqual({
      ok: true,
      agencyId: AGENCY_ID,
      agencyName: 'Lattice',
    });
    expect(mocks.hasCapability).toHaveBeenCalledWith(USER, 'manage_billing', {
      agencyId: AGENCY_ID,
    });
    expect(mocks.getExpertStanding).toHaveBeenCalledWith(AGENCY_ID);
  });

  it('admits an owner with no expert profile once an expert of the agency is approved', async () => {
    expect(await resolvePayoutManagerAgency(NO_PROFILE_USER)).toEqual({
      ok: true,
      agencyId: AGENCY_ID,
      agencyName: 'Lattice',
    });
    expect(mocks.resolveViewerAgencyId).toHaveBeenCalledWith(NO_PROFILE_USER);
  });

  it('falls back to a generic name when the agency summary is missing', async () => {
    mocks.getSummaryById.mockResolvedValue(undefined);
    expect(await resolvePayoutManagerAgency(USER)).toMatchObject({
      ok: true,
      agencyName: 'Your agency',
    });
  });

  it('refuses an agency with no approved expert and warns, before reading the summary', async () => {
    mocks.getExpertStanding.mockResolvedValue(standing(0));
    expect(await resolvePayoutManagerAgency(NO_PROFILE_USER)).toEqual({
      ok: false,
      code: 'no_approved_expert',
    });
    expect(mocks.getSummaryById).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.stringContaining('no approved expert'),
      expect.objectContaining({ userId: 'user-1', agencyId: AGENCY_ID })
    );
  });

  it('refuses an impersonated session before any read, and logs it', async () => {
    const result = await resolvePayoutManagerAgency({
      ...USER,
      isImpersonating: true,
      impersonatorUserId: 'admin-1',
    });
    expect(result).toEqual({ ok: false, code: 'impersonation_refused' });
    expect(mocks.resolveViewerAgencyId).not.toHaveBeenCalled();
    expect(mocks.hasCapability).not.toHaveBeenCalled();
    expect(mocks.getExpertStanding).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.stringContaining('impersonated'),
      expect.objectContaining({ userId: 'user-1', impersonatorUserId: 'admin-1' })
    );
  });

  it('refuses a viewer with no agency and warns', async () => {
    mocks.resolveViewerAgencyId.mockResolvedValue(null);
    expect(await resolvePayoutManagerAgency(USER)).toEqual({ ok: false, code: 'no_agency' });
    expect(mocks.hasCapability).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.stringContaining('no agency'),
      expect.objectContaining({ userId: 'user-1' })
    );
  });

  it('refuses a base member without manage_billing and warns, before reading the standing', async () => {
    mocks.hasCapability.mockResolvedValue(false);
    expect(await resolvePayoutManagerAgency(NO_PROFILE_USER)).toEqual({
      ok: false,
      code: 'not_payout_manager',
    });
    expect(mocks.getExpertStanding).not.toHaveBeenCalled();
    expect(mocks.getSummaryById).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.stringContaining('not a payout manager'),
      expect.objectContaining({ agencyId: AGENCY_ID })
    );
  });
});
