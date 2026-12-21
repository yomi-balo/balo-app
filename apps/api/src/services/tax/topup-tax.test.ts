import { describe, it, expect, beforeEach, vi } from 'vitest';

const {
  mockCompanyFindById,
  mockBillingFindByCompanyId,
  mockLoadConfig,
  mockFindByKey,
  mockPinOnce,
  mockRaiseAdminAlert,
  mockLog,
} = vi.hoisted(() => ({
  mockCompanyFindById: vi.fn(),
  mockBillingFindByCompanyId: vi.fn(),
  mockLoadConfig: vi.fn(),
  mockFindByKey: vi.fn(),
  mockPinOnce: vi.fn(),
  mockRaiseAdminAlert: vi.fn(),
  mockLog: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@balo/shared/logging', () => ({ createLogger: () => mockLog }));
vi.mock('@balo/db', () => ({
  companiesRepository: { findById: mockCompanyFindById },
  companyBillingRepository: { findByCompanyId: mockBillingFindByCompanyId },
  billingConfigRepository: { loadConfig: mockLoadConfig },
  topupTaxPinsRepository: { findByKey: mockFindByKey, pinOnce: mockPinOnce },
}));
vi.mock('../admin-alerts/raise.js', () => ({ raiseAdminAlert: mockRaiseAdminAlert }));

import type { TopupTaxPin } from '@balo/shared/tax';
import { pinTopupTax, raiseTopupNoTaxRuleAlert, resolveTopupTax } from './topup-tax.js';

const AU_ENTITY = { id: 'entity_au', code: 'AU', status: 'active' };

/** AU entity routing AU + the rest of the world, with a 10% GST rule for domestic clients. */
const CONFIG = {
  entities: [AU_ENTITY],
  routing: [
    { region: 'AU', billingEntityCode: 'AU' },
    { region: 'ROW', billingEntityCode: 'AU' },
  ],
  rules: [
    {
      id: 'rule_gst',
      billingEntityCode: 'AU',
      clientScope: 'domestic',
      taxIdCondition: 'any',
      taxLabel: 'GST',
      rateBps: 1000,
      invoiceNote: null,
      enabled: true,
    },
    {
      id: 'rule_foreign',
      billingEntityCode: 'AU',
      clientScope: 'foreign',
      taxIdCondition: 'any',
      taxLabel: 'No GST',
      rateBps: 0,
      invoiceNote: null,
      enabled: true,
    },
  ],
};

const GST_PIN: TopupTaxPin = {
  kind: 'rule',
  creditMinor: 200_000,
  taxMinor: 20_000,
  rateBps: 1000,
  taxLabel: 'GST',
  taxRuleId: 'rule_gst',
  billingEntityId: 'entity_au',
  billingEntityCode: 'AU',
};

const NO_RULE_PIN: TopupTaxPin = {
  kind: 'no_rule',
  creditMinor: 30_000,
  taxMinor: 0,
  reason: 'no_matching_rule',
  billingEntityCode: 'AU',
};

beforeEach(() => {
  vi.clearAllMocks();
  mockCompanyFindById.mockResolvedValue({ id: 'company_1', countryCode: 'AU' });
  mockBillingFindByCompanyId.mockResolvedValue(undefined);
  mockLoadConfig.mockResolvedValue(CONFIG);
  mockFindByKey.mockResolvedValue(undefined);
  mockRaiseAdminAlert.mockResolvedValue(undefined);
});

describe('resolveTopupTax', () => {
  it('charges GST on the credit for an Australian company', async () => {
    const pin = await resolveTopupTax({ companyId: 'company_1', creditMinor: 200_000 });

    expect(pin).toEqual({
      kind: 'rule',
      creditMinor: 200_000,
      taxMinor: 20_000,
      rateBps: 1000,
      taxLabel: 'GST',
      taxRuleId: 'rule_gst',
      billingEntityId: 'entity_au',
      billingEntityCode: 'AU',
    });
  });

  it('reads the company, its billing details and the config once each', async () => {
    await resolveTopupTax({ companyId: 'company_1', creditMinor: 200_000 });

    expect(mockCompanyFindById).toHaveBeenCalledTimes(1);
    expect(mockBillingFindByCompanyId).toHaveBeenCalledTimes(1);
    expect(mockLoadConfig).toHaveBeenCalledTimes(1);
  });

  it('taxes a company with no country as Australian', async () => {
    mockCompanyFindById.mockResolvedValue({ id: 'company_1', countryCode: null });

    const pin = await resolveTopupTax({ companyId: 'company_1', creditMinor: 100_000 });

    expect(pin).toMatchObject({ kind: 'rule', taxMinor: 10_000 });
  });

  it('prefers the billing-details country over the company country', async () => {
    mockCompanyFindById.mockResolvedValue({ id: 'company_1', countryCode: 'AU' });
    mockBillingFindByCompanyId.mockResolvedValue({ countryCode: 'NZ', taxId: null });

    const pin = await resolveTopupTax({ companyId: 'company_1', creditMinor: 100_000 });

    // NZ is foreign to Balo AU: the 0% rule applies — a rule is recorded, no tax is charged.
    expect(pin).toMatchObject({ kind: 'rule', taxMinor: 0, rateBps: 0, taxRuleId: 'rule_foreign' });
  });

  it('returns a no-rule pin when no rule covers the company', async () => {
    mockLoadConfig.mockResolvedValue({ ...CONFIG, rules: [] });

    const pin = await resolveTopupTax({ companyId: 'company_1', creditMinor: 100_000 });

    expect(pin).toMatchObject({ kind: 'no_rule', taxMinor: 0, reason: 'no_matching_rule' });
  });

  it('throws when the company does not exist — a charge never proceeds on a degraded answer', async () => {
    mockCompanyFindById.mockResolvedValue(undefined);

    await expect(resolveTopupTax({ companyId: 'company_1', creditMinor: 100_000 })).rejects.toThrow(
      /Company company_1 not found/
    );
  });

  it('propagates a config read failure', async () => {
    mockLoadConfig.mockRejectedValue(new Error('db down'));

    await expect(resolveTopupTax({ companyId: 'company_1', creditMinor: 100_000 })).rejects.toThrow(
      'db down'
    );
  });
});

describe('pinTopupTax', () => {
  const input = {
    idempotencyKey: 'purchase:wallet_1:new_card:req_1',
    walletId: 'wallet_1',
    companyId: 'company_1',
    creditMinor: 200_000,
    persistNoRule: false,
  };

  it('returns the pin written first and never re-resolves on a replay', async () => {
    mockFindByKey.mockResolvedValue({ walletId: 'wallet_1', pin: GST_PIN });

    const result = await pinTopupTax(input);

    expect(result).toEqual({ pin: GST_PIN, created: false });
    expect(mockLoadConfig).not.toHaveBeenCalled();
    expect(mockPinOnce).not.toHaveBeenCalled();
  });

  it('rejects a key already pinned for another wallet', async () => {
    mockFindByKey.mockResolvedValue({ walletId: 'wallet_other', pin: GST_PIN });

    await expect(pinTopupTax(input)).rejects.toThrow(/another wallet/);
  });

  it('resolves, pins and reports created for a new key', async () => {
    mockPinOnce.mockResolvedValue({ pin: GST_PIN, created: true });

    const result = await pinTopupTax(input);

    expect(result).toEqual({ pin: GST_PIN, created: true });
    expect(mockPinOnce).toHaveBeenCalledWith(
      {
        idempotencyKey: input.idempotencyKey,
        walletId: 'wallet_1',
        pin: expect.objectContaining({ kind: 'rule', taxMinor: 20_000 }),
      },
      undefined
    );
    expect(mockLog.info).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'rule', taxMinor: 20_000 }),
      'Pinned top-up tax'
    );
  });

  it('hands the caller transaction to both repository calls', async () => {
    const tx = { tx: true } as unknown as Parameters<typeof pinTopupTax>[1];
    mockPinOnce.mockResolvedValue({ pin: GST_PIN, created: true });

    await pinTopupTax(input, tx);

    expect(mockFindByKey).toHaveBeenCalledWith(input.idempotencyKey, tx);
    expect(mockPinOnce).toHaveBeenCalledWith(expect.anything(), tx);
  });

  it('does not log when a racing writer got there first', async () => {
    mockPinOnce.mockResolvedValue({ pin: GST_PIN, created: false });

    const result = await pinTopupTax(input);

    expect(result).toEqual({ pin: GST_PIN, created: false });
    expect(mockLog.info).not.toHaveBeenCalled();
  });

  it('REFUSES a no-rule outcome without writing anything when persistNoRule is false', async () => {
    mockLoadConfig.mockResolvedValue({ ...CONFIG, rules: [] });

    const result = await pinTopupTax(input);

    expect(result).toEqual({ refused: 'no_matching_rule' });
    expect(mockPinOnce).not.toHaveBeenCalled();
  });

  it('pins a no-rule outcome when persistNoRule is true (off-session charges proceed without tax)', async () => {
    mockLoadConfig.mockResolvedValue({ ...CONFIG, rules: [] });
    mockPinOnce.mockResolvedValue({ pin: NO_RULE_PIN, created: true });

    const result = await pinTopupTax({ ...input, persistNoRule: true });

    expect(result).toEqual({ pin: NO_RULE_PIN, created: true });
    expect(mockPinOnce).toHaveBeenCalledWith(
      expect.objectContaining({ pin: expect.objectContaining({ kind: 'no_rule' }) }),
      undefined
    );
  });
});

