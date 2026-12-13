import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TeamMembersDto, TeamMemberView } from '@/lib/team-members/types';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  assignAwaitingWork: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/actions/team-members/assign-awaiting-work', () => ({
  assignAwaitingWork: (...a: unknown[]) => mocks.assignAwaitingWork(...a),
}));
vi.mock('@/lib/actions/team-members/change-member-role', () => ({ changeMemberRole: vi.fn() }));
vi.mock('@/lib/actions/team-members/remove-agency-member', () => ({ removeAgencyMember: vi.fn() }));
vi.mock('@/lib/actions/team-members/leave-agency', () => ({ leaveAgency: vi.fn() }));
vi.mock('@/components/layout/use-logout', () => ({ clearSignedInClientState: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

import { AgencyMembersCard } from './agency-members-card';

const JOINED = new Date('2026-07-03T12:00:00.000Z');

const MEMBERS: TeamMemberView[] = [
  {
    userId: 'sam',
    name: 'Sam Okafor',
    email: 'sam@lattice.com',
    avatarUrl: null,
    role: 'owner',
    origin: { kind: 'founded', at: JOINED },
    expert: { kind: 'rated', rating: 4.8, reviewCount: 12 },
  },
  {
    userId: 'ana',
    name: 'Ana Ruiz',
    email: 'ana@lattice.com',
    avatarUrl: null,
    role: 'expert',
    origin: { kind: 'joined', at: JOINED },
    expert: { kind: 'new' },
  },
];

const AWAITING: NonNullable<TeamMembersDto['awaitingExpert']> = [
  {
    id: 'eng-1',
    kind: 'case',
    title: 'Flow audit',
    clientName: 'Northwind',
    href: '/engagements/eng-1',
    fromName: 'Dana',
    clientRatePerMinuteMinor: null,
  },
  {
    id: 'eng-2',
    kind: 'project',
    title: 'Data cloud migration',
    clientName: 'Contoso',
    href: '/engagements/eng-2',
    fromName: 'Dana',
    clientRatePerMinuteMinor: null,
  },
];

function dto(over: Partial<TeamMembersDto> = {}): TeamMembersDto {
  return {
    party: 'agency',
    partyId: '33333333-3333-4333-8333-333333333333',
    partyName: 'Lattice',
    primaryDomain: 'lattice.com',
    joinMode: null,
    members: MEMBERS,
    viewer: { userId: 'sam', capabilities: ['manage_members', 'manage_org'] },
    activeCounts: { sam: 2 },
    awaitingExpert: AWAITING,
    clientRates: { sam: 1250, ana: 1000 },
    ...over,
  };
}

function rowOf(name: string): HTMLElement {
  const row = screen.getByText(name).closest('li');
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AgencyMembersCard', () => {
  it('renders the members list with the band above it', () => {
    render(<AgencyMembersCard dto={dto()} />);

    expect(screen.getByRole('region', { name: 'Needs an expert' })).toBeInTheDocument();
    expect(screen.getByText('Ana Ruiz')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Assign / })).toHaveLength(2);
  });

  it('renders no band when nothing is waiting, or the read is absent', () => {
    const { rerender } = render(<AgencyMembersCard dto={dto({ awaitingExpert: [] })} />);
    expect(screen.queryByRole('region', { name: 'Needs an expert' })).not.toBeInTheDocument();

    rerender(<AgencyMembersCard dto={dto({ awaitingExpert: null })} />);
    expect(screen.queryByRole('region', { name: 'Needs an expert' })).not.toBeInTheDocument();

    rerender(<AgencyMembersCard dto={dto({ awaitingExpert: undefined })} />);
    expect(screen.queryByRole('region', { name: 'Needs an expert' })).not.toBeInTheDocument();
  });

  it('offers the approved experts, the viewer tagged, with their standing and active count', async () => {
    const user = userEvent.setup();
    render(<AgencyMembersCard dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    const menu = screen.getByRole('menu', { name: 'Who takes over Flow audit' });
    expect(within(menu).getByText('You')).toBeInTheDocument();
    expect(
      within(menu).getByText('4.8 from 12 reviews, 2 active · A$12.50/min')
    ).toBeInTheDocument();
    expect(within(menu).getByText('New to Balo · A$10.00/min')).toBeInTheDocument();
  });

  it('hides the assigned row and adds one to that teammate’s active count', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    render(<AgencyMembersCard dto={dto()} />);
    expect(within(rowOf('Ana Ruiz')).queryByText(/active/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Assign Flow audit' })).not.toBeInTheDocument()
    );
    expect(mocks.assignAwaitingWork).toHaveBeenCalledWith({
      engagementId: 'eng-1',
      toUserId: 'ana',
    });
    expect(screen.getByRole('button', { name: 'Assign Data cloud migration' })).toBeInTheDocument();
    expect(within(rowOf('Ana Ruiz')).getByText(/1 active/)).toBeInTheDocument();
  });

  it('removes the band once every row is assigned', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    render(<AgencyMembersCard dto={dto({ awaitingExpert: AWAITING.slice(0, 1) })} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Sam Okafor/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Needs an expert' })).not.toBeInTheDocument()
    );
  });

  it('keeps the row when the handover is refused', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockResolvedValue({ success: false, error: 'Nope.' });
    render(<AgencyMembersCard dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Assign Flow audit' })).toBeInTheDocument();
  });

  it('offers nobody when the member read failed', async () => {
    const user = userEvent.setup();
    render(<AgencyMembersCard dto={dto({ members: null })} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    expect(
      screen.getByRole('menuitem', {
        name: 'Invite an approved expert to your team to hand this over',
      })
    ).toBeInTheDocument();
  });

  it('still hands work over when the active counts read failed', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    render(<AgencyMembersCard dto={dto({ activeCounts: null })} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Assign Flow audit' })).not.toBeInTheDocument()
    );
  });

  it('shows the server count, not the server count plus the move, once the refresh lands', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    const first = dto();
    const { rerender } = render(<AgencyMembersCard dto={first} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));
    await waitFor(() =>
      expect(within(rowOf('Ana Ruiz')).getByText(/1 active/)).toBeInTheDocument()
    );

    rerender(
      <AgencyMembersCard
        dto={dto({ activeCounts: { sam: 2, ana: 1 }, awaitingExpert: AWAITING.slice(1) })}
      />
    );

    expect(within(rowOf('Ana Ruiz')).getByText(/1 active/)).toBeInTheDocument();
    expect(within(rowOf('Ana Ruiz')).queryByText(/2 active/)).not.toBeInTheDocument();
  });

  it('shows “Assigning…” on the acting row only, the others stay disabled', async () => {
    const user = userEvent.setup();
    let resolve: (value: unknown) => void = () => undefined;
    mocks.assignAwaitingWork.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    render(<AgencyMembersCard dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    const acting = screen.getByRole('button', { name: 'Assign Flow audit' });
    expect(acting).toHaveTextContent('Assigning…');
    expect(acting).toBeDisabled();
    const other = screen.getByRole('button', { name: 'Assign Data cloud migration' });
    expect(other).toHaveTextContent('Assign');
    expect(other).not.toHaveTextContent('Assigning');
    expect(other).toBeDisabled();

    resolve({ success: false, error: 'No.' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Assign Flow audit' })).toHaveTextContent(
        /^Assign$/
      )
    );
  });

  it('moves focus to the next row’s Assign trigger after a row is handed over', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    render(<AgencyMembersCard dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Assign Data cloud migration' })).toHaveFocus()
    );
  });

  it('moves focus to the band heading when the handed-over row was the last one', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    render(<AgencyMembersCard dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Assign Data cloud migration' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Needs an expert' })).toHaveFocus()
    );
  });

  it('moves focus to the members heading when the band empties', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    render(<AgencyMembersCard dto={dto({ awaitingExpert: AWAITING.slice(0, 1) })} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() => expect(screen.getByRole('heading', { level: 2 })).toHaveFocus());
  });

  it('returns focus to the row’s Assign trigger when the handover is refused', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockResolvedValue({ success: false, error: 'Nope.' });
    render(<AgencyMembersCard dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Assign Flow audit' })).toHaveFocus()
    );
    expect(screen.getByRole('heading', { name: 'Needs an expert' })).not.toHaveFocus();
  });

  it('returns focus to the row’s Assign trigger when the handover throws', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockRejectedValue(new Error('network'));
    render(<AgencyMembersCard dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Assign Flow audit' })).toHaveFocus()
    );
  });

  it('says the client is told who takes over in the menu footer', async () => {
    const user = userEvent.setup();
    render(<AgencyMembersCard dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    expect(screen.getByText('The client is told who takes over.')).toBeInTheDocument();
  });

  it('asks before handing over, and Cancel saves nothing', async () => {
    const user = userEvent.setup();
    render(<AgencyMembersCard dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));

    expect(screen.getByText('Hand Flow audit to Ana Ruiz?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(mocks.assignAwaitingWork).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(mocks.assignAwaitingWork).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Assign Flow audit' })).toBeInTheDocument();
  });

  it('calls the action exactly once on Hand over', async () => {
    const user = userEvent.setup();
    mocks.assignAwaitingWork.mockResolvedValue({ success: true, assigned: true });
    render(<AgencyMembersCard dto={dto()} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.assignAwaitingWork).toHaveBeenCalledTimes(1);
  });

  it('puts the new client rate in a case’s confirm, and none in a project’s', async () => {
    const user = userEvent.setup();
    render(
      <AgencyMembersCard
        dto={dto({
          awaitingExpert: [{ ...AWAITING[0]!, clientRatePerMinuteMinor: 1000 }, AWAITING[1]!],
        })}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Sam Okafor/ }));
    expect(
      screen.getByText(
        /Sam’s rate is A\$12\.50\/min from the next consultation \(was A\$10\.00\/min\)\./
      )
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Assign Data cloud migration' }));
    await user.click(screen.getByRole('menuitem', { name: /Sam Okafor/ }));
    expect(screen.queryByText(/’s rate is/)).not.toBeInTheDocument();
  });

  it('offers no one on a case when no teammate has a client rate', async () => {
    const user = userEvent.setup();
    render(<AgencyMembersCard dto={dto({ clientRates: {} })} />);

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    expect(screen.queryByRole('menuitem', { name: /Ana Ruiz/ })).not.toBeInTheDocument();
  });
});
