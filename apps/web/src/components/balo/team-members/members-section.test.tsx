import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { track, PARTY_MEMBERS_EVENTS } from '@/lib/analytics';
import type { TeamMemberView, TeamMembersDto, TeamViewer } from '@/lib/team-members/types';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  changeMemberRole: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/actions/team-members/change-member-role', () => ({
  changeMemberRole: (...a: unknown[]) => mocks.changeMemberRole(...a),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

import { MembersSection } from './members-section';

const JOINED = new Date('2026-07-03T12:00:00.000Z');
const OWNER: TeamViewer = { userId: 'jordan', capabilities: ['manage_members', 'manage_org'] };
const PLAIN: TeamViewer = { userId: 'bo', capabilities: [] };

function person(id: string, name: string, role: string, over: Partial<TeamMemberView> = {}) {
  return {
    userId: id,
    name,
    email: `${id}@northwind.com`,
    avatarUrl: null,
    role,
    origin: { kind: 'joined', at: JOINED },
    expert: null,
    ...over,
  } satisfies TeamMemberView;
}

const FIVE: TeamMemberView[] = [
  person('bo', 'Bo Kim', 'member'),
  person('jordan', 'Jordan Ellis', 'owner', { origin: { kind: 'founded', at: JOINED } }),
  person('riley', 'Riley Chen', 'admin'),
  person('priya', 'Priya Anand', 'admin'),
  person('cy', 'Cy Ray', 'member', {
    origin: { kind: 'approved', at: JOINED, byName: 'Riley Chen' },
  }),
];

function dto(over: Partial<TeamMembersDto> = {}): TeamMembersDto {
  return {
    party: 'company',
    partyId: '11111111-1111-4111-8111-111111111111',
    partyName: 'Northwind',
    primaryDomain: 'northwind.com',
    joinMode: 'request',
    members: FIVE,
    viewer: OWNER,
    ...over,
  };
}

