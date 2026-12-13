import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const {
  mockRequire,
  mockReattach,
  mockGetForStaff,
  mockDisconnect,
  mockAfter,
  mockFinish,
  mockFindUser,
  mockLog,
} = vi.hoisted(() => ({
  mockRequire: vi.fn(),
  mockReattach: vi.fn(),
  mockGetForStaff: vi.fn(),
  mockDisconnect: vi.fn(),
  mockAfter: vi.fn(),
  mockFinish: vi.fn(),
  mockFindUser: vi.fn(),
  mockLog: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@balo/db', () => ({
  expertIdentityRepository: {
    reattachProfile: (...a: unknown[]) => mockReattach(...a),
    getForStaff: (...a: unknown[]) => mockGetForStaff(...a),
  },
  usersRepository: { findById: (...a: unknown[]) => mockFindUser(...a) },
}));
vi.mock('@/lib/api/calendar-disconnect', () => ({
  disconnectAllCalendarsNow: (...a: unknown[]) => mockDisconnect(...a),
}));
vi.mock('./_shared/require-expert-identity-manager', () => ({
  requireExpertIdentityManager: () => mockRequire(),
}));
vi.mock('./_shared/after-expert-identity-change', () => ({
  afterReattach: (...a: unknown[]) => mockAfter(...a),
}));
vi.mock('./_shared/finish-agency-link', () => ({
  finishAgencyLink: (...a: unknown[]) => mockFinish(...a),
}));
vi.mock('@/lib/logging', () => ({ log: mockLog }));

import {
  AUDIT_ID,
  OWNER_ID,
  PROFILE_ID,
  TARGET_ID,
  makeSnapshot,
} from '../_lib/expert-identity-fixtures';
import { carryProfileOverAction } from './carry-profile-over';

const STAFF = { id: 'staff-1', platformRole: 'super_admin' };
const REASON = 'Maya asked by email; confirmed on a call';
const DEPARTED = new Date('2026-12-02T00:00:00.000Z');

const input = (overrides: Record<string, unknown> = {}) =>
  ({
    expertProfileId: PROFILE_ID,
    toUserId: TARGET_ID,
    reason: REASON,
    ...overrides,
  }) as Parameters<typeof carryProfileOverAction>[0];

const okResult = {
  ok: true,
  auditEventId: AUDIT_ID,
  fromUserId: OWNER_ID,
  departedAt: DEPARTED,
  target: {
    email: 'maya@gmail.com',
    emailVerified: true,
    firstName: 'Maya',
    lastName: 'C',
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequire.mockResolvedValue({ ok: true, user: STAFF });
  mockReattach.mockResolvedValue(okResult);
  mockGetForStaff.mockResolvedValue(makeSnapshot());
  mockDisconnect.mockResolvedValue(undefined);
  mockFinish.mockResolvedValue({ ok: true, landing: { kind: 'solo' } });
});

