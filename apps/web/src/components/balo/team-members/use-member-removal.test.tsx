import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import * as Sentry from '@sentry/nextjs';
import type { TeamMemberView } from '@/lib/team-members/types';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  removeCompanyMember: vi.fn(),
  removeAgencyMember: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/actions/team-members/remove-company-member', () => ({
  removeCompanyMember: (...a: unknown[]) => mocks.removeCompanyMember(...a),
}));
vi.mock('@/lib/actions/team-members/remove-agency-member', () => ({
  removeAgencyMember: (...a: unknown[]) => mocks.removeAgencyMember(...a),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

import { useMemberRemoval } from './use-member-removal';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER: TeamMemberView = {
  userId: 'u-1',
  name: 'Sam Okafor',
  email: 'sam@northwind.com',
  avatarUrl: null,
  role: 'member',
  origin: { kind: 'joined', at: new Date('2026-07-03T00:00:00Z') },
  expert: null,
};

function setup() {
  return renderHook(() =>
    useMemberRemoval({ party: 'company', partyId: COMPANY_ID, partyName: 'Northwind' })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useMemberRemoval', () => {
  it('opens and closes the confirm for one member', () => {
    const { result } = setup();
    expect(result.current.confirmingId).toBeNull();
    act(() => result.current.ask('u-1'));
    expect(result.current.confirmingId).toBe('u-1');
    act(() => result.current.keep());
    expect(result.current.confirmingId).toBeNull();
  });

  it('hides the row, toasts and refreshes on success', async () => {
    mocks.removeCompanyMember.mockResolvedValue({ success: true, removed: true });
    const { result } = setup();
    act(() => result.current.ask('u-1'));
    act(() => result.current.remove(MEMBER));

    await waitFor(() => expect(result.current.removedIds).toEqual(['u-1']));
    expect(mocks.removeCompanyMember).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      userId: 'u-1',
    });
    expect(toast.success).toHaveBeenCalledWith('Sam Okafor was removed from Northwind');
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(result.current.confirmingId).toBeNull();
    await waitFor(() => expect(result.current.isRemoving('u-1')).toBe(false));
  });

  it('says the person is already off the team when the removal was a no-op', async () => {
    mocks.removeCompanyMember.mockResolvedValue({ success: true, removed: false });
    const { result } = setup();
    act(() => result.current.remove(MEMBER));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Sam Okafor is already off the team')
    );
    expect(toast.success).not.toHaveBeenCalledWith('Sam Okafor was removed from Northwind');
  });

  it("does not close another member's confirm when a removal settles", async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.removeCompanyMember.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const { result } = setup();
    act(() => result.current.ask('u-1'));
    act(() => result.current.remove(MEMBER));
    act(() => result.current.ask('u-2'));

    await act(async () => resolve({ success: true, removed: true }));
    await waitFor(() => expect(result.current.isRemoving('u-1')).toBe(false));
    expect(result.current.confirmingId).toBe('u-2');
  });

  it('toasts the refusal, closes the confirm and keeps the row', async () => {
    mocks.removeCompanyMember.mockResolvedValue({
      success: false,
      error: 'Only the owner can change or remove an admin.',
    });
    const { result } = setup();
    act(() => result.current.ask('u-1'));
    act(() => result.current.remove(MEMBER));

    await waitFor(() => expect(result.current.confirmingId).toBeNull());
    expect(toast.error).toHaveBeenCalledWith('Only the owner can change or remove an admin.');
    expect(toast.success).not.toHaveBeenCalled();
    expect(result.current.removedIds).toEqual([]);
  });

  it('reports a throw to Sentry, toasts the generic error and keeps the row', async () => {
    const boom = new Error('network');
    mocks.removeCompanyMember.mockRejectedValue(boom);
    const { result } = setup();
    act(() => result.current.ask('u-1'));
    act(() => result.current.remove(MEMBER));

    await waitFor(() => expect(result.current.confirmingId).toBeNull());
    expect(Sentry.captureException).toHaveBeenCalledWith(boom);
    expect(toast.error).toHaveBeenCalledWith('Could not remove this person. Please try again.');
    expect(result.current.removedIds).toEqual([]);
  });

  it('marks the member as removing while in flight and calls once for a double click', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.removeCompanyMember.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const { result } = setup();
    act(() => {
      result.current.remove(MEMBER);
      result.current.remove(MEMBER);
    });

    expect(result.current.isRemoving('u-1')).toBe(true);
    expect(mocks.removeCompanyMember).toHaveBeenCalledTimes(1);

    await act(async () => resolve({ success: true, removed: true }));
    await waitFor(() => expect(result.current.isRemoving('u-1')).toBe(false));
    expect(mocks.removeCompanyMember).toHaveBeenCalledTimes(1);
  });

  it('removes an agency member through the agency action', async () => {
    mocks.removeAgencyMember.mockResolvedValue({ success: true, removed: true, awaitingCount: 0 });
    const { result } = renderHook(() =>
      useMemberRemoval({ party: 'agency', partyId: COMPANY_ID, partyName: 'CloudPeak' })
    );
    act(() => result.current.remove(MEMBER));

    await waitFor(() => expect(result.current.removedIds).toEqual(['u-1']));
    expect(mocks.removeAgencyMember).toHaveBeenCalledWith({ agencyId: COMPANY_ID, userId: 'u-1' });
    expect(mocks.removeCompanyMember).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Sam Okafor was removed from CloudPeak');
  });

  it.each([
    [1, 'Sam Okafor was removed from CloudPeak. 1 item needs an expert.'],
    [2, 'Sam Okafor was removed from CloudPeak. 2 items need an expert.'],
  ])('mentions the work now under Needs an expert (%i)', async (awaitingCount, message) => {
    mocks.removeAgencyMember.mockResolvedValue({ success: true, removed: true, awaitingCount });
    const { result } = renderHook(() =>
      useMemberRemoval({ party: 'agency', partyId: COMPANY_ID, partyName: 'CloudPeak' })
    );
    act(() => result.current.remove(MEMBER));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message));
  });
});
