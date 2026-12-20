import { createContext, useContext, type ReactNode } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

interface SelectCtx {
  onValueChange: (code: string) => void;
  disabled: boolean;
}
const Ctx = createContext<SelectCtx>({ onValueChange: () => undefined, disabled: false });

// Radix Select needs pointer-capture APIs JSDOM lacks; a context-backed stand-in exercises the
// component's own wiring (value, change, disabled, invalid, placeholder, option list).
vi.mock('@/components/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
    disabled,
    children,
  }: {
    value: string;
    onValueChange: (code: string) => void;
    disabled?: boolean;
    children: ReactNode;
  }) => (
    <Ctx.Provider value={{ onValueChange, disabled: disabled === true }}>
      <div data-testid="select" data-value={value}>
        {children}
      </div>
    </Ctx.Provider>
  ),
  SelectTrigger: function SelectTrigger({
    children,
    ...rest
  }: {
    children: ReactNode;
    id?: string;
    'aria-invalid'?: boolean;
    'aria-required'?: boolean;
    'aria-describedby'?: string;
  }) {
    const { disabled } = useContext(Ctx);
    return (
      <button type="button" role="combobox" disabled={disabled} {...rest}>
        {children}
      </button>
    );
  },
  SelectValue: ({ placeholder }: { placeholder?: string }) => <span>{placeholder}</span>,
  SelectContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectItem: function SelectItem({ value, children }: { value: string; children: ReactNode }) {
    const { onValueChange } = useContext(Ctx);
    return (
      <button type="button" role="option" onClick={() => onValueChange(value)}>
        {children}
      </button>
    );
  },
}));

import { CompanyCountrySelect } from './company-country-select';

describe('CompanyCountrySelect', () => {
  it('lists the billing countries and shows the default placeholder', () => {
    render(<CompanyCountrySelect value="" onValueChange={vi.fn()} />);
    expect(screen.getByText('Select a country')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Australia' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'United Kingdom' })).toBeInTheDocument();
  });

  it('shows a custom placeholder', () => {
    render(<CompanyCountrySelect value="" onValueChange={vi.fn()} placeholder="Pick one" />);
    expect(screen.getByText('Pick one')).toBeInTheDocument();
  });

  it('passes the value and id through to the control', () => {
    render(<CompanyCountrySelect id="country" value="AU" onValueChange={vi.fn()} />);
    expect(screen.getByTestId('select')).toHaveAttribute('data-value', 'AU');
    expect(screen.getByRole('combobox')).toHaveAttribute('id', 'country');
  });

  it('reports the chosen code', async () => {
    const onValueChange = vi.fn();
    render(<CompanyCountrySelect value="" onValueChange={onValueChange} />);
    await userEvent.click(screen.getByRole('option', { name: 'New Zealand' }));
    expect(onValueChange).toHaveBeenCalledWith('NZ');
  });

  it('marks the control invalid', () => {
    render(<CompanyCountrySelect value="" onValueChange={vi.fn()} invalid />);
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-invalid', 'true');
  });

  it('forwards required and describedby to the control, and omits them by default', () => {
    const { rerender } = render(<CompanyCountrySelect value="" onValueChange={vi.fn()} />);
    expect(screen.getByRole('combobox')).not.toHaveAttribute('aria-required');
    expect(screen.getByRole('combobox')).not.toHaveAttribute('aria-describedby');
    rerender(
      <CompanyCountrySelect value="" onValueChange={vi.fn()} required aria-describedby="hint" />
    );
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-required', 'true');
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-describedby', 'hint');
  });

  it('disables the control', () => {
    render(<CompanyCountrySelect value="" onValueChange={vi.fn()} disabled />);
    expect(screen.getByRole('combobox')).toBeDisabled();
  });
});
