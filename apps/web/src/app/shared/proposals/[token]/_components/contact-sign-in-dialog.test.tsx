import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const mockStartOAuth = vi.fn();
const mockSendCode = vi.fn();
const mockVerifyCode = vi.fn();
vi.mock('../_actions/contact-sign-in', () => ({
  startContactOAuth: (...a: unknown[]) => mockStartOAuth(...a),
  sendContactSignInCode: (...a: unknown[]) => mockSendCode(...a),
  verifyContactSignInCode: (...a: unknown[]) => mockVerifyCode(...a),
}));

import * as Sentry from '@sentry/nextjs';
import { ContactSignInDialog } from './contact-sign-in-dialog';
import type { ContactViewSummary } from './contact-copy';

const SUMMARY: ContactViewSummary = {
  token: 'tok-'.repeat(10),
  version: 2,
  status: 'submitted',
  expertName: 'Priya Nair',
  expertFirstName: 'Priya',
  expertOrg: 'CloudPeak',
  additionalTermCount: 1,
  totalLabel: '$3,000',
  pricingLabel: 'Fixed price',
  companyName: 'Harbourline',
  recipientEmail: 'sam@harbourline.com',
  baloContactName: 'Alex Rivera',
  baloContactFirstName: 'Alex',
  contactFirstName: 'Sam',
};

const onClose = vi.fn();

function renderDialog(
  landing: Parameters<typeof ContactSignInDialog>[0]['landing'],
  summary = SUMMARY
): void {
  render(<ContactSignInDialog landing={landing} summary={summary} onClose={onClose} />);
}

