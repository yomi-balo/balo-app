import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { track, PROPOSAL_SHARING_EVENTS } from '@/lib/analytics';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const mockContinue = vi.fn();
vi.mock('../_actions/continue-signed-in-contact', () => ({
  continueSignedInContact: (...a: unknown[]) => mockContinue(...a),
}));
vi.mock('../_actions/contact-sign-in', () => ({
  startContactOAuth: vi.fn(),
  sendContactSignInCode: vi.fn(),
  verifyContactSignInCode: vi.fn(),
}));

import * as Sentry from '@sentry/nextjs';
import {
  ContactOpenProjectAction,
  ContactProposalActions,
  ContactShareButton,
} from './contact-proposal-actions';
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

const mockTrack = vi.mocked(track);

describe('ContactProposalActions', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(['accept', 'changes', 'message', 'call'] as const)(
    'opens the %s sign-in on arrival when signed out',
    (landing) => {
      render(<ContactProposalActions summary={SUMMARY} signedIn={false} initialDialog={landing} />);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    }
  );

  it('does not open a sign-in for an action it does not offer', () => {
    render(<ContactProposalActions summary={SUMMARY} signedIn={false} initialDialog="share" />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens the share and project sign-ins only on their own components', () => {
    const { unmount } = render(
      <ContactShareButton summary={SUMMARY} signedIn={false} initialDialog="share" />
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    unmount();
    render(<ContactOpenProjectAction summary={SUMMARY} signedIn={false} initialDialog="project" />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('offers the four actions, naming the expert by first name', () => {
    render(<ContactProposalActions summary={SUMMARY} signedIn={false} />);
    expect(screen.getByRole('heading', { name: 'Ready to go ahead?' })).toBeInTheDocument();
    expect(screen.getByText(/Accepting starts the project with Priya/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accept proposal' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask for changes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Message Priya' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Book a free call with Priya' })).toBeInTheDocument();
  });

  it('mentions signing in once only while signed out', () => {
    const { rerender } = render(<ContactProposalActions summary={SUMMARY} signedIn={false} />);
    expect(screen.getByText(/sign in once/)).toBeInTheDocument();
    rerender(<ContactProposalActions summary={SUMMARY} signedIn />);
    expect(screen.queryByText(/sign in once/)).not.toBeInTheDocument();
  });

  it.each([
    ['Accept proposal', 'accept', 'Accept the proposal'],
    ['Ask for changes', 'changes', 'Sign in to talk to Priya'],
    ['Message Priya', 'message', 'Sign in to talk to Priya'],
    ['Book a free call with Priya', 'call', 'Sign in to talk to Priya'],
  ])(
    'signed out: "%s" tracks the click and opens the sign-in dialog',
    async (name, action, heading) => {
      const user = userEvent.setup();
      render(<ContactProposalActions summary={SUMMARY} signedIn={false} />);
      await user.click(screen.getByRole('button', { name }));

      expect(mockTrack).toHaveBeenCalledWith(PROPOSAL_SHARING_EVENTS.CONTACT_ACTION_CLICKED, {
        action,
        signed_in: false,
      });
      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
      expect(mockContinue).not.toHaveBeenCalled();
    }
  );

  it('signed in: continues straight to the landing without a dialog', async () => {
    const user = userEvent.setup();
    mockContinue.mockResolvedValue({ ok: true, redirectTo: '/projects/r?thread=t&open=message' });
    render(<ContactProposalActions summary={SUMMARY} signedIn />);
    await user.click(screen.getByRole('button', { name: 'Message Priya' }));

    expect(mockContinue).toHaveBeenCalledWith({
      token: SUMMARY.token,
      action: 'message',
      timezone: expect.any(String),
    });
    expect(push).toHaveBeenCalledWith('/projects/r?thread=t&open=message');
    expect(mockTrack).toHaveBeenCalledWith(PROPOSAL_SHARING_EVENTS.CONTACT_ACTION_CLICKED, {
      action: 'message',
      signed_in: true,
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('signed in but the session is gone: opens the sign-in dialog', async () => {
    const user = userEvent.setup();
    mockContinue.mockResolvedValue({
      ok: false,
      error: 'sign_in_required',
      message: 'Sign in to continue.',
    });
    render(<ContactProposalActions summary={SUMMARY} signedIn />);
    await user.click(screen.getByRole('button', { name: 'Accept proposal' }));
    expect(await screen.findByRole('heading', { name: 'Accept the proposal' })).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('signed in: toasts any other refusal and re-enables the actions', async () => {
    const user = userEvent.setup();
    mockContinue.mockResolvedValue({
      ok: false,
      error: 'link_not_active',
      message: 'This link has stopped working. Ask for a fresh one and try again.',
    });
    render(<ContactProposalActions summary={SUMMARY} signedIn />);
    await user.click(screen.getByRole('button', { name: 'Ask for changes' }));
    expect(toast.error).toHaveBeenCalledWith(
      'This link has stopped working. Ask for a fresh one and try again.'
    );
    expect(screen.getByRole('button', { name: 'Ask for changes' })).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
  });

  it('signed in: reports a thrown action and toasts', async () => {
    const user = userEvent.setup();
    mockContinue.mockRejectedValue(new Error('boom'));
    render(<ContactProposalActions summary={SUMMARY} signedIn />);
    await user.click(screen.getByRole('button', { name: 'Accept proposal' }));
    expect(Sentry.captureException).toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Something went wrong. Try again.');
  });
});

describe('ContactShareButton', () => {
  beforeEach(() => vi.clearAllMocks());

  it('signed out: opens the share variant without tracking an action click', async () => {
    const user = userEvent.setup();
    render(<ContactShareButton summary={SUMMARY} signedIn={false} />);
    await user.click(screen.getByRole('button', { name: 'Share with a colleague' }));
    expect(
      await screen.findByRole('heading', { name: 'Sign in to share this proposal' })
    ).toBeInTheDocument();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('signed in: continues to the share landing', async () => {
    const user = userEvent.setup();
    mockContinue.mockResolvedValue({ ok: true, redirectTo: '/projects/r/proposal/p?share=1' });
    render(<ContactShareButton summary={SUMMARY} signedIn />);
    await user.click(screen.getByRole('button', { name: 'Share with a colleague' }));
    expect(mockContinue).toHaveBeenCalledWith(expect.objectContaining({ action: 'share' }));
    expect(push).toHaveBeenCalledWith('/projects/r/proposal/p?share=1');
  });
});

describe('ContactOpenProjectAction', () => {
  beforeEach(() => vi.clearAllMocks());

  it('signed out: opens the project variant of the sign-in card without tracking an action click', async () => {
    const user = userEvent.setup();
    render(<ContactOpenProjectAction summary={SUMMARY} signedIn={false} />);
    await user.click(screen.getByRole('button', { name: 'Open the project' }));
    expect(
      await screen.findByRole('heading', { name: 'Sign in to open the project' })
    ).toBeInTheDocument();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('signed in: continues to the project landing', async () => {
    const user = userEvent.setup();
    mockContinue.mockResolvedValue({ ok: true, redirectTo: '/projects/r?thread=p' });
    render(<ContactOpenProjectAction summary={SUMMARY} signedIn />);
    await user.click(screen.getByRole('button', { name: 'Open the project' }));
    expect(mockContinue).toHaveBeenCalledWith(expect.objectContaining({ action: 'project' }));
    expect(push).toHaveBeenCalledWith('/projects/r?thread=p');
  });
});
