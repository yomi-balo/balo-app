import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { track, AUTH_EVENTS, analytics } from '@/lib/analytics';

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

const mockVerify = vi.fn();
const mockSend = vi.fn();
vi.mock('@/lib/auth/actions', () => ({
  verifySignInCodeAction: (...args: unknown[]) => mockVerify(...args),
  sendSignInCodeAction: (...args: unknown[]) => mockSend(...args),
}));

const mockForgetSetupIntent = vi.fn();
vi.mock('@/lib/stripe/setup-intent-return', () => ({
  forgetSetupIntent: (...args: unknown[]) => mockForgetSetupIntent(...args),
}));

const mockCaptureException = vi.fn();
vi.mock('@sentry/nextjs', () => ({
  captureException: (...args: unknown[]) => mockCaptureException(...args),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

vi.mock('../verification-code-input', () => ({
  VerificationCodeInput: ({
    onChange,
    onComplete,
    disabled,
  }: {
    onChange: (value: string) => void;
    onComplete: (code: string) => void;
    disabled?: boolean;
  }) => (
    <div>
      <input aria-label="Digit 1" disabled={disabled} readOnly />
      <button type="button" onClick={() => onChange('123456')}>
        Fill code
      </button>
      <button type="button" onClick={() => onComplete('123456')}>
        Enter code
      </button>
    </div>
  ),
}));

import { SignInCodeStep } from './sign-in-code-step';

const EMAIL = 'dana@northwind.test';
const CASE_PATH = '/cases/11111111-1111-4111-8111-111111111111';
const SIGNED_IN = {
  ok: true,
  redirectTo: CASE_PATH,
  userId: 'u1',
  email: EMAIL,
  activeMode: 'client',
  platformRole: 'user',
  needsOnboarding: false,
};

function makeProps(overrides: Partial<React.ComponentProps<typeof SignInCodeStep>> = {}) {
  return {
    email: EMAIL,
    formError: null,
    returnTo: CASE_PATH,
    onSuccess: vi.fn(),
    onError: vi.fn(),
    onBack: vi.fn(),
    onCreateAccount: vi.fn(),
    ...overrides,
  };
}

async function enterCode(): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: 'Enter code' }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('SignInCodeStep — layout', () => {
  it('names the address without saying whether it has an account', () => {
    render(<SignInCodeStep {...makeProps()} />);

    expect(screen.getByText('Check your email')).toBeInTheDocument();
    expect(
      screen.getByText(`If ${EMAIL} has a Balo account, we've sent it a 6-digit sign-in code.`)
    ).toBeInTheDocument();
  });

  it('goes back to the password step', async () => {
    const props = makeProps();
    render(<SignInCodeStep {...props} />);

    await userEvent.click(screen.getByRole('button', { name: 'Back to password' }));

    expect(props.onBack).toHaveBeenCalledTimes(1);
  });

  it('renders the form error it is given', () => {
    render(<SignInCodeStep {...makeProps({ formError: 'Nope' })} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Nope');
  });
});

describe('SignInCodeStep — verifying', () => {
  it('signs in, tracks it and identifies the user, then navigates to the redirect', async () => {
    mockVerify.mockResolvedValue(SIGNED_IN);
    const props = makeProps();

    render(<SignInCodeStep {...props} />);
    await enterCode();

    expect(mockVerify).toHaveBeenCalledWith({ email: EMAIL, code: '123456', returnTo: CASE_PATH });
    expect(mockForgetSetupIntent).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(AUTH_EVENTS.LOGIN_COMPLETED, {
      method: 'email_code',
      is_returning_user: true,
    });
    expect(analytics.identify).toHaveBeenCalledWith('u1', {
      email: EMAIL,
      active_mode: 'client',
      platform_role: 'user',
    });
    expect(mockPush).toHaveBeenCalledWith(CASE_PATH);
    expect(props.onSuccess).toHaveBeenCalledTimes(1);
  });

  it('stays on the page when the redirect is null', async () => {
    mockVerify.mockResolvedValue({ ...SIGNED_IN, redirectTo: null });
    const props = makeProps();

    render(<SignInCodeStep {...props} />);
    await enterCode();

    expect(mockPush).not.toHaveBeenCalled();
    expect(props.onSuccess).toHaveBeenCalledTimes(1);
  });

  it('marks a first sign-in that still needs onboarding as not returning', async () => {
    mockVerify.mockResolvedValue({
      ...SIGNED_IN,
      needsOnboarding: true,
      redirectTo: '/onboarding',
    });

    render(<SignInCodeStep {...makeProps()} />);
    await enterCode();

    expect(track).toHaveBeenCalledWith(AUTH_EVENTS.LOGIN_COMPLETED, {
      method: 'email_code',
      is_returning_user: false,
    });
    expect(mockPush).toHaveBeenCalledWith('/onboarding');
  });

  it.each([
    ['validation', 'Enter the 6-digit code from the email.'],
    ['invalid_code', "That code didn't work or has expired. Check it, or send a new one."],
    ['rate_limited', 'Too many attempts. Wait a few minutes, then try again.'],
    [
      'account_exists',
      'An account with this email already exists. Please sign in with your original method.',
    ],
    ['failed', "We couldn't sign you in. Try again, or use your password."],
  ])('shows the %s copy and tracks the failure', async (error, copy) => {
    mockVerify.mockResolvedValue({ ok: false, error });
    const props = makeProps();

    render(<SignInCodeStep {...props} />);
    await enterCode();

    expect(props.onError).toHaveBeenCalledWith(copy);
    expect(track).toHaveBeenCalledWith(AUTH_EVENTS.LOGIN_FAILED, {
      method: 'email_code',
      error_message: error,
    });
    expect(mockPush).not.toHaveBeenCalled();
    expect(props.onSuccess).not.toHaveBeenCalled();
  });

  it('offers "Create one" when the address has no account', async () => {
    mockVerify.mockResolvedValue({ ok: false, error: 'no_account' });
    const props = makeProps();

    render(<SignInCodeStep {...props} />);
    await enterCode();

    expect(screen.getByRole('alert')).toHaveTextContent(
      `There's no Balo account for ${EMAIL} yet.`
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create one' }));
    expect(props.onCreateAccount).toHaveBeenCalledTimes(1);
  });

  it('reports a rejected action and shows the generic copy', async () => {
    mockVerify.mockRejectedValue(new Error('network'));
    const props = makeProps();

    render(<SignInCodeStep {...props} />);
    await enterCode();

    expect(mockCaptureException).toHaveBeenCalled();
    expect(props.onError).toHaveBeenCalledWith('Something went wrong. Please try again.');
  });

  it('returns focus to the first digit after a refused code', async () => {
    mockVerify.mockResolvedValue({ ok: false, error: 'invalid_code' });

    render(<SignInCodeStep {...makeProps()} />);
    await enterCode();

    expect(screen.getByLabelText('Digit 1')).toHaveFocus();
  });

  it('returns focus to the first digit after a rejected action', async () => {
    mockVerify.mockRejectedValue(new Error('network'));

    render(<SignInCodeStep {...makeProps()} />);
    await enterCode();

    expect(screen.getByLabelText('Digit 1')).toHaveFocus();
  });

  it('keeps Verify disabled until all six digits are entered, then verifies the typed code', async () => {
    mockVerify.mockResolvedValue(SIGNED_IN);
    render(<SignInCodeStep {...makeProps()} />);

    const verify = screen.getByRole('button', { name: 'Verify' });
    expect(verify).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Fill code' }));
    expect(verify).toBeEnabled();
    await userEvent.click(verify);

    expect(mockVerify).toHaveBeenCalledWith({ email: EMAIL, code: '123456', returnTo: CASE_PATH });
    expect(mockPush).toHaveBeenCalledWith(CASE_PATH);
  });

  it('shows a spinner while the code is being checked', async () => {
    let resolveVerify: (value: unknown) => void = () => undefined;
    mockVerify.mockReturnValue(
      new Promise((resolve) => {
        resolveVerify = resolve;
      })
    );

    render(<SignInCodeStep {...makeProps()} />);
    await enterCode();

    expect(screen.getByRole('status')).toHaveTextContent('Signing you in...');
    await act(async () => {
      resolveVerify(SIGNED_IN);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

/** Advance the one-second countdown tick by tick: each tick re-arms from a render. */
async function tick(seconds: number): Promise<void> {
  for (let elapsed = 0; elapsed < seconds; elapsed += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
  }
}

describe('SignInCodeStep — resend', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('hides the resend button for 30 seconds, counting down', async () => {
    render(<SignInCodeStep {...makeProps()} />);

    expect(screen.queryByRole('button', { name: 'Resend code' })).not.toBeInTheDocument();
    expect(screen.getByText('You can ask for a new one in 30s')).toBeInTheDocument();

    await tick(10);
    expect(screen.getByText('You can ask for a new one in 20s')).toBeInTheDocument();
  });

  it('sends again after the countdown, tracks it, toasts, and restarts the countdown', async () => {
    mockSend.mockResolvedValue({ ok: true });
    render(<SignInCodeStep {...makeProps()} />);

    await tick(30);
    await userEvent.click(screen.getByRole('button', { name: 'Resend code' }));

    expect(mockSend).toHaveBeenCalledWith({ email: EMAIL });
    expect(track).toHaveBeenCalledWith(AUTH_EVENTS.SIGN_IN_CODE_REQUESTED, { resend: true });
    expect(toast.success).toHaveBeenCalledWith(
      'If that address has an account, a new code is on its way'
    );
    expect(screen.queryByRole('button', { name: 'Resend code' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Digit 1')).toHaveFocus();
  });

  it('shows the rate-limit copy when a resend is refused', async () => {
    mockSend.mockResolvedValue({ ok: false, error: 'rate_limited' });
    const props = makeProps();
    render(<SignInCodeStep {...props} />);

    await tick(30);
    await userEvent.click(screen.getByRole('button', { name: 'Resend code' }));

    expect(props.onError).toHaveBeenCalledWith(
      'Too many attempts. Wait a few minutes, then try again.'
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Resend code' })).toBeInTheDocument();
  });

  it('reports a rejected resend', async () => {
    mockSend.mockRejectedValue(new Error('network'));
    const props = makeProps();
    render(<SignInCodeStep {...props} />);

    await tick(30);
    await userEvent.click(screen.getByRole('button', { name: 'Resend code' }));

    expect(mockCaptureException).toHaveBeenCalled();
    expect(props.onError).toHaveBeenCalledWith('Something went wrong. Please try again.');
  });
});
