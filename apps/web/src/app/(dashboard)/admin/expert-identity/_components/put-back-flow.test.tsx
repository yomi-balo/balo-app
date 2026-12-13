import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';

const { mockPutBack, mockRefresh, mockToastError, mockCapture } = vi.hoisted(() => ({
  mockPutBack: vi.fn(),
  mockRefresh: vi.fn(),
  mockToastError: vi.fn(),
  mockCapture: vi.fn(),
}));

vi.mock('../_actions/put-expert-back', () => ({
  putExpertBackAction: (...a: unknown[]) => mockPutBack(...a),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mockToastError } }));

import { PROFILE_ID, makeDto } from '../_lib/expert-identity-fixtures';
import { PutBackFlow } from './put-back-flow';

const renderFlow = (dto = makeDto()) => {
  const handlers = {
    onClose: vi.fn(),
    onDone: vi.fn(),
    onStale: vi.fn(),
    onBusyChange: vi.fn(),
  };
  const utils = render(<PutBackFlow dto={dto} {...handlers} />);
  return { ...handlers, ...utils };
};

const fillReason = (value = 'CloudPeak’s owner agreed'): void => {
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value } });
};
const submit = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Put Maya back' }));
};

beforeEach(() => vi.clearAllMocks());

describe('PutBackFlow', () => {
  it('shows what changes, the reason placeholder and who is told', () => {
    renderFlow();

    expect(screen.getByText('maya@cloudpeak.io can sign in again.')).toBeInTheDocument();
    expect(screen.getByText('Work')).toBeInTheDocument();
    expect(screen.getByText('Before search')).toBeInTheDocument();
    expect(screen.getByLabelText('Reason')).toHaveAttribute(
      'placeholder',
      'Who asked, and who at CloudPeak agreed'
    );
    expect(screen.getByLabelText('Reason')).toHaveFocus();
    expect(
      screen.getByText('Maya gets an email, and CloudPeak’s owner and admins are notified.')
    ).toBeInTheDocument();
  });

  it('swaps Work and Before search for Application when the profile is not approved', () => {
    renderFlow(makeDto({ approved: false }));
    expect(screen.queryByText('Work')).not.toBeInTheDocument();
    expect(screen.getByText('Application')).toBeInTheDocument();
  });

  it('writes with the reason, then reports done and refreshes', async () => {
    mockPutBack.mockResolvedValue({ success: true });
    const { onDone } = renderFlow();

    fillReason();
    submit();

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(mockPutBack).toHaveBeenCalledWith({
      expertProfileId: PROFILE_ID,
      reason: 'CloudPeak’s owner agreed',
    });
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('reports busy while the request runs, then clears it', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mockPutBack.mockReturnValue(new Promise((r) => (resolve = r)));
    const { onBusyChange } = renderFlow();

    fillReason();
    submit();

    await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(true));
    expect(screen.getByRole('button', { name: 'Put Maya back' })).toHaveAttribute(
      'aria-disabled',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    resolve({ success: true });
    await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(false));
  });

  it('shows a missing-reason error beside the field and focuses it', async () => {
    mockPutBack.mockResolvedValue({
      success: false,
      error: 'Add a reason so the audit log shows why this changed.',
      field: 'reason',
    });
    renderFlow();

    submit();

    expect(await screen.findByText(/add a reason/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Reason')).toHaveFocus();
  });

  it('closes on a stale result and announces it', async () => {
    mockPutBack.mockResolvedValue({ success: false, error: 'stale copy', code: 'stale' });
    const { onStale, onDone } = renderFlow();

    fillReason();
    submit();

    await waitFor(() => expect(onStale).toHaveBeenCalledWith('stale copy'));
    expect(onDone).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith('stale copy');
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('shows a refusal inline with a toast and stays open', async () => {
    mockPutBack.mockResolvedValue({ success: false, error: 'Login suspended.', code: 'refused' });
    const { onDone, onStale } = renderFlow();

    fillReason();
    submit();

    expect(await screen.findByRole('alert')).toHaveTextContent('Login suspended.');
    expect(mockToastError).toHaveBeenCalledWith('Login suspended.');
    expect(onDone).not.toHaveBeenCalled();
    expect(onStale).not.toHaveBeenCalled();
  });

  it('reports a thrown call to Sentry and shows the generic error', async () => {
    mockPutBack.mockRejectedValue(new Error('network'));
    renderFlow();

    fillReason();
    submit();

    expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong/i);
    expect(mockCapture).toHaveBeenCalled();
  });

  it('Cancel closes without writing', () => {
    const { onClose } = renderFlow();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockPutBack).not.toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    const { container } = renderFlow();
    expect(await axe(container)).toHaveNoViolations();
  });
});
