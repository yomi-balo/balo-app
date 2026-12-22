import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';

const mockSet = vi.hoisted(() => vi.fn());
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/set-delivered-to-australia', () => ({
  setDeliveredToAustraliaAction: (...args: unknown[]) => mockSet(...args),
}));

const mockRefresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh, push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

import { toast } from 'sonner';
import { TeamInAustraliaFlag } from './team-in-australia-flag';

const mockToast = vi.mocked(toast);
const LABEL = 'Work is delivered to a team in Australia';

describe('TeamInAustraliaFlag', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the label and the fine print, unchecked by default', () => {
    render(
      <TeamInAustraliaFlag
        requestId="req-1"
        companyId="co-1"
        deliveredToAustralia={false}
        companyFlagCompanyId={null}
      />
    );
    expect(screen.getByRole('checkbox', { name: LABEL })).not.toBeChecked();
    expect(
      screen.getByText('For an overseas client buying work for its Australian team. Adds GST.')
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set it for every project' })).toHaveAttribute(
      'href',
      '/admin/companies/co-1'
    );
  });

  it('reflects a saved flag', () => {
    render(
      <TeamInAustraliaFlag
        requestId="req-1"
        companyId="co-1"
        deliveredToAustralia
        companyFlagCompanyId={null}
      />
    );
    expect(screen.getByRole('checkbox', { name: LABEL })).toBeChecked();
  });

  it('opens the apply panel on toggle and locks the checkbox', async () => {
    render(
      <TeamInAustraliaFlag
        requestId="req-1"
        companyId="co-1"
        deliveredToAustralia={false}
        companyFlagCompanyId={null}
      />
    );

    await userEvent.click(screen.getByRole('checkbox', { name: LABEL }));

    expect(screen.getByRole('group', { name: 'Apply GST: team in Australia' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply GST' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: LABEL })).toBeDisabled();
    expect(screen.getByText('Can change until the tax locks.')).toBeInTheDocument();
  });

  it('opens the remove panel when the flag is already set', async () => {
    render(
      <TeamInAustraliaFlag
        requestId="req-1"
        companyId="co-1"
        deliveredToAustralia
        companyFlagCompanyId={null}
      />
    );

    await userEvent.click(screen.getByRole('checkbox', { name: LABEL }));

    expect(screen.getByRole('group', { name: 'Remove: team in Australia' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('closes the panel on Cancel', async () => {
    render(
      <TeamInAustraliaFlag
        requestId="req-1"
        companyId="co-1"
        deliveredToAustralia={false}
        companyFlagCompanyId={null}
      />
    );
    await userEvent.click(screen.getByRole('checkbox', { name: LABEL }));

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(
      screen.queryByRole('group', { name: 'Apply GST: team in Australia' })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: LABEL })).toBeEnabled();
  });

  it('submits the reason with the new value, toasts and closes', async () => {
    mockSet.mockResolvedValue({ success: true, message: 'GST applied: team in Australia.' });
    render(
      <TeamInAustraliaFlag
        requestId="req-1"
        companyId="co-1"
        deliveredToAustralia={false}
        companyFlagCompanyId={null}
      />
    );
    await userEvent.click(screen.getByRole('checkbox', { name: LABEL }));

    await userEvent.type(screen.getByRole('textbox'), 'Work is for the Sydney office.');
    await userEvent.click(screen.getByRole('button', { name: 'Apply GST' }));

    await waitFor(() =>
      expect(mockSet).toHaveBeenCalledWith({
        requestId: 'req-1',
        deliveredToAustralia: true,
        reason: 'Work is for the Sydney office.',
      })
    );
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith('GST applied: team in Australia.')
    );
    expect(mockRefresh).toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.queryByRole('group', { name: 'Apply GST: team in Australia' })
      ).not.toBeInTheDocument()
    );
  });

  it('sends false when removing the flag', async () => {
    mockSet.mockResolvedValue({ success: true, message: 'Team in Australia removed.' });
    render(
      <TeamInAustraliaFlag
        requestId="req-1"
        companyId="co-1"
        deliveredToAustralia
        companyFlagCompanyId={null}
      />
    );
    await userEvent.click(screen.getByRole('checkbox', { name: LABEL }));

    await userEvent.type(screen.getByRole('textbox'), 'Client confirmed overseas.');
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() =>
      expect(mockSet).toHaveBeenCalledWith({
        requestId: 'req-1',
        deliveredToAustralia: false,
        reason: 'Client confirmed overseas.',
      })
    );
  });

  it('shows a company-wide flag as checked and locked, linking to the company page', async () => {
    render(
      <TeamInAustraliaFlag
        requestId="req-1"
        companyId="co-1"
        deliveredToAustralia={false}
        companyFlagCompanyId="co-1"
      />
    );
    const checkbox = screen.getByRole('checkbox', { name: LABEL });

    expect(checkbox).toBeChecked();
    expect(checkbox).toBeDisabled();
    expect(
      screen.getByText('Set for every project from this company. Adds GST.')
    ).toBeInTheDocument();
    expect(screen.queryByText('This project is also flagged on its own.')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change it on the company page' })).toHaveAttribute(
      'href',
      '/admin/companies/co-1'
    );

    await userEvent.click(checkbox);
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });

  it('still lets the request’s own flag be removed while the company is flagged', async () => {
    mockSet.mockResolvedValue({ success: true, message: 'Removed.' });
    render(
      <TeamInAustraliaFlag
        requestId="req-1"
        companyId="co-1"
        deliveredToAustralia
        companyFlagCompanyId="co-1"
      />
    );
    expect(screen.getByText('This project is also flagged on its own.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('checkbox', { name: LABEL }));
    expect(screen.getByText('GST still applies from the company-wide flag.')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox'), 'Company flag covers it.');
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() =>
      expect(mockSet).toHaveBeenCalledWith({
        requestId: 'req-1',
        deliveredToAustralia: false,
        reason: 'Company flag covers it.',
      })
    );
  });
});
