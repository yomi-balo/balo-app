import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PartyInviteView } from '@/lib/team-members/types';
import { InviteRow } from './invite-row';

const INVITE: PartyInviteView = {
  id: 'inv-1',
  email: 'casey.nguyen@northwind.com',
  invitedByName: 'Riley Chen',
  sentAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
};

function setup(busy = false, party: 'company' | 'agency' = 'company') {
  const onResend = vi.fn();
  const onCancel = vi.fn();
  render(
    <InviteRow
      party={party}
      invite={INVITE}
      line={{ lead: 'Invited by Riley Chen @ Northwind,', iso: INVITE.sentAt.toISOString() }}
      busy={busy}
      onResend={onResend}
      onCancel={onCancel}
    />
  );
  return { onResend, onCancel };
}

describe('InviteRow', () => {
  it('shows the address, who invited them and that they have not joined', () => {
    setup();
    expect(screen.getByText('casey.nguyen@northwind.com')).toBeInTheDocument();
    expect(screen.getByText(/^Invited by Riley Chen @ Northwind,/)).toBeInTheDocument();
    expect(screen.getByText('Waiting for them to join')).toBeInTheDocument();
  });

  it('says an agency invitee has yet to apply', () => {
    setup(false, 'agency');
    expect(screen.getByText('Waiting for them to apply')).toBeInTheDocument();
    expect(screen.queryByText('Waiting for them to join')).not.toBeInTheDocument();
  });

  it('calls back with the invite on Resend and on Cancel invite', async () => {
    const user = userEvent.setup();
    const { onResend, onCancel } = setup();

    await user.click(screen.getByRole('button', { name: /^Resend/ }));
    expect(onResend).toHaveBeenCalledWith(INVITE);

    await user.click(screen.getByRole('button', { name: /^Cancel invite/ }));
    expect(onCancel).toHaveBeenCalledWith(INVITE);
  });

  it('disables both actions while busy', () => {
    setup(true);
    expect(screen.getByRole('button', { name: /^Resend/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Cancel invite/ })).toBeDisabled();
  });

  it('names the address on each action so a list of rows stays distinguishable', () => {
    setup();
    expect(
      screen.getByRole('button', { name: 'Resend invite to casey.nguyen@northwind.com' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Cancel invite to casey.nguyen@northwind.com' })
    ).toBeInTheDocument();
  });
});
