import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import AdminPartyOwnershipError from './error';

describe('AdminPartyOwnershipError', () => {
  it('shows neutral copy, never renders the error or digest, and retries via reset', () => {
    const reset = vi.fn();
    const error = Object.assign(new Error('boom'), { digest: 'secret-digest' });

    render(<AdminPartyOwnershipError error={error} reset={reset} />);

    expect(screen.queryByText(/boom/)).not.toBeInTheDocument();
    expect(screen.queryByText(/secret-digest/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Something went wrong loading this page. Check who the owner is before trying again.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/nothing was changed/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Lookup' })).toHaveAttribute(
      'href',
      '/admin/lookup'
    );
    screen.getByRole('button', { name: /try again/i }).click();
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <AdminPartyOwnershipError error={new Error('x')} reset={() => undefined} />
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
