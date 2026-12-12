import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AgencyWorkItemView, TeamMemberView } from '@/lib/team-members/types';
import { DepartureConfirm } from './departure-confirm';

const DANA: TeamMemberView = {
  userId: 'u-1',
  name: 'Dana Whitfield',
  email: 'dana@cloudpeak.com',
  avatarUrl: null,
  role: 'expert',
  origin: { kind: 'joined', at: new Date('2026-07-03T00:00:00Z') },
  expert: { kind: 'new' },
};

const ONE_WORK: AgencyWorkItemView[] = [
  {
    id: 'w-1',
    kind: 'project',
    title: 'Data cloud migration',
    clientName: 'Northwind',
    href: '/engagements/w-1',
  },
];

const TWO_WORK: AgencyWorkItemView[] = [
  ...ONE_WORK,
  { id: 'w-2', kind: 'case', title: 'Flow audit', clientName: 'Contoso', href: '/engagements/w-2' },
];

function setup(over: Partial<React.ComponentProps<typeof DepartureConfirm>> = {}) {
  const onKeep = vi.fn();
  const onConfirm = vi.fn();
  render(
    <DepartureConfirm
      kind="remove"
      partyName="CloudPeak"
      member={DANA}
      retiresLogin
      work={[]}
      busy={false}
      onKeep={onKeep}
      onConfirm={onConfirm}
      {...over}
    />
  );
  return { onKeep, onConfirm };
}

