import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { track, AUTH_EVENTS } from '@/lib/analytics';

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

const mockVerifyEmailAction = vi.fn();
vi.mock('@/lib/auth/actions', () => ({
  verifyEmailAction: (...args: unknown[]) => mockVerifyEmailAction(...args),
}));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

vi.mock('../verification-code-input', () => ({
  VerificationCodeInput: ({ onComplete }: { onComplete: (code: string) => void }) => (
    <button type="button" onClick={() => onComplete('123456')}>
      Enter code
    </button>
  ),
}));

import { VerifyStep } from './verify-step';

const VERIFIED = {
  userId: 'u1',
  email: 'dana@northwind.test',
  activeMode: 'client',
  platformRole: 'user',
};

function makeProps(overrides: Partial<React.ComponentProps<typeof VerifyStep>> = {}) {
  return {
    email: 'dana@northwind.test',
    pendingAuthToken: 'pending-token',
    formError: null,
    onSuccess: vi.fn(),
    onError: vi.fn(),
    onBack: vi.fn(),
    ...overrides,
  };
}

async function enterCode(): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: 'Enter code' }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('VerifyStep', () => {
  it('sends a new, un-onboarded account to the onboarding wizard the action names', async () => {
    mockVerifyEmailAction.mockResolvedValue({
      success: true,
      data: { ...VERIFIED, needsOnboarding: true, redirectTo: '/onboarding' },
    });
    const props = makeProps();

    render(<VerifyStep {...props} />);
    await enterCode();

    expect(mockPush).toHaveBeenCalledWith('/onboarding');
    expect(props.onSuccess).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(AUTH_EVENTS.EMAIL_VERIFIED, {});
  });

  it('sends a claimed account to the company workspace, not the wizard', async () => {
    mockVerifyEmailAction.mockResolvedValue({
      success: true,
      data: { ...VERIFIED, needsOnboarding: false, redirectTo: '/dashboard' },
    });

    render(<VerifyStep {...makeProps()} />);
    await enterCode();

    expect(mockPush).toHaveBeenCalledWith('/dashboard');
    expect(mockPush).not.toHaveBeenCalledWith('/onboarding');
  });

  it('welcomes a contact into the company they were invited to before navigating', async () => {
    mockVerifyEmailAction.mockResolvedValue({
      success: true,
      data: {
        ...VERIFIED,
        needsOnboarding: false,
        redirectTo: '/dashboard',
        companyName: 'Harbourline',
      },
    });

    render(<VerifyStep {...makeProps()} />);
    await enterCode();

    expect(toast.success).toHaveBeenCalledWith("You've joined Harbourline");
    expect(mockPush).toHaveBeenCalledWith('/dashboard');
  });

  it('shows no welcome toast when no company was claimed', async () => {
    mockVerifyEmailAction.mockResolvedValue({
      success: true,
      data: { ...VERIFIED, needsOnboarding: true, redirectTo: '/onboarding' },
    });

    render(<VerifyStep {...makeProps()} />);
    await enterCode();

    expect(toast.success).not.toHaveBeenCalled();
  });

  it('hands the action the code, the pending token and the path the visitor signed in from', async () => {
    mockVerifyEmailAction.mockResolvedValue({
      success: true,
      data: { ...VERIFIED, needsOnboarding: true, redirectTo: '/onboarding' },
    });

    render(<VerifyStep {...makeProps({ returnTo: '/expert/apply' })} />);
    await enterCode();

    expect(mockVerifyEmailAction).toHaveBeenCalledWith({
      pendingAuthToken: 'pending-token',
      code: '123456',
      returnTo: '/expert/apply',
    });
  });

  it('falls back to the current path when no returnTo was given', async () => {
    mockVerifyEmailAction.mockResolvedValue({
      success: true,
      data: { ...VERIFIED, needsOnboarding: true, redirectTo: '/onboarding' },
    });

    render(<VerifyStep {...makeProps()} />);
    await enterCode();

    expect(mockVerifyEmailAction).toHaveBeenCalledWith(
      expect.objectContaining({ returnTo: globalThis.location.pathname })
    );
  });

  it('reports a refused code without navigating', async () => {
    mockVerifyEmailAction.mockResolvedValue({ success: false, error: 'That code has expired.' });
    const props = makeProps();

    render(<VerifyStep {...props} />);
    await enterCode();

    expect(props.onError).toHaveBeenCalledWith('That code has expired.');
    expect(mockPush).not.toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith(AUTH_EVENTS.VERIFICATION_CODE_SUBMITTED, {
      success: false,
    });
  });
});
