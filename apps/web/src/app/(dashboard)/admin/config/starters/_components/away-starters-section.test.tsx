import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/utils';
import { AwayStartersSection } from './away-starters-section';
import type { StarterActions } from './starter-actions';
import { AWAY } from './starters-fixtures';

const makeActions = (): StarterActions => ({
  approve: vi.fn(),
  hide: vi.fn(),
  restore: vi.fn(),
  move: vi.fn(),
  openEdit: vi.fn(),
  openMerge: vi.fn(),
});

describe('AwayStartersSection', () => {
  it('renders nothing when there are none', () => {
    const { container } = render(
      <AwayStartersSection away={[]} canManage busy={false} actions={makeActions()} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('describes merged and hidden options and restores by id', () => {
    const actions = makeActions();
    render(<AwayStartersSection away={AWAY} canManage busy={false} actions={actions} />);
    expect(screen.getByText('Merged into “Live 1”, 4 requests counted there')).toBeInTheDocument();
    expect(screen.getByText('Hidden, 1 request')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Undo merge of Migrate HubSpot data' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore Change our invoice logo' }));
    expect(actions.restore).toHaveBeenNthCalledWith(1, 'away-1');
    expect(actions.restore).toHaveBeenNthCalledWith(2, 'away-2');
  });

  it('shows no restore control without canManage and disables it while busy', () => {
    const { rerender } = render(
      <AwayStartersSection away={AWAY} canManage={false} busy={false} actions={makeActions()} />
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    rerender(<AwayStartersSection away={AWAY} canManage busy actions={makeActions()} />);
    expect(screen.getAllByRole('button')[0]).toBeDisabled();
  });
});
