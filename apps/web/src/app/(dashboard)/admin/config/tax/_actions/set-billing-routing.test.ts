import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequireManager, mockSetRouting, mockAfter } = vi.hoisted(() => ({
  mockRequireManager: vi.fn(),
  mockSetRouting: vi.fn(),
  mockAfter: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  billingConfigRepository: { setRouting: (...a: unknown[]) => mockSetRouting(...a) },
}));
vi.mock('./_shared/require-billing-config-manager', () => ({
  requireBillingConfigManager: () => mockRequireManager(),
}));
vi.mock('@/lib/logging', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('./_shared/tax-config-action', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/tax-config-action')>();
  return { ...actual, afterBillingConfigChange: (...a: unknown[]) => mockAfter(...a) };
});

import { setBillingRoutingAction } from './set-billing-routing';
import { log } from '@/lib/logging';

const STAFF = { id: 'staff-1', platformRole: 'super_admin' };

const input = (overrides: Record<string, unknown> = {}) =>
  ({
    region: 'EU',
    billingEntityCode: 'IE',
    reason: 'Irish entity live',
    ...overrides,
  }) as Parameters<typeof setBillingRoutingAction>[0];

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireManager.mockResolvedValue({ ok: true, user: STAFF });
});

describe('setBillingRoutingAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await setBillingRoutingAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockSetRouting).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown region', { region: 'MARS' }],
    ['an unknown company', { billingEntityCode: 'US' }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await setBillingRoutingAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockSetRouting).not.toHaveBeenCalled();
  });

  it('asks for a reason when it is blank', async () => {
    expect(await setBillingRoutingAction(input({ reason: ' ' }))).toMatchObject({
      success: false,
      field: 'reason',
    });
    expect(mockSetRouting).not.toHaveBeenCalled();
  });

  it('changes a route, tracks the new company and says so', async () => {
    mockSetRouting.mockResolvedValue({
      outcome: 'changed',
      routingId: 'routing-eu',
      region: 'EU',
      fromCode: 'AU',
      toCode: 'IE',
    });

    const result = await setBillingRoutingAction(input());

    expect(mockSetRouting).toHaveBeenCalledWith({
      region: 'EU',
      billingEntityCode: 'IE',
      actorUserId: 'staff-1',
      reason: 'Irish entity live',
    });
    expect(mockAfter).toHaveBeenCalledWith({
      change: 'routing_changed',
      billingEntityCode: 'IE',
      actorUserId: 'staff-1',
      subjectId: 'routing-eu',
    });
    expect(result).toEqual({ success: true, message: 'European Union is now billed by Balo IE.' });
  });

  it('explains a locked region', async () => {
    mockSetRouting.mockResolvedValue({ outcome: 'region_locked' });

    expect(await setBillingRoutingAction(input({ region: 'AU', billingEntityCode: 'AU' }))).toEqual(
      {
        success: false,
        error: 'Australia is always billed by Balo AU.',
        code: 'region_locked',
      }
    );
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('explains an inactive company', async () => {
    mockSetRouting.mockResolvedValue({ outcome: 'entity_inactive', billingEntityCode: 'IE' });

    expect(await setBillingRoutingAction(input())).toEqual({
      success: false,
      error: 'Switch on Balo IE before pointing a region to it.',
      code: 'entity_inactive',
    });
  });

  it('reports unchanged with no side effects', async () => {
    mockSetRouting.mockResolvedValue({ outcome: 'unchanged' });

    expect(await setBillingRoutingAction(input())).toEqual({
      success: true,
      message: "Nothing changed — that's already the current setting.",
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('returns not_found when the route is gone', async () => {
    mockSetRouting.mockResolvedValue({ outcome: 'not_found' });

    expect(await setBillingRoutingAction(input())).toMatchObject({
      success: false,
      code: 'not_found',
    });
  });

  it('logs and returns the generic failure when the repository throws', async () => {
    mockSetRouting.mockRejectedValue(new Error('db down'));

    expect(await setBillingRoutingAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to change billing routing',
      expect.objectContaining({ region: 'EU', error: 'db down' })
    );
  });
});
