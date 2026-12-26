import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/utils';
import type { StarterActionResult, StarterDto } from '../_lib/starters-admin-types';
import { StarterDialog, type EditTarget } from './starter-dialog';
import { liveStarter } from './starters-fixtures';

const TODAY = '2026-12-24';
const LIVE_ROWS = [1, 2, 3, 4, 5].map((n) => liveStarter(n));
const FOUR_ROWS = LIVE_ROWS.slice(0, 4);

const STARTER: StarterDto = {
  id: 'live-5',
  label: 'Live 5',
  text: 'Live text 5',
  origin: 'seed',
  sortOrder: 5,
  pin: null,
  closestStarterId: null,
};

interface Overrides {
  target?: EditTarget;
  liveRows?: typeof LIVE_ROWS;
  busy?: boolean;
  onSave?: (v: unknown) => Promise<StarterActionResult>;
}

function setup(overrides: Overrides = {}) {
  const onSave = vi.fn(
    overrides.onSave ?? (async () => ({ success: true as const, message: 'ok' }))
  );
  const props = {
    onSave,
    onMerge: vi.fn(),
    onHide: vi.fn(),
    onClose: vi.fn(),
  };
  render(
    <StarterDialog
      target={overrides.target ?? { kind: 'new' }}
      liveRows={overrides.liveRows ?? LIVE_ROWS}
      today={TODAY}
      busy={overrides.busy ?? false}
      {...props}
    />
  );
  return props;
}

const type = (name: RegExp | string, value: string): void => {
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
};

describe('StarterDialog', () => {
  it('adds an option: Add option stays disabled until label and text are filled, with a counter', async () => {
    const { onSave } = setup();
    expect(screen.getByRole('heading', { name: 'Add an option' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add option' })).toBeDisabled();
    expect(screen.getByText('0 / 40')).toBeInTheDocument();

    type('Label', '  Get ready for renewal ');
    type('What it fills in', ' We want to ');
    expect(screen.getByText('24 / 40')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        label: 'Get ready for renewal',
        text: 'We want to',
        pin: null,
      })
    );
  });

  it('caps the label at 40 characters and the text at 300, with a counter, both required', () => {
    setup();
    expect(screen.getByLabelText('Label')).toHaveAttribute('maxlength', '40');
    expect(screen.getByLabelText('Label')).toBeRequired();
    const text = screen.getByLabelText('What it fills in');
    expect(text).toHaveAttribute('maxlength', '300');
    expect(text).toBeRequired();
    expect(text).toHaveAttribute('aria-required', 'true');
    expect(screen.getByText('0 / 300')).toBeInTheDocument();
    type('What it fills in', 'We want to');
    expect(screen.getByText('10 / 300')).toBeInTheDocument();
  });

  it('pins for a set time: labels both days as Sydney, previews the effect, saves the pin', async () => {
    const { onSave } = setup({ target: { kind: 'new' } });
    type('Label', 'Renewal');
    type('What it fills in', 'We want to');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pin to the front for a set time' }));

    expect(screen.getByLabelText('First day (Sydney time)')).toHaveValue(TODAY);
    expect(screen.getByLabelText('Last day (Sydney time)')).toHaveValue('2027-01-23');
    type('First day (Sydney time)', '2027-01-05');
    type('Last day (Sydney time)', '2027-02-15');
    expect(
      screen.getByText(/Takes the place of “Live 4” from 5 Jan to 15 Feb/)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ pin: { startDate: '2027-01-05', endDate: '2027-02-15' } })
      )
    );
  });

  it('blocks saving a pin whose last day is before its first day', () => {
    setup();
    type('Label', 'Renewal');
    type('What it fills in', 'We want to');
    fireEvent.click(screen.getByRole('checkbox', { name: /Pin to the front/ }));
    type('Last day (Sydney time)', '2026-12-01');
    const message = screen.getByText('The last day must be on or after the first day.');
    expect(message).toBeInTheDocument();
    expect(message).toHaveClass('text-destructive');
    for (const name of ['First day (Sydney time)', 'Last day (Sydney time)']) {
      const input = screen.getByLabelText(name);
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(input).toHaveAttribute('aria-describedby', message.id);
    }
    expect(screen.getByLabelText('Last day (Sydney time)')).toHaveAttribute('min', TODAY);
    expect(screen.getByRole('button', { name: 'Add option' })).toBeDisabled();
  });

  it('does not flag valid pin dates as invalid', () => {
    setup();
    fireEvent.click(screen.getByRole('checkbox', { name: /Pin to the front/ }));
    expect(screen.getByLabelText('First day (Sydney time)')).toHaveAttribute(
      'aria-invalid',
      'false'
    );
  });

  it('shows a label_taken failure as a field error and keeps the dialog usable', async () => {
    setup({
      onSave: async () => ({
        success: false,
        error: 'taken',
        code: 'label_taken',
      }),
    });
    type('Label', 'Move from HubSpot');
    type('What it fills in', 'We want to');
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));

    expect(await screen.findByText('Another option already uses that label.')).toBeInTheDocument();
    expect(screen.getByLabelText('Label')).toHaveAttribute('aria-invalid', 'true');
    type('Label', 'Move from HubSpot 2');
    expect(screen.queryByText('Another option already uses that label.')).not.toBeInTheDocument();
  });

  it('shows any other failure as an alert', async () => {
    setup({ onSave: async () => ({ success: false, error: 'That option changed.' }) });
    type('Label', 'A');
    type('What it fills in', 'B');
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That option changed.');
  });

  it('edits a suggestion with Save and approve, prefilled', () => {
    setup({ target: { kind: 'suggested', starter: STARTER } });
    expect(screen.getByRole('heading', { name: 'Edit suggestion' })).toBeInTheDocument();
    expect(screen.getByLabelText('Label')).toHaveValue('Live 5');
    expect(screen.getByRole('button', { name: 'Save and approve' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Hide from clients' })).not.toBeInTheDocument();
  });

  it('prefills an existing pin on a live option', () => {
    setup({
      target: {
        kind: 'live',
        starter: { ...STARTER, pin: { startDate: '2027-01-05', endDate: '2027-01-31' } },
      },
    });
    expect(screen.getByRole('checkbox', { name: /Pin to the front/ })).toBeChecked();
    expect(screen.getByLabelText('First day (Sydney time)')).toHaveValue('2027-01-05');
  });

  it('a live option can merge or hide when more than four are live', () => {
    const { onMerge, onHide } = setup({ target: { kind: 'live', starter: STARTER } });
    expect(screen.getByRole('heading', { name: 'Edit option' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Merge into another' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide from clients' }));
    expect(onMerge).toHaveBeenCalledWith('live-5');
    expect(onHide).toHaveBeenCalledWith('live-5');
  });

  it('disables merge and hide with the reason when only four are live', () => {
    setup({ target: { kind: 'live', starter: STARTER }, liveRows: FOUR_ROWS });
    expect(screen.getByRole('button', { name: 'Merge into another' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Hide from clients' })).toBeDisabled();
    expect(
      screen.getByText('Clients always see four options, so add or approve another first.')
    ).toBeInTheDocument();
  });

  it('closes on Cancel and disables Save while busy', () => {
    const { onClose } = setup({ target: { kind: 'live', starter: STARTER }, busy: true });
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });
});
