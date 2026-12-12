import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render } from '@/test/utils';

const { mockReplace, mockOpen, modal, searchParams } = vi.hoisted(() => ({
  mockReplace: vi.fn(),
  mockOpen: vi.fn(),
  modal: { isOpen: false, closeReason: null as 'dismissed' | 'success' | null },
  searchParams: new URLSearchParams(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace }),
  useSearchParams: () => searchParams,
}));

vi.mock('@/hooks/use-auth-modal', () => ({
  useAuthModal: () => ({
    open: mockOpen,
    isOpen: modal.isOpen,
    closeReason: modal.closeReason,
  }),
}));

import LoginPage from './page';

beforeEach(() => {
  vi.clearAllMocks();
  modal.isOpen = false;
  modal.closeReason = null;
  searchParams.delete('returnTo');
  searchParams.delete('error');
});

describe('LoginPage — returnTo (BAL-689)', () => {
  it('passes a valid returnTo to the modal', () => {
    searchParams.set('returnTo', '/onboarding/invite/abc');
    render(<LoginPage />);
    expect(mockOpen).toHaveBeenCalledWith(
      expect.objectContaining({ returnTo: '/onboarding/invite/abc' })
    );
  });

  it('opens with no returnTo when the param is absent', () => {
    render(<LoginPage />);
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ returnTo: undefined }));
  });

  it.each([
    ['a protocol-relative URL', '//evil.example'],
    ['an absolute URL', 'https://evil.example'],
    ['a backslash path', '/\\evil.example'],
    ['the login page itself', '/login?returnTo=/dashboard'],
    ['an auth API route', '/api/auth/callback'],
    ['a relative path', 'dashboard'],
    ['an empty value', ''],
  ])('drops %s', (_label, value) => {
    searchParams.set('returnTo', value);
    render(<LoginPage />);
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ returnTo: undefined }));
  });
});

describe('LoginPage — retired login notice', () => {
  it('shows a retired login as a notice, with no error line', () => {
    searchParams.set('error', 'account_inactive');
    render(<LoginPage />);
    expect(mockOpen).toHaveBeenCalledWith(
      expect.objectContaining({ initialError: undefined, initialNotice: 'retired_login' })
    );
  });

  it('keeps an ordinary refusal as an error line with no notice', () => {
    searchParams.set('error', 'account_suspended');
    render(<LoginPage />);
    expect(mockOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        initialError: 'Your account has been suspended. Please contact support.',
        initialNotice: undefined,
      })
    );
  });
});

describe('LoginPage — deterministic dismiss/success (BAL-361)', () => {
  it('opens the auth modal on mount', () => {
    render(<LoginPage />);
    expect(mockOpen).toHaveBeenCalled();
  });

  it('bounces to / on a genuine dismiss after the modal opened', () => {
    modal.isOpen = true;
    const { rerender } = render(<LoginPage />);
    expect(mockReplace).not.toHaveBeenCalled();

    modal.isOpen = false;
    modal.closeReason = 'dismissed';
    rerender(<LoginPage />);

    expect(mockReplace).toHaveBeenCalledWith('/');
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it('does NOT bounce on success', () => {
    modal.isOpen = true;
    const { rerender } = render(<LoginPage />);

    modal.isOpen = false;
    modal.closeReason = 'success';
    rerender(<LoginPage />);

    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('ignores a stale closed state when the modal never opened on this page', () => {
    modal.isOpen = false;
    modal.closeReason = 'dismissed';
    render(<LoginPage />);
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
