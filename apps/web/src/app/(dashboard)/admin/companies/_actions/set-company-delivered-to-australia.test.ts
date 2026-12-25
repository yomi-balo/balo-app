import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequireManager, mockSetFlag, mockAfter } = vi.hoisted(() => ({
  mockRequireManager: vi.fn(),
  mockSetFlag: vi.fn(),
  mockAfter: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  companiesRepository: { setDeliveredToAustralia: (...a: unknown[]) => mockSetFlag(...a) },
}));
vi.mock('./_shared/require-company-details-manager', () => ({
  requireCompanyDetailsManager: (...a: unknown[]) => mockRequireManager(...a),
}));
vi.mock('@/lib/logging', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('./_shared/company-details-action', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/company-details-action')>();
  return { ...actual, afterCompanyDetailsChange: (...a: unknown[]) => mockAfter(...a) };
});

import { PLATFORM_CAPABILITIES } from '@balo/shared/authz';
import { setCompanyDeliveredToAustraliaAction } from './set-company-delivered-to-australia';
import { log } from '@/lib/logging';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const STAFF = { id: 'staff-1', platformRole: 'admin' };

const input = (overrides: Record<string, unknown> = {}) =>
  ({
    companyId: COMPANY_ID,
    deliveredToAustralia: true,
    reason: 'All work is for the Sydney team',
    ...overrides,
  }) as Parameters<typeof setCompanyDeliveredToAustraliaAction>[0];

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireManager.mockResolvedValue({ ok: true, user: STAFF });
});

describe('setCompanyDeliveredToAustraliaAction', () => {
  it('asks for the kickoff-gate capability and denies before parsing', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await setCompanyDeliveredToAustraliaAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockRequireManager).toHaveBeenCalledWith(PLATFORM_CAPABILITIES.MANAGE_ANY_KICKOFF_GATE);
    expect(mockSetFlag).not.toHaveBeenCalled();
  });

  it.each([
    ['a blank reason', '   ', 'Add a reason so the audit log shows why this changed.'],
    ['an over-long reason', 'x'.repeat(501), 'Keep the reason under 500 characters.'],
  ])('marks the reason field for %s', async (_label, reason, error) => {
    expect(await setCompanyDeliveredToAustraliaAction(input({ reason }))).toEqual({
      success: false,
      error,
      field: 'reason',
    });
    expect(mockSetFlag).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid company', { companyId: 'x' }],
    ['a non-boolean flag', { deliveredToAustralia: 'yes' }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await setCompanyDeliveredToAustraliaAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockSetFlag).not.toHaveBeenCalled();
  });

  it('sets the flag and runs side effects', async () => {
    mockSetFlag.mockResolvedValue({
      outcome: 'changed',
      companyName: 'Acme',
      deliveredToAustralia: true,
    });

    const result = await setCompanyDeliveredToAustraliaAction(input());

    expect(mockSetFlag).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      deliveredToAustralia: true,
      actorUserId: 'staff-1',
      reason: 'All work is for the Sydney team',
    });
    expect(mockAfter).toHaveBeenCalledWith({
      kind: 'delivered_to_australia',
      actorUserId: 'staff-1',
      companyId: COMPANY_ID,
      deliveredToAustralia: true,
    });
    expect(result).toEqual({
      success: true,
      message: "Acme: team in Australia set. Projects whose tax hasn't locked yet will add GST.",
    });
  });

  it('says open projects follow their own setting when the flag is removed', async () => {
    mockSetFlag.mockResolvedValue({
      outcome: 'changed',
      companyName: 'Acme',
      deliveredToAustralia: false,
    });

    expect(
      await setCompanyDeliveredToAustraliaAction(input({ deliveredToAustralia: false }))
    ).toEqual({
      success: true,
      message:
        "Acme: team in Australia removed. Projects whose tax hasn't locked yet follow their own setting.",
    });
  });

  it('reports an unchanged value as success with no side effects', async () => {
    mockSetFlag.mockResolvedValue({
      outcome: 'unchanged',
      companyName: 'Acme',
      deliveredToAustralia: true,
    });

    expect(await setCompanyDeliveredToAustraliaAction(input())).toEqual({
      success: true,
      message: "Nothing changed — that's already set for Acme.",
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('maps a missing company to not_found', async () => {
    mockSetFlag.mockResolvedValue({ outcome: 'company_not_found' });

    expect(await setCompanyDeliveredToAustraliaAction(input())).toMatchObject({
      success: false,
      code: 'not_found',
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('logs and reports a failed save when the repository throws', async () => {
    mockSetFlag.mockRejectedValue(new Error('db down'));

    expect(await setCompanyDeliveredToAustraliaAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to set the company team-in-Australia flag',
      expect.objectContaining({ companyId: COMPANY_ID, actorUserId: 'staff-1', error: 'db down' })
    );
  });
});
