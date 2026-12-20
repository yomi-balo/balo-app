import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequireManager, mockActivate, mockAfter } = vi.hoisted(() => ({
  mockRequireManager: vi.fn(),
  mockActivate: vi.fn(),
  mockAfter: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  billingConfigRepository: { activateEntity: (...a: unknown[]) => mockActivate(...a) },
}));
vi.mock('./_shared/require-billing-config-manager', () => ({
  requireBillingConfigManager: () => mockRequireManager(),
}));
vi.mock('@/lib/logging', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('./_shared/tax-config-action', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/tax-config-action')>();
  return { ...actual, afterBillingConfigChange: (...a: unknown[]) => mockAfter(...a) };
});

import { activateBillingEntityAction } from './activate-billing-entity';
import { log } from '@/lib/logging';

const ENTITY_ID = '11111111-1111-4111-8111-111111111111';
const STAFF = { id: 'staff-1', platformRole: 'super_admin' };
const ENTITY = { id: ENTITY_ID, code: 'IE', displayName: 'Balo IE', status: 'inactive' };

const input = (overrides: Record<string, unknown> = {}) =>
  ({ entityId: ENTITY_ID, reason: 'VAT registered', ...overrides }) as Parameters<
    typeof activateBillingEntityAction
  >[0];

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireManager.mockResolvedValue({ ok: true, user: STAFF });
});

describe('activateBillingEntityAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await activateBillingEntityAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockActivate).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid entity', { entityId: 'x' }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await activateBillingEntityAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockActivate).not.toHaveBeenCalled();
  });

  it('asks for a reason when it is blank', async () => {
    expect(await activateBillingEntityAction(input({ reason: '  ' }))).toMatchObject({
      success: false,
      field: 'reason',
    });
    expect(mockActivate).not.toHaveBeenCalled();
  });

  it('switches the company on and runs side effects', async () => {
    mockActivate.mockResolvedValue({ outcome: 'activated', entity: ENTITY });

    const result = await activateBillingEntityAction(input());

    expect(mockActivate).toHaveBeenCalledWith({
      entityId: ENTITY_ID,
      actorUserId: 'staff-1',
      reason: 'VAT registered',
    });
    expect(mockAfter).toHaveBeenCalledWith({
      change: 'entity_activated',
      billingEntityCode: 'IE',
      actorUserId: 'staff-1',
      subjectId: ENTITY_ID,
    });
    expect(result).toEqual({
      success: true,
      message: 'Balo IE is on. Point a region to it to start using it.',
    });
  });

  it('treats an already-active company as success with no side effects', async () => {
    mockActivate.mockResolvedValue({ outcome: 'already_active', entity: ENTITY });

    expect(await activateBillingEntityAction(input())).toEqual({
      success: true,
      message: 'Balo IE is already on.',
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('explains an incomplete company', async () => {
    mockActivate.mockResolvedValue({
      outcome: 'incomplete',
      entity: ENTITY,
      blockers: ['legal_name'],
    });

    expect(await activateBillingEntityAction(input())).toEqual({
      success: false,
      error: "Finish Balo IE's details and set a rate on every tax rule before switching it on.",
      code: 'incomplete',
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('returns not_found when the company is gone', async () => {
    mockActivate.mockResolvedValue({ outcome: 'not_found' });

    expect(await activateBillingEntityAction(input())).toMatchObject({
      success: false,
      code: 'not_found',
    });
  });

  it('logs and returns the generic failure when the repository throws', async () => {
    mockActivate.mockRejectedValue(new Error('db down'));

    expect(await activateBillingEntityAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to switch on a billing company',
      expect.objectContaining({ entityId: ENTITY_ID, error: 'db down' })
    );
  });
});