describe('ContactSignInDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders nothing while closed', () => {
    renderDialog(null);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  describe('accept variant (dialog 5)', () => {
    it('gates every sign-in button on the terms tick', async () => {
      const user = userEvent.setup();
      renderDialog('accept');

      expect(screen.getByRole('heading', { name: 'Accept the proposal' })).toBeInTheDocument();
      expect(
        screen.getByText('$3,000, fixed price, with Priya Nair @ CloudPeak.')
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Continue with Microsoft' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Email me a code' })).toBeDisabled();
      expect(screen.getByText('Tick the box above first.')).toBeInTheDocument();

      await user.click(screen.getByRole('checkbox', { name: /I agree, for Harbourline/ }));

      expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Continue with Microsoft' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Email me a code' })).toBeEnabled();
      expect(screen.queryByText('Tick the box above first.')).not.toBeInTheDocument();
    });

    it("words the tick with the company and the expert's additional term", () => {
      renderDialog('accept');
      const label = screen.getByText(/I agree, for Harbourline/);
      expect(label.textContent).toMatch(/Balo Project T&Cs.*and Priya's additional term\.$/);
      expect(screen.getByText('Sign in to accept, as')).toBeInTheDocument();
      expect(screen.getByText('sam@harbourline.com')).toBeInTheDocument();
    });

    it('pluralises the terms and drops the clause at zero', () => {
      const { unmount } = render(
        <ContactSignInDialog
          landing="accept"
          summary={{ ...SUMMARY, additionalTermCount: 2 }}
          onClose={onClose}
        />
      );
      expect(screen.getByText(/I agree, for Harbourline/).textContent).toMatch(
        /and Priya's additional terms\.$/
      );
      unmount();
      render(
        <ContactSignInDialog
          landing="accept"
          summary={{ ...SUMMARY, additionalTermCount: 0 }}
          onClose={onClose}
        />
      );
      const text = screen.getByText(/I agree, for Harbourline/).textContent;
      expect(text).not.toContain('additional term');
      expect(text).toMatch(/Balo Project T&Cs.*\.$/);
    });

    it('starts Google OAuth with the tick, the action and the browser timezone', async () => {
      const user = userEvent.setup();
      mockStartOAuth.mockResolvedValue({ ok: false, error: 'failed', message: 'Nope.' });
      renderDialog('accept');
      await user.click(screen.getByRole('checkbox', { name: /I agree/ }));
      await user.click(screen.getByRole('button', { name: 'Continue with Google' }));

      expect(mockStartOAuth).toHaveBeenCalledWith({
        token: SUMMARY.token,
        action: 'accept',
        provider: 'google',
        termsAgreed: true,
        timezone: expect.any(String),
      });
      expect(await screen.findByRole('alert')).toHaveTextContent('Nope.');
    });

    it('goes to the code step with "Verify and accept"', async () => {
      const user = userEvent.setup();
      mockSendCode.mockResolvedValue({ ok: true });
      renderDialog('accept');
      await user.click(screen.getByRole('checkbox', { name: /I agree/ }));
      await user.click(screen.getByRole('button', { name: 'Email me a code' }));

      expect(await screen.findByText('Check your email')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Verify and accept' })).toBeInTheDocument();
      expect(mockSendCode).toHaveBeenCalledWith({ token: SUMMARY.token });
    });
  });

  describe('talk variants (dialog 4b)', () => {
    it.each(['changes', 'message', 'call'] as const)(
      'has no checkbox and the talk heading for %s',
      (landing) => {
        renderDialog(landing);
        expect(
          screen.getByRole('heading', { name: 'Sign in to talk to Priya' })
        ).toBeInTheDocument();
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
        expect(screen.queryByText('Tick the box above first.')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
        expect(screen.getByText('Sign in as')).toBeInTheDocument();
      }
    );

    it('sends no terms flag on a talk sign-in', async () => {
      const user = userEvent.setup();
      mockStartOAuth.mockResolvedValue({ ok: false, error: 'failed', message: 'x' });
      renderDialog('message');
      await user.click(screen.getByRole('button', { name: 'Continue with Microsoft' }));
      expect(mockStartOAuth).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'message',
          provider: 'microsoft',
          termsAgreed: undefined,
        })
      );
    });

    it('uses "Verify and continue" on the code step', async () => {
      const user = userEvent.setup();
      mockSendCode.mockResolvedValue({ ok: true });
      renderDialog('call');
      await user.click(screen.getByRole('button', { name: 'Email me a code' }));
      expect(
        await screen.findByRole('button', { name: 'Verify and continue' })
      ).toBeInTheDocument();
    });
  });

  it('has the open-the-project heading and no checkbox for the project landing', () => {
    renderDialog('project');
    expect(
      screen.getByRole('heading', { name: 'Sign in to open the project' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('keeps the terms tick when going back from the code step', async () => {
    const user = userEvent.setup();
    mockSendCode.mockResolvedValue({ ok: true });
    renderDialog('accept');
    await user.click(screen.getByRole('checkbox', { name: /I agree/ }));
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    expect(screen.getByRole('checkbox', { name: /I agree/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
  });

  it('has the share heading for the share landing', () => {
    renderDialog('share');
    expect(
      screen.getByRole('heading', { name: 'Sign in to share this proposal' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it.each(['accept', 'changes'] as const)('shows the Terms of Use line for %s', (landing) => {
    renderDialog(landing);
    expect(screen.getByRole('link', { name: /Terms of Use/ })).toHaveAttribute('href');
    expect(screen.getByRole('link', { name: /Privacy Policy/ })).toHaveAttribute('href');
    expect(screen.getByText(/Signing in confirms it's you/)).toBeInTheDocument();
  });

  it('shows the refusal when a code cannot be sent, and stays on the first step', async () => {
    const user = userEvent.setup();
    mockSendCode.mockResolvedValue({
      ok: false,
      error: 'rate_limited',
      message: 'Too many tries. Wait a minute, then try again.',
    });
    renderDialog('changes');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries');
    expect(screen.queryByText('Check your email')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeEnabled();
  });

  it('reports an unexpected failure and recovers', async () => {
    const user = userEvent.setup();
    mockStartOAuth.mockRejectedValue(new Error('boom'));
    renderDialog('changes');
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not sign you in');
    expect(Sentry.captureException).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled()
    );
  });

  it('reports an unexpected failure to send a code', async () => {
    const user = userEvent.setup();
    mockSendCode.mockRejectedValue(new Error('boom'));
    renderDialog('changes');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not send a code');
    expect(Sentry.captureException).toHaveBeenCalled();
  });

  it('returns to the first step from the code step', async () => {
    const user = userEvent.setup();
    mockSendCode.mockResolvedValue({ ok: true });
    renderDialog('changes');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Sign in to talk to Priya' })).toBeInTheDocument();
  });

  it('asks the parent to close when dismissed', async () => {
    const user = userEvent.setup();
    renderDialog('changes');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
