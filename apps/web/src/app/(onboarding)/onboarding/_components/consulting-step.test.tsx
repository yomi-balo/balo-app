import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { track, ONBOARDING_EVENTS } from '@/lib/analytics';
import { ConsultingStep } from './consulting-step';

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const { mockCompleteOnboarding } = vi.hoisted(() => ({ mockCompleteOnboarding: vi.fn() }));
vi.mock('@/lib/auth/actions/complete-onboarding', () => ({
  completeOnboardingAction: mockCompleteOnboarding,
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

function renderStep(overrides: Partial<React.ComponentProps<typeof ConsultingStep>> = {}): {
  onManage: ReturnType<typeof vi.fn>;
  onBack: ReturnType<typeof vi.fn>;
} {
  const onManage = vi.fn();
  const onBack = vi.fn();
  render(<ConsultingStep stepNumber={4} onManage={onManage} onBack={onBack} {...overrides} />);
  return { onManage, onBack };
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

describe('ConsultingStep', () => {
  it('asks the question and offers both answers', () => {
    renderStep();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Will you take on client work yourself?' })
    ).toBeVisible();
    expect(screen.getByRole('button', { name: /yes, i'll consult/i })).toBeVisible();
    expect(screen.getByRole('button', { name: /no, i'll manage my team/i })).toBeVisible();
    expect(screen.getByRole('button', { name: /back/i })).toBeVisible();
  });

  it('uses the strong success text on the manage-my-team call to action', () => {
    renderStep();

    const cta = screen.getByText('Set up');
    expect(cta).toHaveClass('text-success-strong');
  });

  it('tracks the step view with its number', () => {
    renderStep({ stepNumber: 5 });

    expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.STEP_VIEWED, {
      step: 'consulting',
      step_number: 5,
    });
  });

  it('"Yes" completes as an expert, tracks yes, and goes to the application', async () => {
    const user = userEvent.setup();
    const { onManage } = renderStep({ timezone: 'Australia/Sydney' });

    await user.click(screen.getByRole('button', { name: /yes, i'll consult/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
    expect(mockCompleteOnboarding).toHaveBeenCalledWith('expert');
    expect(onManage).not.toHaveBeenCalled();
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

  it('"No" continues to the set-up exactly once, even on a double click, without completing', async () => {
    const user = userEvent.setup();
    const { onManage } = renderStep();

    await user.dblClick(screen.getByRole('button', { name: /no, i'll manage my team/i }));

    expect(onManage).toHaveBeenCalledTimes(1);
    expect(mockCompleteOnboarding).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.STEP_COMPLETED, {
      step: 'consulting',
      step_number: 4,
      value: 'no',
    });
    expect(track).not.toHaveBeenCalledWith(ONBOARDING_EVENTS.COMPLETED, expect.anything());
  });

  it('locks both answers and Back while "Yes" is completing', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mockCompleteOnboarding.mockReturnValue(new Promise((r) => (resolve = r)));
    const user = userEvent.setup();
    renderStep();

    await user.click(screen.getByRole('button', { name: /yes, i'll consult/i }));

    expect(screen.getByRole('button', { name: /yes, i'll consult/i })).toHaveAttribute(
      'aria-busy',
      'true'
    );
    expect(screen.getByRole('button', { name: /yes, i'll consult/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /no, i'll manage my team/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /back/i })).toBeDisabled();

    resolve({ success: true, data: { redirectTo: '/expert/apply' } });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
  });

  it('a failed "Yes" toasts and re-enables the answers for a retry', async () => {
    mockCompleteOnboarding.mockResolvedValueOnce({ success: false, error: 'Could not save' });
    const user = userEvent.setup();
    renderStep();

    await user.click(screen.getByRole('button', { name: /yes, i'll consult/i }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not save'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /yes, i'll consult/i })).toBeEnabled()
    );
    expect(screen.getByRole('button', { name: /no, i'll manage my team/i })).toBeEnabled();
    expect(mockPush).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /yes, i'll consult/i }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
  });

  it('Back calls onBack', async () => {
    const user = userEvent.setup();
    const { onBack } = renderStep();

    await user.click(screen.getByRole('button', { name: /back/i }));

    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
