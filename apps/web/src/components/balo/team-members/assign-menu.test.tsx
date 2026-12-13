import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import type { HandoverCandidateView } from '@/lib/team-members/types';
import { AssignMenu } from './assign-menu';

const SAM: HandoverCandidateView = {
  userId: 'sam',
  name: 'Sam Okafor',
  isViewer: true,
  standing: { kind: 'rated', rating: 4.8, reviewCount: 12 },
};
const ANA: HandoverCandidateView = {
  userId: 'ana',
  name: 'Ana Ruiz',
  isViewer: false,
  standing: { kind: 'new' },
};

function setup(over: Partial<React.ComponentProps<typeof AssignMenu>> = {}) {
  const onAssign = vi.fn();
  const view = render(
    <AssignMenu
      title="Flow audit"
      candidates={[SAM, ANA]}
      activeCounts={{ sam: 2 }}
      busy={false}
      onAssign={onAssign}
      {...over}
    />
  );
  return { onAssign, ...view };
}

describe('AssignMenu', () => {
  it('names the trigger after the work and opens a menu named for who takes over', async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    expect(screen.getByRole('menu', { name: 'Who takes over Flow audit' })).toBeInTheDocument();
  });

  it('lists each candidate with their standing, tagging the viewer', async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Sam Okafor');
    expect(items[0]).toHaveTextContent('You');
    expect(screen.getByText('4.8 from 12 reviews, 2 active')).toBeInTheDocument();
    expect(items[1]).toHaveTextContent('Ana Ruiz');
    expect(items[1]).not.toHaveTextContent('You');
    expect(screen.getByText('New to Balo')).toBeInTheDocument();
  });

  it('hands the chosen candidate to onAssign', async () => {
    const user = userEvent.setup();
    const { onAssign } = setup();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));

    expect(onAssign).toHaveBeenCalledTimes(1);
    expect(onAssign).toHaveBeenCalledWith(ANA);
  });

  it('offers one disabled item when nobody is eligible', async () => {
    const user = userEvent.setup();
    const { onAssign } = setup({ candidates: [] });

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    const item = screen.getByRole('menuitem', {
      name: 'Invite an approved expert to your team to hand this over',
    });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    await user.click(item);
    expect(onAssign).not.toHaveBeenCalled();
  });

  it('ends the menu with a muted line saying the client is told', async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    expect(screen.getByText('The client is told who takes over.')).toBeInTheDocument();
  });

  it('reads “Assigning…” on the trigger of the row in flight', () => {
    setup({ busy: true, pending: true, triggerId: 'assign-trigger-eng-1' });

    const trigger = screen.getByRole('button', { name: 'Assign Flow audit' });
    expect(trigger).toHaveTextContent('Assigning…');
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute('id', 'assign-trigger-eng-1');
  });

  it('disables the trigger while a handover is in flight', () => {
    setup({ busy: true });

    expect(screen.getByRole('button', { name: 'Assign Flow audit' })).toBeDisabled();
  });

  it('has no accessibility violations', async () => {
    const { container } = setup();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('appends each candidate’s client rate to their standing line when rates are given', async () => {
    const user = userEvent.setup();
    setup({ rates: { sam: 1250, ana: 1000 } });

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    expect(screen.getByText('4.8 from 12 reviews, 2 active · A$12.50/min')).toBeInTheDocument();
    expect(screen.getByText('New to Balo · A$10.00/min')).toBeInTheDocument();
  });

  it('shows no rate for a candidate missing from the rates', async () => {
    const user = userEvent.setup();
    setup({ rates: { sam: 1250 } });

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    expect(screen.getByText('New to Balo')).toBeInTheDocument();
  });

  it('shows the given note instead of the invitation when there is nobody to offer', async () => {
    const user = userEvent.setup();
    setup({ candidates: [], emptyLabel: 'Set a rate first' });

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    expect(screen.getByRole('menuitem', { name: 'Set a rate first' })).toBeInTheDocument();
  });

  it('tells the caller when the menu closes', async () => {
    const user = userEvent.setup();
    const onCloseAutoFocus = vi.fn();
    setup({ onCloseAutoFocus });

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.keyboard('{Escape}');

    expect(onCloseAutoFocus).toHaveBeenCalledTimes(1);
  });
});
