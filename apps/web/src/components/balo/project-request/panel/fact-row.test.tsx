import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { FactRow, OptionButtons } from './fact-row';

const OPTIONS = [
  { value: 'under_10', label: 'Under 10' },
  { value: '10_to_50', label: '10 to 50' },
];

function Harness({
  valueLabel,
  assumed = false,
  onPick = vi.fn(),
}: Readonly<{ valueLabel: string | null; assumed?: boolean; onPick?: (v: string) => void }>) {
  const [open, setOpen] = useState(false);
  return (
    <FactRow
      label="People using it"
      valueLabel={valueLabel}
      assumed={assumed}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <OptionButtons options={OPTIONS} selectedValue="under_10" onPick={onPick} />
    </FactRow>
  );
}

describe('FactRow', () => {
  it('reads "Not given yet" with an Add control when the fact has no value', () => {
    render(<Harness valueLabel={null} />);
    expect(screen.getByText('Not given yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add People using it' })).toBeInTheDocument();
  });

  it('tags an assumed value and offers Change', () => {
    render(<Harness valueLabel="Under 10" assumed />);
    expect(screen.getByText('Assumed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change People using it' })).toBeInTheDocument();
  });

  it('opens and closes by keyboard, carrying aria-expanded', async () => {
    const user = userEvent.setup();
    render(<Harness valueLabel="Under 10" />);
    const toggle = screen.getByRole('button', { name: 'Change People using it' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    toggle.focus();
    await user.keyboard('{Enter}');
    const close = screen.getByRole('button', { name: 'Close People using it' });
    expect(close).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Under 10' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: '10 to 50' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );

    await user.keyboard(' ');
    expect(screen.queryByRole('button', { name: '10 to 50' })).not.toBeInTheDocument();
  });

  it('hands a pick back, wraps its options and keeps a 44px target', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<Harness valueLabel="Under 10" onPick={onPick} />);
    await user.click(screen.getByRole('button', { name: 'Change People using it' }));
    const option = screen.getByRole('button', { name: '10 to 50' });
    expect(option.className).toContain('min-h-11');
    expect(option.parentElement?.className).toContain('flex-wrap');
    await user.click(option);
    expect(onPick).toHaveBeenCalledWith('10_to_50');
  });
});

describe('OptionButtons: typing your own', () => {
  it('saves what is typed, capped at the timeline length', async () => {
    const user = userEvent.setup();
    const onCustom = vi.fn();
    render(
      <OptionButtons options={OPTIONS} selectedValue={null} onPick={vi.fn()} onCustom={onCustom} />
    );
    expect(screen.queryByLabelText('Your deadline')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Type your own' }));
    const input = screen.getByLabelText('Your deadline');
    expect(input).toHaveAttribute('maxlength', '120');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.type(input, '  End of Q3 ');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onCustom).toHaveBeenCalledWith('End of Q3');
  });

  it('saves on Enter', async () => {
    const user = userEvent.setup();
    const onCustom = vi.fn();
    render(
      <OptionButtons
        options={OPTIONS}
        selectedValue={null}
        onPick={vi.fn()}
        onCustom={onCustom}
        customInitial="Mid-year"
      />
    );
    await user.click(screen.getByRole('button', { name: 'Type your own' }));
    await user.type(screen.getByLabelText('Your deadline'), '{Enter}');
    expect(onCustom).toHaveBeenCalledWith('Mid-year');
  });
});