function manyMembers(n: number): TeamMemberView[] {
  return [
    person('jordan', 'Jordan Ellis', 'owner'),
    ...Array.from({ length: n - 1 }, (_, i) => person(`p${i}`, `Person ${i + 10}`, 'member')),
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('MembersSection — ready', () => {
  it('lists members owner → admins → rest with count, description and joined lines', () => {
    render(<MembersSection dto={dto()} />);

    expect(screen.getByRole('heading', { name: 'Members' })).toBeInTheDocument();
    expect(
      screen.getByText('Everyone who can book consultations and work on projects for Northwind.')
    ).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();

    const names = screen
      .getAllByRole('listitem')
      .map((li) => within(li).getByText(/^(Bo Kim|Jordan Ellis|Riley Chen|Priya Anand|Cy Ray)$/))
      .map((el) => el.textContent);
    expect(names).toEqual(['Jordan Ellis', 'Priya Anand', 'Riley Chen', 'Bo Kim', 'Cy Ray']);

    expect(screen.getByText(/^Set up the team,/)).toHaveTextContent('Set up the team, 3 Jul');
    expect(screen.getByText(/^Approved by Riley Chen @ Northwind,/)).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    // A five-member list is a plain list: no filter, no "Show all".
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
  });

  it('gives a manager role menus, the join line and the copy link', () => {
    render(<MembersSection dto={dto()} />);

    expect(
      screen.getByRole('button', { name: 'Admin. Access for Riley Chen' })
    ).toBeInTheDocument();
    expect(screen.getByText('@northwind.com')).toBeInTheDocument();
    expect(screen.getByText(/ask to join, and wait here for approval/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy sign-up link' })).toBeInTheDocument();
    expect(screen.queryByText(/Owners and admins manage the team/)).not.toBeInTheDocument();
  });

  it('hides the copy link when a company has joining switched off', () => {
    render(<MembersSection dto={dto({ joinMode: 'off' })} />);
    expect(screen.getByText(/Joining by domain is off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy sign-up link' })).not.toBeInTheDocument();
  });

  it('omits the copy link from a manager footer when the party has no domain', () => {
    render(<MembersSection dto={dto({ primaryDomain: null })} />);
    expect(
      screen.getByText(/Add your team's email domain through Balo support/)
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy sign-up link' })).not.toBeInTheDocument();
  });

  it('shows a plain-text, read-only list with the ask line to a member', () => {
    render(<MembersSection dto={dto({ viewer: PLAIN, primaryDomain: null, joinMode: null })} />);

    expect(screen.queryByRole('button', { name: /Access for/ })).not.toBeInTheDocument();
    expect(screen.getAllByText('Admin')).toHaveLength(2);
    expect(
      screen.getByText(
        /Owners and admins manage the team\. Need a change\? Ask Jordan Ellis or Priya Anand\./
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy sign-up link' })).not.toBeInTheDocument();
  });

  it('renders the waiting band, header pill and footer disclosure it is given', () => {
    render(
      <MembersSection
        dto={dto()}
        headerPill="2 waiting"
        waitingBand={<div>Waiting to join band</div>}
        footerDisclosure={<div>Resolved requests (3)</div>}
      />
    );
    expect(screen.getByText('2 waiting')).toBeInTheDocument();
    expect(screen.getByText('Waiting to join band')).toBeInTheDocument();
    expect(screen.getByText('Resolved requests (3)')).toBeInTheDocument();
  });

  it('shows agency expert standings and always offers the copy link to managers', () => {
    render(
      <MembersSection
        dto={dto({
          party: 'agency',
          partyName: 'Lattice',
          joinMode: null,
          members: [
            person('jordan', 'Jordan Ellis', 'owner'),
            person('sam', 'Sam Okafor', 'expert', {
              expert: { kind: 'rated', rating: 4.8, reviewCount: 21 },
            }),
            person('lee', 'Lee Park', 'expert', { expert: { kind: 'applying' } }),
          ],
        })}
      />
    );
    expect(screen.getByText('Experts who deliver work as Lattice.')).toBeInTheDocument();
    expect(screen.getByText('4.8 (21)')).toBeInTheDocument();
    expect(screen.getByText('Application in progress')).toBeInTheDocument();
    expect(screen.getByText(/Experts who sign up with a verified/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy sign-up link' })).toBeInTheDocument();
  });

  it('changes a role through the row menu', async () => {
    mocks.changeMemberRole.mockResolvedValue({ success: true, changed: true });
    const user = userEvent.setup();
    const { rerender } = render(<MembersSection dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Member. Access for Bo Kim' }));
    await user.click(screen.getByRole('menuitemradio', { name: /Admin/ }));

    expect(mocks.changeMemberRole).toHaveBeenCalledWith({
      partyType: 'company',
      partyId: '11111111-1111-4111-8111-111111111111',
      userId: 'bo',
      toRole: 'admin',
    });
    // The action revalidates the page; the refreshed list then carries the new role.
    rerender(
      <MembersSection
        dto={dto({ members: FIVE.map((m) => (m.userId === 'bo' ? { ...m, role: 'admin' } : m)) })}
      />
    );
    expect(
      await screen.findByRole('button', { name: 'Admin. Access for Bo Kim' })
    ).toBeInTheDocument();
  });

  it('tracks one list view per mount with the member count and manage flag', () => {
    const { rerender } = render(<MembersSection dto={dto()} />);
    rerender(<MembersSection dto={dto()} />);

    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(PARTY_MEMBERS_EVENTS.LIST_VIEWED, {
      party_type: 'company',
      member_count: 5,
      can_manage: true,
    });
  });

  it('reports can_manage false for a read-only viewer', () => {
    render(<MembersSection dto={dto({ viewer: PLAIN })} />);
    expect(track).toHaveBeenCalledWith(
      PARTY_MEMBERS_EVENTS.LIST_VIEWED,
      expect.objectContaining({ can_manage: false })
    );
  });

  it('has no axe violations', async () => {
    const { container } = render(<MembersSection dto={dto()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('MembersSection — one member', () => {
  it('invites the owner to bring their team in, with the copy link', () => {
    render(<MembersSection dto={dto({ members: [FIVE[1] as TeamMemberView] })} />);

    expect(screen.getByRole('heading', { name: 'Bring your team in' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Colleagues who sign up with a verified @northwind.com email land here with you.'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy sign-up link' })).toBeInTheDocument();
    expect(screen.queryByText(/Need a change/)).not.toBeInTheDocument();
  });

  it('claims no colleagues land here and offers no copy link when a solo company has joining off', () => {
    render(<MembersSection dto={dto({ members: [FIVE[1] as TeamMemberView], joinMode: 'off' })} />);
    expect(screen.getByRole('heading', { name: 'Bring your team in' })).toBeInTheDocument();
    expect(screen.queryByText(/land here with you/)).not.toBeInTheDocument();
    expect(screen.getByText(/no one lands here on their own/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy sign-up link' })).not.toBeInTheDocument();
  });

  it('keeps the solo agency invitation and copy link, which have no join mode', () => {
    render(
      <MembersSection
        dto={dto({
          party: 'agency',
          partyName: 'Lattice',
          joinMode: null,
          primaryDomain: 'lattice.co',
          members: [FIVE[1] as TeamMemberView],
        })}
      />
    );
    expect(
      screen.getByText(/Experts who sign up with a verified @lattice\.co/)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy sign-up link' })).toBeInTheDocument();
  });

  it('falls back to the support copy, with no link, when there is no domain', () => {
    render(
      <MembersSection dto={dto({ members: [FIVE[1] as TeamMemberView], primaryDomain: null })} />
    );
    expect(screen.getByText(/through Balo support/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy sign-up link' })).not.toBeInTheDocument();
  });
});

describe('MembersSection — long list', () => {
  it('collapses 14 members to 8, offering a filter and "Show all 14 members"', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={dto({ members: manyMembers(14) })} />);

    expect(screen.getByRole('searchbox', { name: 'Find a member' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(8);

    const showAll = screen.getByRole('button', { name: 'Show all 14 members' });
    expect(showAll).toHaveAttribute('aria-expanded', 'false');
    expect(showAll).toHaveClass('min-h-11');

    await user.click(showAll);
    expect(screen.getAllByRole('listitem')).toHaveLength(14);
    expect(screen.getByRole('button', { name: 'Show fewer' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );

    await user.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
  });

  it('filters across all members and reports no match', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={dto({ members: manyMembers(14) })} />);

    await user.type(screen.getByRole('searchbox'), 'person 22');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();

    await user.clear(screen.getByRole('searchbox'));
    await user.type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.getByText(/couldn.t find anyone matching .zzz./)).toBeInTheDocument();
  });
});

describe('MembersSection — error', () => {
  it('shows a contained error with a retry that refreshes the route', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={dto({ members: null })} />);

    expect(screen.getByRole('heading', { name: 'Members' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent("We couldn't load your team");
    expect(track).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Try again/ }));
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('still renders the waiting band, pill and resolved history when only the members read failed', () => {
    render(
      <MembersSection
        dto={dto({ members: null })}
        headerPill="2 waiting"
        waitingBand={<div>Waiting band</div>}
        footerDisclosure={<div>Resolved history</div>}
      />
    );

    expect(screen.getByText('Waiting band')).toBeInTheDocument();
    expect(screen.getByText('2 waiting')).toBeInTheDocument();
    expect(screen.getByText('Resolved history')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent("We couldn't load your team");
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
});
