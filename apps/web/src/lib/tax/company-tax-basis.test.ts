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
import { resolveCompanyTaxBasis } from './company-tax-basis';

const COMPANY_ID = 'company-1';

const RULE_10: TaxResolution = {
  outcome: 'rule',
  billingEntityCode: 'AU',
  clientScope: 'domestic',
  ruleId: 'r1',
  label: 'GST',
  rateBps: 1000,
  note: null,
  taxabilityReason: 'standard_rated',
};

function noRule(reason: Extract<TaxResolution, { outcome: 'no_rule' }>['reason']): TaxResolution {
  return { outcome: 'no_rule', billingEntityCode: null, clientScope: null, reason };
}

beforeEach(() => {
  vi.clearAllMocks();
  findById.mockResolvedValue({ id: COMPANY_ID, countryCode: 'AU' });
  findByCompanyId.mockResolvedValue(undefined);
  resolveForClient.mockResolvedValue(RULE_10);
});

describe('resolveCompanyTaxBasis', () => {
  it('is unknown without any country, and never calls the service', async () => {
    findById.mockResolvedValue({ id: COMPANY_ID, countryCode: null });
    await expect(resolveCompanyTaxBasis(COMPANY_ID)).resolves.toEqual({ state: 'unknown' });
    expect(resolveForClient).not.toHaveBeenCalled();
  });

  it('is unknown when the company row is missing and there is no billing row', async () => {
    findById.mockResolvedValue(undefined);
    await expect(resolveCompanyTaxBasis(COMPANY_ID)).resolves.toEqual({ state: 'unknown' });
    expect(resolveForClient).not.toHaveBeenCalled();
  });

  it('treats a malformed stored code as no country', async () => {
    findById.mockResolvedValue({ id: COMPANY_ID, countryCode: '  ' });
    await expect(resolveCompanyTaxBasis(COMPANY_ID)).resolves.toEqual({ state: 'unknown' });
    expect(resolveForClient).not.toHaveBeenCalled();
  });

  it('uses the company country when there are no billing details', async () => {
    await resolveCompanyTaxBasis(COMPANY_ID);
    expect(resolveForClient).toHaveBeenCalledWith({
      clientCountry: 'AU',
      taxIdState: 'missing',
      deliveredToAustralia: false,
    });
  });

  it('passes the delivered-to-Australia flag through to the resolver (BAL-713)', async () => {
    await resolveCompanyTaxBasis(COMPANY_ID, { deliveredToAustralia: true });
    expect(resolveForClient).toHaveBeenCalledWith(
      expect.objectContaining({ deliveredToAustralia: true })
    );
  });

  it('applies the company’s team-in-Australia flag when the caller passes none (BAL-719)', async () => {
    findById.mockResolvedValue({ id: COMPANY_ID, countryCode: 'NZ', deliveredToAustralia: true });
    await expect(resolveCompanyTaxBasis(COMPANY_ID)).resolves.toEqual({
      state: 'applies',
      countryCode: 'NZ',
      label: 'GST',
      rateBps: 1000,
      teamInAustralia: true,
    });
    expect(resolveForClient).toHaveBeenCalledWith(
      expect.objectContaining({ deliveredToAustralia: true })
    );
  });

  it('keeps the company’s flag when the caller passes a false request flag', async () => {
    findById.mockResolvedValue({ id: COMPANY_ID, countryCode: 'NZ', deliveredToAustralia: true });
    await resolveCompanyTaxBasis(COMPANY_ID, { deliveredToAustralia: false });
    expect(resolveForClient).toHaveBeenCalledWith(
      expect.objectContaining({ deliveredToAustralia: true })
    );
  });

  it('does not mark an overseas company billed by its own country’s entity', async () => {
    findById.mockResolvedValue({ id: COMPANY_ID, countryCode: 'NZ', deliveredToAustralia: true });
    resolveForClient.mockResolvedValue({ ...RULE_10, billingEntityCode: 'NZ' });
    const basis = await resolveCompanyTaxBasis(COMPANY_ID);
    expect(basis).not.toHaveProperty('teamInAustralia');
  });

  it('prefers the billing country over the company country', async () => {
    findByCompanyId.mockResolvedValue({ countryCode: 'NZ', taxId: null });
    await resolveCompanyTaxBasis(COMPANY_ID);
    expect(resolveForClient).toHaveBeenCalledWith(expect.objectContaining({ clientCountry: 'NZ' }));
  });

  it('falls back to the company country when the billing code is unusable', async () => {
    findByCompanyId.mockResolvedValue({ countryCode: '', taxId: null });
    await resolveCompanyTaxBasis(COMPANY_ID);
    expect(resolveForClient).toHaveBeenCalledWith(expect.objectContaining({ clientCountry: 'AU' }));
  });

  it('resolves from the billing country alone when the company has none', async () => {
    findById.mockResolvedValue({ id: COMPANY_ID, countryCode: null });
    findByCompanyId.mockResolvedValue({ countryCode: 'GB', taxId: null });
    await resolveCompanyTaxBasis(COMPANY_ID);
    expect(resolveForClient).toHaveBeenCalledWith(expect.objectContaining({ clientCountry: 'GB' }));
  });

  it('marks a present tax id valid and a blank one missing', async () => {
    findByCompanyId.mockResolvedValue({ countryCode: 'AU', taxId: '51 824 753 556' });
    await resolveCompanyTaxBasis(COMPANY_ID);
    expect(resolveForClient).toHaveBeenLastCalledWith(
      expect.objectContaining({ taxIdState: 'valid' })
    );

    findByCompanyId.mockResolvedValue({ countryCode: 'AU', taxId: '   ' });
    await resolveCompanyTaxBasis(COMPANY_ID);
    expect(resolveForClient).toHaveBeenLastCalledWith(
      expect.objectContaining({ taxIdState: 'missing' })
    );
  });

  it('maps a positive rate to applies with the rule label', async () => {
    await expect(resolveCompanyTaxBasis(COMPANY_ID)).resolves.toEqual({
      state: 'applies',
      countryCode: 'AU',
      label: 'GST',
      rateBps: 1000,
    });
  });

  it('maps a zero rate to none, carrying the label and the rule note', async () => {
    resolveForClient.mockResolvedValue({
      ...RULE_10,
      rateBps: 0,
      note: 'Export of services',
      taxabilityReason: 'not_subject_to_tax',
    });
    await expect(resolveCompanyTaxBasis(COMPANY_ID)).resolves.toEqual({
      state: 'none',
      countryCode: 'AU',
      label: 'GST',
      note: 'Export of services',
    });
  });

  it('maps unknown_country to unknown', async () => {
    resolveForClient.mockResolvedValue(noRule('unknown_country'));
    await expect(resolveCompanyTaxBasis(COMPANY_ID)).resolves.toEqual({ state: 'unknown' });
  });

  it.each([
    'no_route',
    'entity_inactive',
    'no_matching_rule',
    'rule_disabled',
    'rate_not_set',
  ] as const)('maps %s to no_rule', async (reason) => {
    resolveForClient.mockResolvedValue(noRule(reason));
    await expect(resolveCompanyTaxBasis(COMPANY_ID)).resolves.toEqual({ state: 'no_rule' });
  });

  it('degrades to no_rule and logs when the service throws', async () => {
    resolveForClient.mockRejectedValue(new Error('config unavailable'));
    await expect(resolveCompanyTaxBasis(COMPANY_ID)).resolves.toEqual({ state: 'no_rule' });
    expect(log.error).toHaveBeenCalledWith(
      'Tax preview could not be resolved',
      expect.objectContaining({ companyId: COMPANY_ID, error: 'config unavailable' })
    );
  });

  it('degrades to no_rule and logs when a repository throws', async () => {
    findById.mockRejectedValue(new Error('db down'));
    await expect(resolveCompanyTaxBasis(COMPANY_ID)).resolves.toEqual({ state: 'no_rule' });
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});
