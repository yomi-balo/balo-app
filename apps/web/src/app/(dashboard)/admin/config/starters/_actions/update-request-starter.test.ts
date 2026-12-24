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
  requestStartersRepository: { update: (...a: unknown[]) => mockRepo(...a) },
}));
vi.mock('./_shared/require-request-starters-manager', () => ({
  requireRequestStartersManager: () => mockRequireManager(),
}));
vi.mock('@/lib/logging', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('./_shared/starter-action', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/starter-action')>();
  return { ...actual, afterStarterChange: (...a: unknown[]) => mockAfter(...a) };
});

import { updateRequestStarterAction } from './update-request-starter';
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
  ({
    starterId: ID,
    label: 'Move from HubSpot',
    text: 'We are moving off HubSpot',
    pin: null,
    approve: false,
    ...overrides,
  }) as Parameters<typeof updateRequestStarterAction>[0];
describe('updateRequestStarterAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });
    expect(await updateRequestStarterAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockRepo).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid id', { starterId: 'x' }],
    ['a blank label', { label: '' }],
    ['a missing approve flag', { approve: undefined }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await updateRequestStarterAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockRepo).not.toHaveBeenCalled();
  });

  it('logs and returns the generic copy when the repository throws', async () => {
    mockRepo.mockRejectedValue(new Error('db down'));
    expect(await updateRequestStarterAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to update a request starter',
      expect.objectContaining({ actorUserId: 'staff-1', error: 'db down' })
    );
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it.each([
    [false, 'updated', 'Saved'],
    [true, 'approved', 'Approved'],
  ])('on a change (approve=%s) audits as %s and says %s', async (approve, change, verb) => {
    mockRepo.mockResolvedValue({ outcome: 'changed', row: ROW });

    expect(await updateRequestStarterAction(input({ approve }))).toEqual({
      success: true,
      message: `${verb} “Move from HubSpot”.`,
    });
    expect(mockRepo).toHaveBeenCalledWith(
      expect.objectContaining({ starterId: ID, approve, actorUserId: 'staff-1' })
    );
    expect(mockAfter).toHaveBeenCalledWith({ change, starterId: ID, actorUserId: 'staff-1' });
  });

  it('says nothing changed without side effects', async () => {
    mockRepo.mockResolvedValue({ outcome: 'unchanged', row: ROW });
    expect(await updateRequestStarterAction(input())).toEqual({
      success: true,
      message: "Nothing changed — that's already how it is.",
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it.each([['not_found'], ['invalid_status']])('maps %s to the stale refusal', async (outcome) => {
    mockRepo.mockResolvedValue({ outcome });
    expect(await updateRequestStarterAction(input())).toMatchObject({
      success: false,
      code: 'stale',
    });
  });

  it('maps label_taken to a coded refusal', async () => {
    mockRepo.mockResolvedValue({ outcome: 'label_taken' });
    expect(await updateRequestStarterAction(input())).toMatchObject({
      success: false,
      code: 'label_taken',
    });
  });
});
