import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';

const { mockTransfer, mockAssign, mockRefresh, mockToastSuccess, mockToastError, mockCapture } =
  vi.hoisted(() => ({
    mockTransfer: vi.fn(),
    mockAssign: vi.fn(),
    mockRefresh: vi.fn(),
    mockToastSuccess: vi.fn(),
    mockToastError: vi.fn(),
    mockCapture: vi.fn(),
  }));

vi.mock('../_actions/assign-party-owner', () => ({
  assignPartyOwnerAction: (...a: unknown[]) => mockAssign(...a),
}));
vi.mock('../_actions/transfer-party-ownership', () => ({
  transferPartyOwnershipAction: (...a: unknown[]) => mockTransfer(...a),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }));
vi.mock('sonner', () => ({ toast: { success: mockToastSuccess, error: mockToastError } }));

import type { OwnershipMemberDto } from '../_lib/ownership-types';
import { TransferConfirm } from './transfer-confirm';

const OWNER: OwnershipMemberDto = {
  userId: 'u1',
  name: 'Dana Lee',
  email: 'dana@acme.com',
  role: 'owner',
  consults: true,
  applying: false,
};
const TARGET: OwnershipMemberDto = {
  userId: 'u2',
  name: 'Priya Nair',
  email: 'priya@acme.com',
  role: 'member',
  consults: true,
  applying: false,
};
const OTHER_ADMIN: OwnershipMemberDto = { ...TARGET, userId: 'u3', name: 'Sam Roe', role: 'admin' };
const PARTY = { partyType: 'company' as const, partyId: 'p-1', name: 'Acme' };

const renderConfirm = (
  members: OwnershipMemberDto[] = [OWNER, TARGET],
  owner: OwnershipMemberDto | null = OWNER
) => {
  const onKeep = vi.fn();
  const onDone = vi.fn();
  const onStale = vi.fn();
  const utils = render(
    <TransferConfirm
      party={PARTY}
      owner={owner}
      target={TARGET}
      members={members}
      onKeep={onKeep}
      onStale={onStale}
      onDone={onDone}
    />
  );
  return { onKeep, onDone, onStale, ...utils };
};

const fillReason = (value = 'Asked by the CFO'): void => {
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value } });
};

beforeEach(() => vi.clearAllMocks());

