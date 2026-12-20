import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';

const mockRetry = vi.hoisted(() => vi.fn());
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/retry-tax-lock', () => ({
  retryTaxLockAction: (...args: unknown[]) => mockRetry(...args),
}));

const mockRefresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh, push: vi.fn(), replace: vi.fn() }),
}));

const mockCapture = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

import { toast } from 'sonner';
import { RetryTaxLockButton } from './retry-tax-lock-button';

const mockToast = vi.mocked(toast);

describe('RetryTaxLockButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a Try again button', () => {
    render(<RetryTaxLockButton requestId="req-1" />);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('toasts the message and refreshes on success', async () => {
    mockRetry.mockResolvedValue({ success: true, message: 'Tax locked: GST 10%.' });
    render(<RetryTaxLockButton requestId="req-1" />);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Tax locked: GST 10%.'));
    expect(mockRetry).toHaveBeenCalledWith({ requestId: 'req-1' });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('toasts the error and does not refresh when no rule applies', async () => {
    mockRetry.mockResolvedValue({ success: false, error: 'No tax rule applies yet.' });
    render(<RetryTaxLockButton requestId="req-1" />);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('No tax rule applies yet.'));
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('reports a thrown error and shows the generic toast', async () => {
    const boom = new Error('network');
    mockRetry.mockRejectedValue(boom);
    render(<RetryTaxLockButton requestId="req-1" />);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(mockCapture).toHaveBeenCalledWith(boom));
    expect(mockToast.error).toHaveBeenCalledWith('Could not lock the tax. Please try again.');
  });

  it('disables the button while the retry is in flight', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mockRetry.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    render(<RetryTaxLockButton requestId="req-1" />);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled());

    resolve({ success: true, message: 'Done.' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
  });
});
