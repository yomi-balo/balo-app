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
  requestStartersRepository: { create: (...a: unknown[]) => mockRepo(...a) },
}));
vi.mock('./_shared/require-request-starters-manager', () => ({
  requireRequestStartersManager: () => mockRequireManager(),
}));
vi.mock('@/lib/logging', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('./_shared/starter-action', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/starter-action')>();
  return { ...actual, afterStarterChange: (...a: unknown[]) => mockAfter(...a) };
});

import { createRequestStarterAction } from './create-request-starter';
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
    label: '  Get ready for renewal ',
    text: 'Our contract renews soon. Before then we want to',
    pin: { startDate: '2027-01-05', endDate: '2027-02-15' },
    ...overrides,
  }) as Parameters<typeof createRequestStarterAction>[0];
describe('createRequestStarterAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });
    expect(await createRequestStarterAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockRepo).not.toHaveBeenCalled();
  });

  it.each([
    ['a blank label', { label: '   ' }],
    ['an over-long label', { label: 'x'.repeat(41) }],
    ['an over-long text', { text: 'x'.repeat(301) }],
    ['a reversed pin', { pin: { startDate: '2027-03-01', endDate: '2027-02-15' } }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await createRequestStarterAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockRepo).not.toHaveBeenCalled();
  });

  it('logs and returns the generic copy when the repository throws', async () => {
    mockRepo.mockRejectedValue(new Error('db down'));
    expect(await createRequestStarterAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to create a request starter',
      expect.objectContaining({ actorUserId: 'staff-1', error: 'db down' })
    );
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('creates on the Salesforce vertical with trimmed input and the actor', async () => {
    mockRepo.mockResolvedValue({ outcome: 'created', row: ROW });

    expect(await createRequestStarterAction(input())).toEqual({
      success: true,
      message: 'Added “Move from HubSpot”.',
    });
    expect(mockRepo).toHaveBeenCalledWith({
      verticalId: 'v1',
      label: 'Get ready for renewal',
      text: 'Our contract renews soon. Before then we want to',
      pin: { startDate: '2027-01-05', endDate: '2027-02-15' },
      actorUserId: 'staff-1',
    });
    expect(mockAfter).toHaveBeenCalledWith({
      change: 'created',
      starterId: ID,
      actorUserId: 'staff-1',
    });
  });

  it('accepts no pin', async () => {
    mockRepo.mockResolvedValue({ outcome: 'created', row: ROW });
    await createRequestStarterAction(input({ pin: null }));
    expect(mockRepo).toHaveBeenCalledWith(expect.objectContaining({ pin: null }));
  });

  it('maps label_taken to a coded refusal', async () => {
    mockRepo.mockResolvedValue({ outcome: 'label_taken' });
    expect(await createRequestStarterAction(input())).toMatchObject({
      success: false,
      code: 'label_taken',
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('reports a failed vertical lookup as a save failure', async () => {
    mockVertical.mockRejectedValue(new Error('no vertical'));
    expect(await createRequestStarterAction(input())).toMatchObject({ success: false });
    expect(mockRepo).not.toHaveBeenCalled();
  });
});
