import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { HandoverConfirm } from './handover-confirm';

function setup(over: Partial<React.ComponentProps<typeof HandoverConfirm>> = {}) {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  const view = render(
    <HandoverConfirm
      title="Flow audit"
      name="Ana Ruiz"
      clientName="Northwind"
      cancelId="cancel-1"
      onCancel={onCancel}
      onConfirm={onConfirm}
      {...over}
    />
  );
  return { onCancel, onConfirm, ...view };
}

describe('HandoverConfirm', () => {
  it('asks the question and says who will be told', () => {
    setup();

    expect(screen.getByRole('group', { name: 'Hand Flow audit to Ana Ruiz' })).toBeInTheDocument();
    expect(screen.getByText('Hand Flow audit to Ana Ruiz?')).toBeInTheDocument();
    expect(screen.getByText('Northwind will be told.')).toBeInTheDocument();
  });

  it('adds the rate sentence when given one', () => {
    setup({ rateLine: 'Ana’s rate is A$12.50/min from the next consultation.' });

    expect(
      screen.getByText(
        'Northwind will be told. Ana’s rate is A$12.50/min from the next consultation.'
      )
    ).toBeInTheDocument();
  });

  it('calls onCancel from Cancel and onConfirm from Hand over, once each', async () => {
    const user = userEvent.setup();
    const { onCancel, onConfirm } = setup();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Hand over' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('treats Escape as Cancel', async () => {
    const user = userEvent.setup();
    const { onCancel, onConfirm } = setup();

    screen.getByRole('button', { name: 'Cancel' }).focus();
    await user.keyboard('{Escape}');

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('puts the id on Cancel so the caller can focus it', () => {
    setup();

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveAttribute('id', 'cancel-1');
  });

  it('disables Hand over while another handover is in flight', () => {
    setup({ busy: true });

    expect(screen.getByRole('button', { name: 'Hand over' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it('says it is waiting for the other handover only while busy', () => {
    const { rerender } = setup({ busy: true });
    expect(screen.getByText('Waiting for the other handover to finish…')).toBeInTheDocument();

    rerender(
      <HandoverConfirm
        title="Flow audit"
        name="Ana Ruiz"
        clientName="Contoso"
        cancelId="cancel-1"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />
    );
    expect(screen.queryByText(/Waiting for the other handover/)).not.toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = setup({
      rateLine: 'Ana’s rate is A$12.50/min from the next consultation.',
    });

    expect(await axe(container)).toHaveNoViolations();
  });

  it('uses a custom question as the heading and the group name', () => {
    setup({ question: 'Hand Dana’s proposal for Flow audit to Ana Ruiz' });

    expect(
      screen.getByRole('group', { name: 'Hand Dana’s proposal for Flow audit to Ana Ruiz' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('Hand Dana’s proposal for Flow audit to Ana Ruiz?')
    ).toBeInTheDocument();
  });

  it('replaces the told line with the proposal line', () => {
    setup({ proposalLine: 'We’ll copy Dana’s proposal to Ana Ruiz and let Northwind know.' });

    expect(
      screen.getByText('We’ll copy Dana’s proposal to Ana Ruiz and let Northwind know.')
    ).toBeInTheDocument();
    expect(screen.queryByText('Northwind will be told.')).not.toBeInTheDocument();
  });
});
