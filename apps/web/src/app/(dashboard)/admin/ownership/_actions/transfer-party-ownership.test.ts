import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequire, mockCompanyTransfer, mockAgencyTransfer, mockGetParty, mockAfter, mockLog } =
  vi.hoisted(() => ({
    mockRequire: vi.fn(),
    mockCompanyTransfer: vi.fn(),
    mockAgencyTransfer: vi.fn(),
    mockGetParty: vi.fn(),
    mockAfter: vi.fn(),
    mockLog: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
  }));

vi.mock('@balo/db', () => ({
  companiesRepository: { transferOwnership: (...a: unknown[]) => mockCompanyTransfer(...a) },
  agenciesRepository: { transferOwnership: (...a: unknown[]) => mockAgencyTransfer(...a) },
  partyDomainsStaffRepository: { getPartyForStaff: (...a: unknown[]) => mockGetParty(...a) },
}));
vi.mock('./_shared/require-party-ownership-transferrer', () => ({
  requirePartyOwnershipTransferrer: () => mockRequire(),
}));
vi.mock('./_shared/after-ownership-transfer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/after-ownership-transfer')>();
  return { ...actual, afterOwnershipTransfer: (...a: unknown[]) => mockAfter(...a) };
});
vi.mock('@/lib/logging', () => ({ log: mockLog }));

import { transferPartyOwnershipAction } from './transfer-party-ownership';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const FROM_ID = '22222222-2222-4222-8222-222222222222';
const TO_ID = '33333333-3333-4333-8333-333333333333';
const STAFF = { id: 'staff-1', platformRole: 'super_admin' };
const REASON = 'Founder asked by email; confirmed on a call';

const input = (overrides: Record<string, unknown> = {}) =>
  ({
    partyType: 'company',
    partyId: PARTY_ID,
    fromUserId: FROM_ID,
    toUserId: TO_ID,
    reason: REASON,
    ...overrides,
  }) as Parameters<typeof transferPartyOwnershipAction>[0];

const okResult = {
  ok: true,
  auditEventId: '44444444-4444-4444-8444-444444444444',
  memberCount: 3,
  targetPreviousRole: 'admin',
  from: { firstName: 'Dana', lastName: 'Lee' },
  to: { firstName: 'Sam', lastName: null },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequire.mockResolvedValue({ ok: true, user: STAFF });
  mockGetParty.mockResolvedValue({
    partyType: 'company',
    partyId: PARTY_ID,
    name: 'Northwind',
    isPersonal: false,
    memberCount: 3,
  });
});

