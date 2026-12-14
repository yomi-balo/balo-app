import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { toast } from 'sonner';
import { track } from '@/lib/analytics';
import { EXPERT_SETUP_EVENTS } from '@balo/analytics/events';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';

vi.mock('sonner', () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

let mockSearchParams = new URLSearchParams();
const mockReplace = vi.fn();
const mockRefresh = vi.fn();
const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
  useRouter: () => ({ replace: mockReplace, refresh: mockRefresh, push: mockPush }),
  usePathname: () => '/projects/0b8a5f3c-1d2e-4f6a-9b7c-8d9e0f1a2b3c',
}));

import { useBookableSteps } from './use-bookable-steps';

const PATH = '/projects/0b8a5f3c-1d2e-4f6a-9b7c-8d9e0f1a2b3c';

function view(overrides: Partial<BookableStepsView> = {}): BookableStepsView {
  return {
    bookable: false,
    missing: ['phone', 'calendar'],
    blockedBeyondSteps: null,
    viewerIsExpert: true,
    unverifiedPhone: null,
    calendarState: 'not_connected',
    ...overrides,
  };
}

function setParams(query: string): void {
  mockSearchParams = new URLSearchParams(query);
}

beforeEach(() => {
  vi.clearAllMocks();
  setParams('');
});

