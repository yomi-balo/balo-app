import { describe, it, expect } from 'vitest';
import type { ProposalTaxPreview } from '@/lib/tax/proposal-tax-preview';
import {
  taxAmountSuffix,
  taxFreeSuffix,
  taxInvoiceNote,
  taxStripView,
  withTax,
} from './proposal-tax-copy';

const APPLIES: ProposalTaxPreview = {
  state: 'applies',
  countryCode: 'AU',
  label: 'GST',
  rateBps: 1000,
  taxCents: 180_000,
  totalCents: 1_980_000,
};
const NONE_NOTE = 'No GST applies to services exported outside Australia.';
const NONE: ProposalTaxPreview = {
  state: 'none',
  countryCode: 'NZ',
  label: 'GST',
  note: NONE_NOTE,
};

function doc(
  taxPreview: ProposalTaxPreview | undefined,
  pricingMethod: 'fixed' | 'tm' = 'fixed'
): Parameters<typeof taxStripView>[0] {
  return { taxPreview, pricingMethod, priceCents: 1_800_000, currency: 'aud' };
}

describe('taxAmountSuffix', () => {
  it('names the rule label when a tax applies', () => {
    expect(taxAmountSuffix(doc(APPLIES))).toBe(' + GST');
    expect(taxAmountSuffix(doc({ ...APPLIES, label: 'VAT' }))).toBe(' + VAT');
  });

  it.each([NONE, { state: 'unknown' }, { state: 'no_rule' }, undefined] as const)(
    'says nothing for %j',
    (preview) => {
      expect(taxAmountSuffix(doc(preview))).toBe('');
    }
  );
});

describe('taxFreeSuffix', () => {
  it('reads "· GST-free" for a zero-rate rule only', () => {
    expect(taxFreeSuffix(doc(NONE))).toBe(' · GST-free');
    expect(taxFreeSuffix(doc(APPLIES))).toBe('');
    expect(taxFreeSuffix(doc(undefined))).toBe('');
  });
});

describe('taxInvoiceNote', () => {
  it('states the rate from the rule', () => {
    expect(taxInvoiceNote(doc(APPLIES))).toBe('Each invoice adds GST at 10%.');
    expect(taxInvoiceNote(doc({ ...APPLIES, rateBps: 1350 }))).toBe(
      'Each invoice adds GST at 13.5%.'
    );
  });

  it('is null unless a tax applies', () => {
    expect(taxInvoiceNote(doc(NONE))).toBeNull();
    expect(taxInvoiceNote(doc(undefined))).toBeNull();
  });
});

describe('withTax', () => {
  it('adds the tax to the amount and notes it', () => {
    expect(withTax(doc(APPLIES), 540_000)).toEqual({
      cents: 594_000,
      note: ', incl. A$540 GST',
    });
  });

  it('leaves the amount alone with an empty note when no tax applies', () => {
    expect(withTax(doc(NONE), 540_000)).toEqual({ cents: 540_000, note: '' });
    expect(withTax(doc({ state: 'unknown' }), 540_000)).toEqual({ cents: 540_000, note: '' });
    expect(withTax(doc(undefined), 540_000)).toEqual({ cents: 540_000, note: '' });
  });
});

describe('taxStripView', () => {
  it('shows the Fixed tax and total whole, with the fine print', () => {
    expect(taxStripView(doc(APPLIES))).toEqual({
      kind: 'rows',
      rows: [
        { label: 'GST (10%)', value: 'A$1,800', strong: false },
        { label: 'Total including GST', value: 'A$19,800', strong: true },
      ],
      fine: 'Worked out for a company in Australia. Confirmed when you add billing details.',
    });
  });

  it('prefixes T&M figures with "about" and says the tax is added to each invoice', () => {
    expect(taxStripView(doc(APPLIES, 'tm'))).toEqual({
      kind: 'rows',
      rows: [
        { label: 'GST (10%)', value: 'about A$1,800', strong: false },
        { label: 'Estimated total including GST', value: 'about A$19,800', strong: true },
      ],
      fine: 'Worked out for a company in Australia. Confirmed when you add billing details. GST is added to each invoice.',
    });
  });

  it('shows the note then the untaxed total for a zero-rate rule', () => {
    expect(taxStripView(doc(NONE))).toEqual({
      kind: 'rows',
      rows: [
        { label: NONE_NOTE, value: null, strong: false },
        { label: 'Total', value: 'A$18,000', strong: true },
      ],
      fine: 'Worked out for a company in New Zealand. Confirmed when you add billing details.',
    });
  });

  it('omits the note row when the rule has no note, and labels a T&M total as an estimate', () => {
    const view = taxStripView(doc({ ...NONE, note: null }, 'tm'));
    expect(view).toEqual({
      kind: 'rows',
      rows: [{ label: 'Estimated total', value: 'about A$18,000', strong: true }],
      fine: 'Worked out for a company in New Zealand. Confirmed when you add billing details.',
    });
  });

  it('says why an overseas company with a team in Australia is taxed', () => {
    const view = taxStripView(doc({ ...APPLIES, countryCode: 'NZ', teamInAustralia: true }));
    expect(view).toMatchObject({
      fine: 'Worked out for a company in New Zealand. GST applies because the team is in Australia. Confirmed when you add billing details.',
    });
  });

  it('asks for a country when it is unknown', () => {
    expect(taxStripView(doc({ state: 'unknown' }))).toEqual({ kind: 'ask' });
  });

  it('shows nothing for no_rule or a doc with no preview', () => {
    expect(taxStripView(doc({ state: 'no_rule' }))).toBeNull();
    expect(taxStripView(doc(undefined))).toBeNull();
  });
});
