import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequire, mockAssign, mockGetParty, mockAfter, mockLog } = vi.hoisted(() => ({
  mockRequire: vi.fn(),
  mockAssign: vi.fn(),
  mockGetParty: vi.fn(),
  mockAfter: vi.fn(),
  mockLog: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@balo/db', () => ({
  companiesRepository: { assignOwner: (...a: unknown[]) => mockAssign(...a) },
  partyDomainsStaffRepository: { getPartyForStaff: (...a: unknown[]) => mockGetParty(...a) },
}));
vi.mock('./_shared/require-party-ownership-transferrer', () => ({
  requirePartyOwnershipTransferrer: () => mockRequire(),
}));
vi.mock('./_shared/after-ownership-transfer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/after-ownership-transfer')>();
  return { ...actual, afterOwnerAssignment: (...a: unknown[]) => mockAfter(...a) };
});
vi.mock('@/lib/logging', () => ({ log: mockLog }));

import { assignPartyOwnerAction } from './assign-party-owner';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const TO_ID = '33333333-3333-4333-8333-333333333333';
const STAFF = { id: 'staff-1', platformRole: 'super_admin' };
const REASON = 'Founder asked by email; confirmed on a call';

const input = (overrides: Record<string, unknown> = {}) =>
  ({
    partyId: PARTY_ID,
    toUserId: TO_ID,
    reason: REASON,
    ...overrides,
  }) as Parameters<typeof assignPartyOwnerAction>[0];

const okResult = {
  ok: true,
  auditEventId: '44444444-4444-4444-8444-444444444444',
  memberCount: 3,
  targetPreviousRole: 'member',
  to: { firstName: 'Sam', lastName: 'Roe' },
  downgradedOwnerInviteIds: ['inv-1', 'inv-2'],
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

describe('assignPartyOwnerAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequire.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await assignPartyOwnerAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockGetParty).not.toHaveBeenCalled();
    expect(mockAssign).not.toHaveBeenCalled();
  });

  it.each([
    ['a bad party id', { partyId: 'x' }],
    ['a bad user id', { toUserId: 'x' }],
    ['an extra partyType key', { partyType: 'company' }],
    ['an extra fromUserId key', { fromUserId: TO_ID }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await assignPartyOwnerAction(input(overrides))).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mockAssign).not.toHaveBeenCalled();
  });

  it('refuses staff making themselves the owner without any repository call', async () => {
    mockRequire.mockResolvedValue({ ok: true, user: { ...STAFF, id: TO_ID } });

    expect(await assignPartyOwnerAction(input())).toEqual({
      success: false,
      error: "Balo staff can't make themselves the owner of a customer team.",
      code: 'refused',
    });
    expect(mockLog.warn).toHaveBeenCalledWith(
      'Company owner assignment refused: staff self-appointment',
      expect.objectContaining({ actorUserId: TO_ID, partyId: PARTY_ID })
    );
    expect(mockGetParty).not.toHaveBeenCalled();
    expect(mockAssign).not.toHaveBeenCalled();
  });

  it('requires a reason', async () => {
    expect(await assignPartyOwnerAction(input({ reason: '   ' }))).toEqual({
      success: false,
      error: 'Add a reason so the audit log shows why this changed.',
      field: 'reason',
    });
    expect(mockAssign).not.toHaveBeenCalled();
  });

  it('fails generically for a missing party without assigning', async () => {
    mockGetParty.mockResolvedValue(undefined);

    expect(await assignPartyOwnerAction(input())).toMatchObject({
      success: false,
      error: expect.stringContaining('Nothing was changed'),
    });
    expect(mockLog.warn).toHaveBeenCalledWith(
      'Owner assignment party not found',
      expect.objectContaining({ partyId: PARTY_ID, actorUserId: 'staff-1' })
    );
    expect(mockAssign).not.toHaveBeenCalled();
  });

  it.each(['has_owner', 'target_not_member'])(
    '%s maps to the stale copy, warns and fires nothing',
    async (reason) => {
      mockAssign.mockResolvedValue({ ok: false, reason });

      expect(await assignPartyOwnerAction(input())).toEqual({
        success: false,
        error:
          'The Northwind team changed while you were here. Check who the owner is now, then try again.',
        code: 'stale',
      });
      expect(mockLog.warn).toHaveBeenCalledWith(
        'Company owner assignment refused',
        expect.objectContaining({ reason, actorUserId: 'staff-1' })
      );
      expect(mockAfter).not.toHaveBeenCalled();
    }
  );

  it('personal_workspace maps to the refused personal copy', async () => {
    mockAssign.mockResolvedValue({ ok: false, reason: 'personal_workspace' });

    expect(await assignPartyOwnerAction(input())).toEqual({
      success: false,
      error: 'Northwind is a personal workspace, so it has one person and no team to hand it to.',
      code: 'refused',
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('assigns, then runs the side effects with the resolved name and returns the success copy', async () => {
    mockAssign.mockResolvedValue(okResult);

    const result = await assignPartyOwnerAction(input());

    expect(mockAssign).toHaveBeenCalledWith({
      companyId: PARTY_ID,
      toUserId: TO_ID,
      actorUserId: 'staff-1',
      reason: REASON,
    });
    expect(mockAfter).toHaveBeenCalledWith({
      actorUserId: 'staff-1',
      partyId: PARTY_ID,
      partyName: 'Northwind',
      auditEventId: okResult.auditEventId,
      memberCount: 3,
      toUserId: TO_ID,
      toName: 'Sam Roe',
      targetPreviousRole: 'member',
      downgradedOwnerInviteCount: 2,
    });
    expect(result).toEqual({
      success: true,
      message: 'Sam Roe is now the owner of Northwind',
      statusMessage: 'Owner assigned. Sam Roe now owns Northwind.',
    });
  });

  it('falls back to the unnamed-person copy when the new owner has no name', async () => {
    mockAssign.mockResolvedValue({ ...okResult, to: { firstName: null, lastName: null } });

    expect(await assignPartyOwnerAction(input())).toMatchObject({
      success: true,
      message: 'A teammate is now the owner of Northwind',
    });
    expect(mockAfter).toHaveBeenCalledWith(expect.objectContaining({ toName: null }));
  });

  it('logs an error and returns the generic copy when the repository throws', async () => {
    mockAssign.mockRejectedValue(new Error('db down'));

    expect(await assignPartyOwnerAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(mockLog.error).toHaveBeenCalledWith(
      'Failed to assign company owner',
      expect.objectContaining({ error: 'db down', partyId: PARTY_ID })
    );
    expect(mockAfter).not.toHaveBeenCalled();
  });
});
