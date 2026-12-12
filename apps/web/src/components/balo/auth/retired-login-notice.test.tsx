import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { RetiredLoginNotice } from './retired-login-notice';

describe('RetiredLoginNotice', () => {
  it('is a status region, not an alert', () => {
    render(<RetiredLoginNotice onCreateAccount={vi.fn()} />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says the login has stopped working without naming an agency', () => {
    render(<RetiredLoginNotice onCreateAccount={vi.fn()} />);
    expect(screen.getByText('That login has stopped working')).toBeInTheDocument();
    expect(screen.getByText(/ratings are still yours/)).toBeInTheDocument();
  });

  it('opens the create-account step from the button', async () => {
    const onCreateAccount = vi.fn();
    render(<RetiredLoginNotice onCreateAccount={onCreateAccount} />);

    await userEvent.click(screen.getByRole('button', { name: 'Create an account' }));

    expect(onCreateAccount).toHaveBeenCalledTimes(1);
  });

  it('keeps both actions at a 44px target on mobile', () => {
    render(<RetiredLoginNotice onCreateAccount={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Create an account' })).toHaveClass('min-h-11');
    expect(screen.getByRole('link', { name: 'Contact Balo support' })).toHaveClass('min-h-11');
  });

  it('links to Balo support by email', () => {
    render(<RetiredLoginNotice onCreateAccount={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Contact Balo support' })).toHaveAttribute(
      'href',
      'mailto:support@getbalo.com'
    );
  });
});
