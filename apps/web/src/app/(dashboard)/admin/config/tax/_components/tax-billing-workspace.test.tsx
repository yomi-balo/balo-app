import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';

const { mockRefresh, mockSetEnabled } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockSetEnabled: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('../_actions/set-tax-rule-enabled', () => ({
  setTaxRuleEnabledAction: (...a: unknown[]) => mockSetEnabled(...a),
}));
vi.mock('../_actions/update-tax-rule', () => ({ updateTaxRuleAction: vi.fn() }));
vi.mock('../_actions/set-billing-routing', () => ({ setBillingRoutingAction: vi.fn() }));
vi.mock('../_actions/update-billing-entity', () => ({ updateBillingEntityAction: vi.fn() }));
vi.mock('../_actions/activate-billing-entity', () => ({ activateBillingEntityAction: vi.fn() }));

import { TaxBillingWorkspace } from './tax-billing-workspace';
import { CHANGES, CONFIG } from './tax-config-fixtures';

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});

beforeEach(() => vi.clearAllMocks());

describe('TaxBillingWorkspace', () => {
  it('renders the header, back link and all four sections', () => {
    render(<TaxBillingWorkspace config={CONFIG} changes={CHANGES} canManage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Tax and billing' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to catalogue/i })).toHaveAttribute(
      'href',
      '/admin/catalogue'
    );
    for (const name of ['Billing companies', 'Who bills whom', 'Tax rules', 'Recent changes']) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    }
    expect(screen.queryByText(/manage billing config permission/i)).not.toBeInTheDocument();
  });

  it('offers the GST summary download only to a viewer who can manage billing config', () => {
    const { unmount } = render(<TaxBillingWorkspace config={CONFIG} changes={CHANGES} canManage />);
    expect(screen.getByRole('heading', { level: 2, name: 'GST summary' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download CSV' })).toBeInTheDocument();
    unmount();

    render(<TaxBillingWorkspace config={CONFIG} changes={CHANGES} canManage={false} />);
    expect(screen.queryByRole('heading', { name: 'GST summary' })).not.toBeInTheDocument();
  });

  it('has no GST summary when the config failed to load', () => {
    render(<TaxBillingWorkspace config={null} changes={CHANGES} canManage />);
    expect(screen.queryByRole('heading', { name: 'GST summary' })).not.toBeInTheDocument();
  });

  it('is read-only for a viewer without the capability', () => {
    render(<TaxBillingWorkspace config={CONFIG} changes={CHANGES} canManage={false} />);

    expect(
      screen.getByText(
        'You can see these settings. Changing them needs the Manage billing config permission.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /edit|add details|switch on/i })
    ).not.toBeInTheDocument();
    for (const toggle of screen.getAllByRole('switch')) expect(toggle).toBeDisabled();
    for (const select of screen.getAllByRole('combobox')) expect(select).toBeDisabled();
  });

  it('replaces the three config sections with one error state when config failed to load', async () => {
    render(<TaxBillingWorkspace config={null} changes={CHANGES} canManage />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      "We couldn't load the tax and billing settings"
    );
    expect(screen.queryByRole('heading', { level: 2, name: 'Tax rules' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Recent changes' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('keeps only one panel open at a time', async () => {
    render(<TaxBillingWorkspace config={CONFIG} changes={CHANGES} canManage />);

    await userEvent.click(
      screen.getByRole('button', { name: 'Edit Clients in Australia, Balo AU' })
    );
    expect(
      screen.getByRole('group', { name: 'Balo AU · Clients in Australia' })
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('switch', { name: 'Clients outside Australia, Balo AU' })
    );
    expect(
      screen.queryByRole('group', { name: 'Balo AU · Clients in Australia' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: 'Switch off: Clients outside Australia' })
    ).toBeInTheDocument();
  });

  it('toggles a panel shut when its trigger is pressed again', async () => {
    render(<TaxBillingWorkspace config={CONFIG} changes={CHANGES} canManage />);
    const edit = screen.getByRole('button', { name: 'Edit Clients in Australia, Balo AU' });

    await userEvent.click(edit);
    await userEvent.click(edit);
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });

  it('after a save: closes the panel, shows the message in the status line and focuses it', async () => {
    mockSetEnabled.mockResolvedValue({
      success: true,
      message: 'Saved. Clients in Australia billed by Balo AU: rule off.',
    });
    render(<TaxBillingWorkspace config={CONFIG} changes={CHANGES} canManage />);

    await userEvent.click(screen.getByRole('switch', { name: 'Clients in Australia, Balo AU' }));
    await userEvent.type(screen.getByLabelText('Reason'), 'Paused');
    await userEvent.click(screen.getByRole('button', { name: 'Switch off' }));

    const status = await screen.findByText(
      'Saved. Clients in Australia billed by Balo AU: rule off.'
    );
    await waitFor(() => expect(status).toHaveFocus());
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('leaves the panel the user moved to open when an earlier save resolves late', async () => {
    let finishSave: (value: { success: true; message: string }) => void = () => undefined;
    mockSetEnabled.mockReturnValue(
      new Promise((resolve) => {
        finishSave = resolve;
      })
    );
    render(<TaxBillingWorkspace config={CONFIG} changes={CHANGES} canManage />);

    await userEvent.click(screen.getByRole('switch', { name: 'Clients in Australia, Balo AU' }));
    await userEvent.type(screen.getByLabelText('Reason'), 'Paused');
    await userEvent.click(screen.getByRole('button', { name: 'Switch off' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Edit Clients outside Australia, Balo AU' })
    );

    finishSave({ success: true, message: 'Saved late.' });
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());

    expect(
      screen.getByRole('group', { name: 'Balo AU · Clients outside Australia' })
    ).toBeInTheDocument();
    expect(screen.queryByText('Saved late.', { selector: 'p' })).not.toBeInTheDocument();
  });

  it('clears the status line when the next panel opens', async () => {
    mockSetEnabled.mockResolvedValue({ success: true, message: 'Saved once.' });
    render(<TaxBillingWorkspace config={CONFIG} changes={CHANGES} canManage />);

    await userEvent.click(screen.getByRole('switch', { name: 'Clients in Australia, Balo AU' }));
    await userEvent.type(screen.getByLabelText('Reason'), 'Paused');
    await userEvent.click(screen.getByRole('button', { name: 'Switch off' }));
    await screen.findByText('Saved once.');

    await userEvent.click(
      screen.getByRole('button', { name: 'Edit Clients in Australia, Balo AU' })
    );
    expect(screen.queryByText('Saved once.')).not.toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <TaxBillingWorkspace config={CONFIG} changes={CHANGES} canManage />
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
