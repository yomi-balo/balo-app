import { describe, it, expect } from 'vitest';
import type {
  CompanyBillingDetails,
  Proposal,
  ProposalMilestone,
  ProposalPaymentInstallment,
} from '@balo/db';
import {
  mapAdminKickoffBillingView as mapView,
  taxHeadline,
  type AdminKickoffTaxView,
} from './admin-kickoff-billing-view';

const TAX: AdminKickoffTaxView = { state: 'not_locked_approved' };

function mapAdminKickoffBillingView(
  ...args: [
    Parameters<typeof mapView>[0],
    Parameters<typeof mapView>[1],
    Parameters<typeof mapView>[2],
    Parameters<typeof mapView>[3],
    AdminKickoffTaxView?,
  ]
): ReturnType<typeof mapView> {
  const [b, p, m, i, tax = TAX] = args;
  return mapView(b, p, m, i, tax);
}

function billing(overrides: Partial<CompanyBillingDetails> = {}): CompanyBillingDetails {
  return {
    id: 'b1',
    companyId: 'c1',
    legalName: 'Acme Pty Ltd',
    countryCode: 'AU',
    taxId: '12345678901',
    address: '1 King St',
    billingEmail: 'billing@acme.test',
    submittedByUserId: 'u1',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as CompanyBillingDetails;
}

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: 'p1',
    pricingMethod: 'fixed',
    priceCents: 7_800_000,
    currency: 'aud',
    depositCents: null,
    rateCents: null,
    cadence: null,
    ...overrides,
  } as Proposal;
}

describe('mapAdminKickoffBillingView', () => {
  it('collapses undefined/null billing to null', () => {
    expect(mapAdminKickoffBillingView(undefined, null, [], []).billing).toBeNull();
    expect(mapAdminKickoffBillingView(null, null, [], []).billing).toBeNull();
  });

  it('maps billing fields and coerces missing tax id / address to null', () => {
    const view = mapAdminKickoffBillingView(billing({ taxId: null, address: null }), null, [], []);
    expect(view.billing).toEqual({
      legalName: 'Acme Pty Ltd',
      countryCode: 'AU',
      taxId: null,
      address: null,
      billingEmail: 'billing@acme.test',
    });
  });

  it('returns null terms when there is no accepted proposal', () => {
    expect(mapAdminKickoffBillingView(billing(), null, [], []).terms).toBeNull();
    expect(mapAdminKickoffBillingView(billing(), undefined, [], []).terms).toBeNull();
  });

  it('derives installment amounts as round(priceCents * pct / 100)', () => {
    const installments = [
      { id: 'i1', label: 'Upfront', pct: 30 },
      { id: 'i2', label: 'On delivery', pct: 70 },
    ] as ProposalPaymentInstallment[];

    const view = mapAdminKickoffBillingView(billing(), proposal(), [], installments);

    expect(view.terms?.installments).toEqual([
      { id: 'i1', label: 'Upfront', pct: 30, amountCents: 2_340_000 },
      { id: 'i2', label: 'On delivery', pct: 70, amountCents: 5_460_000 },
    ]);
  });

  it('rounds a non-integer derived installment amount', () => {
    const installments = [{ id: 'i1', label: 'Third', pct: 33 }] as ProposalPaymentInstallment[];
    // round(100 * 33 / 100) = 33
    const view = mapAdminKickoffBillingView(
      billing(),
      proposal({ priceCents: 100 }),
      [],
      installments
    );
    expect(view.terms?.installments[0]?.amountCents).toBe(33);
  });

  it('passes through T&M terms + milestone effort', () => {
    const milestones = [
      { id: 'm1', title: 'Build', valueCents: null, estimatedMinutes: 480 },
    ] as ProposalMilestone[];

    const view = mapAdminKickoffBillingView(
      billing(),
      proposal({
        pricingMethod: 'tm',
        depositCents: 1_000_000,
        rateCents: 25_000,
        cadence: 'monthly',
      }),
      milestones,
      []
    );

    expect(view.terms).toMatchObject({
      pricingMethod: 'tm',
      depositCents: 1_000_000,
      rateCents: 25_000,
      cadence: 'monthly',
      milestones: [{ id: 'm1', title: 'Build', valueCents: null, estimatedMinutes: 480 }],
    });
  });

  it('carries the tax view through untouched', () => {
    const tax: AdminKickoffTaxView = {
      state: 'preview',
      basis: { state: 'unknown' },
      deliveredToAustralia: false,
      requestDeliveredToAustralia: false,
      companyId: 'company-1',
      companyFlagCompanyId: null,
      canFlag: false,
    };
    expect(mapAdminKickoffBillingView(billing(), null, [], [], tax).tax).toBe(tax);
  });
});

describe('taxHeadline', () => {
  it('reads label and percent for a positive rate', () => {
    expect(taxHeadline({ label: 'GST', rateBps: 1000, note: 'ignored' })).toBe('GST 10%');
  });

  it('prefers the invoice note for a zero rate', () => {
    expect(taxHeadline({ label: 'GST', rateBps: 0, note: 'GST-free: export of services' })).toBe(
      'GST-free: export of services'
    );
  });

  it('falls back to the label for a zero rate with no note', () => {
    expect(taxHeadline({ label: 'GST-free', rateBps: 0, note: null })).toBe('GST-free');
  });
});