describe('raiseTopupNoTaxRuleAlert', () => {
  it('raises topup.no_tax_rule on the company, with no fee data in the facts', async () => {
    await raiseTopupNoTaxRuleAlert({
      companyId: 'company_1',
      walletId: 'wallet_1',
      chargeKind: 'auto_topup',
      pin: { ...NO_RULE_PIN, kind: 'no_rule' },
    });

    expect(mockRaiseAdminAlert).toHaveBeenCalledTimes(1);
    const [alert] = mockRaiseAdminAlert.mock.calls[0] as [
      {
        kind: string;
        entityType: string;
        entityId: string;
        detail: { title: string; evidence: string; facts: [string, string][] };
      },
    ];
    expect(alert.kind).toBe('topup.no_tax_rule');
    expect(alert.entityType).toBe('company');
    expect(alert.entityId).toBe('company_1');
    expect(alert.detail.title).toBe('Top-up is being charged without tax — no tax rule applies');
    expect(alert.detail.evidence).toContain(
      'auto-topup charge of A$300.00 is being charged with no tax'
    );
    expect(alert.detail.evidence).not.toContain('went through');
    expect(alert.detail.facts).toEqual([
      ['Wallet', 'wallet_1'],
      ['Charge', 'auto_topup'],
      ['Credit', 'A$300.00'],
      ['Reason', 'no_matching_rule'],
    ]);
    expect(mockLog.warn).toHaveBeenCalled();
  });

  it('names an end-of-call settlement charge', async () => {
    await raiseTopupNoTaxRuleAlert({
      companyId: 'company_1',
      walletId: 'wallet_1',
      chargeKind: 'overdraft_settlement',
      pin: { ...NO_RULE_PIN, kind: 'no_rule' },
    });

    const [alert] = mockRaiseAdminAlert.mock.calls[0] as [{ detail: { evidence: string } }];
    expect(alert.detail.evidence).toContain('overdraft-settlement charge');
  });
});
