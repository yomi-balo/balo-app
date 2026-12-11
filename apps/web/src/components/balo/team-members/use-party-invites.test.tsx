import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { PartyInviteView } from '@/lib/team-members/types';

const mocks = vi.hoisted(() => ({
  resendPartyInvite: vi.fn(),
  cancelPartyInvite: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  capture: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/actions/team-members/resend-party-invite', () => ({
  resendPartyInvite: (...a: unknown[]) => mocks.resendPartyInvite(...a),
}));
vi.mock('@/lib/actions/team-members/cancel-party-invite', () => ({
  cancelPartyInvite: (...a: unknown[]) => mocks.cancelPartyInvite(...a),
}));
vi.mock('sonner', () => ({
  toast: {
    success: (...a: unknown[]) => mocks.toastSuccess(...a),
    error: (...a: unknown[]) => mocks.toastError(...a),
  },
}));
vi.mock('@sentry/nextjs', () => ({ captureException: (...a: unknown[]) => mocks.capture(...a) }));

import { usePartyInvites } from './use-party-invites';

const SENT = new Date(Date.now() - 24 * 60 * 60 * 1000);
const CASEY: PartyInviteView = {
  id: 'inv-1',
  email: 'casey@northwind.com',
  invitedByName: 'Riley Chen',
  sentAt: SENT,
};
const LEE: PartyInviteView = { ...CASEY, id: 'inv-2', email: 'lee@northwind.com' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('usePartyInvites', () => {
  it('passes a failed read through as null', () => {
    const { result } = renderHook(() => usePartyInvites(null));
    expect(result.current.visible).toBeNull();
  });

  it('hides a cancelled invite at once, toasts, and refreshes when it settles', async () => {
    let settle: (value: unknown) => void = () => {};
    mocks.cancelPartyInvite.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    const { result } = renderHook(() => usePartyInvites([CASEY, LEE]));

    act(() => result.current.cancel(CASEY));

    expect(result.current.visible).toEqual([LEE]);
    expect(result.current.isBusy('inv-1')).toBe(true);
    expect(mocks.cancelPartyInvite).toHaveBeenCalledWith({ inviteId: 'inv-1' });

    await act(async () => settle({ success: true }));
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Invite cancelled');
    expect(result.current.isBusy('inv-1')).toBe(false);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('restores the row and toasts the error when a cancel is refused', async () => {
    mocks.cancelPartyInvite.mockResolvedValue({
      success: false,
      error: 'This invite is no longer open.',
    });
    const { result } = renderHook(() => usePartyInvites([CASEY, LEE]));

    act(() => result.current.cancel(CASEY));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith('This invite is no longer open.')
    );
    expect(result.current.visible).toEqual([CASEY, LEE]);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('restores the row and toasts a generic error when the cancel throws', async () => {
    const boom = new Error('network');
    mocks.cancelPartyInvite.mockRejectedValue(boom);
    const { result } = renderHook(() => usePartyInvites([CASEY]));

    act(() => result.current.cancel(CASEY));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        'Could not cancel this invite. Please try again.'
      )
    );
    expect(mocks.capture).toHaveBeenCalledWith(boom);
    expect(result.current.visible).toEqual([CASEY]);
  });

  it('toasts the address on a resend and refreshes', async () => {
    mocks.resendPartyInvite.mockResolvedValue({ success: true, email: 'casey@northwind.com' });
    const { result } = renderHook(() => usePartyInvites([CASEY]));

    act(() => result.current.resend(CASEY));

    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('Invite sent again to casey@northwind.com')
    );
    expect(mocks.resendPartyInvite).toHaveBeenCalledWith({ inviteId: 'inv-1' });
    expect(result.current.visible).toEqual([CASEY]);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
  });

  it('toasts the refusal when a resend is refused', async () => {
    mocks.resendPartyInvite.mockResolvedValue({ success: false, error: 'Invites are off.' });
    const { result } = renderHook(() => usePartyInvites([CASEY]));

    act(() => result.current.resend(CASEY));

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Invites are off.'));
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('toasts a generic error when a resend throws', async () => {
    mocks.resendPartyInvite.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => usePartyInvites([CASEY]));

    act(() => result.current.resend(CASEY));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        'Could not resend this invite. Please try again.'
      )
    );
    expect(mocks.capture).toHaveBeenCalledTimes(1);
  });
});
