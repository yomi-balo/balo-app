import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@/test/utils';
import userEvent from '@testing-library/user-event';

const { mockUpdateRule, mockSetEnabled } = vi.hoisted(() => ({
  mockUpdateRule: vi.fn(),
  mockSetEnabled: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('../_actions/update-tax-rule', () => ({
  updateTaxRuleAction: (...a: unknown[]) => mockUpdateRule(...a),
}));
vi.mock('../_actions/set-tax-rule-enabled', () => ({
  setTaxRuleEnabledAction: (...a: unknown[]) => mockSetEnabled(...a),
}));

import { TaxRulesSection } from './tax-rules-section';
import {
  AU_DOMESTIC_RULE,
  AU_ENTITY,
  AU_FOREIGN_RULE,
  IE_DOMESTIC_RULE,
  IE_ENTITY,
  IE_EU_VALID_RULE,
  RULES,
  makeControl,
} from './tax-config-fixtures';

beforeEach(() => vi.clearAllMocks());

const entities = [AU_ENTITY, IE_ENTITY];

describe('TaxRulesSection', () => {
  it('groups rules by company and words each charge and note', () => {
    render(<TaxRulesSection entities={entities} rules={RULES} canManage control={makeControl()} />);

    expect(screen.getByRole('heading', { name: /Balo AU/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Balo IE/ })).toBeInTheDocument();
    expect(screen.getByText('GST 10%')).toBeInTheDocument();
    expect(
      screen.getByText(/No tax · Invoice note: "GST-free: export of services"/)
    ).toBeInTheDocument();
    expect(screen.getByText('VAT — rate not set')).toBeInTheDocument();
  });

  it('mutes IE with a badge while it is off, and badges the unset rate', () => {
    render(<TaxRulesSection entities={entities} rules={RULES} canManage control={makeControl()} />);
    expect(screen.getByText('Off · applies once switched on')).toBeInTheDocument();
    expect(screen.getByText('Rate not set')).toBeInTheDocument();
  });

  it('badges a switched-off rule "Off · invoices held"', () => {
    render(
      <TaxRulesSection
        entities={[AU_ENTITY]}
        rules={[{ ...AU_DOMESTIC_RULE, enabled: false }]}
        canManage
        control={makeControl()}
      />
    );
    expect(screen.getByText('Off · invoices held')).toBeInTheDocument();
    expect(screen.queryByText('Off · applies once switched on')).not.toBeInTheDocument();
  });

  it('is read-only without the capability: no Edit buttons, disabled switches', () => {
    render(
      <TaxRulesSection
        entities={entities}
        rules={RULES}
        canManage={false}
        control={makeControl()}
      />
    );
    expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument();
    for (const toggle of screen.getAllByRole('switch')) {
      expect(toggle).toBeDisabled();
    }
  });

  it('gives each switch a 44px hit target and leaves the controls at full strength', () => {
    render(
      <TaxRulesSection
        entities={entities}
        rules={[{ ...AU_DOMESTIC_RULE, enabled: false }]}
        canManage
        control={makeControl()}
      />
    );
    const toggle = screen.getByRole('switch');
    expect(toggle.parentElement).toHaveClass('min-h-[44px]', 'min-w-[44px]');
    const row = toggle.closest('[data-muted="true"]');
    expect(row).not.toBeNull();
    expect(row?.className).not.toContain('opacity');
    expect(row?.parentElement?.parentElement?.className).not.toContain('opacity');
  });

  it('opens edit and toggle panels through control', async () => {
    const control = makeControl();
    render(
      <TaxRulesSection
        entities={[AU_ENTITY]}
        rules={[AU_DOMESTIC_RULE]}
        canManage
        control={control}
      />
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Edit Clients in Australia, Balo AU' })
    );
    expect(control.toggle).toHaveBeenCalledWith('rule', 'r-au-in');
    await userEvent.click(screen.getByRole('switch', { name: 'Clients in Australia, Balo AU' }));
    expect(control.toggle).toHaveBeenCalledWith('toggle', 'r-au-in');
  });

  describe('edit form', () => {
    const open = { kind: 'rule', id: 'r-au-in' } as const;
    const renderEdit = (rule = AU_DOMESTIC_RULE, control = makeControl({ ...open, id: rule.id })) =>
      render(<TaxRulesSection entities={entities} rules={[rule]} canManage control={control} />);

    it('starts from the rule’s values with no before → after line', () => {
      renderEdit();
      expect(screen.getByLabelText('Tax name')).toHaveValue('GST');
      expect(screen.getByLabelText('Rate')).toHaveValue('10');
      expect(screen.queryByText('→')).not.toBeInTheDocument();
    });

    it('shows the before → after line once the rate changes and parses', async () => {
      renderEdit();
      const rate = screen.getByLabelText('Rate');
      await userEvent.clear(rate);
      await userEvent.type(rate, '12.5');

      const group = screen.getByRole('group', { name: 'Balo AU · Clients in Australia' });
      expect(within(group).getByText('GST 10%')).toBeInTheDocument();
      expect(within(group).getByText('GST 12.5%')).toBeInTheDocument();
    });

    it('reads the before → after line as "Currently … Will become …" for screen readers', async () => {
      renderEdit();
      const rate = screen.getByLabelText('Rate');
      await userEvent.clear(rate);
      await userEvent.type(rate, '12');

      const group = screen.getByRole('group', { name: 'Balo AU · Clients in Australia' });
      expect(within(group).getByText('Currently')).toHaveClass('sr-only');
      expect(within(group).getByText('Will become')).toHaveClass('sr-only');
    });

    it('words a note-only change without a before → after charge line', async () => {
      renderEdit();
      await userEvent.type(screen.getByLabelText('Invoice note'), 'New note');

      expect(screen.getByText('The invoice note will change.')).toBeInTheDocument();
      expect(screen.queryByText('→')).not.toBeInTheDocument();
    });

    it('says the invoice note will be removed when it is cleared', async () => {
      renderEdit(AU_FOREIGN_RULE);
      await userEvent.clear(screen.getByLabelText('Invoice note'));

      expect(screen.getByText('The invoice note will be removed.')).toBeInTheDocument();
    });

    it('caps the inputs at the same lengths the action accepts', () => {
      renderEdit();
      expect(screen.getByLabelText('Tax name')).toHaveAttribute('maxlength', '40');
      expect(screen.getByLabelText('Rate')).toHaveAttribute('maxlength', '10');
      expect(screen.getByLabelText('Invoice note')).toHaveAttribute('maxlength', '200');
    });

    it('clears a field error as soon as that field changes, and focuses the first invalid field', async () => {
      renderEdit();
      const rate = screen.getByLabelText('Rate');
      await userEvent.clear(rate);
      await userEvent.type(rate, 'abc');
      await userEvent.type(screen.getByLabelText('Reason'), 'Why');
      await userEvent.click(screen.getByRole('button', { name: 'Save rule' }));

      expect(
        screen.getByText('Enter a rate from 0 to 100, with up to two decimals.')
      ).toBeInTheDocument();
      expect(rate).toHaveFocus();

      await userEvent.type(rate, '1');
      expect(
        screen.queryByText('Enter a rate from 0 to 100, with up to two decimals.')
      ).not.toBeInTheDocument();
    });

    it('shows the rate error copy for an unparseable rate and does not call the action', async () => {
      renderEdit();
      const rate = screen.getByLabelText('Rate');
      await userEvent.clear(rate);
      await userEvent.type(rate, '10.005');
      await userEvent.type(screen.getByLabelText('Reason'), 'Law');
      await userEvent.click(screen.getByRole('button', { name: 'Save rule' }));

      expect(
        screen.getByText('Enter a rate from 0 to 100, with up to two decimals.')
      ).toBeInTheDocument();
      expect(mockUpdateRule).not.toHaveBeenCalled();
    });

    it('asks for a tax name when the rate is above zero', async () => {
      renderEdit();
      await userEvent.clear(screen.getByLabelText('Tax name'));
      await userEvent.type(screen.getByLabelText('Reason'), 'Law');
      await userEvent.click(screen.getByRole('button', { name: 'Save rule' }));

      expect(screen.getByText('Name the tax, for example GST or VAT.')).toBeInTheDocument();
      expect(mockUpdateRule).not.toHaveBeenCalled();
    });

    it('allows a blank tax name at a zero rate and saves with the raw typed values', async () => {
      mockUpdateRule.mockResolvedValue({ success: true, message: 'Saved.' });
      const control = makeControl({ kind: 'rule', id: 'r-au-out' });
      renderEdit(AU_FOREIGN_RULE, control);

      await userEvent.clear(screen.getByLabelText('Tax name'));
      await userEvent.type(screen.getByLabelText('Reason'), 'Tidy');
      await userEvent.click(screen.getByRole('button', { name: 'Save rule' }));

      await waitFor(() => expect(control.done).toHaveBeenCalledWith('Saved.'));
      expect(mockUpdateRule).toHaveBeenCalledWith({
        ruleId: 'r-au-out',
        taxLabel: '',
        ratePercent: '0',
        invoiceNote: 'GST-free: export of services',
        reason: 'Tidy',
      });
    });

    it('starts blank for a rule whose rate is not set, and shows a server rate error', async () => {
      mockUpdateRule.mockResolvedValue({
        success: false,
        error: 'Server says no rate',
        field: 'ratePercent',
      });
      renderEdit(IE_DOMESTIC_RULE, makeControl({ kind: 'rule', id: 'r-ie-in' }));

      const rate = screen.getByLabelText('Rate');
      expect(rate).toHaveValue('');
      await userEvent.type(rate, '23');
      await userEvent.type(screen.getByLabelText('Reason'), 'Revenue rate');
      await userEvent.click(screen.getByRole('button', { name: 'Save rule' }));

      expect(await screen.findByText('Server says no rate')).toBeInTheDocument();
    });

    it('shows a server tax-name error under the tax name', async () => {
      mockUpdateRule.mockResolvedValue({
        success: false,
        error: 'Server says name',
        field: 'taxLabel',
      });
      renderEdit();
      await userEvent.type(screen.getByLabelText('Reason'), 'Why');
      await userEvent.click(screen.getByRole('button', { name: 'Save rule' }));
      expect(await screen.findByText('Server says name')).toBeInTheDocument();
    });
  });

  describe('toggle form', () => {
    it('warns in amber, with the held-invoices copy, when switching OFF', async () => {
      mockSetEnabled.mockResolvedValue({ success: true, message: 'Saved.' });
      const control = makeControl({ kind: 'toggle', id: 'r-au-in' });
      render(
        <TaxRulesSection
          entities={entities}
          rules={[AU_DOMESTIC_RULE]}
          canManage
          control={control}
        />
      );

      expect(
        screen.getByRole('group', { name: 'Switch off: Clients in Australia' })
      ).toBeInTheDocument();
      const warning = screen.getByRole('note');
      expect(warning).toHaveTextContent('Invoices for these clients will be held');
      expect(warning).toHaveTextContent(
        'No other Balo AU rule covers "Clients in Australia". While this rule is off, their invoices are held and they can\'t top up by hand. Automatic top-ups and end-of-call charges still go through without tax. The admin queue shows each one.'
      );
      expect(warning.className).toContain('border-warning/30');

      await userEvent.type(screen.getByLabelText('Reason'), 'Paused');
      await userEvent.click(screen.getByRole('button', { name: 'Switch off' }));
      await waitFor(() => expect(control.done).toHaveBeenCalledWith('Saved.'));
      expect(mockSetEnabled).toHaveBeenCalledWith({
        ruleId: 'r-au-in',
        enabled: false,
        reason: 'Paused',
      });
    });

    it('keeps the held warning when switching ON a rule that has no rate yet', () => {
      render(
        <TaxRulesSection
          entities={entities}
          rules={[{ ...IE_DOMESTIC_RULE, enabled: false }]}
          canManage
          control={makeControl({ kind: 'toggle', id: 'r-ie-in' })}
        />
      );
      expect(screen.getByRole('note')).toHaveTextContent(
        'Invoices for these clients stay held until a rate is set'
      );
    });

    it('has no warning when switching a rule back ON', () => {
      render(
        <TaxRulesSection
          entities={entities}
          rules={[{ ...IE_EU_VALID_RULE, enabled: false }]}
          canManage
          control={makeControl({ kind: 'toggle', id: 'r-ie-eu-valid' })}
        />
      );
      expect(
        screen.getByRole('group', { name: 'Switch on: Other EU, with a valid VAT number' })
      ).toBeInTheDocument();
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Switch on' })).toBeInTheDocument();
    });
  });
});
