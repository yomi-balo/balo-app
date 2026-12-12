import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { RemoveConfirm } from './remove-confirm';

function setup(over: Partial<React.ComponentProps<typeof RemoveConfirm>> = {}) {
  const onKeep = vi.fn();
  const onRemove = vi.fn();
  const view = render(
    <RemoveConfirm
      name="Sam Okafor"
      partyName="Northwind"
      upcoming={0}
      busy={false}
      onKeep={onKeep}
      onRemove={onRemove}
      {...over}
    />
  );
  return { onKeep, onRemove, ...view };
}

describe('RemoveConfirm', () => {
  it('states the question and the consequence, with no caution when nothing is booked', () => {
    setup();
    expect(screen.getByRole('group', { name: 'Remove Sam Okafor' })).toBeInTheDocument();
    expect(screen.getByText('Remove Sam Okafor from Northwind?')).toBeInTheDocument();
    expect(
      screen.getByText(
        "Sam loses access to Northwind's cases, projects and credits. Their Balo account stays open."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/upcoming consultation/)).not.toBeInTheDocument();
  });

  it('says "It stays" for one upcoming consultation', () => {
    setup({ upcoming: 1 });
    expect(
      screen.getByText(
        'Sam has 1 upcoming consultation. It stays booked, so someone else at Northwind will need to join.'
      )
    ).toBeInTheDocument();
  });

  it('says "They stay" for several upcoming consultations', () => {
    setup({ upcoming: 2 });
    expect(
      screen.getByText(
        'Sam has 2 upcoming consultations. They stay booked, so someone else at Northwind will need to join.'
      )
    ).toBeInTheDocument();
  });

  it('puts the focus on Keep, which names the first name', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Keep Sam' })).toHaveFocus();
  });

  it('keeps on the Keep button and on Escape', async () => {
    const user = userEvent.setup();
    const { onKeep, onRemove } = setup();
    await user.click(screen.getByRole('button', { name: 'Keep Sam' }));
    await user.keyboard('{Escape}');
    expect(onKeep).toHaveBeenCalledTimes(2);
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('removes on the Remove button', async () => {
    const user = userEvent.setup();
    const { onKeep, onRemove } = setup();
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('is inert while the removal is in flight', async () => {
    const user = userEvent.setup();
    const { onKeep, onRemove } = setup({ busy: true });
    const remove = screen.getByRole('button', { name: 'Removing…' });
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('group', { name: 'Remove Sam Okafor' })).toHaveAttribute(
      'aria-busy',
      'true'
    );
    await user.click(remove);
    await user.click(screen.getByRole('button', { name: 'Keep Sam' }));
    await user.keyboard('{Escape}');
    expect(onRemove).not.toHaveBeenCalled();
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('is not marked busy and reads "Remove" while idle', () => {
    setup();
    expect(screen.getByRole('group', { name: 'Remove Sam Okafor' })).toHaveAttribute(
      'aria-busy',
      'false'
    );
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveAttribute(
      'aria-disabled',
      'false'
    );
  });

  it('keeps the Remove text red on hover', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveClass(
      'hover:text-destructive-strong'
    );
  });

  it('has no axe violations', async () => {
    const { container } = setup({ upcoming: 2 });
    expect(await axe(container)).toHaveNoViolations();
  });
});
