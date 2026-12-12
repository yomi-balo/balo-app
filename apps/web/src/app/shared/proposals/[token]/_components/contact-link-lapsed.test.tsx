import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const mockRequest = vi.fn();
vi.mock('../_actions/refresh-contact-link', () => ({
  requestFreshContactLink: (...a: unknown[]) => mockRequest(...a),
}));

import * as Sentry from '@sentry/nextjs';
import { ContactLinkLapsed } from './contact-link-lapsed';

function renderLapsed(): void {
  render(<ContactLinkLapsed token="lapsed-token" maskedEmail="s••@harbourline.com" />);
}

describe('ContactLinkLapsed', () => {
  beforeEach(() => vi.clearAllMocks());

  it('explains the lapse and shows only the masked address', () => {
    renderLapsed();
    expect(
      screen.getByRole('heading', { name: 'This link has stopped working' })
    ).toBeInTheDocument();
    expect(screen.getByText('s••@harbourline.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Email me a fresh link' })).toBeEnabled();
    expect(screen.getByText(/Not the right person\?/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('asks for a fresh link with the lapsed token alone, then confirms and offers to send it again', async () => {
    const user = userEvent.setup();
    mockRequest.mockResolvedValue({ ok: true, maskedEmail: 's••@harbourline.com' });
    renderLapsed();
    await user.click(screen.getByRole('button', { name: 'Email me a fresh link' }));

    expect(mockRequest).toHaveBeenCalledWith({ token: 'lapsed-token' });
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText(/We sent a fresh link to/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send it again' })).toBeEnabled();
    expect(toast.success).toHaveBeenCalledWith('We sent a fresh link');
  });

  it('can send it again from the confirmation', async () => {
    const user = userEvent.setup();
    mockRequest.mockResolvedValue({ ok: true, maskedEmail: 's••@harbourline.com' });
    renderLapsed();
    await user.click(screen.getByRole('button', { name: 'Email me a fresh link' }));
    await user.click(await screen.findByRole('button', { name: 'Send it again' }));
    expect(mockRequest).toHaveBeenCalledTimes(2);
  });

  it('shows the refusal inline without leaving the lapsed state', async () => {
    const user = userEvent.setup();
    mockRequest.mockResolvedValue({
      ok: false,
      error: 'rate_limited',
      message: "You've asked for a few links already. Check your inbox, or try again in an hour.",
    });
    renderLapsed();
    await user.click(screen.getByRole('button', { name: 'Email me a fresh link' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("You've asked for a few links");
    expect(
      screen.getByRole('heading', { name: 'This link has stopped working' })
    ).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('reports a thrown request as a generic error', async () => {
    const user = userEvent.setup();
    mockRequest.mockRejectedValue(new Error('boom'));
    renderLapsed();
    await user.click(screen.getByRole('button', { name: 'Email me a fresh link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't send a fresh link");
    expect(Sentry.captureException).toHaveBeenCalled();
  });
});
