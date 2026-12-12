import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoleMenu } from './role-menu';
import type { RowPolicy } from './row-policy';

const EDIT: RowPolicy = { mode: 'edit', choices: ['admin', 'member'], removable: true };

function setup(over: Partial<React.ComponentProps<typeof RoleMenu>> = {}) {
  const onSelect = vi.fn();
  render(
    <RoleMenu
      party="company"
      name="Sam Okafor"
      partyName="Northwind"
      role="member"
      policy={EDIT}
      busy={false}
      onSelect={onSelect}
      {...over}
    />
  );
  return { onSelect };
}

describe('RoleMenu', () => {
  it('renders plain text for a read-only viewer', () => {
    setup({ policy: { mode: 'read' }, role: 'admin' });
    expect(screen.getByText('Admin')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers each assignable role with its help line and selects a new one', async () => {
    const user = userEvent.setup();
    const { onSelect } = setup();

    await user.click(screen.getByRole('button', { name: 'Member. Access for Sam Okafor' }));
    expect(screen.getByRole('menuitemradio', { name: /Admin/ })).toBeInTheDocument();
    expect(screen.getByText('Manages the team, billing and how people join.')).toBeInTheDocument();
    expect(screen.getByRole('menuitemradio', { name: /Member/ })).toBeChecked();

    await user.click(screen.getByRole('menuitemradio', { name: /Admin/ }));
    expect(onSelect).toHaveBeenCalledWith('admin');
  });

  it('does not fire when the current role is chosen again', async () => {
    const user = userEvent.setup();
    const { onSelect } = setup();
    await user.click(screen.getByRole('button'));
    await user.click(screen.getByRole('menuitemradio', { name: /Member/ }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('reads the base agency role as "Member" for a member who does not consult', async () => {
    const user = userEvent.setup();
    setup({
      party: 'agency',
      role: 'expert',
      consults: false,
      policy: { mode: 'edit', choices: ['admin', 'expert'], removable: false },
    });
    const trigger = screen.getByRole('button', { name: 'Member. Access for Sam Okafor' });
    await user.click(trigger);
    expect(screen.getByRole('menuitemradio', { name: /^Member/ })).toBeChecked();
    expect(screen.queryByText('Expert')).not.toBeInTheDocument();
  });

  it('uses the agency role copy', async () => {
    const user = userEvent.setup();
    setup({
      party: 'agency',
      role: 'expert',
      policy: { mode: 'edit', choices: ['admin', 'expert'], removable: false },
    });
    await user.click(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' }));
    expect(
      screen.getByText('Delivers their own work and sees their own engagements.')
    ).toBeInTheDocument();
  });

  it('explains a locked row instead of offering choices', async () => {
    const user = userEvent.setup();
    setup({
      role: 'owner',
      policy: { mode: 'locked', reason: 'Every team keeps one owner.' },
    });
    await user.click(screen.getByRole('button', { name: 'Owner. Access for Sam Okafor' }));
    expect(screen.getByText('Every team keeps one owner.')).toBeInTheDocument();
    expect(screen.queryByRole('menuitemradio')).not.toBeInTheDocument();
  });

  it('marks the trigger aria-disabled while busy, keeps it focusable and ignores selection', async () => {
    const user = userEvent.setup();
    const { onSelect } = setup({ busy: true });
    const trigger = screen.getByRole('button');
    expect(trigger).toHaveAttribute('aria-disabled', 'true');
    expect(trigger).not.toBeDisabled();

    trigger.focus();
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    const admin = screen.queryByRole('menuitemradio', { name: /Admin/ });
    if (admin) await user.click(admin);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('is not aria-disabled when idle', () => {
    setup();
    expect(screen.getByRole('button')).toHaveAttribute('aria-disabled', 'false');
  });

  it('offers "Remove from {team}" after the roles and calls onRemove', async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    setup({ onRemove });
    await user.click(screen.getByRole('button'));
    await user.click(screen.getByRole('menuitem', { name: 'Remove from Northwind' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('does not call onRemove while the member is busy', async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    setup({ onRemove, busy: true });
    await user.click(screen.getByRole('button'));
    const item = screen.getByRole('menuitem', { name: 'Remove from Northwind' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    await user.click(item);
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('shows no removal item for a row that is not removable', async () => {
    const user = userEvent.setup();
    setup({ policy: { ...EDIT, removable: false }, onRemove: vi.fn() });
    await user.click(screen.getByRole('button'));
    expect(screen.queryByRole('menuitem', { name: /Remove from/ })).not.toBeInTheDocument();
  });

  it('shows no removal item when there is no onRemove handler', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole('button'));
    expect(screen.queryByRole('menuitem', { name: /Remove from/ })).not.toBeInTheDocument();
  });

  it('shows no removal item on a locked row', async () => {
    const user = userEvent.setup();
    setup({ policy: { mode: 'locked', reason: 'Nope.' }, onRemove: vi.fn() });
    await user.click(screen.getByRole('button'));
    expect(screen.queryByRole('menuitem', { name: /Remove from/ })).not.toBeInTheDocument();
  });

  it('shows no removal item to a read-only viewer', () => {
    setup({ policy: { mode: 'read' }, onRemove: vi.fn() });
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });
});
