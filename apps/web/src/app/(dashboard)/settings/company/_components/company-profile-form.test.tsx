import { describe, it, expect, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';

const { mockAction, mockRefresh, mockToastSuccess, mockToastError, mockCapture } = vi.hoisted(
  () => ({
    mockAction: vi.fn(),
    mockRefresh: vi.fn(),
    mockToastSuccess: vi.fn(),
    mockToastError: vi.fn(),
    mockCapture: vi.fn(),
  })
);

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('sonner', () => ({ toast: { success: mockToastSuccess, error: mockToastError } }));
vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }));
vi.mock('@/lib/actions/company/set-company-country', () => ({
  setCompanyCountryAction: (...a: unknown[]) => mockAction(...a),
}));
// Radix Select needs pointer-capture APIs JSDOM lacks; a native select exercises the form wiring.
vi.mock('@/components/balo/company/company-country-select', () => ({
  CompanyCountrySelect: ({
    id,
    value,
    onValueChange,
    disabled,
    invalid,
    'aria-describedby': describedBy,
  }: {
    id?: string;
    value: string;
    onValueChange: (code: string) => void;
    disabled?: boolean;
    invalid?: boolean;
    'aria-describedby'?: string;
  }) => (
    <select
      id={id}
      value={value}
      disabled={disabled}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      onChange={(event) => onValueChange(event.target.value)}
    >
      <option value="">Select a country</option>
      <option value="AU">Australia</option>
      <option value="NZ">New Zealand</option>
    </select>
  ),
}));

import { CompanyProfileForm } from './company-profile-form';

const COMPANY_ID = '22222222-2222-4222-8222-222222222222';

function renderForm(overrides: Partial<React.ComponentProps<typeof CompanyProfileForm>> = {}) {
  return render(
    <CompanyProfileForm
      companyId={COMPANY_ID}
      companyName="Northwind"
      countryCode="AU"
      billingCountryCode={null}
      canEdit
      {...overrides}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAction.mockResolvedValue({ success: true });
});

describe('CompanyProfileForm', () => {
  it('shows the company name as text, not an input', () => {
    renderForm();
    expect(screen.getByText('Northwind')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('keeps Save disabled until the country changes', async () => {
    const user = userEvent.setup();
    renderForm();
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Country'), 'NZ');
    expect(save).toBeEnabled();
    await user.selectOptions(screen.getByLabelText('Country'), 'AU');
    expect(save).toBeDisabled();
  });

  it('saves the new country, toasts, and refreshes', async () => {
    const user = userEvent.setup();
    renderForm();
    await user.selectOptions(screen.getByLabelText('Country'), 'NZ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Country saved'));
    expect(mockAction).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      countryCode: 'NZ',
      source: 'settings',
    });
    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('can set a first country on a company with none', async () => {
    const user = userEvent.setup();
    renderForm({ countryCode: null });
    expect(screen.getByLabelText('Country')).toHaveValue('');
    await user.selectOptions(screen.getByLabelText('Country'), 'AU');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalled());
  });

  it('shows the action error in a toast and keeps the draft so a retry needs no re-selecting', async () => {
    const user = userEvent.setup();
    mockAction.mockResolvedValue({
      success: false,
      error: 'Only a company owner or admin can change the country.',
    });
    renderForm();
    await user.selectOptions(screen.getByLabelText('Country'), 'NZ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        'Only a company owner or admin can change the country.'
      )
    );
    expect(mockToastSuccess).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Country')).toHaveValue('NZ');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('also shows the failure inline, linked to the select, and clears it on the next choice', async () => {
    const user = userEvent.setup();
    mockAction.mockResolvedValue({
      success: false,
      error: 'Only a company owner or admin can change the country.',
    });
    renderForm();
    await user.selectOptions(screen.getByLabelText('Country'), 'NZ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Only a company owner or admin can change the country.');
    expect(alert).toHaveClass('text-destructive');
    const select = screen.getByLabelText('Country');
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAttribute('aria-describedby', alert.id);

    await user.selectOptions(select, 'AU');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports a thrown action to Sentry and toasts a retry message', async () => {
    const user = userEvent.setup();
    mockAction.mockRejectedValue(new Error('network'));
    renderForm();
    await user.selectOptions(screen.getByLabelText('Country'), 'NZ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith("We couldn't save that. Please try again.")
    );
    expect(mockCapture).toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't save that. Please try again."
    );
  });

  it('notes that the billing details country is used for tax when billing details exist', () => {
    renderForm({ billingCountryCode: 'NZ' });
    expect(
      screen.getByText("Your billing details' country is used to work out tax.")
    ).toBeInTheDocument();
  });

  it('omits the billing note when there are no billing details', () => {
    renderForm();
    expect(
      screen.queryByText("Your billing details' country is used to work out tax.")
    ).not.toBeInTheDocument();
  });

  it('shows a non-holder the billing country over the company country, with the note', () => {
    renderForm({ canEdit: false, billingCountryCode: 'NZ' });
    expect(screen.getByText('New Zealand')).toBeInTheDocument();
    expect(screen.queryByText('Australia')).not.toBeInTheDocument();
    expect(
      screen.getByText("Your billing details' country is used to work out tax.")
    ).toBeInTheDocument();
  });

  it('renders the read-only country name for a non-holder', () => {
    renderForm({ canEdit: false });
    expect(screen.getByText('Australia')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('asks a non-holder to have an admin add a missing country', () => {
    renderForm({ canEdit: false, countryCode: null });
    expect(screen.getByText('Ask an admin of Northwind to add its country.')).toBeInTheDocument();
  });

  it('has no accessibility violations (holder and non-holder)', async () => {
    const holder = renderForm();
    expect(await axe(holder.container)).toHaveNoViolations();
    holder.unmount();
    const reader = renderForm({ canEdit: false });
    expect(await axe(reader.container)).toHaveNoViolations();
  });
});
