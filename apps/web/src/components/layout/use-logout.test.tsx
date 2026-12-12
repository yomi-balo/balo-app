import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { track, analytics, AUTH_EVENTS } from '@/lib/analytics';
import {
  hasPendingHomeProject,
  rememberPendingHomeProject,
} from '@/lib/marketing/pending-home-project';
import { rememberSetupIntent, readRememberedSetupIntent } from '@/lib/stripe/setup-intent-return';
import { readBookingDraft, writeBookingDraft } from '@/components/booking/booking-draft';
import { clearSignedInClientState, useLogout } from './use-logout';

// Matches `use-recent-lookups.test.tsx`'s own precedent of hardcoding this literal rather than
// exporting it — the key is deliberately not part of that module's public surface.
const RECENT_LOOKUPS_KEY = 'balo:admin-lookup-recent';

const mockLogoutAction = vi.fn();
vi.mock('@/lib/auth/actions/logout', () => ({
  logoutAction: (...args: unknown[]) => mockLogoutAction(...args),
}));

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.sessionStorage.clear();
  globalThis.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useLogout', () => {
  it('§C — clears the SetupIntent binding on sign-out', () => {
    rememberSetupIntent('seti_a');
    const { result } = renderHook(() => useLogout());

    result.current();

    expect(readRememberedSetupIntent()).toBeNull();
  });

  it('§C — the clear is synchronous, before logoutAction, not on the deferred reset timer', () => {
    vi.useFakeTimers();
    rememberSetupIntent('seti_a');
    const { result } = renderHook(() => useLogout());

    result.current();

    // Assert BEFORE advancing the 500ms `analytics.reset()` timer at all.
    expect(readRememberedSetupIntent()).toBeNull();
    expect(analytics.reset).not.toHaveBeenCalled();
  });

  it('F7 — clears the admin Lookup Recent list on sign-out', () => {
    globalThis.localStorage.setItem(
      RECENT_LOOKUPS_KEY,
      JSON.stringify([
        { type: 'user', id: 'u1', title: 'Dana Whitfield', sub: 'dana@northwind.com' },
      ])
    );
    const { result } = renderHook(() => useLogout());

    result.current();

    expect(globalThis.localStorage.getItem(RECENT_LOOKUPS_KEY)).toBeNull();
  });

  it('F7 — the Recent clear is synchronous, not on the deferred reset timer', () => {
    vi.useFakeTimers();
    globalThis.localStorage.setItem(RECENT_LOOKUPS_KEY, JSON.stringify([]));
    const { result } = renderHook(() => useLogout());

    result.current();

    // Assert BEFORE advancing the 500ms `analytics.reset()` timer at all.
    expect(globalThis.localStorage.getItem(RECENT_LOOKUPS_KEY)).toBeNull();
    expect(analytics.reset).not.toHaveBeenCalled();
  });

  it('BAL-582 §4 — clears the home entry-point draft and the pending-intent marker on sign-out', () => {
    globalThis.localStorage.setItem(
      'balo:project-draft:entry:home',
      JSON.stringify({ title: 'Migrate us to Sales Cloud' })
    );
    rememberPendingHomeProject();
    expect(hasPendingHomeProject()).toBe(true);

    const { result } = renderHook(() => useLogout());
    result.current();

    expect(globalThis.localStorage.getItem('balo:project-draft:entry:home')).toBeNull();
    expect(hasPendingHomeProject()).toBe(false);
  });

  it.each(['projects', 'engagement'])(
    'clears the signed-in %s entry-point draft on sign-out',
    (entryPoint) => {
      const key = `balo:project-draft:entry:${entryPoint}`;
      globalThis.localStorage.setItem(key, JSON.stringify({ title: 'Migrate us to Sales Cloud' }));

      const { result } = renderHook(() => useLogout());
      result.current();

      expect(globalThis.localStorage.getItem(key)).toBeNull();
    }
  );

  it('BAL-582 §4 — the home draft/marker clear is synchronous, not on the deferred reset timer', () => {
    vi.useFakeTimers();
    globalThis.localStorage.setItem('balo:project-draft:entry:home', JSON.stringify({}));
    rememberPendingHomeProject();

    const { result } = renderHook(() => useLogout());
    result.current();

    // Assert BEFORE advancing the 500ms `analytics.reset()` timer at all.
    expect(globalThis.localStorage.getItem('balo:project-draft:entry:home')).toBeNull();
    expect(hasPendingHomeProject()).toBe(false);
    expect(analytics.reset).not.toHaveBeenCalled();
  });

  it('BAL-582 §4 — an expert-bound project draft key is untouched (only the home entry-point key is scoped to a shared machine)', () => {
    globalThis.localStorage.setItem(
      'balo:project-draft:expert-123',
      JSON.stringify({ title: 'Existing expert-bound draft' })
    );

    const { result } = renderHook(() => useLogout());
    result.current();

    expect(globalThis.localStorage.getItem('balo:project-draft:expert-123')).toEqual(
      JSON.stringify({ title: 'Existing expert-bound draft' })
    );
  });

  it('clears every on-device booking draft synchronously, and nothing else', () => {
    vi.useFakeTimers();
    const draft = {
      title: 'Migration planning',
      descriptionHtml: '<p>Details</p>',
      productIds: [],
      guests: [{ email: 'sam@northwind.com' }],
      caseSelection: { kind: 'new' } as const,
      companyId: 'company-1',
    };
    writeBookingDraft({ ownerUserId: 'user-1', expertProfileId: 'expert-1' }, draft);
    writeBookingDraft({ ownerUserId: 'user-2', expertProfileId: 'expert-2' }, draft);
    globalThis.localStorage.setItem('balo:project-draft:expert-123', 'keep');

    const { result } = renderHook(() => useLogout());
    result.current();

    // Asserted BEFORE the 500ms `analytics.reset()` timer: the sweep is not deferred.
    expect(
      readBookingDraft({ ownerUserId: 'user-1', expertProfileId: 'expert-1' }, ['company-1'])
    ).toBeNull();
    expect(
      readBookingDraft({ ownerUserId: 'user-2', expertProfileId: 'expert-2' }, ['company-1'])
    ).toBeNull();
    expect(globalThis.localStorage.getItem('balo:project-draft:expert-123')).toBe('keep');
    expect(analytics.reset).not.toHaveBeenCalled();
  });

  it('tracks LOGOUT_COMPLETED and calls logoutAction', () => {
    const { result } = renderHook(() => useLogout());

    result.current();

    expect(track).toHaveBeenCalledWith(AUTH_EVENTS.LOGOUT_COMPLETED, {});
    expect(mockLogoutAction).toHaveBeenCalledTimes(1);
  });

  it('BAL-689 — forwards a returnTo to logoutAction', () => {
    const { result } = renderHook(() => useLogout());

    result.current({ returnTo: '/onboarding/invite/abc' });

    expect(mockLogoutAction).toHaveBeenCalledWith('/onboarding/invite/abc');
  });

  it('BAL-689 — with no options, passes no returnTo (a click event as the argument carries none)', () => {
    const { result } = renderHook(() => useLogout());

    result.current();
    expect(mockLogoutAction).toHaveBeenLastCalledWith(undefined);

    (result.current as (event: unknown) => void)({ type: 'click' });
    expect(mockLogoutAction).toHaveBeenLastCalledWith(undefined);
  });

  it('defers analytics.reset by 500ms', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useLogout());

    result.current();
    expect(analytics.reset).not.toHaveBeenCalled();

    vi.advanceTimersByTime(499);
    expect(analytics.reset).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(analytics.reset).toHaveBeenCalledTimes(1);
  });
});

describe('clearSignedInClientState', () => {
  it('clears the tab-scoped and stored client state without ending the session', () => {
    rememberSetupIntent('seti_a');
    globalThis.localStorage.setItem(RECENT_LOOKUPS_KEY, JSON.stringify([]));

    clearSignedInClientState();

    expect(readRememberedSetupIntent()).toBeNull();
    expect(globalThis.localStorage.getItem(RECENT_LOOKUPS_KEY)).toBeNull();
    expect(mockLogoutAction).not.toHaveBeenCalled();
    expect(analytics.reset).not.toHaveBeenCalled();
  });
});
