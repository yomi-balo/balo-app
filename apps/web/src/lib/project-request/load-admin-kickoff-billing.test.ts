import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Proposal } from '@balo/db';

const mocks = vi.hoisted(() => ({
  findCompany: vi.fn(),
  findBilling: vi.fn(),
  findCurrentProposal: vi.fn(),
  listMilestones: vi.fn(),
  listInstallments: vi.fn(),
  loadConfig: vi.fn(),
  resolveBasis: vi.fn(),
  resolveForClient: vi.fn(),
  upfrontForProposal: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  companiesRepository: { findById: mocks.findCompany },
  companyBillingRepository: { findByCompanyId: mocks.findBilling },
  proposalsRepository: { findCurrentByRelationship: mocks.findCurrentProposal },
  proposalMilestonesRepository: { listByProposal: mocks.listMilestones },
  proposalPaymentInstallmentsRepository: { listByProposal: mocks.listInstallments },
  billingConfigRepository: { loadConfig: mocks.loadConfig },
}));
vi.mock('@/lib/tax/company-tax-basis', () => ({ resolveCompanyTaxBasis: mocks.resolveBasis }));
vi.mock('@/lib/tax/tax-service', () => ({
  taxService: { resolveForClient: mocks.resolveForClient },
}));
vi.mock('./kickoff-upfront', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./kickoff-upfront')>()),
  upfrontForProposal: mocks.upfrontForProposal,
}));

import { loadAdminKickoffBilling } from './load-admin-kickoff-billing';

type Input = Parameters<typeof loadAdminKickoffBilling>[0];
type Request = Input['request'];

const LOCKED_AT = new Date('2026-12-01T03:00:00.000Z');

function request(overrides: Partial<Request> = {}): Request {
  return {
    companyId: 'company-1',
    status: 'accepted',
    clientBillingConfirmedAt: null,
    deliveredToAustralia: false,
    billingEntityId: null,
    taxRuleId: null,
    taxRateBps: null,
    taxLabel: null,
    taxNote: null,
    taxCountryCode: null,
    taxLockedAt: null,
    taxPreviewDiffered: false,
    taxPreviewRateBps: null,
    ...overrides,
  };
}

function lockedRequest(overrides: Partial<Request> = {}): Request {
  return request({
    clientBillingConfirmedAt: LOCKED_AT,
    billingEntityId: 'entity-au',
    taxRuleId: 'rule-au',
    taxRateBps: 1000,
    taxLabel: 'GST',
    taxCountryCode: 'AU',
    taxLockedAt: LOCKED_AT,
    ...overrides,
  });
}

const CONFIG = {
  entities: [{ id: 'entity-au', code: 'AU', displayName: 'Balo AU' }],
  routing: [],
  rules: [
    {
      id: 'rule-au',
      billingEntityCode: 'AU',
      clientScope: 'domestic',
      taxIdCondition: 'any',
    },
  ],
};

function billing(countryCode: string, taxId: string | null = null): Record<string, unknown> {
  return { countryCode, taxId };
}

async function load(
  req: Request,
  canManageKickoff = true
): Promise<Awaited<ReturnType<typeof loadAdminKickoffBilling>>> {
  return loadAdminKickoffBilling({
    request: req,
    acceptedRelationshipId: 'rel-1',
    canManageKickoff,
  });
}

