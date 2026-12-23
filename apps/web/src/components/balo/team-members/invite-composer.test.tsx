import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { PARTY_INVITE_EVENTS, track } from '@/lib/analytics';

const mocks = vi.hoisted(() => ({
  sendPartyInvites: vi.fn(),
  toastSuccess: vi.fn(),
  capture: vi.fn(),
}));

vi.mock('@/lib/actions/team-members/send-party-invites', () => ({
  sendPartyInvites: (...a: unknown[]) => mocks.sendPartyInvites(...a),
}));
vi.mock('sonner', () => ({ toast: { success: (...a: unknown[]) => mocks.toastSuccess(...a) } }));
vi.mock('@sentry/nextjs', () => ({ captureException: (...a: unknown[]) => mocks.capture(...a) }));

import { InviteComposer } from './invite-composer';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';

function setup(over: Partial<React.ComponentProps<typeof InviteComposer>> = {}) {
  const onSent = vi.fn();
  const onCancel = vi.fn();
  render(
    <InviteComposer
      party="company"
      partyName="Northwind"
      partyId={PARTY_ID}
      joinMode="auto"
      domains={['northwind.com']}
      members={[{ email: 'riley@northwind.com', name: 'Riley Chen' }]}
      waitingEmails={['casey@northwind.com']}
      surface="team"
      onSent={onSent}
      {...over}
    />
  );
  return { onSent, onCancel, user: userEvent.setup() };
}

const field = (): HTMLElement => screen.getByLabelText('Work email');

