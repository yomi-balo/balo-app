import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { InviteComposerData } from '@/lib/team-members/types';
import { useCompanyInviteComposer } from './use-company-invite-composer';

const mocks = vi.hoisted(() => ({ load: vi.fn(), capture: vi.fn() }));
vi.mock('@/lib/actions/team-members/load-company-invite-composer', () => ({
  loadCompanyInviteComposer: mocks.load,
}));
vi.mock('@sentry/nextjs', () => ({ captureException: mocks.capture }));

const DATA: InviteComposerData = {
  partyId: 'co-1',
  partyName: 'Northwind',
  joinMode: 'request',
  domains: ['northwind.example'],
  members: [],
  waitingEmails: ['a@northwind.example'],
};

describe('useCompanyInviteComposer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.load.mockResolvedValue(DATA);
  });

  it('loads nothing while inactive', () => {
    const { result } = renderHook(() => useCompanyInviteComposer(false));
    expect(mocks.load).not.toHaveBeenCalled();
    expect(result.current.invites).toBeNull();
  });

  it('loads once when it becomes active', async () => {
    const { result, rerender } = renderHook(({ active }) => useCompanyInviteComposer(active), {
      initialProps: { active: false },
    });
    rerender({ active: true });

    await waitFor(() => expect(result.current.invites).toEqual(DATA));
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it('keeps null when the action returns null', async () => {
    mocks.load.mockResolvedValue(null);
    const { result } = renderHook(() => useCompanyInviteComposer(true));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
    expect(result.current.invites).toBeNull();
  });

  it('resets to null when it goes inactive', async () => {
    const { result, rerender } = renderHook(({ active }) => useCompanyInviteComposer(active), {
      initialProps: { active: true },
    });
    await waitFor(() => expect(result.current.invites).toEqual(DATA));

    rerender({ active: false });

    await waitFor(() => expect(result.current.invites).toBeNull());
  });

  it('ignores a result that arrives after it went inactive', async () => {
    let resolve: (value: InviteComposerData) => void = () => undefined;
    mocks.load.mockReturnValue(
      new Promise<InviteComposerData>((r) => {
        resolve = r;
      })
    );
    const { result, rerender } = renderHook(({ active }) => useCompanyInviteComposer(active), {
      initialProps: { active: true },
    });
    rerender({ active: false });

    await act(async () => {
      resolve(DATA);
      await Promise.resolve();
    });

    expect(result.current.invites).toBeNull();
  });

  it('reports a thrown load to Sentry and leaves invites null', async () => {
    const error = new Error('boom');
    mocks.load.mockRejectedValue(error);
    const { result } = renderHook(() => useCompanyInviteComposer(true));

    await waitFor(() => expect(mocks.capture).toHaveBeenCalledWith(error));
    expect(result.current.invites).toBeNull();
  });

  it('markSent appends sent addresses to waitingEmails without duplicates', async () => {
    const { result } = renderHook(() => useCompanyInviteComposer(true));
    await waitFor(() => expect(result.current.invites).toEqual(DATA));

    act(() => result.current.markSent(['b@northwind.example', 'a@northwind.example']));

    expect(result.current.invites?.waitingEmails).toEqual([
      'a@northwind.example',
      'b@northwind.example',
    ]);
  });

  it('markSent is a no-op before the data has loaded', () => {
    mocks.load.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useCompanyInviteComposer(true));

    act(() => result.current.markSent(['b@northwind.example']));

    expect(result.current.invites).toBeNull();
  });
});
