import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { track, ONBOARDING_EVENTS } from '@/lib/analytics';
import {
  rememberPendingHomeProject,
  hasPendingHomeProject,
} from '@/lib/marketing/pending-home-project';
import { useCompleteAsExpert } from './use-complete-as-expert';

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const { mockCompleteOnboarding } = vi.hoisted(() => ({ mockCompleteOnboarding: vi.fn() }));
vi.mock('@/lib/auth/actions/complete-onboarding', () => ({
  completeOnboardingAction: mockCompleteOnboarding,
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

function setup(
  overrides: Partial<Parameters<typeof useCompleteAsExpert>[0]> = {}
): ReturnType<typeof renderHook<ReturnType<typeof useCompleteAsExpert>, unknown>> {
  return renderHook(() =>
    useCompleteAsExpert({
      step: 'consulting',
      stepNumber: 4,
      value: 'yes',
      timezone: 'Australia/Sydney',
      pendingApplyReturnTo: null,
      ...overrides,
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCompleteOnboarding.mockResolvedValue({
    success: true,
    data: { redirectTo: '/expert/apply' },
  });
  sessionStorage.clear();
  localStorage.clear();
});

describe('useCompleteAsExpert', () => {
  it('completes as an expert, tracks the step and completion, and goes to the application', async () => {
    const { result } = setup();

    act(() => result.current.start());

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
    expect(mockCompleteOnboarding).toHaveBeenCalledWith('expert');
    expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.STEP_COMPLETED, {
      step: 'consulting',
      step_number: 4,
      value: 'yes',
    });
    expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.COMPLETED, {
      intent: 'expert',
      timezone: 'Australia/Sydney',
    });
  });

  it('falls back to the browser timezone when none was picked', async () => {
    const { result } = setup({ timezone: null });

    act(() => result.current.start());

    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.COMPLETED, {
      intent: 'expert',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  });

  it('lets a pending apply-intent override the action redirect', async () => {
    mockCompleteOnboarding.mockResolvedValue({ success: true, data: { redirectTo: '/dashboard' } });
    const { result } = setup({ pendingApplyReturnTo: '/expert/apply' });

    act(() => result.current.start());

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
  });

  it('falls back to /dashboard when the action returns no redirect', async () => {
    mockCompleteOnboarding.mockResolvedValue({ success: true });
    const { result } = setup();

    act(() => result.current.start());

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
  });

  it('drops a pending home-project marker on success', async () => {
    rememberPendingHomeProject();
    const { result } = setup();

    act(() => result.current.start());

    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    expect(hasPendingHomeProject()).toBe(false);
  });

  it('runs the completion once when start fires twice in the same tick', async () => {
    const { result } = setup();

    act(() => {
      result.current.start();
      result.current.start();
    });

    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    expect(mockCompleteOnboarding).toHaveBeenCalledTimes(1);
  });

  it('on failure toasts, calls onFailure, keeps the marker, and allows a retry', async () => {
    mockCompleteOnboarding.mockResolvedValueOnce({ success: false, error: 'Could not save' });
    rememberPendingHomeProject();
    const onFailure = vi.fn();
    const { result } = setup({ onFailure });

    act(() => result.current.start());

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not save'));
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(hasPendingHomeProject()).toBe(true);
    expect(mockPush).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalledWith(ONBOARDING_EVENTS.COMPLETED, expect.anything());

    act(() => result.current.start());

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
    expect(mockCompleteOnboarding).toHaveBeenCalledTimes(2);
  });

  it('reports pending while the action is in flight', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mockCompleteOnboarding.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = setup();

    act(() => result.current.start());
    await waitFor(() => expect(result.current.isPending).toBe(true));

    resolve({ success: true, data: { redirectTo: '/expert/apply' } });
    await waitFor(() => expect(result.current.isPending).toBe(false));
  });
});
