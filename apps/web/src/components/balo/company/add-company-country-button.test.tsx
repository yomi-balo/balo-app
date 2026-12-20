import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const mockCaptureException = vi.fn();
vi.mock('@sentry/nextjs', () => ({
  captureException: (...args: unknown[]) => mockCaptureException(...args),
}));

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

const setCompanyCountryAction = vi.fn<(input: unknown) => Promise<unknown>>();
vi.mock('@/lib/actions/company/set-company-country', () => ({
  setCompanyCountryAction: (input: unknown) => setCompanyCountryAction(input),
}));

// Radix Select needs pointer-capture APIs JSDOM lacks; a native select exercises this
// component's own wiring (value, change, disabled, label association).
vi.mock('./company-country-select', () => ({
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
      <option value="">Select</option>
      <option value="AU">Australia</option>
      <option value="NZ">New Zealand</option>
    </select>
  ),
}));

import { AddCompanyCountryButton } from './add-company-country-button';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const mockToast = vi.mocked(toast);

async function openDialog(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  render(<AddCompanyCountryButton companyId={COMPANY_ID} />);
  await user.click(screen.getByRole('button', { name: 'Add country' }));
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  setCompanyCountryAction.mockResolvedValue({ success: true });
});

describe('AddCompanyCountryButton', () => {
  it('opens a dialog with a labelled country field and Save disabled until one is chosen', async () => {
    await openDialog();

    expect(screen.getByRole('dialog', { name: /add your company.s country/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Country')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save country' })).toBeDisabled();
  });

  it('saves the chosen country as a proposal prompt, then toasts and refreshes', async () => {
    const user = await openDialog();

    await user.selectOptions(screen.getByLabelText('Country'), 'NZ');
    await user.click(screen.getByRole('button', { name: 'Save country' }));

    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Country added'));
    expect(setCompanyCountryAction).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      countryCode: 'NZ',
      source: 'proposal_prompt',
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the dialog open and toasts the reason when the action refuses', async () => {
    setCompanyCountryAction.mockResolvedValue({
      success: false,
      error: 'Only a company owner or admin can change the country.',
    });
    const user = await openDialog();

    await user.selectOptions(screen.getByLabelText('Country'), 'AU');
    await user.click(screen.getByRole('button', { name: 'Save country' }));

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        'Only a company owner or admin can change the country.'
      )
    );
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('also shows the refusal inline beside the select and clears it on the next choice', async () => {
    setCompanyCountryAction.mockResolvedValue({
      success: false,
      error: 'Only a company owner or admin can change the country.',
    });
    const user = await openDialog();
    await user.selectOptions(screen.getByLabelText('Country'), 'AU');
    await user.click(screen.getByRole('button', { name: 'Save country' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Only a company owner or admin can change the country.');
    expect(alert).toHaveClass('text-destructive');
    expect(screen.getByLabelText('Country')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Country')).toHaveAttribute('aria-describedby', alert.id);

    await user.selectOptions(screen.getByLabelText('Country'), 'NZ');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('toasts a retry message and stays open when the action throws', async () => {
    setCompanyCountryAction.mockRejectedValue(new Error('network'));
    const user = await openDialog();

    await user.selectOptions(screen.getByLabelText('Country'), 'AU');
    await user.click(screen.getByRole('button', { name: 'Save country' }));

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith('Could not save the country. Please try again.')
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not save the country. Please try again.'
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('forgets the choice when cancelled', async () => {
    const user = await openDialog();
    await user.selectOptions(screen.getByLabelText('Country'), 'AU');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add country' }));
    expect(screen.getByLabelText('Country')).toHaveValue('');
    expect(setCompanyCountryAction).not.toHaveBeenCalled();
  });

  it('shows a pending state and blocks a second save while the action is in flight', async () => {
    let release: (value: unknown) => void = () => undefined;
    setCompanyCountryAction.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    const user = await openDialog();

    await user.selectOptions(screen.getByLabelText('Country'), 'AU');
    await user.click(screen.getByRole('button', { name: 'Save country' }));

    expect(screen.getByRole('button', { name: 'Save country' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByLabelText('Country')).toBeDisabled();

    release({ success: true });
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledTimes(1));
    expect(setCompanyCountryAction).toHaveBeenCalledTimes(1);
  });
});
