import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';

// ── Mocks ───────────────────────────────────────────────────────

const { mockGoogle, mockMicrosoft } = vi.hoisted(() => ({
  mockGoogle: vi.fn(),
  mockMicrosoft: vi.fn(),
}));
vi.mock('@/lib/auth/actions', () => ({
  initiateGoogleOAuth: mockGoogle,
  initiateMicrosoftOAuth: mockMicrosoft,
}));

import { SocialAuthButtons } from './social-auth-buttons';

beforeEach(() => {
  vi.clearAllMocks();
  mockGoogle.mockResolvedValue(undefined);
  mockMicrosoft.mockResolvedValue(undefined);
});

describe('SocialAuthButtons — returnTo (BAL-689)', () => {
  it.each([
    ['Google', /google/i, mockGoogle],
    ['Microsoft', /microsoft/i, mockMicrosoft],
  ])(
    'passes the returnTo prop to the %s action instead of the current location',
    async (_provider, name, action) => {
      render(<SocialAuthButtons returnTo="/onboarding/invite/abc" />);

      await userEvent.click(screen.getByRole('button', { name }));

      expect(action).toHaveBeenCalledWith('/onboarding/invite/abc');
    }
  );

  it('falls back to the current page when there is no returnTo', async () => {
    render(<SocialAuthButtons />);

    await userEvent.click(screen.getByRole('button', { name: /google/i }));

    expect(mockGoogle).toHaveBeenCalledWith(
      globalThis.location.pathname + globalThis.location.search
    );
  });
});
