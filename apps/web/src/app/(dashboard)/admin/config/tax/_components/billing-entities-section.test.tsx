import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, within } from '@/test/utils';
import userEvent from '@testing-library/user-event';

const { mockRefresh, mockUpdate, mockActivate } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockUpdate: vi.fn(),
  mockActivate: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('../_actions/update-billing-entity', () => ({
  updateBillingEntityAction: (...a: unknown[]) => mockUpdate(...a),
}));
vi.mock('../_actions/activate-billing-entity', () => ({
  activateBillingEntityAction: (...a: unknown[]) => mockActivate(...a),
}));

import { BillingEntitiesSection } from './billing-entities-section';
import { AU_ENTITY, IE_ENTITY, makeControl } from './tax-config-fixtures';

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});

beforeEach(() => vi.clearAllMocks());

const READY_IE = { ...IE_ENTITY, legalName: 'Balo Ireland Ltd', activationBlockers: [] as never[] };

describe('BillingEntitiesSection', () => {
  it('shows each company with its badge and meta line, and no Xero anywhere', () => {
    const { container } = render(
      <BillingEntitiesSection entities={[AU_ENTITY, IE_ENTITY]} canManage control={makeControl()} />
    );

    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Off')).toBeInTheDocument();
    expect(
      screen.getByText('Balo Technologies Pty Ltd · ABN 12 345 678 901 · Invoices in AUD')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Not set up yet. Add its details to switch it on.')
    ).toBeInTheDocument();
    expect(container.textContent?.toLowerCase()).not.toContain('xero');
  });

  it('lists the checklist for an inactive company only, with the blockers undone', () => {
    render(
      <BillingEntitiesSection entities={[AU_ENTITY, IE_ENTITY]} canManage control={makeControl()} />
    );
    const checklist = screen.getByRole('list', { name: 'Needed before switching on' });
    const items = within(checklist).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Legal name',
      'VAT number',
      'Address',
      'Irish VAT rate set in the tax rules below',
    ]);
    expect(items.every((item) => item.getAttribute('data-done') === 'false')).toBe(true);
    expect(screen.getAllByRole('list', { name: 'Needed before switching on' })).toHaveLength(1);
  });

  it('disables "Switch on" while there are blockers', () => {
    render(<BillingEntitiesSection entities={[IE_ENTITY]} canManage control={makeControl()} />);
    expect(screen.getByRole('button', { name: /switch on/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /add details/i })).toBeEnabled();
  });

  it('points the disabled "Switch on" at the checklist that explains why', () => {
    render(<BillingEntitiesSection entities={[IE_ENTITY]} canManage control={makeControl()} />);
    const checklist = screen.getByRole('list', { name: 'Needed before switching on' });
    expect(screen.getByRole('button', { name: /switch on/i })).toHaveAttribute(
      'aria-describedby',
      checklist.id
    );
  });

  it('stacks the actions under the text on mobile', () => {
    render(<BillingEntitiesSection entities={[IE_ENTITY]} canManage control={makeControl()} />);
    const actions = screen.getByRole('button', { name: /add details/i }).parentElement;
    expect(actions?.parentElement).toHaveClass('flex-col', 'sm:flex-row');
  });

  it('enables "Switch on" when ready, badges it, and opens the confirm panel via control', async () => {
    const control = makeControl();
    render(<BillingEntitiesSection entities={[READY_IE]} canManage control={control} />);

    expect(screen.getByText('Ready to switch on')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: /switch on/i });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(control.toggle).toHaveBeenCalledWith('entity-on', 'e-ie');
  });

  it('hides every action for a read-only viewer', () => {
    render(
      <BillingEntitiesSection
        entities={[AU_ENTITY, READY_IE]}
        canManage={false}
        control={makeControl()}
      />
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers Edit for an active company, which opens the details panel via control', async () => {
    const control = makeControl();
    render(<BillingEntitiesSection entities={[AU_ENTITY]} canManage control={control} />);
    expect(screen.queryByRole('button', { name: /switch on/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /edit/i }));
    expect(control.toggle).toHaveBeenCalledWith('entity-details', 'e-au');
  });

  describe('details form', () => {
    const open = { kind: 'entity-details', id: 'e-ie' } as const;

    it('has the company-specific tax number label, a currency select and no Xero row', () => {
      const { container } = render(
        <BillingEntitiesSection entities={[IE_ENTITY]} canManage control={makeControl(open)} />
      );
      expect(screen.getByLabelText(/^Legal name/)).toBeInTheDocument();
      expect(screen.getByLabelText(/^VAT number/)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Address on invoices/)).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Invoice currency' })).toBeInTheDocument();
      expect(container.textContent?.toLowerCase()).not.toContain('xero');
      expect(
        screen.getByText("Saving details doesn't switch Balo IE on or move any client.")
      ).toBeInTheDocument();
    });

    it('marks the required fields with an asterisk and aria-required, and caps their length', () => {
      render(
        <BillingEntitiesSection entities={[IE_ENTITY]} canManage control={makeControl(open)} />
      );
      for (const [label, max] of [
        [/^Legal name/, '200'],
        [/^VAT number/, '50'],
        [/^Address on invoices/, '500'],
      ] as const) {
        const field = screen.getByLabelText(label);
        expect(field).toHaveAttribute('aria-required', 'true');
        expect(field).toHaveAttribute('maxlength', max);
      }
      expect(screen.getAllByText('*', { selector: 'span[aria-hidden="true"]' })).toHaveLength(4);
    });

    it('opens with focus in the first field', () => {
      render(
        <BillingEntitiesSection entities={[IE_ENTITY]} canManage control={makeControl(open)} />
      );
      expect(screen.getByLabelText(/^Legal name/)).toHaveFocus();
    });

    it('focuses the first invalid field on a failed save, and clears its error when typed in', async () => {
      render(
        <BillingEntitiesSection entities={[IE_ENTITY]} canManage control={makeControl(open)} />
      );
      await userEvent.type(screen.getByLabelText('Reason'), 'Registered');
      await userEvent.click(screen.getByRole('button', { name: 'Save details' }));

      const legal = screen.getByLabelText(/^Legal name/);
      expect(legal).toHaveFocus();
      expect(legal).toHaveAttribute('aria-invalid', 'true');

      await userEvent.type(legal, 'B');
      expect(screen.queryByText("Add the company's legal name.")).not.toBeInTheDocument();
      expect(screen.getByText('Add the VAT number Revenue issued.')).toBeInTheDocument();
    });

    it('shows each blank-field error locally and does not call the action', async () => {
      render(
        <BillingEntitiesSection entities={[IE_ENTITY]} canManage control={makeControl(open)} />
      );
      await userEvent.type(screen.getByLabelText('Reason'), 'Registered');
      await userEvent.click(screen.getByRole('button', { name: 'Save details' }));

      expect(screen.getByText("Add the company's legal name.")).toBeInTheDocument();
      expect(screen.getByText('Add the VAT number Revenue issued.')).toBeInTheDocument();
      expect(screen.getByText('Add the registered address.')).toBeInTheDocument();
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('requires the reason too', async () => {
      render(
        <BillingEntitiesSection entities={[IE_ENTITY]} canManage control={makeControl(open)} />
      );
      await userEvent.click(screen.getByRole('button', { name: 'Save details' }));
      expect(
        screen.getByText('Add a reason so the audit log shows why this changed.')
      ).toBeInTheDocument();
    });

    it('saves trimmed-by-server values and reports the message', async () => {
      mockUpdate.mockResolvedValue({ success: true, message: 'Balo IE details saved.' });
      const control = makeControl(open);
      render(<BillingEntitiesSection entities={[IE_ENTITY]} canManage control={control} />);

      await userEvent.type(screen.getByLabelText(/^Legal name/), 'Balo Ireland Ltd');
      await userEvent.type(screen.getByLabelText(/^VAT number/), 'IE 1234567TA');
      await userEvent.type(screen.getByLabelText(/^Address on invoices/), '1 Sample St');
      await userEvent.type(screen.getByLabelText('Reason'), 'Registered');
      await userEvent.click(screen.getByRole('button', { name: 'Save details' }));

      await waitFor(() => expect(control.done).toHaveBeenCalledWith('Balo IE details saved.'));
      expect(mockUpdate).toHaveBeenCalledWith({
        entityId: 'e-ie',
        legalName: 'Balo Ireland Ltd',
        taxNumber: 'IE 1234567TA',
        address: '1 Sample St',
        invoiceCurrency: 'EUR',
        reason: 'Registered',
      });
    });

    it('shows a server field error under its field', async () => {
      mockUpdate.mockResolvedValue({
        success: false,
        error: 'Add the tax number.',
        field: 'taxNumber',
      });
      render(
        <BillingEntitiesSection
          entities={[{ ...IE_ENTITY, legalName: 'X', taxNumber: 'T', address: 'A' }]}
          canManage
          control={makeControl(open)}
        />
      );
      await userEvent.type(screen.getByLabelText('Reason'), 'Why');
      await userEvent.click(screen.getByRole('button', { name: 'Save details' }));
      expect(await screen.findByText('Add the tax number.')).toBeInTheDocument();
    });

    it('lets staff pick the invoice currency', async () => {
      mockUpdate.mockResolvedValue({ success: true, message: 'ok' });
      render(
        <BillingEntitiesSection
          entities={[{ ...READY_IE, taxNumber: 'T', address: 'A' }]}
          canManage
          control={makeControl(open)}
        />
      );
      await userEvent.click(screen.getByRole('combobox', { name: 'Invoice currency' }));
      await userEvent.click(await screen.findByRole('option', { name: 'Australian dollar (AUD)' }));
      await userEvent.type(screen.getByLabelText('Reason'), 'Why');
      await userEvent.click(screen.getByRole('button', { name: 'Save details' }));

      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ invoiceCurrency: 'AUD' }))
      );
    });
  });

  describe('activation panel', () => {
    it('confirms with a reason, with no Xero in the placeholder', async () => {
      mockActivate.mockResolvedValue({ success: true, message: 'Balo IE is on.' });
      const control = makeControl({ kind: 'entity-on', id: 'e-ie' });
      render(<BillingEntitiesSection entities={[READY_IE]} canManage control={control} />);

      const reason = screen.getByLabelText('Reason');
      expect(reason).toHaveAttribute(
        'placeholder',
        'For example: VAT registration confirmed by Revenue.'
      );
      expect(
        screen.getByText('No client moves until you point a region to Balo IE.')
      ).toBeInTheDocument();
      expect(
        screen.getByText(/no way to switch Balo IE off from this page, so check its details/)
      ).toBeInTheDocument();
      await userEvent.type(reason, 'Confirmed');
      await userEvent.click(screen.getByRole('button', { name: 'Switch on' }));

      await waitFor(() => expect(control.done).toHaveBeenCalledWith('Balo IE is on.'));
      expect(mockActivate).toHaveBeenCalledWith({ entityId: 'e-ie', reason: 'Confirmed' });
    });
  });
});
