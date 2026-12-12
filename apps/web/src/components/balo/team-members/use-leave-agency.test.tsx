import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import * as Sentry from '@sentry/nextjs';
import { analytics } from '@/lib/analytics';
import { LEAVE_FAILED_ERROR } from '@/lib/actions/team-members/member-action-errors';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  push: vi.fn(),
  leaveAgency: vi.fn(),
  clearSignedInClientState: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh, push: mocks.push }),
}));
vi.mock('@/lib/actions/team-members/leave-agency', () => ({
  leaveAgency: (...a: unknown[]) => mocks.leaveAgency(...a),
}));
vi.mock('@/components/layout/use-logout', () => ({
  clearSignedInClientState: () => mocks.clearSignedInClientState(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

import { useLeaveAgency } from './use-leave-agency';

const AGENCY_ID = '11111111-1111-4111-8111-111111111111';

function setup() {
  return renderHook(() => useLeaveAgency({ partyId: AGENCY_ID, partyName: 'CloudPeak' }));
}

const originalLocation = globalThis.location;
const assign = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { assign },
  });
});

afterEach(() => {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: originalLocation,
  });
});

describe('useLeaveAgency', () => {
  it('opens and closes the confirm', () => {
    const { result } = setup();
    expect(result.current.confirming).toBe(false);
    act(() => result.current.ask());
    expect(result.current.confirming).toBe(true);
    act(() => result.current.keep());
    expect(result.current.confirming).toBe(false);
  });

  it('clears client state, resets analytics and hands off to session-sync when the login retires', async () => {
    mocks.leaveAgency.mockResolvedValue({ success: true, left: true, signedOut: true });
    const { result } = setup();
    act(() => result.current.ask());
    act(() => result.current.leave());

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('/api/auth/session-sync?returnTo=/login')
    );
    expect(mocks.leaveAgency).toHaveBeenCalledWith({ agencyId: AGENCY_ID });
    expect(mocks.clearSignedInClientState).toHaveBeenCalledTimes(1);
    expect(analytics.reset).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(result.current.leaving).toBe(true);
    expect(result.current.confirming).toBe(true);
    expect(result.current.failed).toBe(false);
    act(() => result.current.leave());
    expect(mocks.leaveAgency).toHaveBeenCalledTimes(1);
  });

  it('releases the busy state when the sign-out hand-off itself throws', async () => {
    mocks.leaveAgency.mockResolvedValue({ success: true, left: true, signedOut: true });
    mocks.clearSignedInClientState.mockImplementationOnce(() => {
      throw new Error('storage blocked');
    });
    const { result } = setup();
    act(() => result.current.ask());
    act(() => result.current.leave());

    await waitFor(() => expect(result.current.leaving).toBe(false));
    expect(assign).not.toHaveBeenCalled();
    expect(result.current.failed).toBe(true);
    expect(result.current.confirming).toBe(false);
  });

  it('toasts and goes to the dashboard when the leaver keeps their login', async () => {
    mocks.leaveAgency.mockResolvedValue({ success: true, left: true, signedOut: false });
    const { result } = setup();
    act(() => result.current.ask());
    act(() => result.current.leave());

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/dashboard'));
    expect(toast.success).toHaveBeenCalledWith('You left CloudPeak');
    expect(assign).not.toHaveBeenCalled();
    expect(mocks.clearSignedInClientState).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.confirming).toBe(false));
  });

  it('says the person is already off the team when the leave was a no-op', async () => {
    mocks.leaveAgency.mockResolvedValue({ success: true, left: false, signedOut: false });
    const { result } = setup();
    act(() => result.current.leave());

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("You're already off CloudPeak"));
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('toasts a refusal, refreshes and closes the confirm', async () => {
    mocks.leaveAgency.mockResolvedValue({ success: false, error: 'Their access just changed.' });
    const { result } = setup();
    act(() => result.current.ask());
    act(() => result.current.leave());

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Their access just changed.'));
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.confirming).toBe(false));
    expect(result.current.failed).toBe(true);
    expect(result.current.leaving).toBe(false);

    act(() => result.current.ask());
    expect(result.current.failed).toBe(false);
  });

  it('reports a throw to Sentry and toasts the generic failure', async () => {
    const boom = new Error('network');
    mocks.leaveAgency.mockRejectedValue(boom);
    const { result } = setup();
    act(() => result.current.ask());
    act(() => result.current.leave());

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(LEAVE_FAILED_ERROR));
    expect(Sentry.captureException).toHaveBeenCalledWith(boom);
    await waitFor(() => expect(result.current.confirming).toBe(false));
    expect(result.current.failed).toBe(true);
  });

  it('ignores a second click while the leave is in flight', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.leaveAgency.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const { result } = setup();
    act(() => result.current.leave());
    act(() => result.current.leave());
    expect(result.current.leaving).toBe(true);
    expect(mocks.leaveAgency).toHaveBeenCalledTimes(1);

    resolve({ success: true, left: false, signedOut: false });
    await waitFor(() => expect(result.current.leaving).toBe(false));
  });
});
