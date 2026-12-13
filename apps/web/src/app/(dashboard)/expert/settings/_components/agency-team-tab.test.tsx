import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import type { PartyDomainForSettings } from '@balo/db';
import type { TeamMemberView } from '@/lib/team-members/types';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  changeMemberRole: vi.fn(),
  assignAwaitingWork: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/actions/team-members/change-member-role', () => ({
  changeMemberRole: (...a: unknown[]) => mocks.changeMemberRole(...a),
}));
vi.mock('@/lib/actions/team-members/remove-agency-member', () => ({ removeAgencyMember: vi.fn() }));
vi.mock('@/lib/actions/team-members/leave-agency', () => ({ leaveAgency: vi.fn() }));
vi.mock('@/lib/actions/team-members/assign-awaiting-work', () => ({
  assignAwaitingWork: (...a: unknown[]) => mocks.assignAwaitingWork(...a),
}));
vi.mock('@/components/layout/use-logout', () => ({ clearSignedInClientState: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

import { AgencyTeamTab } from './agency-team-tab';
import type { AgencyTeamTabData } from './settings-tabs';

const JOINED = new Date('2026-07-03T12:00:00.000Z');

const DOMAIN: PartyDomainForSettings = {
  id: 'a1',
  domain: 'latticeconsulting.com',
  createdAt: new Date('2020-01-01T00:00:00Z'),
  attribution: { kind: 'signup', name: 'Sam Okafor' },
};

const MEMBERS: TeamMemberView[] = [
  {
    userId: 'sam',
    name: 'Sam Okafor',
    email: 'sam@latticeconsulting.com',
    avatarUrl: null,
    role: 'owner',
    origin: { kind: 'founded', at: JOINED },
    expert: { kind: 'rated', rating: 4.8, reviewCount: 12 },
  },
  {
    userId: 'ana',
    name: 'Ana Ruiz',
    email: 'ana@latticeconsulting.com',
    avatarUrl: null,
    role: 'expert',
    origin: { kind: 'joined', at: JOINED },
    expert: { kind: 'new' },
  },
];

function team(over: Partial<AgencyTeamTabData> = {}): AgencyTeamTabData {
  return {
    party: 'agency',
    partyId: '33333333-3333-4333-8333-333333333333',
    partyName: 'Lattice',
    primaryDomain: 'latticeconsulting.com',
    joinMode: null,
    members: MEMBERS,
    viewer: { userId: 'sam', capabilities: ['manage_members', 'manage_org'] },
    domains: [DOMAIN],
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AgencyTeamTab', () => {
  it('renders the Members card first, then the Domains card, with no join-mode or queue affordances', () => {
    render(<AgencyTeamTab team={team()} />);

    const headings = screen.getAllByRole('heading').map((h) => h.textContent);
    expect(headings.indexOf('Members')).toBeGreaterThanOrEqual(0);
    expect(headings.indexOf('Domains')).toBeGreaterThan(headings.indexOf('Members'));
    expect(screen.getByText('Ana Ruiz')).toBeInTheDocument();
    expect(screen.getByText('latticeconsulting.com')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: /join mode/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/join requests/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/waiting to join/i)).not.toBeInTheDocument();
  });

  it('shows the "Needs an expert" band to a manager when work is waiting', () => {
    render(
      <AgencyTeamTab
        team={team({
          awaitingExpert: [
            {
              id: 'w-1',
              kind: 'project',
              title: 'Data cloud migration',
              clientName: 'Northwind',
              href: '/engagements/w-1',
              fromName: 'Dana',
              clientRatePerMinuteMinor: null,
            },
          ],
        })}
      />
    );

    expect(screen.getByRole('region', { name: 'Needs an expert' })).toBeInTheDocument();
    expect(screen.getByText('Data cloud migration')).toBeInTheDocument();
  });

  it('shows no band when nothing is waiting, or the list is absent', () => {
    const { rerender } = render(<AgencyTeamTab team={team({ awaitingExpert: [] })} />);
    expect(screen.queryByText('Needs an expert')).not.toBeInTheDocument();

    rerender(<AgencyTeamTab team={team({ awaitingExpert: null })} />);
    expect(screen.queryByText('Needs an expert')).not.toBeInTheDocument();

    rerender(<AgencyTeamTab team={team()} />);
    expect(screen.queryByText('Needs an expert')).not.toBeInTheDocument();
  });

  it('withholds the Domains card when the payload carries no domains (a non-manager)', () => {
    render(
      <AgencyTeamTab
        team={team({
          domains: undefined,
          primaryDomain: null,
          viewer: { userId: 'ana', capabilities: [] },
        })}
      />
    );

    expect(screen.getByRole('heading', { name: 'Members' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Domains' })).not.toBeInTheDocument();
    expect(screen.queryByText('latticeconsulting.com')).not.toBeInTheDocument();
    expect(screen.getByText(/Owners and admins manage the team\./)).toBeInTheDocument();
  });

  it('renders the Members error state with retry when members are null', async () => {
    const user = userEvent.setup();
    render(<AgencyTeamTab team={team({ members: null, domains: undefined })} />);

    expect(screen.getByRole('alert')).toHaveTextContent(/couldn't load your team/i);
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('keeps the Domains error state independent of the Members card', async () => {
    const user = userEvent.setup();
    render(<AgencyTeamTab team={team({ domains: null })} />);

    expect(screen.getByText('Ana Ruiz')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/couldn't load your domains/i);
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  // The settings panel wrapper owns the width; a centred cap here would float the tab away from
  // the tab strip's left edge.
  it('sets no centring or width cap of its own', () => {
    const { container } = render(<AgencyTeamTab team={team()} />);
    const root = container.firstElementChild;
    expect(root).not.toBeNull();
    expect(root?.className).not.toMatch(/\bmx-auto\b|\bmax-w-/);
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<AgencyTeamTab team={team()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