describe('carryProfileOverAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequire.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await carryProfileOverAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockReattach).not.toHaveBeenCalled();
    expect(mockGetForStaff).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid target', { toUserId: 'x' }],
    ['a non-uuid profile', { expertProfileId: 'x' }],
    ['an extra key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await carryProfileOverAction(input(overrides))).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mockReattach).not.toHaveBeenCalled();
  });

  it('requires a reason', async () => {
    expect(await carryProfileOverAction(input({ reason: '   ' }))).toEqual({
      success: false,
      error: 'Add a reason so the audit log shows why this changed.',
      field: 'reason',
    });
    expect(mockReattach).not.toHaveBeenCalled();
  });

  it('refuses a staff self-target without writing', async () => {
    mockRequire.mockResolvedValue({ ok: true, user: { ...STAFF, id: TARGET_ID } });
    expect(await carryProfileOverAction(input())).toEqual({
      success: false,
      error: 'Balo staff can’t carry a profile to their own account.',
      code: 'refused',
    });
    expect(mockReattach).not.toHaveBeenCalled();
  });

  it('carries over, runs the after-step, then step 2, and reports the landing', async () => {
    mockFinish.mockResolvedValue({ ok: true, landing: { kind: 'join', agencyName: 'Acme' } });

    const result = await carryProfileOverAction(input());

    expect(mockReattach).toHaveBeenCalledTimes(1);
    expect(mockReattach).toHaveBeenCalledWith({
      expertProfileId: PROFILE_ID,
      toUserId: TARGET_ID,
      actorUserId: 'staff-1',
      reason: REASON,
    });
    expect(mockAfter).toHaveBeenCalledWith({
      actorUserId: 'staff-1',
      expertProfileId: PROFILE_ID,
      auditEventId: AUDIT_ID,
      toUserId: TARGET_ID,
    });
    expect(mockFinish).toHaveBeenCalledWith({
      expertProfileId: PROFILE_ID,
      actorUserId: 'staff-1',
      departedAt: DEPARTED,
      owner: {
        userId: TARGET_ID,
        email: 'maya@gmail.com',
        emailVerified: true,
        firstName: 'Maya',
        lastName: 'C',
      },
    });
    expect(result).toEqual({
      success: true,
      phase: 'carried',
      email: 'maya@gmail.com',
      landing: { kind: 'join', agencyName: 'Acme' },
    });
  });

  it('reports phase unfinished when step 2 fails; the profile already moved', async () => {
    mockFinish.mockResolvedValue({ ok: false });

    expect(await carryProfileOverAction(input())).toEqual({
      success: true,
      phase: 'unfinished',
      email: 'maya@gmail.com',
    });
    expect(mockAfter).toHaveBeenCalledTimes(1);
  });

  it('logs and returns the save-failed copy when step 2 throws past its own guard', async () => {
    mockFinish.mockRejectedValue(new Error('boom'));

    expect(await carryProfileOverAction(input())).toMatchObject({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(mockLog.error).toHaveBeenCalledWith(
      'Failed to carry an expert profile over',
      expect.objectContaining({ error: 'boom' })
    );
  });

  describe('calendar_connected', () => {
    it('disconnects once and retries step 1 once, then succeeds', async () => {
      mockReattach
        .mockResolvedValueOnce({ ok: false, reason: 'calendar_connected' })
        .mockResolvedValueOnce(okResult);

      const result = await carryProfileOverAction(input());

      expect(mockDisconnect).toHaveBeenCalledTimes(1);
      expect(mockDisconnect).toHaveBeenCalledWith(PROFILE_ID);
      expect(mockReattach).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({ success: true, phase: 'carried' });
    });

    it('does not disconnect or retry for any other refusal', async () => {
      mockReattach.mockResolvedValue({ ok: false, reason: 'applied' });

      await carryProfileOverAction(input());

      expect(mockReattach).toHaveBeenCalledTimes(1);
      expect(mockDisconnect).not.toHaveBeenCalled();
    });

    it('stops with the calendar copy when the retry is refused again', async () => {
      mockReattach.mockResolvedValue({ ok: false, reason: 'calendar_connected' });

      const result = await carryProfileOverAction(input());

      expect(mockReattach).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({
        success: false,
        code: 'refused',
        stop: 'calendar_connected',
      });
      expect(mockAfter).not.toHaveBeenCalled();
    });

    it('still retries when the disconnect call fails, and warns', async () => {
      mockDisconnect.mockRejectedValue(new Error('api down'));
      mockReattach
        .mockResolvedValueOnce({ ok: false, reason: 'calendar_connected' })
        .mockResolvedValueOnce(okResult);

      expect(await carryProfileOverAction(input())).toMatchObject({ success: true });
      expect(mockLog.warn).toHaveBeenCalledWith(
        'Calendar disconnect failed before a carry-over retry',
        expect.objectContaining({ error: 'api down' })
      );
    });
  });

  describe('refusals', () => {
    it.each([['not_dormant'], ['not_approved'], ['not_found'], ['no_account']])(
      'maps %s to the stale copy and code',
      async (reason) => {
        mockReattach.mockResolvedValue({ ok: false, reason });

        expect(await carryProfileOverAction(input())).toEqual({
          success: false,
          error: 'This profile changed while you were here. Check it again before trying.',
          code: 'stale',
          stop: reason,
        });
        expect(mockAfter).not.toHaveBeenCalled();
        expect(mockFinish).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['open_proposal', 'Maya still has an open proposal at CloudPeak'],
      ['unverified', 'This account hasn’t confirmed its email'],
      ['retired_login', 'That is Maya’s retired login'],
      ['not_live', 'That account can’t sign in'],
      ['applied', 'This account already has its own expert application'],
      ['same_agency', 'This address is on CloudPeak’s domain'],
      ['unpinned_history', 'Some of Maya’s past work isn’t tied to an agency'],
    ])('maps %s to its plain copy with a refused code', async (reason, title) => {
      mockReattach.mockResolvedValue({ ok: false, reason });

      const result = await carryProfileOverAction(input());

      expect(result).toMatchObject({ success: false, code: 'refused', stop: reason });
      expect(result).toMatchObject({ error: expect.stringContaining(title) });
      expect(mockLog.warn).toHaveBeenCalledWith(
        'Expert carry-over refused',
        expect.objectContaining({ reason })
      );
    });

    it('names the real address in the unverified copy, never an empty string', async () => {
      mockReattach.mockResolvedValue({ ok: false, reason: 'unverified' });
      mockFindUser.mockResolvedValue({ id: TARGET_ID, email: 'maya@gmail.com' });

      const result = await carryProfileOverAction(input());

      expect(mockFindUser).toHaveBeenCalledWith(TARGET_ID);
      expect(result).toMatchObject({
        error: expect.stringContaining('Until maya@gmail.com is confirmed'),
      });
    });

    it('falls back to a plain phrase when the chosen account cannot be read', async () => {
      mockReattach.mockResolvedValue({ ok: false, reason: 'unverified' });
      mockFindUser.mockResolvedValue(undefined);

      expect(await carryProfileOverAction(input())).toMatchObject({
        error: expect.stringContaining('Until that address is confirmed'),
      });
    });

    it('maps a suspended owner to the plain staff sentence', async () => {
      mockReattach.mockResolvedValue({ ok: false, reason: 'owner_suspended' });

      expect(await carryProfileOverAction(input())).toMatchObject({
        success: false,
        code: 'refused',
        stop: 'owner_suspended',
        error:
          'Maya’s account is suspended, so Carry over isn’t available. Lift the suspension through the usual staff process first.',
      });
    });

    it('points at Put back only when it is available', async () => {
      mockReattach.mockResolvedValue({ ok: false, reason: 'retired_login' });
      mockGetForStaff.mockResolvedValue(makeSnapshot({ owner: { status: 'inactive' } }));
      expect(await carryProfileOverAction(input())).toMatchObject({
        error: expect.stringContaining('use Put back below'),
      });

      mockGetForStaff.mockResolvedValue(makeSnapshot({ owner: { status: 'active' } }));
      const result = await carryProfileOverAction(input());
      expect(result).toMatchObject({ error: expect.not.stringContaining('Put back') });
    });

    it('reads the profile as stale when it vanished before the copy was built', async () => {
      mockReattach.mockResolvedValue({ ok: false, reason: 'applied' });
      mockGetForStaff.mockResolvedValue(undefined);

      expect(await carryProfileOverAction(input())).toMatchObject({ code: 'stale' });
    });

    it('uses a neutral agency phrase when the departure row is gone', async () => {
      mockReattach.mockResolvedValue({ ok: false, reason: 'same_agency' });
      mockGetForStaff.mockResolvedValue(makeSnapshot({ departure: null }));

      expect(await carryProfileOverAction(input())).toMatchObject({
        error: expect.stringContaining('the old agency'),
      });
    });
  });

  it('logs a repository throw and returns the save-failed copy', async () => {
    mockReattach.mockRejectedValue(new Error('db down'));

    expect(await carryProfileOverAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(mockFinish).not.toHaveBeenCalled();
  });
});
