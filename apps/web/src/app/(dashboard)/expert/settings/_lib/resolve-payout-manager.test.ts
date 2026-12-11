import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  findApprovalById: vi.fn(),
  findProfileById: vi.fn(),
  getSummaryById: vi.fn(),
  hasCapability: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  expertsRepository: {
    findApprovalById: (...a: unknown[]) => mocks.findApprovalById(...a),
    findProfileById: (...a: unknown[]) => mocks.findProfileById(...a),
  },
  agenciesRepository: { getSummaryById: (...a: unknown[]) => mocks.getSummaryById(...a) },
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
const AGENCY_ID = 'agency-1';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findApprovalById.mockResolvedValue({
    id: 'profile-1',
    userId: 'user-1',
    approvedAt: new Date('2026-01-01T00:00:00Z'),
  });
  mocks.findProfileById.mockResolvedValue({ id: 'profile-1', agencyId: AGENCY_ID });
  mocks.hasCapability.mockResolvedValue(true);
  mocks.getSummaryById.mockResolvedValue({ id: AGENCY_ID, name: 'Lattice', memberCount: 3 });
});

describe('resolvePayoutManagerAgency', () => {
  it('resolves the agency and its name for a manage_billing holder', async () => {
    expect(await resolvePayoutManagerAgency(USER)).toEqual({
      ok: true,
      expertProfileId: 'profile-1',
      agencyId: AGENCY_ID,
      agencyName: 'Lattice',
    });
    expect(mocks.hasCapability).toHaveBeenCalledWith(USER, 'manage_billing', {
      agencyId: AGENCY_ID,
    });
  });

  it('falls back to a generic name when the agency summary is missing', async () => {
    mocks.getSummaryById.mockResolvedValue(undefined);
    expect(await resolvePayoutManagerAgency(USER)).toMatchObject({
      ok: true,
      agencyName: 'Your agency',
    });
  });

  it('refuses a user who is not an approved expert, reading nothing further', async () => {
    mocks.findApprovalById.mockResolvedValue({
      id: 'profile-1',
      userId: 'user-1',
      approvedAt: null,
    });
    expect(await resolvePayoutManagerAgency(USER)).toEqual({
      ok: false,
      code: 'not_approved_expert',
    });
    expect(mocks.findProfileById).not.toHaveBeenCalled();
    expect(mocks.hasCapability).not.toHaveBeenCalled();
  });

  it('refuses an impersonated session and logs it', async () => {
    const result = await resolvePayoutManagerAgency({
      ...USER,
      isImpersonating: true,
      impersonatorUserId: 'admin-1',
    });
    expect(result).toEqual({ ok: false, code: 'impersonation_refused' });
    expect(mocks.findProfileById).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.stringContaining('impersonated'),
      expect.objectContaining({ userId: 'user-1', impersonatorUserId: 'admin-1' })
    );
  });

  it('refuses a profile with no agency and warns', async () => {
    mocks.findProfileById.mockResolvedValue({ id: 'profile-1', agencyId: null });
    expect(await resolvePayoutManagerAgency(USER)).toEqual({ ok: false, code: 'no_agency' });
    expect(mocks.hasCapability).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.stringContaining('no agency'),
      expect.objectContaining({ expertProfileId: 'profile-1' })
    );
  });

  it('refuses a profile that cannot be read as having no agency', async () => {
    mocks.findProfileById.mockResolvedValue(undefined);
    expect(await resolvePayoutManagerAgency(USER)).toEqual({ ok: false, code: 'no_agency' });
  });

  it('refuses a member without manage_billing and warns, without reading the agency', async () => {
    mocks.hasCapability.mockResolvedValue(false);
    expect(await resolvePayoutManagerAgency(USER)).toEqual({
      ok: false,
      code: 'not_payout_manager',
    });
    expect(mocks.getSummaryById).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.stringContaining('not a payout manager'),
      expect.objectContaining({ agencyId: AGENCY_ID })
    );
  });
});
