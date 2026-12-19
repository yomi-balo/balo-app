import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequireManager, mockSetEnabled, mockAfter } = vi.hoisted(() => ({
  mockRequireManager: vi.fn(),
  mockSetEnabled: vi.fn(),
  mockAfter: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  billingConfigRepository: { setRuleEnabled: (...a: unknown[]) => mockSetEnabled(...a) },
}));
vi.mock('./_shared/require-billing-config-manager', () => ({
  requireBillingConfigManager: () => mockRequireManager(),
}));
vi.mock('@/lib/logging', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('./_shared/tax-config-action', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/tax-config-action')>();
  return { ...actual, afterBillingConfigChange: (...a: unknown[]) => mockAfter(...a) };
});

import { setTaxRuleEnabledAction } from './set-tax-rule-enabled';
import { log } from '@/lib/logging';

const RULE_ID = '11111111-1111-4111-8111-111111111111';
const STAFF = { id: 'staff-1', platformRole: 'super_admin' };

const RULE = {
  id: RULE_ID,
  billingEntityId: '22222222-2222-4222-8222-222222222222',
  billingEntityCode: 'IE',
  clientScope: 'eu_other',
  taxIdCondition: 'valid',
  taxLabel: 'None',
  rateBps: 0,
  invoiceNote: null,
  enabled: true,
};

const input = (overrides: Record<string, unknown> = {}) =>
  ({ ruleId: RULE_ID, enabled: false, reason: 'Paused', ...overrides }) as Parameters<
    typeof setTaxRuleEnabledAction
  >[0];

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireManager.mockResolvedValue({ ok: true, user: STAFF });
});

describe('setTaxRuleEnabledAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await setTaxRuleEnabledAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockSetEnabled).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid rule', { ruleId: 'x' }],
    ['a non-boolean flag', { enabled: 'yes' }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await setTaxRuleEnabledAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockSetEnabled).not.toHaveBeenCalled();
  });

  it('asks for a reason when it is blank', async () => {
    expect(await setTaxRuleEnabledAction(input({ reason: '' }))).toEqual({
      success: false,
      error: 'Add a reason so the audit log shows why this changed.',
      field: 'reason',
    });
    expect(mockSetEnabled).not.toHaveBeenCalled();
  });

  it('switches a rule off, tracks rule_disabled and says the rule is off', async () => {
    mockSetEnabled.mockResolvedValue({
      outcome: 'changed',
      before: RULE,
      after: { ...RULE, enabled: false },
    });

    const result = await setTaxRuleEnabledAction(input());

    expect(mockSetEnabled).toHaveBeenCalledWith({
      ruleId: RULE_ID,
      enabled: false,
      actorUserId: 'staff-1',
      reason: 'Paused',
    });
    expect(mockAfter).toHaveBeenCalledWith({
      change: 'rule_disabled',
      billingEntityCode: 'IE',
      actorUserId: 'staff-1',
      subjectId: RULE_ID,
    });
    expect(result).toEqual({
      success: true,
      message: 'Saved. Other EU, with a valid VAT number billed by Balo IE: rule off.',
    });
  });

  it('switches a rule on and tracks rule_enabled', async () => {
    mockSetEnabled.mockResolvedValue({
      outcome: 'changed',
      before: { ...RULE, enabled: false },
      after: RULE,
    });

    const result = await setTaxRuleEnabledAction(input({ enabled: true }));

    expect(mockAfter).toHaveBeenCalledWith(expect.objectContaining({ change: 'rule_enabled' }));
    expect(result).toEqual({
      success: true,
      message: 'Saved. Other EU, with a valid VAT number billed by Balo IE: No tax.',
    });
  });

  it('reports unchanged with no side effects', async () => {
    mockSetEnabled.mockResolvedValue({ outcome: 'unchanged', rule: RULE });

    expect(await setTaxRuleEnabledAction(input())).toEqual({
      success: true,
      message: "Nothing changed — that's already the current setting.",
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('returns not_found when the rule is gone', async () => {
    mockSetEnabled.mockResolvedValue({ outcome: 'not_found' });

    expect(await setTaxRuleEnabledAction(input())).toMatchObject({
      success: false,
      code: 'not_found',
    });
  });

  it('logs and returns the generic failure when the repository throws', async () => {
    mockSetEnabled.mockRejectedValue(new Error('db down'));

    expect(await setTaxRuleEnabledAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to switch a tax rule on or off',
      expect.objectContaining({ ruleId: RULE_ID, error: 'db down' })
    );
  });
});
