import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequireManager, mockUpdateRule, mockAfter } = vi.hoisted(() => ({
  mockRequireManager: vi.fn(),
  mockUpdateRule: vi.fn(),
  mockAfter: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  billingConfigRepository: { updateRule: (...a: unknown[]) => mockUpdateRule(...a) },
}));
vi.mock('./_shared/require-billing-config-manager', () => ({
  requireBillingConfigManager: () => mockRequireManager(),
}));
vi.mock('@/lib/logging', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('./_shared/tax-config-action', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_shared/tax-config-action')>();
  return { ...actual, afterBillingConfigChange: (...a: unknown[]) => mockAfter(...a) };
});

import { updateTaxRuleAction } from './update-tax-rule';
import { log } from '@/lib/logging';

const RULE_ID = '11111111-1111-4111-8111-111111111111';
const STAFF = { id: 'staff-1', platformRole: 'super_admin' };

const RULE_AFTER = {
  id: RULE_ID,
  billingEntityId: '22222222-2222-4222-8222-222222222222',
  billingEntityCode: 'AU',
  clientScope: 'domestic',
  taxIdCondition: 'any',
  taxLabel: 'GST',
  rateBps: 1000,
  invoiceNote: null,
  enabled: true,
};

const input = (overrides: Record<string, unknown> = {}) =>
  ({
    ruleId: RULE_ID,
    taxLabel: 'GST',
    ratePercent: '10',
    invoiceNote: '',
    reason: 'Law changed',
    ...overrides,
  }) as Parameters<typeof updateTaxRuleAction>[0];

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireManager.mockResolvedValue({ ok: true, user: STAFF });
});

describe('updateTaxRuleAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await updateTaxRuleAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockUpdateRule).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid rule', { ruleId: 'x' }],
    ['an over-long label', { taxLabel: 'x'.repeat(41) }],
    ['an over-long note', { invoiceNote: 'x'.repeat(201) }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without writing', async (_label, overrides) => {
    expect(await updateTaxRuleAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockUpdateRule).not.toHaveBeenCalled();
  });

  it('asks for a reason when it is blank', async () => {
    expect(await updateTaxRuleAction(input({ reason: '   ' }))).toEqual({
      success: false,
      error: 'Add a reason so the audit log shows why this changed.',
      field: 'reason',
    });
    expect(mockUpdateRule).not.toHaveBeenCalled();
  });

  it('refuses a rate it cannot parse', async () => {
    expect(await updateTaxRuleAction(input({ ratePercent: '10.005' }))).toEqual({
      success: false,
      error: 'Enter a rate from 0 to 100, with up to two decimals.',
      field: 'ratePercent',
    });
    expect(mockUpdateRule).not.toHaveBeenCalled();
  });

  it('refuses a positive rate with a blank label', async () => {
    expect(await updateTaxRuleAction(input({ taxLabel: '  ' }))).toEqual({
      success: false,
      error: 'Name the tax, for example GST or VAT.',
      field: 'taxLabel',
    });
  });

  it('accepts a zero rate with a blank label and stores a blank note as null', async () => {
    mockUpdateRule.mockResolvedValue({
      outcome: 'updated',
      before: RULE_AFTER,
      after: { ...RULE_AFTER, taxLabel: '', rateBps: 0 },
    });

    const result = await updateTaxRuleAction(input({ taxLabel: '', ratePercent: '0' }));

    expect(mockUpdateRule).toHaveBeenCalledWith({
      ruleId: RULE_ID,
      taxLabel: '',
      rateBps: 0,
      invoiceNote: null,
      actorUserId: 'staff-1',
      reason: 'Law changed',
    });
    expect(result).toEqual({
      success: true,
      message: 'Saved. Clients in Australia billed by Balo AU: No tax.',
    });
  });

  it('saves a rule, runs side effects and words the status line', async () => {
    mockUpdateRule.mockResolvedValue({ outcome: 'updated', before: RULE_AFTER, after: RULE_AFTER });

    const result = await updateTaxRuleAction(input({ invoiceNote: ' Note ' }));

    expect(mockUpdateRule).toHaveBeenCalledWith(expect.objectContaining({ invoiceNote: 'Note' }));
    expect(mockAfter).toHaveBeenCalledWith({
      change: 'rule_updated',
      billingEntityCode: 'AU',
      actorUserId: 'staff-1',
      subjectId: RULE_ID,
    });
    expect(result).toEqual({
      success: true,
      message: 'Saved. Clients in Australia billed by Balo AU: GST 10%.',
    });
  });

  it('reports an unchanged rule as a success with no side effects', async () => {
    mockUpdateRule.mockResolvedValue({ outcome: 'unchanged', rule: RULE_AFTER });

    expect(await updateTaxRuleAction(input())).toEqual({
      success: true,
      message: "Nothing changed — that's already the current setting.",
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('returns not_found when the rule is gone', async () => {
    mockUpdateRule.mockResolvedValue({ outcome: 'not_found' });

    expect(await updateTaxRuleAction(input())).toEqual({
      success: false,
      error: 'That setting changed while you were looking. Refresh and try again.',
      code: 'not_found',
    });
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('logs and returns the generic failure when the repository throws', async () => {
    mockUpdateRule.mockRejectedValue(new Error('db down'));

    expect(await updateTaxRuleAction(input())).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to update tax rule',
      expect.objectContaining({ ruleId: RULE_ID, error: 'db down' })
    );
    expect(mockAfter).not.toHaveBeenCalled();
  });
});
