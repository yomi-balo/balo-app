import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { analytics, track, AUTH_EVENTS } from '@/lib/analytics';
import * as Sentry from '@sentry/nextjs';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));

vi.mock('@/components/layout/logo', () => ({ Logo: () => <span>Balo</span> }));

const logout = vi.fn();
const clearSignedInClientState = vi.fn();
vi.mock('@/components/layout/use-logout', () => ({
  useLogout: () => logout,
  clearSignedInClientState: () => clearSignedInClientState(),
}));

const mockJoin = vi.fn();
const mockRequest = vi.fn();
vi.mock('../_actions/join-from-proposal', () => ({
  joinCompanyFromProposal: (...a: unknown[]) => mockJoin(...a),
  requestToJoinFromProposal: (...a: unknown[]) => mockRequest(...a),
}));
const mockSwitch = vi.fn();
vi.mock('../_actions/switch-contact-account', () => ({
  switchContactAccount: (...a: unknown[]) => mockSwitch(...a),
}));

import { ContactStandingScreen } from './contact-standing-screen';
import type { ContactViewSummary } from './contact-copy';
import type { StandingScreenStanding } from './standing-copy';
import type { ContactLanding } from '@balo/shared/project-requests';

const TOKEN = 'tok-'.repeat(10);
const SUMMARY: ContactViewSummary = {
  token: TOKEN,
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

const AUTO: StandingScreenStanding = { kind: 'colleague', mode: 'auto', pendingRequest: false };
const REQUEST: StandingScreenStanding = {
  kind: 'colleague',
  mode: 'request',
  pendingRequest: false,
};

function renderScreen(
  standing: StandingScreenStanding,
  action: ContactLanding = 'accept',
  summary: ContactViewSummary = SUMMARY
): void {
  render(
    <ContactStandingScreen
      standing={standing}
      action={action}
      summary={summary}
      viewerEmail="jo@harbourline.com"
    />
  );
}

describe('ContactStandingScreen', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  describe('outsider (5b)', () => {
    it('reads as 5b, names the signed-in address and offers no join', () => {
      renderScreen({ kind: 'outsider' });

      const heading = screen.getByRole('heading', { name: 'This proposal is for Harbourline' });
      expect(heading).toHaveFocus();
      expect(screen.getByText('jo@harbourline.com')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Sign out and switch account' })
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to the proposal' })).toHaveAttribute(
        'href',
        `/shared/proposals/${TOKEN}`
      );
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Join/ })).not.toBeInTheDocument();
    });

    it('signs out and returns to the same action through a full navigation', async () => {
      const assign = vi.fn();
      vi.stubGlobal('location', { assign });
      mockSwitch.mockResolvedValue({ ok: true, redirectTo: '/shared/proposals/x?continue=accept' });
      const user = userEvent.setup();
      renderScreen({ kind: 'outsider' });

      await user.click(screen.getByRole('button', { name: 'Sign out and switch account' }));

      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith('/shared/proposals/x?continue=accept')
      );
      expect(mockSwitch).toHaveBeenCalledWith({ token: TOKEN, action: 'accept' });
    });

    it('tears down the client session state before the full navigation', async () => {
      const order: string[] = [];
      vi.mocked(track).mockImplementation(() => void order.push('track'));
      clearSignedInClientState.mockImplementation(() => order.push('clear'));
      vi.mocked(analytics.reset).mockImplementation(() => void order.push('reset'));
      vi.stubGlobal('location', { assign: () => order.push('assign') });
      mockSwitch.mockResolvedValue({ ok: true, redirectTo: '/shared/proposals/x?continue=accept' });
      const user = userEvent.setup();
      renderScreen({ kind: 'outsider' });

      await user.click(screen.getByRole('button', { name: 'Sign out and switch account' }));

      await waitFor(() => expect(order).toEqual(['track', 'clear', 'reset', 'assign']));
      expect(track).toHaveBeenCalledWith(AUTH_EVENTS.LOGOUT_COMPLETED, {});
    });

    it('toasts a refused switch and stays', async () => {
      mockSwitch.mockResolvedValue({ ok: false, error: 'failed', message: 'Nope' });
      const user = userEvent.setup();
      renderScreen({ kind: 'outsider' });

      await user.click(screen.getByRole('button', { name: 'Sign out and switch account' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Nope'));
    });

    it('signs out from the header', async () => {
      const user = userEvent.setup();
      renderScreen({ kind: 'outsider' });
      await user.click(screen.getByRole('button', { name: 'Sign out' }));
      expect(logout).toHaveBeenCalledTimes(1);
    });
  });

  describe('colleague, auto (5c)', () => {
    it('shows the summary and keeps Join and accept off until the terms are ticked', async () => {
      const user = userEvent.setup();
      renderScreen(AUTO);

      expect(
        screen.getByRole('heading', { name: 'Join Harbourline to accept' })
      ).toBeInTheDocument();
      expect(screen.getByText('$3,000, fixed price')).toBeInTheDocument();
      expect(screen.getByText('Priya Nair @ CloudPeak')).toBeInTheDocument();
      const accept = screen.getByRole('button', { name: 'Join and accept' });
      expect(accept).toBeDisabled();

      await user.click(screen.getByRole('checkbox', { name: /Balo Project T&Cs/ }));
      expect(accept).toBeEnabled();
    });

    it('joins and accepts, then moves to where the server says', async () => {
      mockJoin.mockResolvedValue({ ok: true, redirectTo: '/projects/r?thread=t' });
      const user = userEvent.setup();
      renderScreen(AUTO);

      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: 'Join and accept' }));

      await waitFor(() => expect(push).toHaveBeenCalledWith('/projects/r?thread=t'));
      expect(mockJoin).toHaveBeenCalledWith({
        token: TOKEN,
        action: 'accept',
        accept: true,
        termsAgreed: true,
      });
      expect(toast.success).toHaveBeenCalledWith("You've joined Harbourline.");
    });

    it('toasts the accept notice instead of a success when the accept failed after the join', async () => {
      mockJoin.mockResolvedValue({
        ok: true,
        redirectTo: '/projects/r/proposal/p',
        notice: 'Stale',
      });
      const user = userEvent.setup();
      renderScreen(AUTO);

      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: 'Join and accept' }));

      await waitFor(() => expect(push).toHaveBeenCalledWith('/projects/r/proposal/p'));
      expect(toast.error).toHaveBeenCalledWith(
        "You've joined Harbourline, but we couldn't accept yet: Stale"
      );
      expect(toast.success).not.toHaveBeenCalled();
    });

    it('ignores a second click once the join succeeded and the page is navigating', async () => {
      mockJoin.mockResolvedValue({ ok: true, redirectTo: '/projects/r?thread=t' });
      const user = userEvent.setup();
      renderScreen(AUTO);

      await user.click(screen.getByRole('checkbox'));
      const accept = screen.getByRole('button', { name: 'Join and accept' });
      await user.click(accept);
      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
      await user.click(accept);

      expect(mockJoin).toHaveBeenCalledTimes(1);
      expect(accept).toBeDisabled();
    });

    it('points the disabled Join and accept at the terms label', () => {
      renderScreen(AUTO);
      const accept = screen.getByRole('button', { name: 'Join and accept' });
      expect(accept).toHaveAttribute('aria-describedby', 'standing-accept-terms-label');
      expect(document.getElementById('standing-accept-terms-label')).toHaveTextContent(
        /Balo Project T&Cs/
      );
    });

    it('joins without accepting and sends no terms', async () => {
      mockJoin.mockResolvedValue({ ok: true, redirectTo: '/projects/r/proposal/p' });
      const user = userEvent.setup();
      renderScreen(AUTO);

      await user.click(screen.getByRole('button', { name: 'Join without accepting' }));

      await waitFor(() => expect(push).toHaveBeenCalled());
      expect(mockJoin).toHaveBeenCalledWith({
        token: TOKEN,
        action: 'accept',
        accept: false,
        termsAgreed: undefined,
      });
    });

    it('toasts a refusal, refreshing when the standing changed', async () => {
      mockJoin.mockResolvedValue({ ok: false, error: 'not_allowed', message: 'Not for you' });
      const user = userEvent.setup();
      renderScreen(AUTO);

      await user.click(screen.getByRole('button', { name: 'Join without accepting' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not for you'));
      expect(refresh).toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
    });

    it('reports a thrown action and re-enables the buttons', async () => {
      mockJoin.mockRejectedValue(new Error('boom'));
      const user = userEvent.setup();
      renderScreen(AUTO);

      await user.click(screen.getByRole('button', { name: 'Join without accepting' }));

      await waitFor(() => expect(Sentry.captureException).toHaveBeenCalled());
      expect(toast.error).toHaveBeenCalledWith('Something went wrong. Try again.');
      expect(screen.getByRole('button', { name: 'Join without accepting' })).toBeEnabled();
    });

    it('offers a single join for any other action', async () => {
      mockJoin.mockResolvedValue({ ok: true, redirectTo: '/projects/r?thread=t&open=message' });
      const user = userEvent.setup();
      renderScreen(AUTO, 'message');

      expect(
        screen.getByRole('heading', { name: 'Join Harbourline to message Priya' })
      ).toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Join Harbourline' }));

      await waitFor(() =>
        expect(mockJoin).toHaveBeenCalledWith(
          expect.objectContaining({ action: 'message', accept: false })
        )
      );
    });
  });

  describe('colleague, request mode', () => {
    it('files the request, toasts and refreshes into the waiting state', async () => {
      mockRequest.mockResolvedValue({ ok: true, status: 'pending' });
      const user = userEvent.setup();
      renderScreen(REQUEST);

      expect(screen.getByRole('heading', { name: 'Ask to join Harbourline' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Ask to join' }));

      await waitFor(() => expect(refresh).toHaveBeenCalled());
      expect(mockRequest).toHaveBeenCalledWith({ token: TOKEN, action: 'accept' });
      expect(toast.success).toHaveBeenCalledWith("We've asked Harbourline to approve you.");
    });

    it('toasts a refused request and refreshes', async () => {
      mockRequest.mockResolvedValue({ ok: false, error: 'failed', message: 'Try later' });
      const user = userEvent.setup();
      renderScreen(REQUEST);

      await user.click(screen.getByRole('button', { name: 'Ask to join' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Try later'));
      expect(refresh).toHaveBeenCalled();
    });

    it('says the colleague is waiting once a request is pending, with no join button', () => {
      renderScreen({ kind: 'colleague', mode: 'request', pendingRequest: true }, 'changes');

      expect(
        screen.getByRole('heading', { name: 'Waiting for Harbourline to approve you' })
      ).toBeInTheDocument();
      expect(screen.getByText(/open it again to ask for changes/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Join|Ask to join/ })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to the proposal' })).toBeInTheDocument();
    });
  });

  describe('read only', () => {
    it('explains the company does not let people join and offers no join', () => {
      renderScreen({ kind: 'read_only' });

      expect(
        screen.getByText(/doesn't let people join from their work address/)
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Join|Ask to join/ })).not.toBeInTheDocument();
    });
  });
});
