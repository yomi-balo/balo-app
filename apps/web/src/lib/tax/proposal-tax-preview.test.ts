import { describe, it, expect } from 'vitest';
import {
  buildProposalTaxPreview,
  taxOn,
  type CompanyTaxBasis,
  type ProposalTaxPreview,
} from './proposal-tax-preview';

const APPLIES: CompanyTaxBasis = {
  state: 'applies',
  countryCode: 'AU',
  label: 'GST',
  rateBps: 1000,
};

describe('buildProposalTaxPreview', () => {
  it('adds tax and total to an applies basis', () => {
    expect(buildProposalTaxPreview(APPLIES, 13_750)).toEqual({
      state: 'applies',
      countryCode: 'AU',
      label: 'GST',
      rateBps: 1000,
      taxCents: 1375,
      totalCents: 15_125,
    });
  });

  it('rounds half away from zero via the shared tax maths', () => {
    const preview = buildProposalTaxPreview({ ...APPLIES, rateBps: 1000 }, 105);
    expect(preview).toMatchObject({ taxCents: 11, totalCents: 116 });
  });

  it.each<CompanyTaxBasis>([
    { state: 'none', countryCode: 'AU', label: 'GST', note: 'Export of services' },
    { state: 'unknown' },
    { state: 'no_rule' },
  ])('passes a $state basis through untouched', (basis) => {
    expect(buildProposalTaxPreview(basis, 10_000)).toBe(basis);
  });
});

describe('taxOn', () => {
  it('is the tax on the amount for an applies preview', () => {
    const preview = buildProposalTaxPreview(APPLIES, 10_000);
    expect(taxOn(preview, 4000)).toBe(400);
  });

  it('is 0 without a preview', () => {
    expect(taxOn(undefined, 4000)).toBe(0);
  });

  it.each<ProposalTaxPreview>([
    { state: 'none', countryCode: 'AU', label: 'GST', note: null },
    { state: 'unknown' },
    { state: 'no_rule' },
  ])('is 0 for a $state preview', (preview) => {
    expect(taxOn(preview, 4000)).toBe(0);
  });
});
