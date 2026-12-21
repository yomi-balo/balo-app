import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { TaxResolution } from '@balo/shared/tax';

const { findById, findByCompanyId, resolveForClient } = vi.hoisted(() => ({
  findById: vi.fn(),
  findByCompanyId: vi.fn(),
  resolveForClient: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  companiesRepository: { findById },
  companyBillingRepository: { findByCompanyId },
}));
vi.mock('./tax-service', () => ({ taxService: { resolveForClient } }));

import { log } from '@/lib/logging';
import { resolveTopupTaxPreview } from './topup-tax-preview';

const COMPANY_ID = 'company-1';

function rule(rateBps: number): TaxResolution {
  return {
    outcome: 'rule',
    billingEntityCode: 'AU',
    clientScope: 'domestic',
    ruleId: 'r1',
    label: 'GST',
    rateBps,
    note: null,
    taxabilityReason: 'standard_rated',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  findById.mockResolvedValue({ id: COMPANY_ID, countryCode: 'AU' });
  findByCompanyId.mockResolvedValue(undefined);
  resolveForClient.mockResolvedValue(rule(1000));
});

describe('resolveTopupTaxPreview', () => {
  it('applies when the rule carries a rate', async () => {
    await expect(resolveTopupTaxPreview(COMPANY_ID)).resolves.toEqual({
      state: 'applies',
      rateBps: 1000,
      label: 'GST',
      billingEntityCode: 'AU',
    });
    expect(resolveForClient).toHaveBeenCalledWith({
      clientCountry: 'AU',
      taxIdState: 'missing',
      deliveredToAustralia: false,
    });
  });

  it('is none for a zero-rated rule', async () => {
    resolveForClient.mockResolvedValue(rule(0));
    await expect(resolveTopupTaxPreview(COMPANY_ID)).resolves.toEqual({
      state: 'none',
      billingEntityCode: 'AU',
    });
  });

  it('is blocked when no rule covers the company', async () => {
    resolveForClient.mockResolvedValue({
      outcome: 'no_rule',
      billingEntityCode: null,
      clientScope: null,
      reason: 'no_matching_rule',
    });
    await expect(resolveTopupTaxPreview(COMPANY_ID)).resolves.toEqual({ state: 'blocked' });
  });

  it('prefers the billing country, reads the tax id, and falls back to AU with no country', async () => {
    findByCompanyId.mockResolvedValue({ countryCode: 'fr', taxId: 'FR123' });
    await resolveTopupTaxPreview(COMPANY_ID);
    expect(resolveForClient).toHaveBeenLastCalledWith({
      clientCountry: 'FR',
      taxIdState: 'valid',
      deliveredToAustralia: false,
    });

    findByCompanyId.mockResolvedValue(undefined);
    findById.mockResolvedValue({ id: COMPANY_ID, countryCode: null });
    await resolveTopupTaxPreview(COMPANY_ID);
    expect(resolveForClient).toHaveBeenLastCalledWith({
      clientCountry: 'AU',
      taxIdState: 'missing',
      deliveredToAustralia: false,
    });
  });

  it('is unavailable, and logs, when a read fails', async () => {
    resolveForClient.mockRejectedValue(new Error('db down'));
    await expect(resolveTopupTaxPreview(COMPANY_ID)).resolves.toEqual({ state: 'unavailable' });
    expect(log.error).toHaveBeenCalledWith(
      'Top-up tax preview could not be resolved',
      expect.objectContaining({ companyId: COMPANY_ID, error: 'db down' })
    );
  });
});
