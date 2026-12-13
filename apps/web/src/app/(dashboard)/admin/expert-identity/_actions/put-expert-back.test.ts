import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequire, mockRestore, mockGetForStaff, mockAfter, mockLog } = vi.hoisted(() => ({
  mockRequire: vi.fn(),
  mockRestore: vi.fn(),
  mockGetForStaff: vi.fn(),
  mockAfter: vi.fn(),
  mockLog: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@balo/db', () => ({
  agencyDeparturesRepository: { restoreAgencyMembership: (...a: unknown[]) => mockRestore(...a) },
  expertIdentityRepository: { getForStaff: (...a: unknown[]) => mockGetForStaff(...a) },
}));
vi.mock('./_shared/require-expert-identity-manager', () => ({
  requireExpertIdentityManager: () => mockRequire(),
}));
vi.mock('./_shared/after-expert-identity-change', () => ({
  afterRestore: (...a: unknown[]) => mockAfter(...a),
}));
vi.mock('@/lib/logging', () => ({ log: mockLog }));

import {
  AGENCY_ID,
  AUDIT_ID,
  OWNER_ID,
  PROFILE_ID,
  makeSnapshot,
} from '../_lib/expert-identity-fixtures';
import { putExpertBackAction } from './put-expert-back';

const STAFF = { id: 'staff-1', platformRole: 'super_admin' };
const REASON = 'Removed by mistake; CloudPeak’s owner agreed';
const DEPARTED = new Date('2026-12-02T00:00:00.000Z');

const input = (overrides: Record<string, unknown> = {}) =>
  ({ expertProfileId: PROFILE_ID, reason: REASON, ...overrides }) as Parameters<
    typeof putExpertBackAction
  >[0];

const okResult = {
  ok: true,
  auditEventId: AUDIT_ID,
  membershipId: 'membership-2',
  agencyId: AGENCY_ID,
  agencyName: 'CloudPeak',
  userId: OWNER_ID,
  departedAt: DEPARTED,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequire.mockResolvedValue({ ok: true, user: STAFF });
  mockGetForStaff.mockResolvedValue(makeSnapshot());
  mockRestore.mockResolvedValue(okResult);
});

describe('putExpertBackAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequire.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await putExpertBackAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockGetForStaff).not.toHaveBeenCalled();
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid profile', { expertProfileId: 'x' }],
    ['an extra key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await putExpertBackAction(input(overrides))).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('requires a reason', async () => {
    expect(await putExpertBackAction(input({ reason: '  ' }))).toEqual({
      success: false,
      error: 'Add a reason so the audit log shows why this changed.',
      field: 'reason',
    });
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('restores, then runs the after-step with the member name and audit id', async () => {
    expect(await putExpertBackAction(input())).toEqual({ success: true });

    expect(mockRestore).toHaveBeenCalledWith({
      expertProfileId: PROFILE_ID,
      actorUserId: 'staff-1',
      reason: REASON,
    });
    expect(mockAfter).toHaveBeenCalledWith({
      actorUserId: 'staff-1',
      expertProfileId: PROFILE_ID,
      auditEventId: AUDIT_ID,
      agencyId: AGENCY_ID,
      agencyName: 'CloudPeak',
      userId: OWNER_ID,
      memberName: 'Maya Chen',
      approved: true,
      departedAt: DEPARTED,
    });
  });

  it('passes approved: false for a profile that was never approved', async () => {
    const snapshot = makeSnapshot();
    mockGetForStaff.mockResolvedValue({
      ...snapshot,
      profile: { ...snapshot.profile, approvedAt: null },
    });

    await putExpertBackAction(input());

    expect(mockAfter).toHaveBeenCalledWith(expect.objectContaining({ approved: false }));
  });

  it('refuses a suspended login with its own copy and a refused code', async () => {
    mockRestore.mockResolvedValue({ ok: false, reason: 'suspended' });

    expect(await putExpertBackAction(input())).toEqual({
      success: false,
      error:
        'Maya’s login is suspended, so they can’t be put back here. Raise this one with engineering.',
      code: 'refused',
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it.each([
    ['not_found'],
    ['not_dormant'],
    ['no_departure'],
    ['login_not_retired'],
    ['already_member'],
  ])('maps %s to the stale copy and code', async (reason) => {
    mockRestore.mockResolvedValue({ ok: false, reason });

    expect(await putExpertBackAction(input())).toEqual({
      success: false,
      error: 'This profile changed while you were here. Check it again before trying.',
      code: 'stale',
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('returns stale when the profile no longer exists, before writing', async () => {
    mockGetForStaff.mockResolvedValue(undefined);

    expect(await putExpertBackAction(input())).toMatchObject({ code: 'stale' });
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('logs a throw and returns the save-failed copy', async () => {
    mockRestore.mockRejectedValue(new Error('db down'));

    expect(await putExpertBackAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(mockLog.error).toHaveBeenCalledWith(
      'Failed to put an expert back',
      expect.objectContaining({ error: 'db down' })
    );
  });
});