describe('transferPartyOwnershipAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequire.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await transferPartyOwnershipAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockGetParty).not.toHaveBeenCalled();
    expect(mockCompanyTransfer).not.toHaveBeenCalled();
    expect(mockAgencyTransfer).not.toHaveBeenCalled();
  });

  it('rejects invalid input and a same-user transfer without writing', async () => {
    expect(await transferPartyOwnershipAction(input({ toUserId: 'x' }))).toMatchObject({
      success: false,
      error: 'Invalid request.',
    });
    expect(await transferPartyOwnershipAction(input({ toUserId: FROM_ID }))).toMatchObject({
      success: false,
      error: 'Invalid request.',
    });
    expect(await transferPartyOwnershipAction(input({ extra: 1 }))).toMatchObject({
      success: false,
    });
    expect(mockCompanyTransfer).not.toHaveBeenCalled();
  });

  it('requires a reason', async () => {
    expect(await transferPartyOwnershipAction(input({ reason: '   ' }))).toEqual({
      success: false,
      error: 'Add a reason so the audit log shows why this changed.',
      field: 'reason',
    });
    expect(mockCompanyTransfer).not.toHaveBeenCalled();
  });

  it('transfers a company, then runs side effects with the resolved names', async () => {
    mockCompanyTransfer.mockResolvedValue(okResult);

    const result = await transferPartyOwnershipAction(input());

    expect(mockCompanyTransfer).toHaveBeenCalledWith({
      companyId: PARTY_ID,
      fromUserId: FROM_ID,
      toUserId: TO_ID,
      actorUserId: 'staff-1',
      reason: REASON,
    });
    expect(mockAgencyTransfer).not.toHaveBeenCalled();
    expect(mockAfter).toHaveBeenCalledWith({
      actorUserId: 'staff-1',
      partyType: 'company',
      partyId: PARTY_ID,
      partyName: 'Northwind',
      auditEventId: okResult.auditEventId,
      memberCount: 3,
      fromUserId: FROM_ID,
      toUserId: TO_ID,
      fromName: 'Dana Lee',
      toName: 'Sam',
      targetPreviousRole: 'admin',
    });
    expect(result).toEqual({
      success: true,
      message: 'Ownership transferred to Sam',
      statusMessage: 'Ownership transferred. Sam owns Northwind, and Dana Lee is now an admin.',
    });
  });

  it('routes an agency to the agency repository with agencyId', async () => {
    mockGetParty.mockResolvedValue({
      partyType: 'agency',
      partyId: PARTY_ID,
      name: 'CloudPeak',
      isPersonal: false,
      memberCount: 2,
    });
    mockAgencyTransfer.mockResolvedValue({ ...okResult, to: { firstName: null, lastName: null } });

    const result = await transferPartyOwnershipAction(input({ partyType: 'agency' }));

    expect(mockAgencyTransfer).toHaveBeenCalledWith({
      agencyId: PARTY_ID,
      fromUserId: FROM_ID,
      toUserId: TO_ID,
      actorUserId: 'staff-1',
      reason: REASON,
    });
    expect(mockCompanyTransfer).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      success: true,
      message: 'Ownership transferred to A teammate',
    });
  });

  it.each(['stale_owner', 'target_not_member'])(
    '%s maps to the stale copy, warns and fires nothing',
    async (reason) => {
      mockCompanyTransfer.mockResolvedValue({ ok: false, reason });

      expect(await transferPartyOwnershipAction(input())).toEqual({
        success: false,
        error:
          'The Northwind team changed while you were here. Check who the owner is now, then try again.',
        code: 'stale',
      });
      expect(mockLog.warn).toHaveBeenCalledWith(
        'Party ownership transfer refused',
        expect.objectContaining({ reason, partyType: 'company', actorUserId: 'staff-1' })
      );
      expect(mockAfter).not.toHaveBeenCalled();
    }
  );

  it('personal_workspace maps to the refused personal copy', async () => {
    mockCompanyTransfer.mockResolvedValue({ ok: false, reason: 'personal_workspace' });

    expect(await transferPartyOwnershipAction(input())).toEqual({
      success: false,
      error: 'Northwind is a personal workspace, so it has one person and no team to hand it to.',
      code: 'refused',
    });
    expect(mockLog.warn).toHaveBeenCalled();
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('solo_agency maps to the refused agency-of-one copy', async () => {
    mockGetParty.mockResolvedValue({
      partyType: 'agency',
      partyId: PARTY_ID,
      name: 'CloudPeak',
      isPersonal: false,
      memberCount: 1,
    });
    mockAgencyTransfer.mockResolvedValue({ ok: false, reason: 'solo_agency' });

    expect(await transferPartyOwnershipAction(input({ partyType: 'agency' }))).toEqual({
      success: false,
      error: 'CloudPeak is an agency of one, so there is no teammate to hand ownership to.',
      code: 'refused',
    });
  });

  it('fails generically for a missing party without transferring', async () => {
    mockGetParty.mockResolvedValue(undefined);

    expect(await transferPartyOwnershipAction(input())).toMatchObject({
      success: false,
      error: expect.stringContaining('Nothing was changed'),
    });
    expect(mockLog.warn).toHaveBeenCalledWith(
      'Ownership transfer party not found',
      expect.objectContaining({ partyId: PARTY_ID, actorUserId: 'staff-1' })
    );
    expect(mockCompanyTransfer).not.toHaveBeenCalled();
  });

  it('refuses staff making themselves the owner without any repository call', async () => {
    mockRequire.mockResolvedValue({ ok: true, user: { ...STAFF, id: TO_ID } });

    expect(await transferPartyOwnershipAction(input())).toEqual({
      success: false,
      error: "Balo staff can't make themselves the owner of a customer team.",
      code: 'refused',
    });
    expect(mockLog.warn).toHaveBeenCalledWith(
      'Party ownership transfer refused: staff self-appointment',
      expect.objectContaining({ actorUserId: TO_ID, partyId: PARTY_ID })
    );
    expect(mockGetParty).not.toHaveBeenCalled();
    expect(mockCompanyTransfer).not.toHaveBeenCalled();
    expect(mockAgencyTransfer).not.toHaveBeenCalled();
  });

  it('logs an error and returns the generic copy when the repository throws', async () => {
    mockCompanyTransfer.mockRejectedValue(new Error('db down'));

    expect(await transferPartyOwnershipAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(mockLog.error).toHaveBeenCalledWith(
      'Failed to transfer party ownership',
      expect.objectContaining({ error: 'db down', partyId: PARTY_ID })
    );
    expect(mockAfter).not.toHaveBeenCalled();
  });
});
