import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { PendingJoinRequestRow } from '@balo/db';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../_actions/approve-join-request', () => ({ approveJoinRequest: vi.fn() }));
vi.mock('../_actions/decline-join-request', () => ({ declineJoinRequest: vi.fn() }));

import { useJoinRequestQueue } from './use-join-request-queue';
import { approveJoinRequest } from '../_actions/approve-join-request';
import { declineJoinRequest } from '../_actions/decline-join-request';
import { toast } from 'sonner';

const approveMock = vi.mocked(approveJoinRequest);
const declineMock = vi.mocked(declineJoinRequest);
const toastSuccess = vi.mocked(toast.success);
const toastError = vi.mocked(toast.error);

const PENDING: PendingJoinRequestRow[] = [
  {
    id: 'r1',
    createdAt: new Date('2020-07-07T00:00:00Z'),
    requester: { id: 'u1', firstName: 'Priya', lastName: 'Anand', email: 'priya@northwind.com' },
  },
  {
    id: 'r2',
    createdAt: new Date('2020-07-08T00:00:00Z'),
    requester: { id: 'u2', firstName: 'Marco', lastName: 'Reyes', email: 'marco@northwind.io' },
  },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useJoinRequestQueue', () => {
  it('starts with every pending request visible and nothing busy or errored', () => {
    const { result } = renderHook(() => useJoinRequestQueue(PENDING));
    expect(result.current.visible.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(result.current.errorIds.size).toBe(0);
    expect(result.current.busyIds.size).toBe(0);
  });

  it('optimistically removes a row on approve and toasts success', async () => {
    approveMock.mockResolvedValue({ success: true });
    const { result } = renderHook(() => useJoinRequestQueue(PENDING));

    act(() => result.current.onApprove('r1'));

    await waitFor(() => expect(approveMock).toHaveBeenCalledWith({ requestId: 'r1' }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Request approved'));
    expect(result.current.visible.map((r) => r.id)).toEqual(['r2']);
    expect(result.current.busyIds.size).toBe(0);
  });

  it('declines through the decline action and toasts', async () => {
    declineMock.mockResolvedValue({ success: true });
    const { result } = renderHook(() => useJoinRequestQueue(PENDING));

    act(() => result.current.onDecline('r2'));

    await waitFor(() => expect(declineMock).toHaveBeenCalledWith({ requestId: 'r2' }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Request declined'));
    expect(result.current.visible.map((r) => r.id)).toEqual(['r1']);
  });

  it('restores the row with an inline error and toast.error when the action fails', async () => {
    approveMock.mockResolvedValue({ success: false, error: 'Nothing changed; try again.' });
    const { result } = renderHook(() => useJoinRequestQueue(PENDING));

    act(() => result.current.onApprove('r1'));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Nothing changed; try again.'));
    expect(result.current.visible.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(result.current.errorIds.has('r1')).toBe(true);
    expect(result.current.busyIds.has('r1')).toBe(false);
  });

  it('clears a previous error when the same row is retried', async () => {
    approveMock.mockResolvedValueOnce({ success: false, error: 'Nope' });
    approveMock.mockResolvedValueOnce({ success: true });
    const { result } = renderHook(() => useJoinRequestQueue(PENDING));

    act(() => result.current.onApprove('r1'));
    await waitFor(() => expect(result.current.errorIds.has('r1')).toBe(true));

    act(() => result.current.onApprove('r1'));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Request approved'));
    expect(result.current.errorIds.has('r1')).toBe(false);
    expect(result.current.visible.map((r) => r.id)).toEqual(['r2']);
  });
});
