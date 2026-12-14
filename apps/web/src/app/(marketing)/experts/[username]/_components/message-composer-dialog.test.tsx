import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import * as Sentry from '@sentry/nextjs';
import { track, CASE_MESSAGING_EVENTS } from '@/lib/analytics';

const { mockPush, mockAction } = vi.hoisted(() => ({ mockPush: vi.fn(), mockAction: vi.fn() }));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));
vi.mock('@/lib/cases/actions/open-case-by-message', () => ({
  openCaseByMessageAction: (...args: unknown[]) => mockAction(...args),
}));

import { MessageComposerDialog, type MessageComposerExpert } from './message-composer-dialog';

const mockTrack = vi.mocked(track);
const mockToast = vi.mocked(toast);

const EXPERT: MessageComposerExpert = {
  expertProfileId: '11111111-1111-4111-8111-111111111111',
  firstName: 'Anil',
  headline: 'Salesforce Solution Architect',
  agencyName: 'Cloud Partners',
  avatarUrl: null,
  initials: 'AP',
};

// The labels carry a required marker after their text.
const TITLE_LABEL = /^What do you need help with\?/;
const BODY_LABEL = /^Message\s*\*/;
const TITLE = 'Sharing rules are slow';
const MESSAGE = 'Our org has about 40k accounts and the sharing recalculation takes hours.';

function renderComposer(overrides: Partial<Parameters<typeof MessageComposerDialog>[0]> = {}) {
  const onClose = vi.fn();
  const result = render(
    <MessageComposerDialog
      open
      onClose={onClose}
      source="profile"
      expert={EXPERT}
      bookable
      {...overrides}
    />
  );
  return { ...result, onClose };
}

async function fillAndSend(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(screen.getByLabelText(TITLE_LABEL), TITLE);
  await user.type(screen.getByLabelText(BODY_LABEL), MESSAGE);
  await user.click(screen.getByRole('button', { name: /send message/i }));
}

