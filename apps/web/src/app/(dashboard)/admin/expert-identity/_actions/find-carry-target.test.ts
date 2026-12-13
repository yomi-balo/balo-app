import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequire, mockFind, mockLog } = vi.hoisted(() => ({
  mockRequire: vi.fn(),
  mockFind: vi.fn(),
  mockLog: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@balo/db', () => ({
  expertIdentityRepository: { findCarryTarget: (...a: unknown[]) => mockFind(...a) },
}));
vi.mock('./_shared/require-expert-identity-manager', () => ({
  requireExpertIdentityManager: () => mockRequire(),
}));
vi.mock('@/lib/logging', () => ({ log: mockLog }));

import { PROFILE_ID } from '../_lib/expert-identity-fixtures';
import { findCarryTargetAction } from './find-carry-target';

const STAFF = { id: 'staff-1', platformRole: 'super_admin' };
const input = (overrides: Record<string, unknown> = {}) =>
  ({ expertProfileId: PROFILE_ID, email: 'maya@gmail.com', ...overrides }) as Parameters<
    typeof findCarryTargetAction
  >[0];

const found = {
  outcome: 'found',
  target: {
    userId: 'target-1',
    email: 'maya@gmail.com',
    firstName: 'Maya',
    lastName: 'C',
    signedUpAt: new Date('2026-12-05T00:00:00.000Z'),
  },
  draftWillBeDiscarded: true,
  landing: { kind: 'solo', why: 'personal' },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequire.mockResolvedValue({ ok: true, user: STAFF });
});

describe('findCarryTargetAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequire.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await findCarryTargetAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockFind).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-email', { email: 'not-an-email' }],
    ['an over-long address', { email: `${'a'.repeat(250)}@example.com` }],
    ['a non-uuid profile id', { expertProfileId: 'x' }],
    ['an extra key', { extra: 1 }],
  ])('rejects %s without a lookup', async (_label, overrides) => {
    expect(await findCarryTargetAction(input(overrides))).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mockFind).not.toHaveBeenCalled();
  });

  it('projects a found account for the browser, with the name and an ISO date', async () => {
    mockFind.mockResolvedValue(found);

    expect(await findCarryTargetAction(input({ email: '  maya@gmail.com ' }))).toEqual({
      success: true,
      kind: 'found',
      account: {
        userId: 'target-1',
        accountName: 'Maya C',
        email: 'maya@gmail.com',
        signedUpAt: '2026-12-05T00:00:00.000Z',
        draftWillBeDiscarded: true,
        landing: { kind: 'solo', why: 'personal' },
      },
    });
    expect(mockFind).toHaveBeenCalledWith({
      expertProfileId: PROFILE_ID,
      email: 'maya@gmail.com',
    });
  });

  it('falls back to the email when the account has no name', async () => {
    mockFind.mockResolvedValue({
      ...found,
      target: { ...found.target, firstName: null, lastName: null },
    });
    const result = await findCarryTargetAction(input());
    expect(result).toMatchObject({ kind: 'found', account: { accountName: 'maya@gmail.com' } });
  });

  it.each([
    ['no_account'],
    ['unverified'],
    ['retired_login'],
    ['not_live'],
    ['applied'],
    ['same_agency'],
  ])('returns a %s target refusal as a stop, with a warning', async (reason) => {
    mockFind.mockResolvedValue({ outcome: 'target_refused', reason });
    expect(await findCarryTargetAction(input())).toEqual({
      success: true,
      kind: 'stopped',
      stop: reason,
    });
    expect(mockLog.warn).toHaveBeenCalledWith(
      'Expert identity Find account stopped',
      expect.objectContaining({ stop: reason })
    );
  });

  it.each([['open_proposal'], ['unpinned_history']])(
    'returns a %s profile refusal as a stop',
    async (reason) => {
      mockFind.mockResolvedValue({ outcome: 'profile_refused', reason });
      expect(await findCarryTargetAction(input())).toMatchObject({ kind: 'stopped', stop: reason });
    }
  );

  it.each([
    [{ outcome: 'profile_refused', reason: 'not_dormant' }],
    [{ outcome: 'profile_refused', reason: 'not_approved' }],
    [{ outcome: 'not_found' }],
  ])('treats %j as stale, since the profile moved under the page', async (result) => {
    mockFind.mockResolvedValue(result);
    expect(await findCarryTargetAction(input())).toEqual({
      success: false,
      error: 'This profile changed while you were here. Check it again before trying.',
      code: 'stale',
    });
  });

  it('logs a throw and returns the save-failed copy', async () => {
    mockFind.mockRejectedValue(new Error('db down'));

    expect(await findCarryTargetAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(mockLog.error).toHaveBeenCalledWith(
      'Failed to find a carry-over account',
      expect.objectContaining({ error: 'db down' })
    );
  });
});
