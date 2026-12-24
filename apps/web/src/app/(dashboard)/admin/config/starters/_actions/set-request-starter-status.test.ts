import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequireManager, mockRepo, mockAfter, mockVertical } = vi.hoisted(() => ({
  mockRequireManager: vi.fn(),
  mockRepo: vi.fn(),
  mockAfter: vi.fn(),
  mockVertical: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  referenceDataRepository: { getSalesforceVertical: () => mockVertical() },
  requestStartersRepository: { setStatus: (...a: unknown[]) => mockRepo(...a) },
}));
vi.mock('./_shared/require-request-starters-manager', () => ({
  requireRequestStartersManager: () => mockRequireManager(),
}));
vi.mock('@/lib/logging', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('./_shared/starter-action', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/starter-action')>();
  return { ...actual, afterStarterChange: (...a: unknown[]) => mockAfter(...a) };
});

import { setRequestStarterStatusAction } from './set-request-starter-status';
import { log } from '@/lib/logging';

const ID = '11111111-1111-4111-8111-111111111111';
const STAFF = { id: 'staff-1', platformRole: 'admin' };
const ROW = { id: ID, label: 'Move from HubSpot' };

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireManager.mockResolvedValue({ ok: true, user: STAFF });
  mockVertical.mockResolvedValue({ id: 'v1' });
});

const input = (overrides: Record<string, unknown> = {}) =>
  ({ starterId: ID, action: 'hide', ...overrides }) as Parameters<
    typeof setRequestStarterStatusAction
  >[0];
describe('setRequestStarterStatusAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });
    expect(await setRequestStarterStatusAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockRepo).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid id', { starterId: 'x' }],
    ['an unknown action', { action: 'delete' }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await setRequestStarterStatusAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockRepo).not.toHaveBeenCalled();
  });

  it('logs and returns the generic copy when the repository throws', async () => {
    mockRepo.mockRejectedValue(new Error('db down'));
    expect(await setRequestStarterStatusAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to change a request starter status',
      expect.objectContaining({ actorUserId: 'staff-1', error: 'db down' })
    );
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it.each([
    ['approve', 'approved', 'Approved'],
    ['hide', 'hidden', 'Hid'],
    ['restore', 'restored', 'Restored'],
  ])('%s: audits as %s and says %s', async (action, change, verb) => {
    mockRepo.mockResolvedValue({ outcome: 'changed', row: ROW });

    expect(await setRequestStarterStatusAction(input({ action }))).toEqual({
      success: true,
      message: `${verb} “Move from HubSpot”.`,
    });
    expect(mockRepo).toHaveBeenCalledWith({ starterId: ID, action, actorUserId: 'staff-1' });
    expect(mockAfter).toHaveBeenCalledWith({ change, starterId: ID, actorUserId: 'staff-1' });
  });

  it('refuses a hide at four live with the minimum-of-four copy', async () => {
    mockRepo.mockResolvedValue({ outcome: 'below_minimum' });
    expect(await setRequestStarterStatusAction(input())).toEqual({
      success: false,
      error: 'Clients always see four options, so add or approve another first.',
      code: 'below_minimum',
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it.each([['not_found'], ['invalid_transition']])(
    'maps %s to the stale refusal',
    async (outcome) => {
      mockRepo.mockResolvedValue({ outcome });
      expect(await setRequestStarterStatusAction(input())).toMatchObject({
        success: false,
        code: 'stale',
      });
    }
  );
});
