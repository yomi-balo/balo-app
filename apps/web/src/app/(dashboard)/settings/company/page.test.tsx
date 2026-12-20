import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';

const {
  mockGetCurrentUser,
  mockRedirect,
  mockNotFound,
  mockFindById,
  mockHasCapability,
  mockFindBilling,
} = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error('REDIRECT');
  }),
  mockNotFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  mockFindById: vi.fn(),
  mockHasCapability: vi.fn(),
  mockFindBilling: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
  notFound: mockNotFound,
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@balo/db', () => ({
  companiesRepository: { findById: mockFindById },
  companyBillingRepository: { findByCompanyId: mockFindBilling },
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('@/lib/authz', () => ({
  hasCapability: (...a: unknown[]) => mockHasCapability(...a),
  CAPABILITIES: { MANAGE_BILLING: 'manage_billing', PARTICIPATE: 'participate' },
}));
vi.mock('@/lib/actions/company/set-company-country', () => ({
  setCompanyCountryAction: vi.fn(),
}));
// Radix Select needs pointer-capture APIs JSDOM lacks; a native select exercises the page wiring.
vi.mock('@/components/balo/company/company-country-select', () => ({
  CompanyCountrySelect: ({ id, value }: { id?: string; value: string }) => (
    <select id={id} value={value} onChange={() => undefined}>
      <option value="">Select a country</option>
      <option value="AU">Australia</option>
    </select>
  ),
}));

import CompanySettingsPage from './page';

const FORBIDDEN_PATTERNS = [/\bNo /i, /Nothing here/i, /Not available/i, /Coming soon/i];

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue({ id: 'user-1', companyId: 'company-1' });
  mockFindById.mockResolvedValue({ id: 'company-1', name: 'Northwind', countryCode: 'AU' });
  mockHasCapability.mockResolvedValue(true);
  mockFindBilling.mockResolvedValue(undefined);
});

/** Holds every capability except those named. */
function denyCapabilities(...denied: string[]): void {
  mockHasCapability.mockImplementation((_user: unknown, capability: string) =>
    Promise.resolve(!denied.includes(capability))
  );
}

describe('CompanySettingsPage (BAL-712)', () => {
  it('redirects a signed-out visitor to login without reading', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(CompanySettingsPage()).rejects.toThrow('REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('is not found, with no company or billing read, when the viewer cannot participate', async () => {
    denyCapabilities('participate');
    await expect(CompanySettingsPage()).rejects.toThrow('NOT_FOUND');
    expect(mockHasCapability).toHaveBeenCalledWith(
      { id: 'user-1', companyId: 'company-1' },
      'participate',
      { companyId: 'company-1' }
    );
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockFindBilling).not.toHaveBeenCalled();
  });

  it('is not found when the company row has gone', async () => {
    mockFindById.mockResolvedValue(undefined);
    await expect(CompanySettingsPage()).rejects.toThrow('NOT_FOUND');
  });

  it('resolves MANAGE_BILLING on the user company and reads the billing details', async () => {
    render(await CompanySettingsPage());
    expect(mockHasCapability).toHaveBeenCalledWith(
      { id: 'user-1', companyId: 'company-1' },
      'manage_billing',
      {
        companyId: 'company-1',
      }
    );
    expect(mockFindById).toHaveBeenCalledWith('company-1');
    expect(mockFindBilling).toHaveBeenCalledWith('company-1');
  });

  it('shows a holder the billing-country note only when billing details exist', async () => {
    const first = render(await CompanySettingsPage());
    expect(
      screen.queryByText("Your billing details' country is used to work out tax.")
    ).not.toBeInTheDocument();
    first.unmount();

    mockFindBilling.mockResolvedValue({ companyId: 'company-1', countryCode: 'NZ' });
    render(await CompanySettingsPage());
    expect(
      screen.getByText("Your billing details' country is used to work out tax.")
    ).toBeInTheDocument();
  });

  it('shows a non-holder the billing country (it wins over the company country) with the note', async () => {
    denyCapabilities('manage_billing');
    mockFindBilling.mockResolvedValue({ companyId: 'company-1', countryCode: 'NZ' });
    render(await CompanySettingsPage());
    expect(screen.getByText('New Zealand')).toBeInTheDocument();
    expect(screen.queryByText('Australia')).not.toBeInTheDocument();
    expect(
      screen.getByText("Your billing details' country is used to work out tax.")
    ).toBeInTheDocument();
  });

  it('gives a holder the name read-only and an editable country select', async () => {
    render(await CompanySettingsPage());
    expect(screen.getByText('Northwind')).toBeInTheDocument();
    expect(screen.getByLabelText('Country')).toHaveValue('AU');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('gives a non-holder the read-only country name', async () => {
    denyCapabilities('manage_billing');
    render(await CompanySettingsPage());
    expect(screen.getByText('Australia')).toBeInTheDocument();
    expect(screen.queryByLabelText('Country')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('asks a non-holder to have an admin add a missing country', async () => {
    denyCapabilities('manage_billing');
    mockFindById.mockResolvedValue({ id: 'company-1', name: 'Northwind', countryCode: null });
    render(await CompanySettingsPage());
    expect(screen.getByText('Ask an admin of Northwind to add its country.')).toBeInTheDocument();
  });

  it('renders no h1 (the breadcrumb owns it) and keeps heading order under the chrome', async () => {
    const { container } = render(
      <div>
        <h1>Company</h1>
        {await CompanySettingsPage()}
      </div>
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: 'Company profile' })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('copy avoids absence-framed phrasings', async () => {
    denyCapabilities('manage_billing');
    mockFindById.mockResolvedValue({ id: 'company-1', name: 'Northwind', countryCode: null });
    const { container } = render(await CompanySettingsPage());
    for (const pattern of FORBIDDEN_PATTERNS) {
      expect(container.textContent ?? '').not.toMatch(pattern);
    }
  });
});
