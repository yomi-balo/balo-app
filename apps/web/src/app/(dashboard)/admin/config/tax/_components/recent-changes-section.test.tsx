import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { RecentChangesSection } from './recent-changes-section';
import { CHANGES } from './tax-config-fixtures';

describe('RecentChangesSection', () => {
  it('lists what changed, who, the en-AU date and the quoted reason', () => {
    render(<RecentChangesSection changes={CHANGES} onRetry={vi.fn()} />);

    expect(screen.getByText('Edited Balo AU · Clients in Australia')).toBeInTheDocument();
    expect(
      screen.getByText('Yomi Joseph · 15 Dec 2026 · "GST rate changed by law"')
    ).toBeInTheDocument();
  });

  it('omits the reason clause when there is none', () => {
    render(<RecentChangesSection changes={CHANGES} onRetry={vi.fn()} />);
    expect(screen.getByText('Balo · 1 Dec 2026')).toBeInTheDocument();
  });

  it('invites the first change instead of saying there are none', () => {
    render(<RecentChangesSection changes={[]} onRetry={vi.fn()} />);
    expect(
      screen.getByText('Changes made on this page appear here, with who made them and why.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/no changes yet/i)).not.toBeInTheDocument();
  });

  it('shows an error state with retry when the read failed', async () => {
    const onRetry = vi.fn();
    render(<RecentChangesSection changes={null} onRetry={onRetry} />);

    expect(screen.getByRole('alert')).toHaveTextContent("We couldn't load recent changes");
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
