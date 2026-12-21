import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import * as Sentry from '@sentry/nextjs';
import type { AwaitingWorkItemView, HandoverCandidateView } from '@/lib/team-members/types';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  assignAwaitingWork: vi.fn(),
  assignAwaitingProposal: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/actions/team-members/assign-awaiting-work', () => ({
  assignAwaitingWork: (...a: unknown[]) => mocks.assignAwaitingWork(...a),
}));
vi.mock('@/lib/actions/team-members/assign-awaiting-proposal', () => ({
  assignAwaitingProposal: (...a: unknown[]) => mocks.assignAwaitingProposal(...a),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

import { useWorkHandover } from './use-work-handover';

const ITEM: AwaitingWorkItemView = {
  id: 'eng-1',
  kind: 'case',
  title: 'Flow audit',
  clientName: 'Northwind',
  href: '/engagements/eng-1',
  fromName: 'Dana',
  clientRatePerMinuteMinor: null,
};
const ANA: HandoverCandidateView = {
  userId: 'ana',
  name: 'Ana Ruiz',
  isViewer: false,
  standing: { kind: 'new' },
};
const SAM: HandoverCandidateView = {
  userId: 'sam',
  name: 'Sam Okafor',
  isViewer: true,
  standing: { kind: 'rated', rating: 4.8, reviewCount: 12 },
};

const SERVER: Parameters<typeof useWorkHandover>[0] = {
  agencyId: 'agency-1',
  awaitingExpert: [ITEM],
  activeCounts: { sam: 2 },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useWorkHandover', () => {
  it('hides the row, counts one more for the teammate, toasts and refreshes on success', async () => {
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    const { result } = renderHook(() => useWorkHandover(SERVER));

    act(() => result.current.assign(ITEM, ANA));

    await waitFor(() => expect(result.current.assignedIds).toEqual(['eng-1']));
    expect(mocks.assignAwaitingWork).toHaveBeenCalledWith({
      engagementId: 'eng-1',
      toUserId: 'ana',
    });
    expect(result.current.countDeltas).toEqual({ ana: 1 });
    expect(toast.success).toHaveBeenCalledWith(
      'Ana Ruiz takes over Flow audit. We’ll let Northwind know.'
    );
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.isBusy).toBe(false));
  });

  it('speaks in the second person when the viewer assigns themselves', async () => {
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    const { result } = renderHook(() => useWorkHandover(SERVER));

    act(() => result.current.assign(ITEM, SAM));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'You take over Flow audit. We’ll let Northwind know.'
      )
    );
  });

  it('adds up the counts of successive handovers to the same teammate', async () => {
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    const { result } = renderHook(() => useWorkHandover(SERVER));

    act(() => result.current.assign(ITEM, ANA));
    await waitFor(() => expect(result.current.isBusy).toBe(false));
    act(() => result.current.assign({ ...ITEM, id: 'eng-2' }, ANA));

    await waitFor(() => expect(result.current.countDeltas).toEqual({ ana: 2 }));
    expect(result.current.assignedIds).toEqual(['eng-1', 'eng-2']);
  });

  it('says it was already handed over, keeps the row and still refreshes', async () => {
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: false });
    const { result } = renderHook(() => useWorkHandover(SERVER));

    act(() => result.current.assign(ITEM, ANA));

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('This was already handed over'));
    expect(toast.success).not.toHaveBeenCalled();
    expect(result.current.assignedIds).toEqual([]);
    expect(result.current.countDeltas).toEqual({});
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('toasts a refusal as an error, keeps the row and refreshes', async () => {
    mocks.assignAwaitingWork.mockResolvedValue({
      success: false,
      error: 'A call is running on this work. Try again once it ends.',
    });
    const { result } = renderHook(() => useWorkHandover(SERVER));

    act(() => result.current.assign(ITEM, ANA));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'A call is running on this work. Try again once it ends.'
      )
    );
    expect(result.current.assignedIds).toEqual([]);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('reports a throw to Sentry, toasts the generic error and keeps the row', async () => {
    const boom = new Error('network');
    mocks.assignAwaitingWork.mockRejectedValue(boom);
    const { result } = renderHook(() => useWorkHandover(SERVER));

    act(() => result.current.assign(ITEM, ANA));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not hand this over. Please try again.')
    );
    expect(Sentry.captureException).toHaveBeenCalledWith(boom);
    expect(result.current.assignedIds).toEqual([]);
    await waitFor(() => expect(result.current.isBusy).toBe(false));
  });

  it('is busy while in flight and calls once for a double click', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.assignAwaitingWork.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const { result } = renderHook(() => useWorkHandover(SERVER));

    act(() => {
      result.current.assign(ITEM, ANA);
      result.current.assign(ITEM, ANA);
    });

    expect(result.current.isBusy).toBe(true);
    expect(mocks.assignAwaitingWork).toHaveBeenCalledTimes(1);

    await act(async () => resolve({ success: true, assigned: true }));
    await waitFor(() => expect(result.current.isBusy).toBe(false));
  });

  it('drops the optimistic counts once a fresh server view already includes the move', async () => {
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    const { result, rerender } = renderHook(({ server }) => useWorkHandover(server), {
      initialProps: { server: SERVER },
    });

    act(() => result.current.assign(ITEM, ANA));
    await waitFor(() => expect(result.current.countDeltas).toEqual({ ana: 1 }));
    await waitFor(() => expect(result.current.isBusy).toBe(false));

    rerender({
      server: { agencyId: 'agency-1', awaitingExpert: [], activeCounts: { sam: 2, ana: 1 } },
    });

    expect(result.current.countDeltas).toEqual({});
    expect(result.current.assignedIds).toEqual([]);
  });

  it('keeps a hidden id while the fresh server view still lists its row', async () => {
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    const { result, rerender } = renderHook(({ server }) => useWorkHandover(server), {
      initialProps: { server: SERVER },
    });

    act(() => result.current.assign(ITEM, ANA));
    await waitFor(() => expect(result.current.assignedIds).toEqual(['eng-1']));

    rerender({
      server: { agencyId: 'agency-1', awaitingExpert: [{ ...ITEM }], activeCounts: { sam: 2 } },
    });

    expect(result.current.assignedIds).toEqual(['eng-1']);
    expect(result.current.countDeltas).toEqual({});
  });

  it('reports the engagement in flight as pending until it settles', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.assignAwaitingWork.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const { result } = renderHook(() => useWorkHandover(SERVER));

    act(() => result.current.assign(ITEM, ANA));
    expect(result.current.pendingId).toBe('eng-1');

    await act(async () => resolve({ success: false, error: 'No.' }));
    await waitFor(() => expect(result.current.pendingId).toBeNull());
  });
  describe('a proposal', () => {
    const PROPOSAL: AwaitingWorkItemView = {
      id: 'prop-1',
      kind: 'proposal',
      title: 'Data cloud migration',
      clientName: 'Northwind',
      href: null,
      fromName: 'Dana',
      clientRatePerMinuteMinor: null,
    };

    it('calls the proposal action with the agency and adds no active-count delta', async () => {
      mocks.assignAwaitingProposal.mockResolvedValue({ success: true, assigned: true });
      const { result } = renderHook(() => useWorkHandover(SERVER));

      act(() => result.current.assign(PROPOSAL, ANA));

      await waitFor(() => expect(result.current.assignedIds).toEqual(['prop-1']));
      expect(mocks.assignAwaitingProposal).toHaveBeenCalledWith({
        agencyId: 'agency-1',
        proposalId: 'prop-1',
        toUserId: 'ana',
      });
      expect(mocks.assignAwaitingWork).not.toHaveBeenCalled();
      expect(result.current.countDeltas).toEqual({});
      expect(toast.success).toHaveBeenCalledWith(
        'Ana Ruiz now has the proposal for Data cloud migration. We’ve let Northwind know.'
      );
    });

    it('speaks in the second person when the viewer takes the proposal', async () => {
      mocks.assignAwaitingProposal.mockResolvedValue({ success: true, assigned: true });
      const { result } = renderHook(() => useWorkHandover(SERVER));

      act(() => result.current.assign(PROPOSAL, SAM));

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          'You now have the proposal for Data cloud migration. We’ve let Northwind know.'
        )
      );
    });
  });
});
