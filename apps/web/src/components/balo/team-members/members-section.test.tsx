import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { track, PARTY_MEMBERS_EVENTS } from '@/lib/analytics';
import type {
  PartyInviteView,
  TeamInvitesDto,
  TeamMemberView,
  TeamMembersDto,
  TeamViewer,
} from '@/lib/team-members/types';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  changeMemberRole: vi.fn(),
  removeCompanyMember: vi.fn(),
  removeAgencyMember: vi.fn(),
  leaveAgency: vi.fn(),
  push: vi.fn(),
  sendPartyInvites: vi.fn(),
  resendPartyInvite: vi.fn(),
  cancelPartyInvite: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh, push: mocks.push }),
}));
vi.mock('@/lib/actions/team-members/change-member-role', () => ({
  changeMemberRole: (...a: unknown[]) => mocks.changeMemberRole(...a),
}));
vi.mock('@/lib/actions/team-members/remove-company-member', () => ({
  removeCompanyMember: (...a: unknown[]) => mocks.removeCompanyMember(...a),
}));
vi.mock('@/lib/actions/team-members/remove-agency-member', () => ({
  removeAgencyMember: (...a: unknown[]) => mocks.removeAgencyMember(...a),
}));
vi.mock('@/lib/actions/team-members/leave-agency', () => ({
  leaveAgency: (...a: unknown[]) => mocks.leaveAgency(...a),
}));
vi.mock('@/components/layout/use-logout', () => ({ clearSignedInClientState: vi.fn() }));
vi.mock('@/lib/actions/team-members/send-party-invites', () => ({
  sendPartyInvites: (...a: unknown[]) => mocks.sendPartyInvites(...a),
}));
vi.mock('@/lib/actions/team-members/resend-party-invite', () => ({
  resendPartyInvite: (...a: unknown[]) => mocks.resendPartyInvite(...a),
}));
vi.mock('@/lib/actions/team-members/cancel-party-invite', () => ({
  cancelPartyInvite: (...a: unknown[]) => mocks.cancelPartyInvite(...a),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

import { toast } from 'sonner';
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
          soloAgency: true,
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

describe('MembersSection — a lone owner who does not consult', () => {
  const NON_CONSULTING_OWNER = person('jordan', 'Jordan Ellis', 'owner', {
    origin: { kind: 'founded', at: JOINED },
    expert: { kind: 'not_consulting' },
  });
  const agencyDto = (over: Partial<TeamMembersDto> = {}): TeamMembersDto =>
    dto({
      party: 'agency',
      partyName: 'Lattice',
      joinMode: null,
      primaryDomain: 'lattice.co',
      members: [NON_CONSULTING_OWNER],
      invites: invitesDto(),
      ...over,
    });

  it('lists their own row and offers Invite, with no solo invitation', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={agencyDto()} />);

    expect(screen.getByText('Jordan Ellis')).toBeInTheDocument();
    expect(screen.getByText("Doesn't consult")).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Bring your team in' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
  });

  it('is still the solo invitation for a lone owner who does consult', () => {
    render(
      <MembersSection
        dto={agencyDto({
          members: [{ ...NON_CONSULTING_OWNER, expert: { kind: 'new' } }],
          soloAgency: true,
        })}
      />
    );
    expect(screen.getByRole('heading', { name: 'Bring your team in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument();
  });

  it('gets the list and Invite for a lone owner with an unlinked draft: the server found it not solo', async () => {
    const user = userEvent.setup();
    render(
      <MembersSection
        dto={agencyDto({
          members: [{ ...NON_CONSULTING_OWNER, expert: null }],
          soloAgency: false,
        })}
      />
    );

    expect(screen.queryByRole('heading', { name: 'Bring your team in' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
  });

  it('keeps a one-person company on the solo invitation', () => {
    render(<MembersSection dto={dto({ members: SOLO })} />);
    expect(screen.getByRole('heading', { name: 'Bring your team in' })).toBeInTheDocument();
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

const SENT = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

function invite(id: string, by: string): PartyInviteView {
  return { id, email: `${id}@northwind.com`, invitedByName: by, sentAt: SENT };
}

function invitesDto(waiting: PartyInviteView[] | null = []): TeamInvitesDto {
  return { domains: ['northwind.com'], waiting };
}

const SOLO: TeamMemberView[] = [FIVE[1] as TeamMemberView];

describe('MembersSection — invites', () => {
  it('shows the Invite button to a manager with invites and more than one member, and opens the panel', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={dto({ invites: invitesDto() })} />);

    expect(screen.queryByLabelText('Work email')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Invite' }));

    expect(screen.getByLabelText('Work email')).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Work email')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Invite' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Invite' })).toHaveFocus();
  });

  it('closes the panel once an invite is sent', async () => {
    mocks.sendPartyInvites.mockResolvedValue({ success: true, sent: ['pat@northwind.com'] });
    const user = userEvent.setup();
    render(<MembersSection dto={dto({ invites: invitesDto() })} />);

    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await user.type(screen.getByLabelText('Work email'), 'pat@northwind.com');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));

    await waitFor(() => expect(screen.queryByLabelText('Work email')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Invite' })).toHaveFocus();
    expect(mocks.sendPartyInvites).toHaveBeenCalledWith({
      partyType: 'company',
      partyId: '11111111-1111-4111-8111-111111111111',
      emails: ['pat@northwind.com'],
      surface: 'team',
    });
  });

  it('shows no invite controls, composer or rows when invites are absent (AC 11)', () => {
    render(<MembersSection dto={dto()} />);
    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Work email')).not.toBeInTheDocument();
    expect(screen.queryByText('Waiting for them to join')).not.toBeInTheDocument();
  });

  it('shows no invite controls when invites are null', () => {
    render(<MembersSection dto={dto({ invites: null })} />);
    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument();
    expect(screen.queryByText('Waiting for them to join')).not.toBeInTheDocument();
  });

  it('lists waiting invites after the members, attributing each name once across both', () => {
    render(
      <MembersSection
        dto={dto({
          invites: invitesDto([invite('casey', 'Riley Chen'), invite('lee', 'Dana Reyes')]),
        })}
      />
    );

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(7);
    expect(within(items[5] as HTMLElement).getByText('casey@northwind.com')).toBeInTheDocument();
    expect(within(items[6] as HTMLElement).getByText('lee@northwind.com')).toBeInTheDocument();

    // Cy Ray's "Approved by Riley Chen @ Northwind" is the first mention; the invite is bare.
    expect(screen.getByText(/^Approved by Riley Chen @ Northwind,/)).toBeInTheDocument();
    expect(screen.getByText(/^Invited by Riley Chen,/)).toBeInTheDocument();
    expect(screen.getByText(/^Invited by Dana Reyes @ Northwind,/)).toBeInTheDocument();
    expect(screen.getAllByText('Waiting for them to join')).toHaveLength(2);
  });

  it('words a member who joined by invitation by who invited them', () => {
    const members = FIVE.map((m) =>
      m.userId === 'bo'
        ? { ...m, origin: { kind: 'invited', at: JOINED, byName: 'Priya Anand' } as const }
        : m
    );
    render(<MembersSection dto={dto({ members, invites: invitesDto() })} />);
    expect(screen.getByText(/^Invited by Priya Anand @ Northwind,/)).toBeInTheDocument();
  });

  it('hides the invite rows while filtering', async () => {
    const user = userEvent.setup();
    render(
      <MembersSection
        dto={dto({
          members: manyMembers(14),
          invites: invitesDto([invite('casey', 'Riley Chen')]),
        })}
      />
    );
    expect(screen.getByText('casey@northwind.com')).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox'), 'person 22');
    expect(screen.queryByText('casey@northwind.com')).not.toBeInTheDocument();
  });

  it('resends and cancels from a row', async () => {
    mocks.resendPartyInvite.mockResolvedValue({ success: true, email: 'casey@northwind.com' });
    mocks.cancelPartyInvite.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    render(<MembersSection dto={dto({ invites: invitesDto([invite('casey', 'Riley Chen')]) })} />);

    await user.click(screen.getByRole('button', { name: /^Resend invite to casey/ }));
    expect(mocks.resendPartyInvite).toHaveBeenCalledWith({ inviteId: 'casey' });

    await user.click(screen.getByRole('button', { name: /^Cancel invite to casey/ }));
    expect(mocks.cancelPartyInvite).toHaveBeenCalledWith({ inviteId: 'casey' });
    await waitFor(() => expect(screen.queryByText('casey@northwind.com')).not.toBeInTheDocument());
  });

  it('says the pending invites could not load when the waiting read failed', () => {
    render(<MembersSection dto={dto({ invites: invitesDto(null) })} />);
    expect(
      screen.getByText('We couldn’t load pending invites. Refresh to try again.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Invite' })).toBeInTheDocument();
  });

  it('says joining is by invitation only in the footer when joining is Off', () => {
    render(<MembersSection dto={dto({ joinMode: 'off', invites: invitesDto() })} />);
    expect(
      screen.getByText('Joining by domain is off. People join by invitation only.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy sign-up link' })).not.toBeInTheDocument();
  });

  it('agency: the hint tells the person they apply as an expert', async () => {
    const user = userEvent.setup();
    render(
      <MembersSection
        dto={dto({
          party: 'agency',
          partyName: 'Lattice',
          joinMode: null,
          invites: { domains: ['lattice.co'], waiting: [] },
        })}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(screen.getByText(/apply as an expert with Lattice/)).toBeInTheDocument();
  });
});

describe('MembersSection — invites, one member', () => {
  it('opens the field inside "Bring your team in" with the link as a ghost button', () => {
    render(<MembersSection dto={dto({ members: SOLO, invites: invitesDto() })} />);

    expect(screen.getByRole('heading', { name: 'Bring your team in' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Invite colleagues by their @northwind.com email, or share the sign-up link. Either way they land here with you.'
      )
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).not.toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy sign-up link' })).toBeInTheDocument();
  });

  it('drops the sign-up link from the copy and the actions when joining is Off', () => {
    render(<MembersSection dto={dto({ members: SOLO, joinMode: 'off', invites: invitesDto() })} />);
    expect(
      screen.getByText(
        'Invite colleagues by their @northwind.com email and they land here with you.'
      )
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy sign-up link' })).not.toBeInTheDocument();
  });

  it('keeps the field open under the invite rows, with the footer, while someone is still waiting', () => {
    render(
      <MembersSection
        dto={dto({ members: SOLO, invites: invitesDto([invite('casey', 'Jordan Ellis')]) })}
      />
    );

    expect(screen.queryByRole('heading', { name: 'Bring your team in' })).not.toBeInTheDocument();
    expect(screen.getByText('casey@northwind.com')).toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.getByText(/ask to join, and wait here for approval/)).toBeInTheDocument();
  });

  it('shows the plain invitation, no field, when invites are absent', () => {
    render(<MembersSection dto={dto({ members: SOLO })} />);
    expect(screen.queryByLabelText('Work email')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Colleagues who sign up with a verified @northwind.com email land here with you.'
      )
    ).toBeInTheDocument();
  });

  it('keeps the same field, and its focus, when the first invite goes out from the solo state', async () => {
    mocks.sendPartyInvites.mockResolvedValue({ success: true, sent: ['casey@northwind.com'] });
    const user = userEvent.setup();
    const { rerender } = render(
      <MembersSection dto={dto({ members: SOLO, invites: invitesDto() })} />
    );
    const field = screen.getByLabelText('Work email');

    await user.type(field, 'casey@northwind.com');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    await waitFor(() => expect(mocks.sendPartyInvites).toHaveBeenCalled());
    await waitFor(() => expect(field).toHaveFocus());

    rerender(
      <MembersSection
        dto={dto({ members: SOLO, invites: invitesDto([invite('casey', 'Jordan Ellis')]) })}
      />
    );

    expect(screen.queryByRole('heading', { name: 'Bring your team in' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).toBe(field);
    expect(field).toHaveFocus();
  });

  it('returns to the invitation when the last waiting invite is cancelled', async () => {
    mocks.cancelPartyInvite.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    render(
      <MembersSection
        dto={dto({ members: SOLO, invites: invitesDto([invite('casey', 'Jordan Ellis')]) })}
      />
    );

    await user.click(screen.getByRole('button', { name: /^Cancel invite to casey/ }));
    expect(await screen.findByRole('heading', { name: 'Bring your team in' })).toBeInTheDocument();
  });
});

describe('MembersSection — removal (BAL-690)', () => {
  const COMPANY = '11111111-1111-4111-8111-111111111111';

  async function askToRemove(user: ReturnType<typeof userEvent.setup>, who: string) {
    await user.click(screen.getByRole('button', { name: `Member. Access for ${who}` }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove from Northwind' }));
  }

  it('replaces the row with the confirm, naming the caution from the upcoming counts', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={dto({ upcomingConsultations: { bo: 2 } })} />);

    await askToRemove(user, 'Bo Kim');

    const confirm = screen.getByRole('group', { name: 'Remove Bo Kim' });
    expect(within(confirm).getByText('Remove Bo Kim from Northwind?')).toBeInTheDocument();
    expect(
      within(confirm).getByText(/Bo has 2 upcoming consultations\. They stay booked/)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Member. Access for Bo Kim' })
    ).not.toBeInTheDocument();
    // The other rows stay.
    expect(screen.getByRole('button', { name: 'Member. Access for Cy Ray' })).toBeInTheDocument();
  });

  it('shows no caution when the counts are absent', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={dto()} />);
    await askToRemove(user, 'Bo Kim');
    expect(screen.queryByText(/upcoming consultation/)).not.toBeInTheDocument();
  });

  it('"Keep" restores the row and returns focus to its role control', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={dto()} />);
    await askToRemove(user, 'Bo Kim');

    await user.click(screen.getByRole('button', { name: 'Keep Bo' }));

    expect(screen.queryByRole('group', { name: 'Remove Bo Kim' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Member. Access for Bo Kim' })).toHaveFocus();
    expect(mocks.removeCompanyMember).not.toHaveBeenCalled();
  });

  it('removes the person: calls the action, hides the row, toasts and refreshes', async () => {
    mocks.removeCompanyMember.mockResolvedValue({ success: true, removed: true });
    const user = userEvent.setup();
    render(<MembersSection dto={dto()} />);
    await askToRemove(user, 'Cy Ray');

    await user.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(screen.queryByText('Cy Ray')).not.toBeInTheDocument());
    expect(mocks.removeCompanyMember).toHaveBeenCalledWith({ companyId: COMPANY, userId: 'cy' });
    expect(toast.success).toHaveBeenCalledWith('Cy Ray was removed from Northwind');
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it('parks focus on the members list after a removal instead of dropping it to the body', async () => {
    mocks.removeCompanyMember.mockResolvedValue({ success: true, removed: true });
    const user = userEvent.setup();
    render(<MembersSection dto={dto()} />);
    await askToRemove(user, 'Cy Ray');

    await user.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(screen.queryByText('Cy Ray')).not.toBeInTheDocument());
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.tagName).toBe('UL');
  });

  it('keeps the row and toasts the reason when the removal is refused', async () => {
    mocks.removeCompanyMember.mockResolvedValue({
      success: false,
      error: 'Their access just changed.',
    });
    const user = userEvent.setup();
    render(<MembersSection dto={dto()} />);
    await askToRemove(user, 'Cy Ray');

    await user.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Their access just changed.'));
    expect(screen.queryByRole('group', { name: 'Remove Cy Ray' })).not.toBeInTheDocument();
    expect(screen.getByText('Cy Ray')).toBeInTheDocument();
  });
});

describe('MembersSection — agency removal and leaving (BAL-685)', () => {
  const AGENCY = '22222222-2222-4222-8222-222222222222';
  const WORK = [
    {
      id: 'w-1',
      kind: 'project' as const,
      title: 'Data cloud migration',
      clientName: 'Northwind',
      href: '/engagements/w-1',
    },
  ];

  function agencyDto(over: Partial<TeamMembersDto> = {}): TeamMembersDto {
    return dto({
      party: 'agency',
      partyId: AGENCY,
      partyName: 'Lattice',
      joinMode: null,
      members: [
        person('jordan', 'Jordan Ellis', 'owner'),
        person('sam', 'Sam Okafor', 'expert', { expert: { kind: 'new' } }),
        person('lee', 'Lee Park', 'admin', { expert: { kind: 'not_consulting' } }),
      ],
      ...over,
    });
  }

  it('opens the departure confirm in the row, with the live work and the login line', async () => {
    const user = userEvent.setup();
    render(
      <MembersSection dto={agencyDto({ liveWork: { sam: WORK }, loginRetiringUserIds: ['sam'] })} />
    );
    await user.click(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove from Lattice' }));

    const confirm = screen.getByRole('group', { name: 'Remove Sam Okafor' });
    expect(within(confirm).getByText('Remove Sam Okafor from Lattice?')).toBeInTheDocument();
    expect(within(confirm).getByText('Comes to you')).toBeInTheDocument();
    expect(within(confirm).getByText('Project for Northwind')).toBeInTheDocument();
    expect(within(confirm).getByText('The login, sam@northwind.com')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Expert. Access for Sam Okafor' })
    ).not.toBeInTheDocument();
  });

  it('words the departure confirm neutrally when the domain and work reads failed', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={agencyDto({ liveWork: null, loginRetiringUserIds: null })} />);
    await user.click(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove from Lattice' }));

    const confirm = screen.getByRole('group', { name: 'Remove Sam Okafor' });
    expect(
      within(confirm).getByText('Their login may stop working if it’s on Lattice’s email.')
    ).toBeInTheDocument();
    expect(within(confirm).getByText(/We couldn’t load their current work/)).toBeInTheDocument();
    expect(within(confirm).queryByText(/keeps signing in/)).not.toBeInTheDocument();
  });

  it('removes an agency member through the agency action', async () => {
    mocks.removeAgencyMember.mockResolvedValue({ success: true, removed: true, awaitingCount: 0 });
    const user = userEvent.setup();
    render(<MembersSection dto={agencyDto()} />);
    await user.click(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove from Lattice' }));
    await user.click(screen.getByRole('button', { name: 'Remove Sam' }));

    await waitFor(() => expect(screen.queryByText('Sam Okafor')).not.toBeInTheDocument());
    expect(mocks.removeAgencyMember).toHaveBeenCalledWith({ agencyId: AGENCY, userId: 'sam' });
    expect(mocks.removeCompanyMember).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Sam Okafor was removed from Lattice');
  });

  it('"Keep" restores the agency row and returns focus to its role control', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={agencyDto()} />);
    await user.click(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove from Lattice' }));
    await user.click(screen.getByRole('button', { name: 'Keep Sam' }));

    expect(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' })).toHaveFocus();
  });

  it('offers removal on a member who does not consult', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={agencyDto()} />);
    await user.click(screen.getByRole('button', { name: 'Admin. Access for Lee Park' }));
    expect(screen.getByRole('menuitem', { name: 'Remove from Lattice' })).toBeInTheDocument();
  });

  it('lets a read-only expert leave from their own row', async () => {
    mocks.leaveAgency.mockResolvedValue({ success: true, left: true, signedOut: false });
    const user = userEvent.setup();
    render(
      <MembersSection
        dto={agencyDto({
          viewer: { userId: 'sam', capabilities: [] },
          liveWork: { sam: WORK },
        })}
      />
    );
    expect(
      screen.queryByRole('button', { name: /Access for Jordan Ellis/ })
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' }));
    await user.click(screen.getByRole('menuitem', { name: 'Leave Lattice' }));

    const confirm = screen.getByRole('group', { name: 'Leave Lattice' });
    expect(within(confirm).getByText('Stays with Lattice')).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Leave Lattice' }));

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/dashboard'));
    expect(mocks.leaveAgency).toHaveBeenCalledWith({ agencyId: AGENCY });
    expect(toast.success).toHaveBeenCalledWith('You left Lattice');
  });

  it('"Stay at" closes the leave confirm and returns focus to the role control', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={agencyDto({ viewer: { userId: 'sam', capabilities: [] } })} />);
    await user.click(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' }));
    await user.click(screen.getByRole('menuitem', { name: 'Leave Lattice' }));
    await user.click(screen.getByRole('button', { name: 'Stay at Lattice' }));

    expect(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' })).toHaveFocus();
    expect(mocks.leaveAgency).not.toHaveBeenCalled();
  });

  it('returns focus to the role control after a leave that failed', async () => {
    mocks.leaveAgency.mockResolvedValue({ success: false, error: 'Their access just changed.' });
    const user = userEvent.setup();
    render(<MembersSection dto={agencyDto({ viewer: { userId: 'sam', capabilities: [] } })} />);
    await user.click(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' }));
    await user.click(screen.getByRole('menuitem', { name: 'Leave Lattice' }));
    await user.click(
      within(screen.getByRole('group', { name: 'Leave Lattice' })).getByRole('button', {
        name: 'Leave Lattice',
      })
    );

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Their access just changed.'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Expert. Access for Sam Okafor' })).toHaveFocus()
    );
  });

  it('gives the owner no Leave on their own row', async () => {
    const user = userEvent.setup();
    render(<MembersSection dto={agencyDto()} />);
    await user.click(screen.getByRole('button', { name: 'Owner. Access for Jordan Ellis' }));
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });

  it('shows "N active" on agency rows with active engagements', () => {
    render(<MembersSection dto={agencyDto({ activeCounts: { sam: 3 } })} />);
    expect(screen.getByText('3 active')).toBeInTheDocument();
    expect(screen.getAllByText(/ active$/)).toHaveLength(1);
  });

  it('offers a company member no Leave and no active count', () => {
    render(<MembersSection dto={dto({ viewer: { userId: 'bo', capabilities: [] } })} />);
    expect(screen.queryByRole('button', { name: /Access for/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/active$/)).not.toBeInTheDocument();
  });
});
