import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import { LiveStartersTable } from './live-starters-table';
import type { StarterActions } from './starter-actions';
import { liveStarter } from './starters-fixtures';

const makeActions = (): StarterActions => ({
  approve: vi.fn(),
  hide: vi.fn(),
  restore: vi.fn(),
  move: vi.fn(),
  openEdit: vi.fn(),
  openMerge: vi.fn(),
});

const LIVE = [liveStarter(1), liveStarter(2, { pinLine: 'Pinned until 31 Jan' }), liveStarter(3)];

describe('LiveStartersTable', () => {
  it('shows each option with counts, placement and pin line', () => {
    render(<LiveStartersTable live={LIVE} canManage busy={false} actions={makeActions()} />);
    expect(screen.getByRole('row', { name: /Live 2/ })).toHaveTextContent('Showing second');
    expect(screen.getByRole('row', { name: /Live 2/ })).toHaveTextContent('Pinned until 31 Jan');
    expect(screen.getByRole('row', { name: /Live 3/ })).toHaveTextContent('30');
  });

  it('makes the scroll area a labelled, keyboard-focusable region', () => {
    render(<LiveStartersTable live={LIVE} canManage busy={false} actions={makeActions()} />);
    const region = screen.getByRole('region', { name: /table$/ });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toContainElement(screen.getByRole('table'));
  });

  it('disables the up arrow on the first row and the down arrow on the last, with labels', () => {
    render(<LiveStartersTable live={LIVE} canManage busy={false} actions={makeActions()} />);
    expect(screen.getByRole('button', { name: 'Move Live 1 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Live 3 down' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Live 2 up' })).toBeEnabled();
  });

  it('moves and edits by id', () => {
    const actions = makeActions();
    render(<LiveStartersTable live={LIVE} canManage busy={false} actions={actions} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move Live 2 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move Live 2 down' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Live 2' }));
    expect(actions.move).toHaveBeenNthCalledWith(1, 'live-2', 'up');
    expect(actions.move).toHaveBeenNthCalledWith(2, 'live-2', 'down');
    expect(actions.openEdit).toHaveBeenCalledWith('live-2');
  });

  it('disables every control while busy', () => {
    render(<LiveStartersTable live={LIVE} canManage busy actions={makeActions()} />);
    expect(screen.getByRole('button', { name: 'Move Live 2 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit Live 2' })).toBeDisabled();
  });

  it('renders no order or edit control without canManage', () => {
    render(
      <LiveStartersTable live={LIVE} canManage={false} busy={false} actions={makeActions()} />
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Order' })).not.toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <LiveStartersTable live={LIVE} canManage busy={false} actions={makeActions()} />
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
