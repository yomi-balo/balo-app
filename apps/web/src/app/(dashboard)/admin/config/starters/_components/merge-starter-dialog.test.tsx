import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/utils';
import { MergeStarterDialog } from './merge-starter-dialog';

const TARGETS = [
  { id: 't1', label: 'Move from HubSpot', allTime: 34 },
  { id: 't2', label: 'Fix or tidy our org', allTime: 52 },
  { id: 'src', label: 'Clean up duplicates', allTime: 4 },
];
const SOURCE = { id: 'src', label: 'Clean up duplicates', allTime: 4, closestStarterId: 't2' };

describe('MergeStarterDialog', () => {
  it('preselects the closest live option, previews the new count, and merges', () => {
    const onMerge = vi.fn();
    render(
      <MergeStarterDialog
        source={SOURCE}
        targets={TARGETS}
        busy={false}
        onMerge={onMerge}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByRole('radio', { name: /Fix or tidy our org/ })).toBeChecked();
    expect(screen.getByText('Closest match')).toBeInTheDocument();
    expect(
      screen.getByText('“Fix or tidy our org” goes from 52 to 56 requests.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Clean up duplicates/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    expect(onMerge).toHaveBeenCalledWith('t2');
  });

  it('preselects nothing when the closest option is not live, and disables Merge until a choice', () => {
    const onMerge = vi.fn();
    render(
      <MergeStarterDialog
        source={{ ...SOURCE, closestStarterId: 'gone' }}
        targets={TARGETS}
        busy={false}
        onMerge={onMerge}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByText(/goes from/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Merge' })).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: /Move from HubSpot/ }));
    expect(
      screen.getByText('“Move from HubSpot” goes from 34 to 38 requests.')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    expect(onMerge).toHaveBeenCalledWith('t1');
  });

  it('disables Merge while busy and closes on Cancel', () => {
    const onClose = vi.fn();
    render(
      <MergeStarterDialog
        source={SOURCE}
        targets={TARGETS}
        busy
        onMerge={vi.fn()}
        onClose={onClose}
      />
    );
    expect(screen.getByRole('button', { name: 'Merging…' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(
      <MergeStarterDialog
        source={SOURCE}
        targets={TARGETS}
        busy={false}
        onMerge={vi.fn()}
        onClose={onClose}
      />
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