describe('TransferConfirm', () => {
  it('titles the group and renders the three change lines as term/detail pairs', () => {
    const { container } = renderConfirm();

    expect(screen.getByRole('group', { name: 'Transfer ownership to Priya Nair' })).toBeVisible();
    expect(screen.getByText('Transfer ownership of Acme to Priya Nair?')).toBeInTheDocument();
    expect(container.querySelectorAll('dt')).toHaveLength(3);
    expect(container.querySelectorAll('dd')).toHaveLength(3);
    expect(screen.getByText('Priya gains')).toBeInTheDocument();
    expect(screen.getByText('Dana keeps')).toBeInTheDocument();
    expect(screen.getByText('Dana loses')).toBeInTheDocument();
    expect(screen.getByText(/an owner can’t leave or be removed/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Reason')).toHaveAttribute(
      'placeholder',
      'Who asked, and how you confirmed they speak for the team'
    );
  });

  it('names who is told, including other admins when there are some', () => {
    renderConfirm();
    expect(screen.getByText('Dana Lee and Priya Nair will be notified.')).toBeInTheDocument();
  });

  it('adds the other admins to the notified line', () => {
    renderConfirm([OWNER, TARGET, OTHER_ADMIN]);
    expect(
      screen.getByText('Dana Lee, Priya Nair and Acme’s other admins will be notified.')
    ).toBeInTheDocument();
  });

  it('keeps the owner without writing', () => {
    const { onKeep } = renderConfirm();
    fireEvent.click(screen.getByRole('button', { name: 'Keep Dana as owner' }));
    expect(onKeep).toHaveBeenCalledTimes(1);
    expect(mockTransfer).not.toHaveBeenCalled();
  });

  it('sends the action input, toasts, reports the status line and refreshes on success', async () => {
    mockTransfer.mockResolvedValue({
      success: true,
      message: 'Ownership transferred to Priya Nair',
      statusMessage: 'Ownership transferred. Priya Nair owns Acme, and Dana Lee is now an admin.',
    });
    const { onDone } = renderConfirm();
    fillReason();
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockTransfer).toHaveBeenCalledWith({
      partyType: 'company',
      partyId: 'p-1',
      fromUserId: 'u1',
      toUserId: 'u2',
      reason: 'Asked by the CFO',
    });
    expect(mockToastSuccess).toHaveBeenCalledWith('Ownership transferred to Priya Nair');
    expect(onDone).toHaveBeenCalledWith(
      'Ownership transferred. Priya Nair owns Acme, and Dana Lee is now an admin.'
    );
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('shows a reason error on the field and does not toast', async () => {
    mockTransfer.mockResolvedValue({ success: false, error: 'Add a reason.', field: 'reason' });
    const { onDone } = renderConfirm();
    const transfer = screen.getByRole('button', { name: 'Transfer ownership' });
    transfer.focus();
    fireEvent.click(transfer);

    expect(await screen.findByText('Add a reason.')).toBeInTheDocument();
    expect(screen.getByLabelText('Reason')).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(screen.getByLabelText('Reason')).toHaveFocus());
    expect(mockToastError).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();

    fillReason('x');
    expect(screen.queryByText('Add a reason.')).not.toBeInTheDocument();
  });

  it('hands a stale error to the workspace, toasts and refreshes, with no inline error', async () => {
    mockTransfer.mockResolvedValue({
      success: false,
      error: 'The Acme team changed while you were here.',
      code: 'stale',
    });
    const { onStale, onDone } = renderConfirm();
    fillReason();
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));

    await waitFor(() =>
      expect(onStale).toHaveBeenCalledWith('The Acme team changed while you were here.')
    );
    expect(mockToastError).toHaveBeenCalledWith('The Acme team changed while you were here.');
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a refusal without refreshing', async () => {
    mockTransfer.mockResolvedValue({ success: false, error: 'Nope.', code: 'refused' });
    const { onStale } = renderConfirm();
    fillReason();
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Nope.');
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(onStale).not.toHaveBeenCalled();
  });

  it('reports a thrown action to Sentry with a generic error', async () => {
    mockTransfer.mockRejectedValue(new Error('network'));
    renderConfirm();
    fillReason();
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));

    await waitFor(() => expect(mockCapture).toHaveBeenCalled());
    expect(mockToastError).toHaveBeenCalledWith(
      'Something went wrong. Check who the owner is before trying again.'
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Transfer ownership' })).toHaveAttribute(
      'aria-disabled',
      'false'
    );
  });

  it('marks Transfer aria-disabled, keeps focus on it and ignores clicks while the action runs', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockTransfer.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    renderConfirm();
    fillReason();
    const transfer = screen.getByRole('button', { name: 'Transfer ownership' });
    transfer.focus();
    fireEvent.click(transfer);

    await waitFor(() => expect(transfer).toHaveAttribute('aria-disabled', 'true'));
    expect(transfer).not.toBeDisabled();
    expect(transfer).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Keep Dana as owner' })).toBeDisabled();
    expect(screen.getByLabelText('Reason')).toBeDisabled();

    fireEvent.click(transfer);
    expect(mockTransfer).toHaveBeenCalledTimes(1);

    finish({ success: false, error: 'x' });
    await waitFor(() => expect(transfer).toHaveAttribute('aria-disabled', 'false'));
  });

  it('sizes the confirm buttons to 44px on narrow screens', () => {
    renderConfirm();
    expect(screen.getByRole('button', { name: 'Transfer ownership' })).toHaveClass(
      'max-[479px]:h-11'
    );
    expect(screen.getByRole('button', { name: 'Keep Dana as owner' })).toHaveClass(
      'max-[479px]:h-11'
    );
  });

  describe('with no owner on record', () => {
    const ADMIN_TARGET: OwnershipMemberDto = {
      ...TARGET,
      userId: 'u4',
      name: 'Alex Kim',
      role: 'admin',
    };

    it('titles the assign panel and renders a single gains row', () => {
      const { container } = renderConfirm([TARGET], null);

      expect(screen.getByRole('group', { name: 'Make Priya Nair the owner' })).toBeVisible();
      expect(screen.getByText('Make Priya Nair the owner of Acme?')).toBeInTheDocument();
      expect(container.querySelectorAll('dt')).toHaveLength(1);
      expect(container.querySelectorAll('dd')).toHaveLength(1);
      expect(screen.getByText('Priya gains')).toBeInTheDocument();
      expect(screen.queryByText(/keeps|loses/)).not.toBeInTheDocument();
      expect(screen.getByText('Priya Nair will be notified.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Make owner' })).toBeInTheDocument();
    });

    it('names the admins in the notified line when another admin exists', () => {
      renderConfirm([TARGET, ADMIN_TARGET], null);
      expect(
        screen.getByText('Priya Nair and Acme’s admins will be notified.')
      ).toBeInTheDocument();
    });

    it('submits through the assign action, never the transfer action', async () => {
      mockAssign.mockResolvedValue({
        success: true,
        message: 'Priya Nair is now the owner of Acme',
        statusMessage: 'Owner assigned. Priya Nair now owns Acme.',
      });
      const { onDone } = renderConfirm([TARGET], null);
      fillReason();
      fireEvent.click(screen.getByRole('button', { name: 'Make owner' }));

      await waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(mockAssign).toHaveBeenCalledWith({
        partyId: 'p-1',
        toUserId: 'u2',
        reason: 'Asked by the CFO',
      });
      expect(mockTransfer).not.toHaveBeenCalled();
      expect(mockToastSuccess).toHaveBeenCalledWith('Priya Nair is now the owner of Acme');
      expect(onDone).toHaveBeenCalledWith('Owner assigned. Priya Nair now owns Acme.');
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it('Cancel closes the panel without writing', () => {
      const { onKeep } = renderConfirm([TARGET], null);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onKeep).toHaveBeenCalledTimes(1);
      expect(mockAssign).not.toHaveBeenCalled();
    });

    it('hands a stale result to the workspace and refreshes', async () => {
      mockAssign.mockResolvedValue({ success: false, error: 'Team changed.', code: 'stale' });
      const { onStale } = renderConfirm([TARGET], null);
      fillReason();
      fireEvent.click(screen.getByRole('button', { name: 'Make owner' }));

      await waitFor(() => expect(onStale).toHaveBeenCalledWith('Team changed.'));
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it('focuses the reason field on a field error', async () => {
      mockAssign.mockResolvedValue({ success: false, error: 'Add a reason.', field: 'reason' });
      renderConfirm([TARGET], null);
      fireEvent.click(screen.getByRole('button', { name: 'Make owner' }));

      expect(await screen.findByText('Add a reason.')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByLabelText('Reason')).toHaveFocus());
    });

    it('has no accessibility violations', async () => {
      const { container } = renderConfirm([TARGET], null);
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  it('has no accessibility violations', async () => {
    const { container } = renderConfirm();
    expect(await axe(container)).toHaveNoViolations();
  });
});