describe('DepartureConfirm', () => {
  it('removes a member with live work: all three fates, the list and "Comes to you"', () => {
    setup({ work: TWO_WORK });
    expect(screen.getByRole('group', { name: 'Remove Dana Whitfield' })).toBeInTheDocument();
    expect(screen.getByText('Remove Dana Whitfield from CloudPeak?')).toBeInTheDocument();
    expect(screen.getByText('Stops now')).toBeInTheDocument();
    expect(
      screen.getByText('Dana’s access to CloudPeak’s clients, cases and projects')
    ).toBeInTheDocument();
    expect(screen.getByText('The login, dana@cloudpeak.com')).toBeInTheDocument();
    expect(screen.getByText('Stays with Dana')).toBeInTheDocument();
    expect(screen.getByText('Balo approval, expertise and ratings')).toBeInTheDocument();
    expect(
      screen.getByText('Dana can carry them to an account on a personal email.')
    ).toBeInTheDocument();
    expect(screen.getByText('Comes to you')).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0] as HTMLElement).getByText('Project for Northwind')).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText('Case for Contoso')).toBeInTheDocument();
    expect(
      screen.getByText(
        'You and the other admins hand these to another expert once Dana is removed.'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep Dana' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Dana' })).toBeInTheDocument();
  });

  it('says "this" for a single work item', () => {
    setup({ work: ONE_WORK });
    expect(
      screen.getByText('You and the other admins hand this to another expert once Dana is removed.')
    ).toBeInTheDocument();
  });

  it('removes someone still applying: the application stays, and there is no work section', () => {
    setup({ member: { ...DANA, expert: { kind: 'applying' } } });
    expect(screen.getByText('The expert application in progress')).toBeInTheDocument();
    expect(
      screen.getByText('Dana can carry it to an account on a personal email.')
    ).toBeInTheDocument();
    expect(screen.queryByText('Comes to you')).not.toBeInTheDocument();
  });

  it('leaves as an expert with work', () => {
    setup({ kind: 'leave', work: ONE_WORK });
    expect(screen.getByRole('group', { name: 'Leave CloudPeak' })).toBeInTheDocument();
    expect(screen.getByText('Leave CloudPeak?')).toBeInTheDocument();
    expect(
      screen.getByText('Your access to CloudPeak’s clients, cases and projects')
    ).toBeInTheDocument();
    expect(screen.getByText('This login, dana@cloudpeak.com')).toBeInTheDocument();
    expect(screen.getByText('Stays with you')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Create an account with a personal email, and Balo support moves them across.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Stays with CloudPeak')).toBeInTheDocument();
    expect(screen.getByText('CloudPeak hands this to another expert.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stay at CloudPeak' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave CloudPeak' })).toBeInTheDocument();
  });

  it('leaves as an admin who does not consult: no "Stays with" section', () => {
    setup({
      kind: 'leave',
      member: { ...DANA, role: 'admin', expert: { kind: 'not_consulting' } },
    });
    expect(screen.queryByText('Stays with you')).not.toBeInTheDocument();
    expect(screen.queryByText('Balo approval, expertise and ratings')).not.toBeInTheDocument();
    expect(screen.queryByText('Stays with CloudPeak')).not.toBeInTheDocument();
  });

  it('hides "Stays with" for a member with no expert standing at all', () => {
    setup({ member: { ...DANA, expert: null } });
    expect(screen.queryByText('Stays with Dana')).not.toBeInTheDocument();
  });

  it('removes someone on their own email: no login line, the independent-expert sub', () => {
    setup({ retiresLogin: false });
    expect(screen.queryByText(/^The login,/)).not.toBeInTheDocument();
    expect(
      screen.getByText('Dana keeps signing in and carries on as an independent expert.')
    ).toBeInTheDocument();
  });

  it('words the leave sub for someone who keeps their login', () => {
    setup({ kind: 'leave', retiresLogin: false });
    expect(
      screen.getByText('You keep signing in and carry on as an independent expert.')
    ).toBeInTheDocument();
  });

  it('makes no keep-signing-in claim when the login outcome is unknown', () => {
    setup({ retiresLogin: null });
    expect(
      screen.getByText('Their login may stop working if it’s on CloudPeak’s email.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/^The login,/)).not.toBeInTheDocument();
    expect(screen.queryByText(/keeps signing in/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'If their login stops working, Dana can carry them to an account on a personal email.'
      )
    ).toBeInTheDocument();
  });

  it('words the unknown login outcome in the first person when leaving', () => {
    setup({ kind: 'leave', retiresLogin: null });
    expect(
      screen.getByText('Your login may stop working if it’s on CloudPeak’s email.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/keep signing in/)).not.toBeInTheDocument();
  });

  it('points the unknown work to Needs an expert instead of listing nothing', () => {
    setup({ work: null });
    expect(screen.getByText('Comes to you')).toBeInTheDocument();
    expect(
      screen.getByText(
        'We couldn’t load their current work — it will appear under Needs an expert.'
      )
    ).toBeInTheDocument();
  });

  it('words the unknown work in the first person when leaving', () => {
    setup({ kind: 'leave', work: null });
    expect(screen.getByText('Stays with CloudPeak')).toBeInTheDocument();
    expect(
      screen.getByText('We couldn’t load your current work — it will appear under Needs an expert.')
    ).toBeInTheDocument();
  });

  it('focuses Keep on mount and fires the handlers', async () => {
    const user = userEvent.setup();
    const { onKeep, onConfirm } = setup();
    const keep = screen.getByRole('button', { name: 'Keep Dana' });
    expect(keep).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Remove Dana' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await user.click(keep);
    expect(onKeep).toHaveBeenCalledTimes(1);
  });

  it('treats Escape as Keep', async () => {
    const user = userEvent.setup();
    const { onKeep } = setup();
    await user.keyboard('{Escape}');
    expect(onKeep).toHaveBeenCalledTimes(1);
  });

  it('disables both buttons while busy and fires nothing', async () => {
    const user = userEvent.setup();
    const { onKeep, onConfirm } = setup({ busy: true });
    const keep = screen.getByRole('button', { name: 'Keep Dana' });
    const confirm = screen.getByRole('button', { name: 'Remove Dana' });
    expect(keep).toBeDisabled();
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    await user.click(keep);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onKeep).not.toHaveBeenCalled();
    expect(screen.getByRole('group')).toHaveAttribute('aria-busy', 'true');
  });
});