describe('useBookableSteps — visibility and analytics', () => {
  it('is visible with something missing and fires the shown event once', () => {
    const onShown = vi.fn();
    const { rerender } = renderHook(() =>
      useBookableSteps({ view: view(), surface: 'eoi', onShown })
    );
    rerender();

    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(EXPERT_SETUP_EVENTS.BOOKABLE_STEPS_SHOWN, {
      surface: 'eoi',
      missing: ['phone', 'calendar'],
    });
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it('is hidden, and silent, when nothing is missing', () => {
    const onShown = vi.fn();
    const { result } = renderHook(() =>
      useBookableSteps({ view: view({ bookable: true, missing: [] }), surface: 'case', onShown })
    );

    expect(result.current.visible).toBe(false);
    expect(track).not.toHaveBeenCalled();
    expect(onShown).not.toHaveBeenCalled();
  });
});

describe('useBookableSteps — phone', () => {
  it('records the verified number, toasts, refreshes and reports the step', () => {
    const onStepCompleted = vi.fn();
    const { result } = renderHook(() =>
      useBookableSteps({ view: view(), surface: 'eoi', onStepCompleted })
    );

    act(() => result.current.markPhoneVerified('+61412345678'));

    expect(result.current.justVerifiedPhone).toBe('+61412345678');
    expect(toast.success).toHaveBeenCalledWith('Mobile verified');
    expect(mockRefresh).toHaveBeenCalled();
    expect(onStepCompleted).toHaveBeenCalledWith('phone');
  });

  it('stays visible after the refresh empties `missing`, because a step was done here', () => {
    let current = view({ missing: ['phone'] });
    const { result, rerender } = renderHook(() =>
      useBookableSteps({ view: current, surface: 'case' })
    );
    act(() => result.current.markPhoneVerified('+61412345678'));

    current = view({ bookable: true, missing: [] });
    rerender();

    expect(result.current.visible).toBe(true);
  });

  it('closes the change-number editor on verify', () => {
    const { result } = renderHook(() => useBookableSteps({ view: view(), surface: 'eoi' }));
    act(() => result.current.setEditingPhone(true));
    expect(result.current.editingPhone).toBe(true);

    act(() => result.current.markPhoneVerified('+61412345678'));

    expect(result.current.editingPhone).toBe(false);
  });
});

describe('useBookableSteps — OAuth return', () => {
  it('toasts the provider, marks it connected, strips the params and refreshes', () => {
    setParams('calendar_connected=true&calendar_provider=google&calendar_status=ACTIVE');
    const onStepCompleted = vi.fn();

    const { result } = renderHook(() =>
      useBookableSteps({ view: view({ missing: [] }), surface: 'eoi', onStepCompleted })
    );

    expect(toast.success).toHaveBeenCalledWith('Google Calendar connected');
    expect(result.current.justConnected).toEqual({ provider: 'google', syncPending: false });
    expect(result.current.visible).toBe(true);
    expect(onStepCompleted).toHaveBeenCalledWith('calendar');
    expect(mockReplace).toHaveBeenCalledWith(PATH, { scroll: false });
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('warns and flags a connection that is still syncing', () => {
    setParams('calendar_connected=true&calendar_provider=microsoft&calendar_status=SYNC_PENDING');

    const { result } = renderHook(() => useBookableSteps({ view: view(), surface: 'case' }));

    expect(toast.warning).toHaveBeenCalledWith("Connected — we're still setting up this calendar.");
    expect(result.current.justConnected).toEqual({ provider: 'microsoft', syncPending: true });
  });

  it('ignores an unknown provider rather than casting it', () => {
    setParams('calendar_connected=true&calendar_provider=yahoo');

    const { result } = renderHook(() => useBookableSteps({ view: view(), surface: 'case' }));

    expect(toast.success).toHaveBeenCalledWith('Calendar connected');
    expect(result.current.justConnected).toEqual({ provider: undefined, syncPending: false });
  });

  it('maps the admin-approval error to its own message', () => {
    setParams('calendar_error=o365_admin_approval&calendar_provider=microsoft');

    const { result } = renderHook(() => useBookableSteps({ view: view(), surface: 'case' }));

    expect(toast.error).toHaveBeenCalledWith(
      'Your Microsoft 365 admin needs to approve Balo first. Ask them, then connect again — or use a Google calendar.'
    );
    expect(result.current.justConnected).toBeNull();
    expect(mockReplace).toHaveBeenCalledWith(PATH, { scroll: false });
  });

  it('gives any other error the generic message', () => {
    setParams('calendar_error=callback_failed');

    renderHook(() => useBookableSteps({ view: view(), surface: 'case' }));

    expect(toast.error).toHaveBeenCalledWith("That sign-in didn't finish — nothing changed.");
  });

  it('explains an account mismatch the way Settings does, with a way to Settings', () => {
    setParams('calendar_error=account_mismatch&calendar_provider=google');

    renderHook(() => useBookableSteps({ view: view(), surface: 'eoi' }));

    expect(toast.error).toHaveBeenCalledTimes(1);
    const [message, options] = vi.mocked(toast.error).mock.calls[0] ?? [];
    expect(message).toBe(
      'You signed in with a different account from the one already connected, so nothing changed. To switch accounts, disconnect Google Calendar first, then choose Add calendar.'
    );
    expect(options).toMatchObject({ duration: 10000, action: { label: 'Open Settings' } });
    const action = options?.action;
    if (typeof action !== 'object' || action === null || !('onClick' in action)) {
      throw new Error('expected an Open Settings action');
    }
    action.onClick({} as React.MouseEvent<HTMLButtonElement>);
    expect(mockPush).toHaveBeenCalledWith('/expert/settings?tab=schedule&setup=calendar');
  });

  it('falls back to the generic message for a mismatch with no known provider', () => {
    setParams('calendar_error=account_mismatch');

    renderHook(() => useBookableSteps({ view: view(), surface: 'eoi' }));

    expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toBe(
      "That sign-in didn't finish — nothing changed."
    );
  });

  it('consumes the return once, even across re-renders', () => {
    setParams('calendar_connected=true&calendar_provider=google');
    const { rerender } = renderHook(() => useBookableSteps({ view: view(), surface: 'eoi' }));

    rerender();
    rerender();

    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the URL carries no calendar params', () => {
    setParams('tab=schedule');

    renderHook(() => useBookableSteps({ view: view(), surface: 'eoi' }));

    expect(mockReplace).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
