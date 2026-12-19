import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequireManager, mockUpdate, mockAfter } = vi.hoisted(() => ({
  mockRequireManager: vi.fn(),
  mockUpdate: vi.fn(),
  mockAfter: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  billingConfigRepository: { updateEntityDetails: (...a: unknown[]) => mockUpdate(...a) },
}));
vi.mock('./_shared/require-billing-config-manager', () => ({
  requireBillingConfigManager: () => mockRequireManager(),
}));
vi.mock('@/lib/logging', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('./_shared/tax-config-action', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/tax-config-action')>();
  return { ...actual, afterBillingConfigChange: (...a: unknown[]) => mockAfter(...a) };
});

import { updateBillingEntityAction } from './update-billing-entity';
import { log } from '@/lib/logging';

const ENTITY_ID = '11111111-1111-4111-8111-111111111111';
const STAFF = { id: 'staff-1', platformRole: 'super_admin' };

const ENTITY = {
  id: ENTITY_ID,
  code: 'IE',
  displayName: 'Balo IE',
  legalName: 'Balo Ireland Ltd',
  taxNumber: 'IE 1234567TA',
  address: '1 Sample Street, Dublin',
  countryCode: 'IE',
  invoiceCurrency: 'EUR',
  status: 'inactive',
  activatedAt: null,
  activatedByUserId: null,
};

const input = (overrides: Record<string, unknown> = {}) =>
  ({
    entityId: ENTITY_ID,
    legalName: ' Balo Ireland Ltd ',
    taxNumber: 'IE 1234567TA',
    address: '1 Sample Street, Dublin',
    invoiceCurrency: 'EUR',
    reason: 'Registered',
    ...overrides,
  }) as Parameters<typeof updateBillingEntityAction>[0];

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireManager.mockResolvedValue({ ok: true, user: STAFF });
});

describe('updateBillingEntityAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await updateBillingEntityAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid entity', { entityId: 'x' }],
    ['an unsupported currency', { invoiceCurrency: 'USD' }],
    ['an over-long address', { address: 'x'.repeat(501) }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await updateBillingEntityAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('asks for a reason when it is blank', async () => {
    expect(await updateBillingEntityAction(input({ reason: '' }))).toMatchObject({
      success: false,
      field: 'reason',
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['legalName', { legalName: ' ' }, "Add the company's legal name."],
    ['taxNumber', { taxNumber: '' }, 'Add the tax number.'],
    ['address', { address: '  ' }, 'Add the registered address.'],
  ])('refuses a blank %s', async (field, overrides, error) => {
    expect(await updateBillingEntityAction(input(overrides))).toEqual({
      success: false,
      error,
      field,
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('saves trimmed details and runs side effects', async () => {
    mockUpdate.mockResolvedValue({ outcome: 'updated', before: ENTITY, after: ENTITY });

    const result = await updateBillingEntityAction(input());

    expect(mockUpdate).toHaveBeenCalledWith({
      entityId: ENTITY_ID,
      legalName: 'Balo Ireland Ltd',
      taxNumber: 'IE 1234567TA',
      address: '1 Sample Street, Dublin',
      invoiceCurrency: 'EUR',
      actorUserId: 'staff-1',
      reason: 'Registered',
    });
    expect(mockAfter).toHaveBeenCalledWith({
      change: 'entity_updated',
      billingEntityCode: 'IE',
      actorUserId: 'staff-1',
      subjectId: ENTITY_ID,
    });
    expect(result).toEqual({ success: true, message: 'Balo IE details saved.' });
  });

  it('reports unchanged with no side effects', async () => {
    mockUpdate.mockResolvedValue({ outcome: 'unchanged', entity: ENTITY });

    expect(await updateBillingEntityAction(input())).toEqual({
      success: true,
      message: "Nothing changed — that's already the current setting.",
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('returns not_found when the company is gone', async () => {
    mockUpdate.mockResolvedValue({ outcome: 'not_found' });

    expect(await updateBillingEntityAction(input())).toMatchObject({
      success: false,
      code: 'not_found',
    });
  });

  it('logs and returns the generic failure when the repository throws', async () => {
    mockUpdate.mockRejectedValue(new Error('db down'));

    expect(await updateBillingEntityAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to update billing company details',
      expect.objectContaining({ entityId: ENTITY_ID, error: 'db down' })
    );
  });
});