async function submit(user: ReturnType<typeof userEvent.setup>, value: string): Promise<void> {
  if (value !== '') await user.type(field(), value);
  await user.click(screen.getByRole('button', { name: 'Send invite' }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('InviteComposer — refusals', () => {
  it.each([
    ['empty', '', 'Enter an email address.', false],
    ['malformed', 'casey@', 'casey@ is not a full email address.', true],
    ['outside_domain', 'pat@gmail.com', 'pat@gmail.com is on another domain', true],
    ['already_member', 'riley@northwind.com', 'Riley Chen is already on the team.', true],
    [
      'already_invited',
      'casey@northwind.com',
      'casey@northwind.com already has an invite waiting. Use Resend on its row.',
      true,
    ],
  ] as const)(
    'refuses %s inline without calling the action',
    async (reason, typed, message, tracked) => {
      const { user, onSent } = setup();
      await submit(user, typed);

      expect(screen.getByRole('alert')).toHaveTextContent(message);
      expect(field()).toHaveAttribute('aria-invalid', 'true');
      expect(mocks.sendPartyInvites).not.toHaveBeenCalled();
      expect(onSent).not.toHaveBeenCalled();
      if (tracked) {
        expect(track).toHaveBeenCalledWith(PARTY_INVITE_EVENTS.REJECTED_INLINE, {
          party_type: 'company',
          reason,
          surface: 'team',
        });
      } else {
        expect(track).not.toHaveBeenCalled();
      }
    }
  );

  it('refuses more than twenty addresses without tracking it', async () => {
    const { user } = setup();
    const many = Array.from({ length: 21 }, (_, i) => `p${i}@northwind.com`).join(',');
    await user.click(field());
    await user.paste(many);
    await user.click(screen.getByRole('button', { name: 'Send invite' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Send up to 20 addresses at a time.');
    expect(track).not.toHaveBeenCalled();
  });

  it('keeps the typed value and clears the error on the next edit', async () => {
    const { user } = setup();
    await submit(user, 'pat@gmail.com');
    expect(field()).toHaveValue('pat@gmail.com');

    await user.type(field(), 'x');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(field()).toHaveAttribute('aria-invalid', 'false');
  });

  it('points the field at the error with aria-describedby', async () => {
    const { user } = setup();
    await submit(user, 'pat@gmail.com');
    const alert = screen.getByRole('alert');
    expect(field().getAttribute('aria-describedby')).toBe(alert.id);
  });
});

describe('InviteComposer — sending', () => {
  it('sends the parsed addresses, clears the field and toasts the singular copy', async () => {
    mocks.sendPartyInvites.mockResolvedValue({ success: true, sent: ['pat@northwind.com'] });
    const { user, onSent } = setup();
    await submit(user, ' Pat@Northwind.com ');

    await waitFor(() => expect(onSent).toHaveBeenCalledWith(['pat@northwind.com']));
    expect(mocks.sendPartyInvites).toHaveBeenCalledWith({
      partyType: 'company',
      partyId: PARTY_ID,
      emails: ['pat@northwind.com'],
      surface: 'team',
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Invite sent to pat@northwind.com');
    expect(field()).toHaveValue('');
  });

  it('returns focus to the field after a send', async () => {
    mocks.sendPartyInvites.mockResolvedValue({ success: true, sent: ['pat@northwind.com'] });
    const { user, onSent } = setup();
    await submit(user, 'pat@northwind.com');

    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(field()).toHaveFocus();
  });

  it('toasts the plural copy for several addresses', async () => {
    mocks.sendPartyInvites.mockResolvedValue({
      success: true,
      sent: ['a@northwind.com', 'b@northwind.com'],
    });
    const { user, onSent } = setup();
    await submit(user, 'a@northwind.com, b@northwind.com');

    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(mocks.toastSuccess).toHaveBeenCalledWith('2 invites sent');
  });

  it('shows a server refusal inline, keeps the value, and tracks a tracked reason', async () => {
    mocks.sendPartyInvites.mockResolvedValue({
      success: false,
      error: 'pat@northwind.com already has an invite waiting. Use Resend on its row.',
      reason: 'already_invited',
    });
    const { user, onSent } = setup();
    await submit(user, 'pat@northwind.com');

    expect(await screen.findByRole('alert')).toHaveTextContent('already has an invite waiting');
    expect(field()).toHaveValue('pat@northwind.com');
    expect(onSent).not.toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith(PARTY_INVITE_EVENTS.REJECTED_INLINE, {
      party_type: 'company',
      reason: 'already_invited',
      surface: 'team',
    });
  });

  it('carries the request_sent surface on the send and on a tracked refusal', async () => {
    mocks.sendPartyInvites.mockResolvedValue({ success: true, sent: ['pat@northwind.com'] });
    const { user, onSent } = setup({ surface: 'request_sent' });
    await submit(user, 'pat@northwind.com');
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(mocks.sendPartyInvites).toHaveBeenCalledWith(
      expect.objectContaining({ surface: 'request_sent' })
    );

    await submit(user, 'pat@gmail.com');
    expect(track).toHaveBeenCalledWith(PARTY_INVITE_EVENTS.REJECTED_INLINE, {
      party_type: 'company',
      reason: 'outside_domain',
      surface: 'request_sent',
    });
  });

  it('shows a server refusal with no reason inline and does not track it', async () => {
    mocks.sendPartyInvites.mockResolvedValue({
      success: false,
      error: 'You do not have permission to do this.',
    });
    const { user } = setup();
    await submit(user, 'pat@northwind.com');

    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission');
    expect(field()).toHaveValue('pat@northwind.com');
    expect(track).not.toHaveBeenCalled();
  });

  it('shows a retry message and keeps the value when the action throws', async () => {
    const boom = new Error('network');
    mocks.sendPartyInvites.mockRejectedValue(boom);
    const { user } = setup();
    await submit(user, 'pat@northwind.com');

    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing went out, so try again.');
    expect(field()).toHaveValue('pat@northwind.com');
    expect(mocks.capture).toHaveBeenCalledWith(boom);
  });

  it('disables the button and says Sending while the action is in flight', async () => {
    let settle: (value: unknown) => void = () => {};
    mocks.sendPartyInvites.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    const { user } = setup();
    await submit(user, 'pat@northwind.com');

    const sending = await screen.findByRole('button', { name: 'Sending…' });
    expect(sending).toBeDisabled();
    settle({ success: true, sent: ['pat@northwind.com'] });
    expect(await screen.findByRole('button', { name: 'Send invite' })).toBeEnabled();
  });
});

describe('InviteComposer — layout', () => {
  it('shows Cancel only when given a handler', async () => {
    const onCancel = vi.fn();
    const { user } = setup({ onCancel });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('offers no Cancel by default', () => {
    setup();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('uses the first domain in the placeholder and focuses on request', () => {
    setup({ domains: ['northwind.com', 'northwind.io'], autoFocus: true });
    expect(field()).toHaveAttribute('placeholder', 'name@northwind.com');
    expect(field()).toHaveFocus();
  });

  it.each([
    [
      'agency',
      null,
      'They get an email with a link to sign up and apply as an expert with Northwind.',
    ],
    [
      'company',
      'request',
      'They get an email with a link to join Northwind, and skip the approval wait.',
    ],
    ['company', 'auto', 'They get an email with a link to join Northwind.'],
  ] as const)('hints for %s / %s', (party, joinMode, hint) => {
    setup({ party, joinMode });
    expect(screen.getByText(new RegExp(hint.replace('.', '\\.')))).toHaveTextContent(
      'Separate several addresses with commas.'
    );
  });

  it('has no axe violations, with or without an error', async () => {
    const { user } = setup();
    expect(await axe(document.body)).toHaveNoViolations();
    await submit(user, 'pat@gmail.com');
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