describe('loadAdminKickoffBilling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findCompany.mockResolvedValue({ countryCode: 'US' });
    mocks.findBilling.mockResolvedValue(undefined);
    mocks.findCurrentProposal.mockResolvedValue(undefined);
    mocks.listMilestones.mockResolvedValue([]);
    mocks.listInstallments.mockResolvedValue([]);
    mocks.loadConfig.mockResolvedValue(CONFIG);
    mocks.upfrontForProposal.mockResolvedValue({ amountCents: 2_340_000, currency: 'aud' });
    mocks.resolveBasis.mockResolvedValue({ state: 'unknown' });
  });

  it('shapes billing and terms alongside the tax view', async () => {
    mocks.findBilling.mockResolvedValue({
      legalName: 'Acme',
      countryCode: 'US',
      taxId: null,
      address: null,
      billingEmail: 'a@b.test',
    });
    const proposal = {
      id: 'p1',
      pricingMethod: 'tm',
      priceCents: 100,
      currency: 'aud',
      depositCents: null,
      rateCents: null,
      cadence: null,
    } as unknown as Proposal;
    mocks.findCurrentProposal.mockResolvedValue(proposal);

    const view = await load(request());

    expect(view.billing?.legalName).toBe('Acme');
    expect(view.terms?.pricingMethod).toBe('tm');
    expect(mocks.listMilestones).toHaveBeenCalledWith('p1');
    expect(mocks.listInstallments).toHaveBeenCalledWith('p1');
  });

  describe('locked', () => {
    beforeEach(() => {
      mocks.findCurrentProposal.mockResolvedValue({ id: 'p1', pricingMethod: 'fixed' });
    });

    it('reads the entity, the rule audience and the upfront split', async () => {
      const view = await load(lockedRequest());

      expect(view.tax).toEqual({
        state: 'locked',
        headline: 'GST 10%',
        label: 'GST',
        rateBps: 1000,
        lockedAtIso: '2026-12-01T03:00:00.000Z',
        billedBy: 'Balo AU',
        ruleAudience: 'Clients in Australia',
        upfront: {
          amountCents: 2_340_000,
          taxCents: 234_000,
          totalCents: 2_574_000,
          currency: 'aud',
        },
        differed: null,
      });
    });

    it('falls back to dashes when the entity or rule is gone, and has no upfront without a proposal', async () => {
      mocks.loadConfig.mockResolvedValue({ entities: [], routing: [], rules: [] });
      mocks.findCurrentProposal.mockResolvedValue(undefined);

      const view = await load(lockedRequest());

      expect(view.tax).toMatchObject({
        billedBy: '—',
        ruleAudience: '—',
        upfront: null,
      });
      expect(mocks.upfrontForProposal).not.toHaveBeenCalled();
    });

    it('headlines a zero-rated lock from its note', async () => {
      const view = await load(
        lockedRequest({ taxRateBps: 0, taxNote: 'GST-free: export of services' })
      );
      expect(view.tax).toMatchObject({
        headline: 'GST-free: export of services',
        upfront: { taxCents: 0, totalCents: 2_340_000 },
      });
    });

    it('reports the old total when the preview rate differed', async () => {
      mocks.findCompany.mockResolvedValue({ countryCode: 'NZ' });
      const view = await load(
        lockedRequest({
          taxRateBps: 0,
          taxNote: 'GST-free: export of services',
          taxCountryCode: 'NZ',
          taxPreviewDiffered: true,
          taxPreviewRateBps: 1000,
        })
      );
      expect(view.tax).toMatchObject({
        differed: {
          companyCountryCode: 'NZ',
          billingCountryCode: 'NZ',
          previewTotalCents: 2_574_000,
          previewRateBps: 1000,
        },
      });
    });

    it('treats a preview with no rule as zero tax and no upfront as no total', async () => {
      const noRulePreview = await load(
        lockedRequest({ taxPreviewDiffered: true, taxPreviewRateBps: null })
      );
      expect(noRulePreview.tax).toMatchObject({
        differed: { previewTotalCents: 2_340_000, previewRateBps: null },
      });

      mocks.upfrontForProposal.mockResolvedValue(null);
      const noUpfront = await load(lockedRequest({ taxPreviewDiffered: true }));
      expect(noUpfront.tax).toMatchObject({ upfront: null, differed: { previewTotalCents: null } });
    });

    it('reads a missing company country as null', async () => {
      mocks.findCompany.mockResolvedValue(undefined);
      const view = await load(lockedRequest({ taxPreviewDiffered: true }));
      expect(view.tax).toMatchObject({ differed: { companyCountryCode: null } });
    });

    it('falls back to the billing details country when the lock has none recorded', async () => {
      mocks.findBilling.mockResolvedValue(billing('NZ'));
      const view = await load(lockedRequest({ taxCountryCode: null, taxPreviewDiffered: true }));
      expect(view.tax).toMatchObject({ differed: { billingCountryCode: 'NZ' } });
    });

    it('has no differed block when no country is known', async () => {
      const view = await load(lockedRequest({ taxCountryCode: null, taxPreviewDiffered: true }));
      expect(view.tax).toMatchObject({ differed: null });
    });
  });

  describe('preview (billing gate open)', () => {
    it('resolves the company basis with the flag and lets staff flag an overseas client', async () => {
      mocks.resolveBasis.mockResolvedValue({
        state: 'applies',
        countryCode: 'US',
        label: 'GST',
        rateBps: 1000,
      });

      const view = await load(request({ deliveredToAustralia: true }));

      expect(mocks.resolveBasis).toHaveBeenCalledWith('company-1', { deliveredToAustralia: true });
      expect(view.tax).toEqual({
        state: 'preview',
        basis: { state: 'applies', countryCode: 'US', label: 'GST', rateBps: 1000 },
        deliveredToAustralia: true,
        requestDeliveredToAustralia: true,
        companyId: 'company-1',
        companyFlagCompanyId: null,
        canFlag: true,
      });
    });

    it('applies the company-wide flag when the request’s own flag is off', async () => {
      mocks.findCompany.mockResolvedValue({ countryCode: 'US', deliveredToAustralia: true });

      const view = await load(request());

      expect(mocks.resolveBasis).toHaveBeenCalledWith('company-1', { deliveredToAustralia: true });
      expect(view.tax).toMatchObject({
        state: 'preview',
        deliveredToAustralia: true,
        requestDeliveredToAustralia: false,
        companyId: 'company-1',
        companyFlagCompanyId: 'company-1',
      });
    });

    it('uses the billing country over the company country', async () => {
      mocks.findBilling.mockResolvedValue(billing('AU'));
      const view = await load(request());
      expect(view.tax).toMatchObject({ state: 'preview', canFlag: false });
    });

    it.each([
      ['an AU company', { countryCode: 'AU' }, true, false],
      ['a company with no country', { countryCode: null }, true, false],
      ['a viewer who cannot manage', { countryCode: 'US' }, false, false],
    ])('does not offer the flag for %s', async (_name, company, canManage, expected) => {
      mocks.findCompany.mockResolvedValue(company);
      const view = await load(request(), canManage);
      expect(view.tax).toMatchObject({ canFlag: expected });
    });
  });

  describe('held (billing confirmed, no lock)', () => {
    const held = (overrides: Partial<Request> = {}): Request =>
      request({ clientBillingConfirmedAt: LOCKED_AT, ...overrides });

    it('explains a disabled rule', async () => {
      mocks.findBilling.mockResolvedValue(billing('AU', '51824753556'));
      mocks.resolveForClient.mockResolvedValue({
        outcome: 'no_rule',
        billingEntityCode: 'AU',
        clientScope: 'domestic',
        reason: 'rule_disabled',
      });

      const view = await load(held());

      expect(mocks.resolveForClient).toHaveBeenCalledWith({
        clientCountry: 'AU',
        taxIdState: 'valid',
        deliveredToAustralia: false,
      });
      expect(view.tax).toEqual({
        state: 'held',
        reasonSentence: "Balo AU's rule for clients in Australia is switched off",
        ruleGap: true,
        ruleAppliesNow: false,
        deliveredToAustralia: false,
        requestDeliveredToAustralia: false,
        companyId: 'company-1',
        companyFlagCompanyId: null,
        canFlag: false,
        canRetry: true,
      });
    });

    it('says a rule applies now once the rule is fixed', async () => {
      mocks.findBilling.mockResolvedValue(billing('NZ'));
      mocks.resolveForClient.mockResolvedValue({
        outcome: 'rule',
        billingEntityCode: 'AU',
        clientScope: 'foreign',
        ruleId: 'r',
        label: 'GST-free',
        rateBps: 0,
        note: null,
        taxabilityReason: 'not_subject_to_tax',
      });

      const view = await load(held({ deliveredToAustralia: true }));

      expect(view.tax).toEqual({
        state: 'held',
        reasonSentence: '',
        ruleGap: true,
        ruleAppliesNow: true,
        deliveredToAustralia: true,
        requestDeliveredToAustralia: true,
        companyId: 'company-1',
        companyFlagCompanyId: null,
        canFlag: true,
        canRetry: true,
      });
    });

    it('resolves a held lock with the company-wide flag', async () => {
      mocks.findCompany.mockResolvedValue({ countryCode: 'US', deliveredToAustralia: true });
      mocks.findBilling.mockResolvedValue(billing('US'));
      mocks.resolveForClient.mockResolvedValue({
        outcome: 'rule',
        billingEntityCode: 'AU',
        clientScope: 'domestic',
        ruleId: 'r',
        label: 'GST',
        rateBps: 1000,
        note: null,
        taxabilityReason: 'standard_rated',
      });

      const view = await load(held());

      expect(mocks.resolveForClient).toHaveBeenCalledWith(
        expect.objectContaining({ deliveredToAustralia: true })
      );
      expect(view.tax).toMatchObject({
        state: 'held',
        ruleAppliesNow: true,
        deliveredToAustralia: true,
        requestDeliveredToAustralia: false,
        companyId: 'company-1',
        companyFlagCompanyId: 'company-1',
      });
    });

    it('holds with the no-billing-details sentence when no billing row exists', async () => {
      const view = await load(held());
      expect(view.tax).toMatchObject({
        state: 'held',
        reasonSentence: 'No billing details are on file',
        ruleGap: false,
        ruleAppliesNow: false,
      });
      expect(mocks.resolveForClient).not.toHaveBeenCalled();
    });

    it('is not a rule gap when the billing country is not recognised', async () => {
      mocks.findBilling.mockResolvedValue(billing('ZZ'));
      mocks.resolveForClient.mockResolvedValue({
        outcome: 'no_rule',
        billingEntityCode: null,
        clientScope: null,
        reason: 'unknown_country',
      });

      const view = await load(held());

      expect(view.tax).toMatchObject({
        state: 'held',
        reasonSentence: "The billing country isn't recognised",
        ruleGap: false,
      });
    });

    it('withholds Try again from a viewer who cannot manage', async () => {
      const view = await load(held(), false);
      expect(view.tax).toMatchObject({ canRetry: false, canFlag: false });
    });
  });

  it('reports no tax for an approved request that never locked', async () => {
    const view = await load(
      request({ status: 'kickoff_approved', clientBillingConfirmedAt: LOCKED_AT })
    );
    expect(view.tax).toEqual({ state: 'not_locked_approved' });
  });

  it('keeps a locked request locked once approved', async () => {
    const view = await load(lockedRequest({ status: 'kickoff_approved' }));
    expect(view.tax).toMatchObject({ state: 'locked' });
  });
});
