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
  requestStartersRepository: { move: (...a: unknown[]) => mockRepo(...a) },
}));
vi.mock('./_shared/require-request-starters-manager', () => ({
  requireRequestStartersManager: () => mockRequireManager(),
}));
vi.mock('@/lib/logging', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('./_shared/starter-action', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/starter-action')>();
  return { ...actual, afterStarterChange: (...a: unknown[]) => mockAfter(...a) };
});

import { moveRequestStarterAction } from './move-request-starter';
import { log } from '@/lib/logging';

const ID = '11111111-1111-4111-8111-111111111111';
const STAFF = { id: 'staff-1', platformRole: 'admin' };

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireManager.mockResolvedValue({ ok: true, user: STAFF });
  mockVertical.mockResolvedValue({ id: 'v1' });
});

const input = (overrides: Record<string, unknown> = {}) =>
  ({ starterId: ID, direction: 'up', ...overrides }) as Parameters<
    typeof moveRequestStarterAction
  >[0];
describe('moveRequestStarterAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });
    expect(await moveRequestStarterAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockRepo).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid id', { starterId: 'x' }],
    ['a sideways direction', { direction: 'left' }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await moveRequestStarterAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockRepo).not.toHaveBeenCalled();
  });

  it('logs and returns the generic copy when the repository throws', async () => {
    mockRepo.mockRejectedValue(new Error('db down'));
    expect(await moveRequestStarterAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to move a request starter',
      expect.objectContaining({ actorUserId: 'staff-1', error: 'db down' })
    );
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it.each(['up', 'down'])('moves %s and audits it', async (direction) => {
    mockRepo.mockResolvedValue({ outcome: 'changed' });

    expect(await moveRequestStarterAction(input({ direction }))).toEqual({
      success: true,
      message: 'Order saved.',
    });
    expect(mockRepo).toHaveBeenCalledWith({ starterId: ID, direction, actorUserId: 'staff-1' });
    expect(mockAfter).toHaveBeenCalledWith({
      change: 'moved',
      starterId: ID,
      actorUserId: 'staff-1',
    });
  });

  it('treats an edge move as a harmless no-op', async () => {
    mockRepo.mockResolvedValue({ outcome: 'at_edge' });
    expect(await moveRequestStarterAction(input())).toMatchObject({ success: true });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('maps not_found to the stale refusal', async () => {
    mockRepo.mockResolvedValue({ outcome: 'not_found' });
    expect(await moveRequestStarterAction(input())).toMatchObject({
      success: false,
      code: 'stale',
    });
  });
});
