import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const mockVerify = vi.fn();
const mockSend = vi.fn();
vi.mock('../_actions/contact-sign-in', () => ({
  verifyContactSignInCode: (...a: unknown[]) => mockVerify(...a),
  sendContactSignInCode: (...a: unknown[]) => mockSend(...a),
}));

import * as Sentry from '@sentry/nextjs';
import { Dialog } from '@/components/ui/dialog';
import { ContactCodeStep } from './contact-code-step';

const onBack = vi.fn();

function renderStep(overrides: { termsAgreed?: boolean; ctaLabel?: string } = {}): void {
  render(
    <Dialog open>
      <ContactCodeStep
        token="tok"
        action="accept"
        email="sam@harbourline.com"
        termsAgreed={overrides.termsAgreed ?? true}
        ctaLabel={overrides.ctaLabel ?? 'Verify and accept'}
        onBack={onBack}
      />
    </Dialog>
  );
}

describe('ContactCodeStep', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows where the code went and a numeric one-time-code input', () => {
    renderStep();
    expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText('sam@harbourline.com')).toBeInTheDocument();
    const input = screen.getByLabelText('Code');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(input).toHaveAttribute('autocomplete', 'one-time-code');
    expect(screen.getByRole('button', { name: 'Verify and accept' })).toBeDisabled();
  });

  it('shows the passed CTA label', () => {
    renderStep({ ctaLabel: 'Verify and continue' });
    expect(screen.getByRole('button', { name: 'Verify and continue' })).toBeInTheDocument();
  });

  it('verifies the code with the action and the tick, then lands on the returned path', async () => {
    const user = userEvent.setup();
    mockVerify.mockResolvedValue({
      ok: true,
      redirectTo: '/projects/r/proposal/p?accept=1&from=contact',
    });
    renderStep();
    await user.type(screen.getByLabelText('Code'), '482 913');
    await user.click(screen.getByRole('button', { name: 'Verify and accept' }));

    expect(mockVerify).toHaveBeenCalledWith({
      token: 'tok',
      code: '482 913',
      action: 'accept',
      termsAgreed: true,
      timezone: expect.any(String),
    });
    expect(push).toHaveBeenCalledWith('/projects/r/proposal/p?accept=1&from=contact');
  });

  it('shows the refusal inline and stays put on a wrong code', async () => {
    const user = userEvent.setup();
    mockVerify.mockResolvedValue({
      ok: false,
      error: 'invalid_code',
      message: "That code didn't work. Check it, or send a new one.",
    });
    renderStep();
    await user.type(screen.getByLabelText('Code'), '000000');
    await user.click(screen.getByRole('button', { name: 'Verify and accept' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("That code didn't work");
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Verify and accept' })).toBeEnabled();
  });

  it('reports a thrown verify as a generic failure', async () => {
    const user = userEvent.setup();
    mockVerify.mockRejectedValue(new Error('boom'));
    renderStep();
    await user.type(screen.getByLabelText('Code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify and accept' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not sign you in');
    expect(Sentry.captureException).toHaveBeenCalled();
  });

  it('sends a new code and toasts', async () => {
    const user = userEvent.setup();
    mockSend.mockResolvedValue({ ok: true });
    renderStep();
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(mockSend).toHaveBeenCalledWith({ token: 'tok' });
    expect(toast.success).toHaveBeenCalledWith('We sent a new code');
  });

  it('shows the refusal when a new code cannot be sent', async () => {
    const user = userEvent.setup();
    mockSend.mockResolvedValue({ ok: false, error: 'rate_limited', message: 'Slow down.' });
    renderStep();
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Slow down.');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('reports a thrown resend as a generic failure', async () => {
    const user = userEvent.setup();
    mockSend.mockRejectedValue(new Error('boom'));
    renderStep();
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not send a new code');
    expect(Sentry.captureException).toHaveBeenCalled();
  });

  it('goes back', async () => {
    const user = userEvent.setup();
    renderStep();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