describe('MessageComposerDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('names the expert, their headline and agency, and the reply promise', () => {
    renderComposer();
    expect(screen.getByRole('heading', { name: 'Message Anil' })).toBeInTheDocument();
    expect(screen.getByText('Salesforce Solution Architect @ Cloud Partners')).toBeInTheDocument();
    expect(screen.getByText('Anil usually replies within 2 hours')).toBeInTheDocument();
  });

  it('omits the agency for an independent expert', () => {
    renderComposer({ expert: { ...EXPERT, agencyName: null } });
    expect(screen.getByText('Salesforce Solution Architect')).toBeInTheDocument();
  });

  it('renders no headline line when the expert has no headline', () => {
    renderComposer({ expert: { ...EXPERT, headline: null } });
    expect(screen.getByRole('heading', { name: 'Message Anil' })).toBeInTheDocument();
    expect(screen.queryByText(/Salesforce expert/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cloud Partners/)).not.toBeInTheDocument();
  });

  it('focuses the title on open and caps it at 120 characters', () => {
    renderComposer();
    const title = screen.getByLabelText(TITLE_LABEL);
    expect(title).toHaveFocus();
    expect(title).toHaveAttribute('maxlength', '120');
  });

  it('marks both fields required and counts the title against its 120-character cap', async () => {
    const user = userEvent.setup();
    renderComposer();
    expect(screen.getByLabelText(TITLE_LABEL)).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText(BODY_LABEL)).toHaveAttribute('aria-required', 'true');
    expect(screen.getByText('0/120')).toBeInTheDocument();

    await user.type(screen.getByLabelText(TITLE_LABEL), TITLE);
    expect(screen.getByText(`${TITLE.length}/120`)).toBeInTheDocument();
  });

  it('fires the composer-opened event with the source', () => {
    renderComposer({ source: 'search' });
    expect(mockTrack).toHaveBeenCalledWith(CASE_MESSAGING_EVENTS.EXPERT_MESSAGE_COMPOSER_OPENED, {
      expert_id: EXPERT.expertProfileId,
      source: 'search',
    });
  });

  it('shows no field errors until Send, then shows both and keeps the typed text', async () => {
    const user = userEvent.setup();
    renderComposer();
    await user.type(screen.getByLabelText(TITLE_LABEL), 'Hi');
    await user.type(screen.getByLabelText(BODY_LABEL), 'Too short');

    expect(screen.queryByText(/add a short line/i)).not.toBeInTheDocument();
    expect(screen.getByText(/your org, what you’ve tried/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /send message/i }));

    expect(screen.getByText('Add a short line about what you need help with.')).toBeInTheDocument();
    expect(
      screen.getByText('Add a little more for Anil. A couple of sentences is plenty.')
    ).toBeInTheDocument();
    expect(screen.getByLabelText(TITLE_LABEL)).toHaveValue('Hi');
    expect(screen.getByLabelText(BODY_LABEL)).toHaveValue('Too short');
    expect(screen.getByLabelText(TITLE_LABEL)).toHaveAttribute('aria-invalid', 'true');
    expect(mockAction).not.toHaveBeenCalled();
  });

  it('on success tracks, toasts and lands on the case', async () => {
    mockAction.mockResolvedValue({ ok: true, engagementId: 'case-1', bookable: true });
    const user = userEvent.setup();
    renderComposer();
    await fillAndSend(user);

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/cases/case-1'));
    expect(mockAction).toHaveBeenCalledWith({
      expertProfileId: EXPERT.expertProfileId,
      title: TITLE,
      message: MESSAGE,
      nonce: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(mockToast.success).toHaveBeenCalledWith('Message sent');
    expect(screen.getByRole('button', { name: /send message/i })).toBeDisabled();
    expect(mockTrack).toHaveBeenCalledWith(CASE_MESSAGING_EVENTS.CASE_MESSAGE_SENT_FIRST, {
      expert_id: EXPERT.expertProfileId,
      bookable: true,
    });
  });

  it('cannot send twice once a send has succeeded', async () => {
    mockAction.mockResolvedValue({ ok: true, engagementId: 'case-1', bookable: true });
    const user = userEvent.setup();
    renderComposer();
    await fillAndSend(user);
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: /send message/i }));
    expect(mockAction).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it('a refusal toasts the code’s copy and leaves the dialog open with the text', async () => {
    mockAction.mockResolvedValue({ ok: false, code: 'rate_limited' });
    const user = userEvent.setup();
    const { onClose } = renderComposer();
    await fillAndSend(user);

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        'You’ve sent a lot of messages today. Try again tomorrow.'
      )
    );
    expect(mockPush).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText(BODY_LABEL)).toHaveValue(MESSAGE);
    expect(screen.getByRole('button', { name: /send message/i })).toBeEnabled();
  });

  it('a thrown action is reported and toasts the generic failure', async () => {
    const boom = new Error('network');
    mockAction.mockRejectedValue(boom);
    const user = userEvent.setup();
    renderComposer();
    await fillAndSend(user);

    await waitFor(() => expect(Sentry.captureException).toHaveBeenCalledWith(boom));
    expect(mockToast.error).toHaveBeenCalledWith(
      'Something went wrong sending your message. Please try again.'
    );
    expect(screen.getByRole('button', { name: /send message/i })).toBeEnabled();
  });

  it('disables Send while the request is pending', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mockAction.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const user = userEvent.setup();
    renderComposer();
    await fillAndSend(user);

    expect(screen.getByRole('button', { name: /send message/i })).toBeDisabled();
    resolve({ ok: true, engagementId: 'case-1', bookable: false });
    await waitFor(() => expect(mockPush).toHaveBeenCalled());
  });

  it('mints a fresh nonce each time the dialog opens', async () => {
    mockAction.mockResolvedValue({ ok: false, code: 'failed' });
    const user = userEvent.setup();
    const { rerender, onClose } = renderComposer();
    await fillAndSend(user);
    await waitFor(() => expect(mockAction).toHaveBeenCalledTimes(1));
    const firstNonce = (mockAction.mock.calls[0]?.[0] as { nonce: string }).nonce;

    rerender(
      <MessageComposerDialog
        open={false}
        onClose={onClose}
        source="profile"
        expert={EXPERT}
        bookable
      />
    );
    rerender(
      <MessageComposerDialog open onClose={onClose} source="profile" expert={EXPERT} bookable />
    );
    await user.click(screen.getByRole('button', { name: /send message/i }));
    await waitFor(() => expect(mockAction).toHaveBeenCalledTimes(2));
    const secondNonce = (mockAction.mock.calls[1]?.[0] as { nonce: string }).nonce;
    expect(secondNonce).not.toBe(firstNonce);
  });

  it('closes through Escape', async () => {
    const user = userEvent.setup();
    const { onClose } = renderComposer();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
