import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';

vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/retry-tax-lock', () => ({
  retryTaxLockAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/set-delivered-to-australia', () => ({
  setDeliveredToAustraliaAction: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

import { AdminKickoffTaxSection } from './admin-kickoff-tax-section';
import type { AdminKickoffTaxView } from '@/lib/project-request/admin-kickoff-billing-view';

type Locked = Extract<AdminKickoffTaxView, { state: 'locked' }>;

const REQUEST_ID = 'req-1';

const LOCKED: Locked = {
  state: 'locked',
  headline: 'GST 10%',
  label: 'GST',
  rateBps: 1000,
  lockedAtIso: '2026-12-01T03:00:00.000Z',
  billedBy: 'Balo AU',
  ruleAudience: 'Clients in Australia',
  upfront: { amountCents: 2_340_000, taxCents: 234_000, totalCents: 2_574_000, currency: 'aud' },
  differed: null,
};

function renderSection(tax: AdminKickoffTaxView): ReturnType<typeof render> {
  return render(<AdminKickoffTaxSection tax={tax} requestId={REQUEST_ID} />);
}

describe('AdminKickoffTaxSection', () => {
  it('renders the Tax heading', () => {
    renderSection({ state: 'not_locked_approved' });
    expect(screen.getByRole('heading', { name: 'Tax' })).toBeInTheDocument();
  });

  describe('locked', () => {
    it('shows the headline, the lock date, the rows and the fine print', () => {
      renderSection(LOCKED);
      expect(screen.getByText('GST 10%')).toBeInTheDocument();
      expect(screen.getByText('Locked 1 December 2026')).toBeInTheDocument();
      expect(screen.getByText('Billed by')).toBeInTheDocument();
      expect(screen.getByText('Balo AU')).toBeInTheDocument();
      expect(screen.getByText('Clients in Australia')).toBeInTheDocument();
      expect(screen.getByText('A$23,400 + A$2,340 GST = A$25,740')).toBeInTheDocument();
      expect(screen.getByText(/Later rule changes don't touch this project\./)).toBeInTheDocument();
    });

    it('dates the lock in Melbourne time, so 23:30 UTC reads as the next day', () => {
      renderSection({ ...LOCKED, lockedAtIso: '2026-12-01T23:30:00.000Z' });
      expect(screen.getByText('Locked 2 December 2026')).toBeInTheDocument();
    });

    it('reads just the amount for a zero-rated lock', () => {
      renderSection({
        ...LOCKED,
        rateBps: 0,
        headline: 'GST-free: export of services',
        upfront: { amountCents: 2_340_000, taxCents: 0, totalCents: 2_340_000, currency: 'aud' },
      });
      expect(screen.getByText('GST-free: export of services')).toBeInTheDocument();
      expect(screen.getByText('A$23,400')).toBeInTheDocument();
    });

    it('omits the upfront row when nothing is due upfront', () => {
      renderSection({ ...LOCKED, upfront: null });
      expect(screen.queryByText('Upfront invoice')).not.toBeInTheDocument();
    });

    it('renders the amber callout with both country and totals sentences', () => {
      renderSection({
        ...LOCKED,
        rateBps: 0,
        headline: 'GST-free: export of services',
        upfront: { amountCents: 2_340_000, taxCents: 0, totalCents: 2_340_000, currency: 'aud' },
        differed: {
          companyCountryCode: 'AU',
          billingCountryCode: 'NZ',
          previewTotalCents: 2_574_000,
          previewRateBps: 1000,
        },
      });
      expect(
        screen.getByRole('group', { name: 'Tax changed when billing details were confirmed' })
      ).toBeInTheDocument();
      expect(
        screen.getByText("The company's country said AU; the billing details say NZ.")
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          'The upfront invoice is A$23,400, not A$25,740. The client sees the new total on the invoice.'
        )
      ).toBeInTheDocument();
      expect(screen.queryByText(/Later rule changes/)).not.toBeInTheDocument();
    });

    it('drops the country sentence when the countries match and the totals when nothing is due', () => {
      renderSection({
        ...LOCKED,
        upfront: null,
        differed: {
          companyCountryCode: 'NZ',
          billingCountryCode: 'NZ',
          previewTotalCents: null,
          previewRateBps: 1000,
        },
      });
      expect(screen.queryByText(/The company's country said/)).not.toBeInTheDocument();
      expect(screen.queryByText(/The upfront invoice is/)).not.toBeInTheDocument();
    });

    it('never renders the changed callout title-only: it compares the preview and locked rates', () => {
      renderSection({
        ...LOCKED,
        rateBps: 0,
        upfront: null,
        differed: {
          companyCountryCode: 'NZ',
          billingCountryCode: 'NZ',
          previewTotalCents: null,
          previewRateBps: 1000,
        },
      });
      expect(
        screen.getByText('The preview rate was 10%. The locked rate is 0%.')
      ).toBeInTheDocument();
    });

    it('says the preview found no rule when it had no rate to compare', () => {
      renderSection({
        ...LOCKED,
        upfront: null,
        differed: {
          companyCountryCode: 'NZ',
          billingCountryCode: 'NZ',
          previewTotalCents: null,
          previewRateBps: null,
        },
      });
      expect(
        screen.getByText('The preview found no matching tax rule. The locked rate is 10%.')
      ).toBeInTheDocument();
    });

    it('keeps the rate comparison out when the country sentence already explains the change', () => {
      renderSection({
        ...LOCKED,
        differed: {
          companyCountryCode: 'AU',
          billingCountryCode: 'NZ',
          previewTotalCents: null,
          previewRateBps: 1000,
        },
      });
      expect(screen.queryByText(/The preview rate was/)).not.toBeInTheDocument();
    });

    it('drops the country sentence when the company has no country', () => {
      renderSection({
        ...LOCKED,
        differed: {
          companyCountryCode: null,
          billingCountryCode: 'NZ',
          previewTotalCents: 1,
          previewRateBps: 1000,
        },
      });
      expect(screen.queryByText(/The company's country said/)).not.toBeInTheDocument();
    });
  });

  describe('preview', () => {
    const PREVIEW_BASE = {
      state: 'preview',
      deliveredToAustralia: false,
      requestDeliveredToAustralia: false,
      companyId: 'co-1',
      companyFlagCompanyId: null,
      canFlag: false,
    } as const;

    it.each([
      [{ state: 'applies', countryCode: 'AU', label: 'GST', rateBps: 1000 } as const, 'GST 10%'],
      [{ state: 'none', countryCode: 'NZ', label: 'GST-free', note: 'Export' } as const, 'Export'],
      [{ state: 'none', countryCode: 'NZ', label: 'GST-free', note: null } as const, 'GST-free'],
      [{ state: 'unknown' } as const, 'Works out when the client confirms billing details'],
      [{ state: 'no_rule' } as const, 'No tax rule matches this client yet'],
    ])('headlines %j as %s', (basis, headline) => {
      renderSection({ ...PREVIEW_BASE, basis });
      expect(screen.getByText(headline)).toBeInTheDocument();
      expect(screen.getByText('Preview · locks at billing')).toBeInTheDocument();
    });

    it('marks a positive preview that honours the team-in-Australia flag', () => {
      renderSection({
        ...PREVIEW_BASE,
        deliveredToAustralia: true,
        basis: { state: 'applies', countryCode: 'US', label: 'GST', rateBps: 1000 },
      });
      expect(screen.getByText('GST 10% (team in Australia)')).toBeInTheDocument();
    });

    it('leaves an Australian client’s GST unmarked, flagged or not', () => {
      renderSection({
        ...PREVIEW_BASE,
        deliveredToAustralia: true,
        basis: { state: 'applies', countryCode: 'AU', label: 'GST', rateBps: 1000 },
      });
      expect(screen.getByText('GST 10%')).toBeInTheDocument();
    });

    it('links to the tax rules and warns about the hold when no rule matches', () => {
      renderSection({ ...PREVIEW_BASE, basis: { state: 'no_rule' } });
      expect(screen.getByRole('link', { name: 'Open tax rules' })).toHaveAttribute(
        'href',
        '/admin/config/tax'
      );
      expect(
        screen.getByText("If this isn't fixed, the invoice will be held at billing.")
      ).toBeInTheDocument();
    });

    it('offers no rules link for a preview that resolves', () => {
      renderSection({ ...PREVIEW_BASE, basis: { state: 'unknown' } });
      expect(screen.queryByRole('link', { name: 'Open tax rules' })).not.toBeInTheDocument();
    });

    it('shows the flag box only when the viewer can flag', () => {
      renderSection({ ...PREVIEW_BASE, basis: { state: 'no_rule' }, canFlag: true });
      expect(
        screen.getByRole('checkbox', { name: 'Work is delivered to a team in Australia' })
      ).toBeInTheDocument();
    });

    it('locks the flag box on a company-wide flag and links to the company page', () => {
      renderSection({
        ...PREVIEW_BASE,
        basis: { state: 'applies', countryCode: 'US', label: 'GST', rateBps: 1000 },
        deliveredToAustralia: true,
        companyFlagCompanyId: 'co-1',
        canFlag: true,
      });
      expect(screen.getByText('GST 10% (team in Australia)')).toBeInTheDocument();
      expect(screen.getByRole('checkbox')).toBeDisabled();
      expect(screen.getByRole('link', { name: 'Change it on the company page' })).toHaveAttribute(
        'href',
        '/admin/companies/co-1'
      );
    });

    it('hides the flag box when the viewer cannot flag', () => {
      renderSection({ ...PREVIEW_BASE, basis: { state: 'no_rule' } });
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });
  });

  describe('held', () => {
    const HELD: Extract<AdminKickoffTaxView, { state: 'held' }> = {
      state: 'held',
      reasonSentence: "Balo AU's rule for clients in Australia is switched off",
      ruleGap: true,
      ruleAppliesNow: false,
      deliveredToAustralia: false,
      requestDeliveredToAustralia: false,
      companyId: 'co-1',
      companyFlagCompanyId: null,
      canFlag: false,
      canRetry: true,
    };

    it('explains why the invoice is held and offers both actions', () => {
      renderSection(HELD);
      expect(
        screen.getByRole('group', { name: 'Upfront invoice held: no tax rule applies' })
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Balo AU's rule for clients in Australia is switched off, so the tax can't lock and the invoice isn't created. Fix the rule, then try again. This is in the admin queue and clears itself once the tax locks."
        )
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Open tax rules' })).toHaveAttribute(
        'href',
        '/admin/config/tax'
      );
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });

    it('says a rule applies now once the rule is fixed, without claiming no rule applies', () => {
      renderSection({ ...HELD, ruleAppliesNow: true, reasonSentence: '' });
      expect(screen.getByRole('group', { name: 'A tax rule applies now' })).toBeInTheDocument();
      expect(screen.queryByText(/no tax rule applies/)).not.toBeInTheDocument();
      expect(
        screen.getByText('Try again to lock the tax so the upfront invoice can go ahead.')
      ).toBeInTheDocument();
      expect(screen.getAllByText(/a tax rule applies now/i)).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });

    it.each(['No billing details are on file', "The billing country isn't recognised"])(
      'asks the client to fix billing details and offers Try again but no rules link, for "%s"',
      (reasonSentence) => {
        renderSection({ ...HELD, ruleGap: false, reasonSentence });
        expect(
          screen.getByRole('group', {
            name: 'Upfront invoice held: billing details need attention',
          })
        ).toBeInTheDocument();
        expect(
          screen.getByText(
            /The client needs to add or correct their billing details\. Once they have, use Try again to lock the tax\./
          )
        ).toBeInTheDocument();
        expect(screen.queryByText(/the tax locks once they do/)).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Open tax rules' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      }
    );

    it('hides Try again and the flag box from a viewer who cannot manage', () => {
      renderSection({ ...HELD, canRetry: false });
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });

    it('shows the flag box when the viewer can flag', () => {
      renderSection({ ...HELD, canFlag: true });
      expect(screen.getByRole('checkbox')).toBeInTheDocument();
    });
  });

  describe('held without a retry right', () => {
    it('shows no actions at all for a billing-details hold the viewer cannot retry', () => {
      renderSection({
        state: 'held',
        reasonSentence: 'No billing details are on file',
        ruleGap: false,
        ruleAppliesNow: false,
        deliveredToAustralia: false,
        requestDeliveredToAustralia: false,
        companyId: 'co-1',
        companyFlagCompanyId: null,
        canFlag: false,
        canRetry: false,
      });
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Open tax rules' })).not.toBeInTheDocument();
    });
  });

  describe('not_locked_approved', () => {
    it('says no tax was locked', () => {
      renderSection({ state: 'not_locked_approved' });
      expect(screen.getByText('No tax was locked for this project.')).toBeInTheDocument();
    });
  });

  it.each<[string, AdminKickoffTaxView]>([
    ['locked', LOCKED],
    [
      'held',
      {
        state: 'held',
        reasonSentence: 'No billing details are on file',
        ruleGap: false,
        ruleAppliesNow: false,
        deliveredToAustralia: false,
        requestDeliveredToAustralia: false,
        companyId: 'co-1',
        companyFlagCompanyId: null,
        canFlag: true,
        canRetry: true,
      },
    ],
    [
      'preview',
      {
        state: 'preview',
        basis: { state: 'unknown' },
        deliveredToAustralia: false,
        requestDeliveredToAustralia: false,
        companyId: 'co-1',
        companyFlagCompanyId: null,
        canFlag: true,
      },
    ],
  ])('has no accessibility violations (%s)', async (_name, tax) => {
    const { container } = renderSection(tax);
    expect(await axe(container)).toHaveNoViolations();
  });
});
