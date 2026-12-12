import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TeamMemberView } from '@/lib/team-members/types';
import { MemberRow } from './member-row';

const MEMBER: TeamMemberView = {
  userId: 'u-1',
  name: 'Sam Okafor',
  email: 'sam@lattice.com',
  avatarUrl: null,
  role: 'expert',
  origin: { kind: 'joined', at: new Date('2026-07-03T00:00:00Z') },
  expert: null,
};

function setup(over: Partial<React.ComponentProps<typeof MemberRow>> = {}) {
  const onRoleChange = vi.fn();
  const onAskRemove = vi.fn();
  render(
    <MemberRow
      party="agency"
      partyName="Lattice"
      member={MEMBER}
      role="expert"
      isViewer={false}
      joined={{ lead: 'Joined', iso: '2026-07-03T00:00:00Z' }}
      policy={{ mode: 'edit', choices: ['admin', 'expert'], removable: false }}
      busy={false}
      onRoleChange={onRoleChange}
      onAskRemove={onAskRemove}
      {...over}
    />
  );
  return { onRoleChange, onAskRemove };
}

describe('MemberRow', () => {
  it('shows the name, email, joined line and initials fallback', () => {
    setup();
    expect(screen.getByText('Sam Okafor')).toBeInTheDocument();
    expect(screen.getByText('sam@lattice.com')).toBeInTheDocument();
    expect(screen.getByText(/^Joined/)).toHaveTextContent('Joined 3 Jul');
    expect(screen.getByText('3 Jul')).toHaveAttribute('datetime', '2026-07-03T00:00:00Z');
    expect(screen.getByText('SO')).toBeInTheDocument();
    expect(screen.queryByText('You')).not.toBeInTheDocument();
  });

  it('marks the viewer’s own row', () => {
    setup({ isViewer: true });
    expect(screen.getByText('You')).toBeInTheDocument();
  });

  it('reports a role pick with the member', async () => {
    const user = userEvent.setup();
    const { onRoleChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' }));
    await user.click(screen.getByRole('menuitemradio', { name: /Admin/ }));
    expect(onRoleChange).toHaveBeenCalledWith(MEMBER, 'admin');
  });

  it('asks to remove this member from the role menu of a removable company row', async () => {
    const user = userEvent.setup();
    const { onAskRemove } = setup({
      party: 'company',
      partyName: 'Northwind',
      role: 'member',
      member: { ...MEMBER, role: 'member' },
      policy: { mode: 'edit', choices: ['admin', 'member'], removable: true },
    });
    await user.click(screen.getByRole('button', { name: 'Member. Access for Sam Okafor' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove from Northwind' }));
    expect(onAskRemove).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-1' }));
  });

  it('focuses the role control when it returns after "Keep"', () => {
    setup({ focusRoleOnMount: true });
    expect(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' })).toHaveFocus();
  });

  it.each([
    ['rated', { kind: 'rated', rating: 4.26, reviewCount: 12 } as const, '4.3 (12)'],
    ['new', { kind: 'new' } as const, 'New to Balo'],
    ['applying', { kind: 'applying' } as const, 'Application in progress'],
    ['not_consulting', { kind: 'not_consulting' } as const, "Doesn't consult"],
  ])('shows the %s expert stat for an agency', (_label, expert, text) => {
    setup({ member: { ...MEMBER, expert } });
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('reads the base role as "Member" for a member who does not consult', () => {
    setup({
      member: { ...MEMBER, expert: { kind: 'not_consulting' } },
      policy: { mode: 'read' },
    });
    expect(screen.getByText('Member')).toBeInTheDocument();
    expect(screen.queryByText('Expert')).not.toBeInTheDocument();
  });

  it('keeps "Expert" for a member who consults', () => {
    setup({ member: { ...MEMBER, expert: { kind: 'new' } }, policy: { mode: 'read' } });
    expect(screen.getByText('Expert')).toBeInTheDocument();
  });

  it('shows the review count in the stat title, singular for one', () => {
    setup({ member: { ...MEMBER, expert: { kind: 'rated', rating: 5, reviewCount: 1 } } });
    expect(screen.getByTitle('5.0 from 1 review')).toBeInTheDocument();
  });

  it('gives screen readers the review count beside the rating', () => {
    setup({ member: { ...MEMBER, expert: { kind: 'rated', rating: 4.26, reviewCount: 12 } } });
    expect(screen.getByText('4.3 from 12 reviews')).toHaveClass('sr-only');
  });

  it('shows no stat for an agency member without a profile, nor for a company', () => {
    setup();
    expect(screen.queryByText('New to Balo')).not.toBeInTheDocument();
  });

  it('never shows an expert stat on a company row', () => {
    setup({
      party: 'company',
      member: { ...MEMBER, expert: { kind: 'new' } },
    });
    expect(screen.queryByText('New to Balo')).not.toBeInTheDocument();
  });

  it('renders plain role text for a read-only row', () => {
    setup({ policy: { mode: 'read' } });
    expect(screen.getByText('Expert')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows "N active" after the expert stat on an agency row', () => {
    setup({ activeCount: 3, member: { ...MEMBER, expert: { kind: 'new' } } });
    expect(screen.getByText('New to Balo')).toBeInTheDocument();
    expect(screen.getByText('3 active')).toBeInTheDocument();
  });

  it('shows "N active" even when the member has no expert standing', () => {
    setup({ activeCount: 2 });
    expect(screen.getByText('2 active')).toBeInTheDocument();
  });

  it('shows no active count at zero', () => {
    setup({ activeCount: 0 });
    expect(screen.queryByText(/active$/)).not.toBeInTheDocument();
  });

  it('shows no active count on a company row', () => {
    setup({ party: 'company', activeCount: 4 });
    expect(screen.queryByText('4 active')).not.toBeInTheDocument();
  });

  it('offers Leave from the menu only when onAskLeave is set', async () => {
    const user = userEvent.setup();
    const onAskLeave = vi.fn();
    setup({ isViewer: true, policy: { mode: 'read' }, onAskLeave });
    await user.click(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' }));
    await user.click(screen.getByRole('menuitem', { name: 'Leave Lattice' }));
    expect(onAskLeave).toHaveBeenCalledWith(MEMBER);
  });
});
